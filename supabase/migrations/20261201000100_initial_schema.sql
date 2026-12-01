-- BidLens — schéma initial (Phase 1)
-- Tables, types, contraintes, index et triggers. Les politiques RLS et les privilèges
-- sont dans la migration suivante.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.analysis_status as enum (
  'pending_upload', -- ligne créée, fichier pas encore reçu ni validé
  'uploaded',       -- fichier validé côté serveur, en attente de traitement
  'extracting',     -- extraction du texte en cours
  'analyzing',      -- analyse IA en cours
  'completed',      -- résultat disponible
  'failed'          -- échec (code d'erreur stable dans error_code)
);

create type public.analysis_verdict as enum ('GO', 'NO_GO', 'CLARIFY');
create type public.confidence_level as enum ('low', 'medium', 'high');
create type public.source_locator_type as enum ('page', 'section');
create type public.extraction_quality as enum ('good', 'partial', 'poor', 'empty');
create type public.usage_event_type as enum ('analysis_created', 'analysis_attempt');
create type public.processing_strategy as enum ('single_call', 'batched');

-- ---------------------------------------------------------------------------
-- Fonctions utilitaires
-- ---------------------------------------------------------------------------

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Borne le nombre d'éléments et la longueur de chaque élément d'un tableau de textes.
create function public.text_array_within_limits(arr text[], max_items integer, max_length integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(cardinality(arr), 0) <= max_items
    and not exists (
      select 1
      from unnest(coalesce(arr, '{}'::text[])) as item
      where item is null or char_length(item) not between 1 and max_length
    );
$$;

-- Nombre maximal de tentatives de traitement par analyse.
-- Doit rester égal à ANALYSIS_MAX_ATTEMPTS (src/lib/analysis/status.ts) — vérifié par les tests.
create function public.analysis_max_attempts()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 3;
$$;

-- Transitions de statut autorisées.
-- Doit rester identique à ANALYSIS_TRANSITIONS (src/lib/analysis/status.ts) — vérifié par les tests.
create function public.is_allowed_analysis_transition(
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
    ('extracting', 'analyzing'),
    ('extracting', 'failed'),
    ('analyzing', 'completed'),
    ('analyzing', 'failed'),
    ('failed', 'uploaded') -- relance
  );
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (char_length(email) between 3 and 320),
  company_name text check (company_name is null or char_length(company_name) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is
  'Un profil par compte (un seul utilisateur et une seule organisation par compte dans le MVP).';

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- company_criteria — critères internes facultatifs de Go/No-Go
-- ---------------------------------------------------------------------------

create table public.company_criteria (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  expertise text[] not null default '{}'
    check (public.text_array_within_limits(expertise, 50, 120)),
  certifications text[] not null default '{}'
    check (public.text_array_within_limits(certifications, 50, 120)),
  technologies text[] not null default '{}'
    check (public.text_array_within_limits(technologies, 100, 120)),
  excluded_sectors text[] not null default '{}'
    check (public.text_array_within_limits(excluded_sectors, 50, 120)),
  geographic_scope text check (geographic_scope is null or char_length(geographic_scope) <= 500),
  minimum_budget numeric(14, 2) check (minimum_budget is null or minimum_budget >= 0),
  maximum_budget numeric(14, 2) check (maximum_budget is null or maximum_budget >= 0),
  budget_currency text not null default 'EUR' check (budget_currency ~ '^[A-Z]{3}$'),
  capacity_notes text check (capacity_notes is null or char_length(capacity_notes) <= 2000),
  minimum_lead_time_days integer
    check (minimum_lead_time_days is null or minimum_lead_time_days between 0 and 3650),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_criteria_budget_range
    check (minimum_budget is null or maximum_budget is null or minimum_budget <= maximum_budget)
);

create trigger company_criteria_set_updated_at
before update on public.company_criteria
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- analyses
-- ---------------------------------------------------------------------------

create table public.analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  original_filename text not null check (char_length(original_filename) between 1 and 255),
  -- Chemin imposé par le serveur : {user_id}/{analysis_id}/{nom_nettoyé}
  storage_path text not null unique,
  mime_type text check (
    mime_type is null or mime_type in (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )
  ),
  -- Plafond technique absolu (50 Mo). La limite applicative (20 Mo par défaut) est configurable.
  file_size_bytes bigint
    check (file_size_bytes is null or file_size_bytes between 1 and 52428800),
  page_count integer check (page_count is null or page_count between 1 and 5000),
  locator_type public.source_locator_type,
  status public.analysis_status not null default 'pending_upload',
  verdict public.analysis_verdict,
  score smallint check (score is null or score between 0 and 100),
  confidence public.confidence_level,
  -- Code stable (catalogue applicatif), jamais un message technique brut.
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  -- Message optionnel destiné à l'utilisateur ; par défaut le message vient du catalogue.
  error_message_safe text check (
    error_message_safe is null
    or (char_length(error_message_safe) <= 300 and error_message_safe !~ '[\r\n]')
  ),
  -- Copie des critères internes utilisés pour cette analyse (supprimée avec l'analyse).
  criteria_snapshot jsonb,
  attempt_count integer not null default 0 check (attempt_count between 0 and 10),
  processing_started_at timestamptz,
  processing_heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  failed_at timestamptz,
  constraint analyses_storage_path_scoped check (
    starts_with(storage_path, user_id::text || '/' || id::text || '/')
    and char_length(storage_path) <= 500
    and storage_path !~ '\.\.'
    and storage_path !~ '[\\[:cntrl:]]'
  ),
  constraint analyses_outcome_only_when_completed check (
    (status = 'completed')
    = (verdict is not null and score is not null and confidence is not null and completed_at is not null)
  ),
  constraint analyses_no_partial_outcome check (
    status = 'completed' or (verdict is null and score is null and confidence is null and completed_at is null)
  ),
  constraint analyses_error_only_when_failed check (
    (status = 'failed') = (error_code is not null)
  ),
  constraint analyses_error_message_requires_code check (
    error_message_safe is null or error_code is not null
  )
);

create index analyses_user_created_idx on public.analyses (user_id, created_at desc);
create index analyses_user_status_idx on public.analyses (user_id, status);
-- Détection des traitements bloqués et des envois expirés.
create index analyses_status_activity_idx
  on public.analyses (status, processing_heartbeat_at, created_at)
  where status in ('pending_upload', 'extracting', 'analyzing');

-- État initial imposé : une analyse naît toujours en `pending_upload`.
create function public.enforce_analysis_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'pending_upload' then
    raise exception 'analyses: le statut initial doit être pending_upload'
      using errcode = 'check_violation';
  end if;
  new.attempt_count := 0;
  new.mime_type := null;
  new.file_size_bytes := null;
  new.page_count := null;
  new.locator_type := null;
  new.verdict := null;
  new.score := null;
  new.confidence := null;
  new.error_code := null;
  new.error_message_safe := null;
  new.processing_started_at := null;
  new.processing_heartbeat_at := null;
  new.completed_at := null;
  new.failed_at := null;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

create trigger analyses_enforce_insert
before insert on public.analyses
for each row execute function public.enforce_analysis_insert();

-- Machine à états : transitions, colonnes immuables, horodatages et tentatives gérés ici,
-- quel que soit le rôle (y compris service_role).
create function public.enforce_analysis_update()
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
    when 'analyzing' then
      if new.page_count is null or new.locator_type is null then
        raise exception 'analyses: extraction incomplète (pages et type de repère requis)'
          using errcode = 'check_violation';
      end if;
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

create trigger analyses_enforce_update
before update on public.analyses
for each row execute function public.enforce_analysis_update();

-- ---------------------------------------------------------------------------
-- document_pages — texte extrait par page (PDF) ou par section (DOCX)
-- ---------------------------------------------------------------------------

create table public.document_pages (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.analyses (id) on delete cascade,
  page_number integer not null check (page_number between 1 and 5000),
  extracted_text text not null,
  extraction_quality public.extraction_quality not null,
  char_count integer generated always as (char_length(extracted_text)) stored,
  created_at timestamptz not null default now(),
  constraint document_pages_unique_page unique (analysis_id, page_number)
);

-- ---------------------------------------------------------------------------
-- analysis_results — résultat structuré versionné
-- ---------------------------------------------------------------------------

create table public.analysis_results (
  analysis_id uuid primary key references public.analyses (id) on delete cascade,
  schema_version text not null check (char_length(schema_version) between 1 and 40),
  prompt_version text not null check (char_length(prompt_version) between 1 and 40),
  scoring_version text not null check (char_length(scoring_version) between 1 and 40),
  model_name text not null check (char_length(model_name) between 1 and 100),
  structured_result jsonb not null check (jsonb_typeof(structured_result) = 'object'),
  score_breakdown jsonb check (score_breakdown is null or jsonb_typeof(score_breakdown) = 'object'),
  citation_stats jsonb check (citation_stats is null or jsonb_typeof(citation_stats) = 'object'),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- usage_events — quota, suivi des coûts, prévention des abus
-- ---------------------------------------------------------------------------
-- Données techniques uniquement : aucun texte extrait, nom de fichier, citation ou contenu
-- documentaire. `analysis_id` est volontairement sans clé étrangère : c'est un identifiant
-- opaque qui survit à la suppression de l'analyse afin que supprimer un dossier ne
-- réinitialise pas le quota. Voir docs/data-model.md, « Données conservées après suppression ».

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  analysis_id uuid,
  event_type public.usage_event_type not null,
  attempt_number smallint check (attempt_number is null or attempt_number between 1 and 10),
  outcome text check (outcome is null or outcome in ('completed', 'failed')),
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  model_name text check (model_name is null or char_length(model_name) between 1 and 100),
  processing_strategy public.processing_strategy,
  call_count integer check (call_count is null or call_count >= 0),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  page_count integer check (page_count is null or page_count between 1 and 5000),
  estimated_cost_usd numeric(12, 6) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  pricing_version text check (pricing_version is null or char_length(pricing_version) between 1 and 40),
  created_at timestamptz not null default now()
);

create index usage_events_user_type_created_idx
  on public.usage_events (user_id, event_type, created_at desc);
create index usage_events_analysis_idx on public.usage_events (analysis_id);

-- Idempotence : une analyse ne consomme le quota qu'une fois, et chaque tentative n'est
-- comptabilisée qu'une fois, même si l'écriture est rejouée.
create unique index usage_events_one_creation_per_analysis
  on public.usage_events (analysis_id)
  where event_type = 'analysis_created';
create unique index usage_events_one_event_per_attempt
  on public.usage_events (analysis_id, attempt_number)
  where event_type = 'analysis_attempt';

alter table public.usage_events
  add constraint usage_events_shape check (
    (event_type = 'analysis_created' and analysis_id is not null and attempt_number is null)
    or (event_type = 'analysis_attempt' and analysis_id is not null and attempt_number is not null)
  );

-- ---------------------------------------------------------------------------
-- Synchronisation auth.users -> profiles
-- ---------------------------------------------------------------------------

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is null then
    raise exception 'BidLens: seule l''inscription par adresse email est prise en charge';
  end if;

  insert into public.profiles (id, email, company_name)
  values (
    new.id,
    new.email,
    nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'company_name', '')), 200), '')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
after update of email on auth.users
for each row
when (new.email is not null and new.email is distinct from old.email)
execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- Détection des traitements bloqués (règles seulement : aucun planificateur n'est
-- branché en Phase 1 ; la stratégie d'exécution sera arrêtée avant la Phase 3).
-- ---------------------------------------------------------------------------

-- Un traitement est bloqué si son dernier signe d'activité est plus ancien que p_timeout.
create function public.fail_stalled_analyses(p_timeout interval default interval '15 minutes')
returns setof uuid
language sql
set search_path = ''
as $$
  update public.analyses
  set status = 'failed', error_code = 'processing_timeout'
  where status in ('extracting', 'analyzing')
    and coalesce(processing_heartbeat_at, processing_started_at) < now() - p_timeout
  returning id;
$$;

-- Un envoi est expiré si le fichier n'a pas été reçu et validé dans le délai imparti.
create function public.fail_expired_uploads(p_timeout interval default interval '2 hours')
returns setof uuid
language sql
set search_path = ''
as $$
  update public.analyses
  set status = 'failed', error_code = 'upload_expired'
  where status = 'pending_upload'
    and created_at < now() - p_timeout
  returning id;
$$;
