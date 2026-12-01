-- BidLens — pipeline documentaire (Phase 2)
--
-- Pourquoi une migration supplémentaire :
--   1. La machine à états de la Phase 1 n'avait aucun état de repos entre l'extraction et
--      l'analyse IA : après `extracting`, la seule suite possible était `analyzing`, qui signifie
--      « analyse IA en cours ». Sans moteur d'analyse, une analyse y serait restée indéfiniment
--      en affichant un état faux. Le statut `extracted` (« texte extrait, prêt pour l'analyse »)
--      comble ce manque dans la même chaîne linéaire.
--   2. L'enregistrement des pages, la consommation du quota et le changement de statut doivent
--      être atomiques : sans cela, une confirmation répétée ou interrompue pourrait laisser des
--      pages en double, des pages sans statut cohérent, ou dépasser le quota.
--   3. La version de l'algorithme d'extraction doit être conservée pour que les repères
--      (page, section) restent interprétables.
--
-- Les migrations précédentes ne sont pas modifiées.

alter type public.analysis_status add value if not exists 'extracted' after 'extracting';

alter table public.analyses
  add column extraction_version text
    check (extraction_version is null or char_length(extraction_version) between 1 and 40);

-- Transitions autorisées (remplace la définition de la Phase 1).
-- Doit rester identique à ANALYSIS_TRANSITIONS (src/lib/analysis/status.ts) — vérifié par les tests.
create or replace function public.is_allowed_analysis_transition(
  from_status public.analysis_status,
  to_status public.analysis_status
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (from_status::text, to_status::text) in (
    ('pending_upload', 'uploaded'),
    ('pending_upload', 'failed'),
    ('uploaded', 'extracting'),
    ('uploaded', 'failed'),
    ('extracting', 'extracted'),
    ('extracting', 'failed'),
    ('extracted', 'analyzing'),
    ('extracted', 'failed'),
    ('analyzing', 'completed'),
    ('analyzing', 'failed'),
    ('failed', 'uploaded') -- relance
  );
$$;

create or replace function public.enforce_analysis_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.storage_path is distinct from old.storage_path
    or new.created_at is distinct from old.created_at
  then
    raise exception 'analyses: colonne immuable modifiée' using errcode = 'check_violation';
  end if;

  new.updated_at := now();

  if new.status is not distinct from old.status then
    -- Sans changement de statut : ni résultat, ni erreur, ni compteurs ne peuvent bouger.
    if new.verdict is distinct from old.verdict
      or new.score is distinct from old.score
      or new.confidence is distinct from old.confidence
      or new.error_code is distinct from old.error_code
      or new.error_message_safe is distinct from old.error_message_safe
      or new.attempt_count is distinct from old.attempt_count
      or new.processing_started_at is distinct from old.processing_started_at
      or new.completed_at is distinct from old.completed_at
      or new.failed_at is distinct from old.failed_at
    then
      raise exception 'analyses: champs de résultat modifiables uniquement lors d''une transition'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if not public.is_allowed_analysis_transition(old.status, new.status) then
    raise exception 'analyses: transition % -> % interdite', old.status, new.status
      using errcode = 'check_violation';
  end if;

  -- Valeurs gérées par la base, indépendamment de ce que l'appelant fournit.
  new.attempt_count := old.attempt_count;
  new.processing_started_at := old.processing_started_at;
  new.completed_at := null;
  new.failed_at := null;

  case new.status
    when 'uploaded' then
      if new.mime_type is null or new.file_size_bytes is null then
        raise exception 'analyses: fichier non validé (type et taille requis)'
          using errcode = 'check_violation';
      end if;
      if old.status = 'failed' then
        -- Relance : uniquement si le fichier avait été validé et s'il reste des tentatives.
        if old.mime_type is null or old.file_size_bytes is null then
          raise exception 'analyses: relance impossible, aucun fichier validé'
            using errcode = 'check_violation';
        end if;
        if old.attempt_count >= public.analysis_max_attempts() then
          raise exception 'analyses: nombre maximal de tentatives atteint'
            using errcode = 'check_violation';
        end if;
      end if;
      new.error_code := null;
      new.error_message_safe := null;
      new.processing_started_at := null;
      new.processing_heartbeat_at := null;
      new.verdict := null;
      new.score := null;
      new.confidence := null;
    when 'extracting' then
      new.attempt_count := old.attempt_count + 1;
      new.processing_started_at := now();
      new.processing_heartbeat_at := now();
    when 'extracted' then
      if new.page_count is null or new.locator_type is null or new.extraction_version is null then
        raise exception 'analyses: extraction incomplète (pages, type de repère et version requis)'
          using errcode = 'check_violation';
      end if;
      -- État de repos : plus aucun traitement en cours.
      new.processing_heartbeat_at := null;
    when 'analyzing' then
      new.processing_heartbeat_at := now();
    when 'completed' then
      new.completed_at := now();
    when 'failed' then
      new.failed_at := now();
      new.verdict := null;
      new.score := null;
      new.confidence := null;
    else
      raise exception 'analyses: statut cible inattendu %', new.status
        using errcode = 'check_violation';
  end case;

  return new;
end;
$$;

-- Clôture atomique d'une extraction réussie : quota, pages, statut.
--
-- Valeurs de retour :
--   'extracted'          pages enregistrées, statut passé à `extracted`
--   'already_extracted'  l'analyse était déjà extraite (appel répété) : rien n'est modifié
--   'quota_exceeded'     quota atteint : rien n'est modifié, l'appelant doit rejeter l'analyse
--   'state_conflict'     l'analyse n'est pas en cours d'extraction : rien n'est modifié
--   'not_found'          analyse inexistante ou appartenant à un autre compte
--
-- Le quota est consommé ici, et seulement ici : une analyse ne compte que lorsqu'un document
-- valide et exploitable a été confirmé. L'événement d'usage survit à la suppression de l'analyse.
create function public.complete_extraction(
  p_analysis_id uuid,
  p_user_id uuid,
  p_pages jsonb,
  p_locator_type public.source_locator_type,
  p_extraction_version text,
  p_quota_limit integer
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status public.analysis_status;
  v_page_count integer;
  v_max_page integer;
  v_used integer;
begin
  select a.status into v_status
  from public.analyses a
  where a.id = p_analysis_id and a.user_id = p_user_id
  for update;

  if not found then
    return 'not_found';
  end if;
  if v_status = 'extracted' then
    return 'already_extracted';
  end if;
  if v_status <> 'extracting' then
    return 'state_conflict';
  end if;

  if p_pages is null or jsonb_typeof(p_pages) <> 'array' or jsonb_array_length(p_pages) = 0 then
    raise exception 'complete_extraction: au moins une page est requise'
      using errcode = 'check_violation';
  end if;

  -- Sérialise les consommations de quota d'un même compte.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  if not exists (
    select 1 from public.usage_events u
    where u.analysis_id = p_analysis_id and u.event_type = 'analysis_created'
  ) then
    select count(*) into v_used
    from public.usage_events u
    where u.user_id = p_user_id and u.event_type = 'analysis_created';

    if v_used >= p_quota_limit then
      return 'quota_exceeded';
    end if;

    insert into public.usage_events (user_id, analysis_id, event_type)
    values (p_user_id, p_analysis_id, 'analysis_created');
  end if;

  -- Remplacement complet : une extraction rejouée ne laisse jamais de pages en double.
  delete from public.document_pages d where d.analysis_id = p_analysis_id;

  insert into public.document_pages (analysis_id, page_number, extracted_text, extraction_quality)
  select
    p_analysis_id,
    (page ->> 'page_number')::integer,
    page ->> 'extracted_text',
    (page ->> 'extraction_quality')::public.extraction_quality
  from jsonb_array_elements(p_pages) as page;

  select count(*), max(d.page_number) into v_page_count, v_max_page
  from public.document_pages d
  where d.analysis_id = p_analysis_id;

  if v_max_page <> v_page_count then
    raise exception 'complete_extraction: numérotation des pages non continue'
      using errcode = 'check_violation';
  end if;

  update public.analyses
  set status = 'extracted',
      page_count = v_page_count,
      locator_type = p_locator_type,
      extraction_version = p_extraction_version
  where id = p_analysis_id;

  return 'extracted';
end;
$$;

revoke all on function public.complete_extraction(uuid, uuid, jsonb, public.source_locator_type, text, integer)
  from public, anon, authenticated;
grant execute on function public.complete_extraction(uuid, uuid, jsonb, public.source_locator_type, text, integer)
  to service_role;
