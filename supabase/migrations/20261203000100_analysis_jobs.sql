-- BidLens — file d'attente des analyses IA (Phase 3)
--
-- Pourquoi :
--   1. Une analyse IA dure plus longtemps qu'une requête et ne doit pas dépendre du navigateur.
--      Elle est confiée à un job, acquis par un exécutant sous bail (lease), avec battement,
--      reprise après expiration et points de reprise par étape.
--   2. Une analyse échouée pendant la phase IA doit pouvoir être relancée sans réextraire le
--      document : transition `failed -> extracted`.
--   3. Les métriques de coût ne doivent pas être lisibles depuis le navigateur : droits par
--      colonne sur `analysis_results` et `usage_events`.
--
-- Aucune valeur secrète. Les migrations précédentes ne sont pas modifiées.
--
-- Retour arrière (manuel) : supprimer les fonctions *_analysis_job*, enqueue_analysis_job,
-- complete_job_step, fail_job_attempt, les tables analysis_job_steps et analysis_jobs, les
-- types analysis_job_status et analysis_job_stage, les colonnes ajoutées, puis rétablir les
-- définitions précédentes de is_allowed_analysis_transition et enforce_analysis_update.

-- ---------------------------------------------------------------------------
-- Types et tables
-- ---------------------------------------------------------------------------

create type public.analysis_job_status as enum ('queued', 'running', 'succeeded', 'failed');

create type public.analysis_job_stage as enum (
  'prepare',          -- préparation : plan de lots, budget de tokens
  'extract_facts',    -- extraction des exigences et autres faits
  'verify_citations', -- vérification des sources
  'consolidate',      -- consolidation : doublons, contradictions, informations manquantes
  'evaluate',         -- qualification face aux critères de l'entreprise
  'score',            -- calcul du score et du verdict
  'synthesize',       -- questions et plan de réponse
  'finalize'          -- enregistrement du résultat
);

create table public.analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.analyses (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Numéro du lancement pour cette analyse (1 = premier lancement).
  run_number smallint not null check (run_number between 1 and 10),
  status public.analysis_job_status not null default 'queued',
  stage public.analysis_job_stage not null default 'prepare',
  -- Tentatives échouées consécutives de l'étape en cours (remis à zéro à chaque étape réussie).
  stage_attempts smallint not null default 0 check (stage_attempts between 0 and 10),
  -- Nombre de prises en charge par un exécutant.
  lease_count integer not null default 0,
  lease_owner text check (lease_owner is null or char_length(lease_owner) between 1 and 100),
  lease_expires_at timestamptz,
  last_heartbeat_at timestamptz,
  next_run_at timestamptz not null default now(),
  retry_count integer not null default 0,
  -- Consommation des tentatives échouées (les étapes réussies portent la leur).
  failed_api_calls integer not null default 0,
  failed_input_tokens bigint not null default 0,
  failed_output_tokens bigint not null default 0,
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint analysis_jobs_unique_run unique (analysis_id, run_number),
  constraint analysis_jobs_lease_consistency check (
    (status = 'running') = (lease_owner is not null and lease_expires_at is not null)
  ),
  constraint analysis_jobs_error_only_when_failed check ((status = 'failed') = (error_code is not null))
);

-- Un seul job actif par analyse : aucun traitement concurrent ne peut dupliquer les appels.
create unique index analysis_jobs_one_active_per_analysis
  on public.analysis_jobs (analysis_id)
  where status in ('queued', 'running');
create index analysis_jobs_due_idx
  on public.analysis_jobs (next_run_at, created_at)
  where status in ('queued', 'running');
create index analysis_jobs_user_idx on public.analysis_jobs (user_id, created_at desc);

create trigger analysis_jobs_set_updated_at
before update on public.analysis_jobs
for each row execute function public.set_updated_at();

-- Points de reprise : résultat et métriques de chaque étape réussie.
-- `output` ne contient que des faits structurés (jamais le document) et est vidé à la fin du job.
create table public.analysis_job_steps (
  job_id uuid not null references public.analysis_jobs (id) on delete cascade,
  step_key text not null check (step_key ~ '^[a-z_]{2,40}(:[0-9]{1,3})?$'),
  output jsonb not null check (jsonb_typeof(output) = 'object'),
  model_name text check (model_name is null or char_length(model_name) between 1 and 100),
  api_calls integer not null default 0 check (api_calls >= 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cache_read_input_tokens integer not null default 0 check (cache_read_input_tokens >= 0),
  cache_creation_input_tokens integer not null default 0 check (cache_creation_input_tokens >= 0),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  created_at timestamptz not null default now(),
  primary key (job_id, step_key)
);

alter table public.analysis_results
  add column coverage smallint check (coverage is null or coverage between 0 and 100),
  add column metrics jsonb check (metrics is null or jsonb_typeof(metrics) = 'object');

alter table public.usage_events
  add column cache_read_input_tokens integer
    check (cache_read_input_tokens is null or cache_read_input_tokens >= 0),
  add column cache_creation_input_tokens integer
    check (cache_creation_input_tokens is null or cache_creation_input_tokens >= 0),
  add column retry_count integer check (retry_count is null or retry_count >= 0),
  add column batch_count integer check (batch_count is null or batch_count >= 0);

-- ---------------------------------------------------------------------------
-- Machine à états : relance de la phase d'analyse sans réextraction
-- ---------------------------------------------------------------------------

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
    ('failed', 'uploaded'),  -- relance du traitement documentaire
    ('failed', 'extracted')  -- relance de l'analyse IA : le texte extrait est conservé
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
      -- Depuis `failed` : relance de l'analyse IA, l'erreur précédente est effacée.
      new.error_code := null;
      new.error_message_safe := null;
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

-- ---------------------------------------------------------------------------
-- Lancement d'une analyse
-- ---------------------------------------------------------------------------
-- Atomique : vérifie le propriétaire et l'état, fige les critères de l'entreprise, passe
-- l'analyse en `analyzing` et crée le job. Idempotent : un second appel pendant qu'un job est
-- actif renvoie ce job.
--
-- Résultat : { "outcome": ..., "job_id": ... } avec outcome parmi
--   enqueued, already_running, max_runs_reached, state_conflict, not_found.
create function public.enqueue_analysis_job(
  p_analysis_id uuid,
  p_user_id uuid,
  p_criteria_snapshot jsonb,
  p_max_runs integer
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_status public.analysis_status;
  v_page_count integer;
  v_active uuid;
  v_runs integer;
  v_job uuid;
begin
  select a.status, a.page_count into v_status, v_page_count
  from public.analyses a
  where a.id = p_analysis_id and a.user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  select j.id into v_active
  from public.analysis_jobs j
  where j.analysis_id = p_analysis_id and j.status in ('queued', 'running');
  if found then
    return jsonb_build_object('outcome', 'already_running', 'job_id', v_active);
  end if;

  if v_status not in ('extracted', 'failed') then
    return jsonb_build_object('outcome', 'state_conflict');
  end if;
  -- Le texte extrait doit exister : c'est la seule source de l'analyse.
  if v_page_count is null or not exists (
    select 1 from public.document_pages d where d.analysis_id = p_analysis_id
  ) then
    return jsonb_build_object('outcome', 'state_conflict');
  end if;

  select count(*) into v_runs from public.analysis_jobs j where j.analysis_id = p_analysis_id;
  if v_runs >= p_max_runs then
    return jsonb_build_object('outcome', 'max_runs_reached');
  end if;

  if v_status = 'failed' then
    update public.analyses set status = 'extracted' where id = p_analysis_id;
  end if;
  update public.analyses
  set status = 'analyzing', criteria_snapshot = p_criteria_snapshot
  where id = p_analysis_id;

  insert into public.analysis_jobs (analysis_id, user_id, run_number)
  values (p_analysis_id, p_user_id, v_runs + 1)
  returning id into v_job;

  return jsonb_build_object('outcome', 'enqueued', 'job_id', v_job);
end;
$$;

-- ---------------------------------------------------------------------------
-- Acquisition sous bail
-- ---------------------------------------------------------------------------
-- Prend au plus un job disponible : en attente et échu, ou en cours mais dont le bail a expiré
-- (exécutant disparu). `FOR UPDATE SKIP LOCKED` garantit que deux exécutants simultanés
-- n'obtiennent jamais le même job. Un bail expiré compte comme une tentative échouée de
-- l'étape ; au-delà du maximum, le job et son analyse échouent (`processing_timeout`).
create function public.claim_analysis_job(
  p_worker text,
  p_lease_seconds integer,
  p_max_stage_attempts integer,
  p_job_id uuid default null
)
returns setof public.analysis_jobs
language plpgsql
set search_path = ''
as $$
declare
  v_job public.analysis_jobs;
  v_attempts smallint;
begin
  if p_worker is null or p_lease_seconds < 5 or p_max_stage_attempts < 1 then
    raise exception 'claim_analysis_job: paramètres invalides' using errcode = 'check_violation';
  end if;

  loop
    select j.* into v_job
    from public.analysis_jobs j
    where j.status in ('queued', 'running')
      and j.next_run_at <= now()
      and (j.status = 'queued' or j.lease_expires_at < now())
      and (p_job_id is null or j.id = p_job_id)
    order by j.next_run_at, j.created_at
    for update skip locked
    limit 1;

    if not found then
      return;
    end if;

    v_attempts := v_job.stage_attempts;
    if v_job.status = 'running' then
      v_attempts := v_attempts + 1;
      if v_attempts >= p_max_stage_attempts then
        update public.analysis_jobs
        set status = 'failed', error_code = 'processing_timeout', stage_attempts = v_attempts,
            lease_owner = null, lease_expires_at = null, finished_at = now()
        where id = v_job.id;
        update public.analyses
        set status = 'failed', error_code = 'processing_timeout'
        where id = v_job.analysis_id and status = 'analyzing';
        -- Ce job est clos : on cherche le suivant, sauf si un job précis était demandé.
        if p_job_id is not null then
          return;
        end if;
        continue;
      end if;
    end if;

    update public.analysis_jobs
    set status = 'running',
        lease_owner = p_worker,
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        last_heartbeat_at = now(),
        lease_count = lease_count + 1,
        stage_attempts = v_attempts,
        started_at = coalesce(started_at, now())
    where id = v_job.id
    returning * into v_job;

    update public.analyses set processing_heartbeat_at = now()
    where id = v_job.analysis_id and status = 'analyzing';

    return next v_job;
    return;
  end loop;
end;
$$;

-- Prolonge le bail. Renvoie false si l'exécutant ne détient plus le job : il doit s'arrêter.
create function public.heartbeat_analysis_job(p_job_id uuid, p_worker text, p_lease_seconds integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_analysis uuid;
begin
  update public.analysis_jobs
  set lease_expires_at = now() + make_interval(secs => p_lease_seconds), last_heartbeat_at = now()
  where id = p_job_id and status = 'running' and lease_owner = p_worker
  returning analysis_id into v_analysis;

  if not found then
    return false;
  end if;
  update public.analyses set processing_heartbeat_at = now()
  where id = v_analysis and status = 'analyzing';
  return true;
end;
$$;

-- Enregistre le résultat d'une étape (point de reprise) et passe à l'étape suivante.
-- Résultat : saved, already_saved (étape déjà enregistrée : rien n'est écrasé), lease_lost.
create function public.complete_job_step(
  p_job_id uuid,
  p_worker text,
  p_step_key text,
  p_output jsonb,
  p_metrics jsonb,
  p_next_stage public.analysis_job_stage
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  perform 1 from public.analysis_jobs j
  where j.id = p_job_id and j.status = 'running' and j.lease_owner = p_worker
  for update;
  if not found then
    return 'lease_lost';
  end if;

  insert into public.analysis_job_steps (
    job_id, step_key, output, model_name, api_calls, input_tokens, output_tokens,
    cache_read_input_tokens, cache_creation_input_tokens, duration_ms
  )
  values (
    p_job_id, p_step_key, p_output,
    p_metrics ->> 'model_name',
    coalesce((p_metrics ->> 'api_calls')::integer, 0),
    coalesce((p_metrics ->> 'input_tokens')::integer, 0),
    coalesce((p_metrics ->> 'output_tokens')::integer, 0),
    coalesce((p_metrics ->> 'cache_read_input_tokens')::integer, 0),
    coalesce((p_metrics ->> 'cache_creation_input_tokens')::integer, 0),
    coalesce((p_metrics ->> 'duration_ms')::integer, 0)
  )
  on conflict (job_id, step_key) do nothing;
  get diagnostics v_inserted = row_count;

  update public.analysis_jobs
  set stage = p_next_stage, stage_attempts = 0, last_heartbeat_at = now()
  where id = p_job_id;

  return case when v_inserted = 1 then 'saved' else 'already_saved' end;
end;
$$;

-- Signale l'échec d'une tentative d'étape.
-- Résultat : retry_scheduled, failed (job et analyse en échec définitif), lease_lost.
create function public.fail_job_attempt(
  p_job_id uuid,
  p_worker text,
  p_error_code text,
  p_retryable boolean,
  p_retry_delay_seconds integer,
  p_max_stage_attempts integer,
  p_usage jsonb default '{}'::jsonb
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_job public.analysis_jobs;
begin
  select j.* into v_job from public.analysis_jobs j
  where j.id = p_job_id and j.status = 'running' and j.lease_owner = p_worker
  for update;
  if not found then
    return 'lease_lost';
  end if;

  update public.analysis_jobs
  set failed_api_calls = failed_api_calls + coalesce((p_usage ->> 'api_calls')::integer, 0),
      failed_input_tokens = failed_input_tokens + coalesce((p_usage ->> 'input_tokens')::bigint, 0),
      failed_output_tokens = failed_output_tokens + coalesce((p_usage ->> 'output_tokens')::bigint, 0)
  where id = p_job_id;

  if p_retryable and v_job.stage_attempts + 1 < p_max_stage_attempts then
    update public.analysis_jobs
    set status = 'queued',
        stage_attempts = stage_attempts + 1,
        retry_count = retry_count + 1,
        next_run_at = now() + make_interval(secs => greatest(p_retry_delay_seconds, 0)),
        lease_owner = null,
        lease_expires_at = null
    where id = p_job_id;
    return 'retry_scheduled';
  end if;

  update public.analysis_jobs
  set status = 'failed', error_code = p_error_code, stage_attempts = stage_attempts + 1,
      lease_owner = null, lease_expires_at = null, finished_at = now()
  where id = p_job_id;
  update public.analyses
  set status = 'failed', error_code = p_error_code
  where id = v_job.analysis_id and status = 'analyzing';
  return 'failed';
end;
$$;

-- Rend le job sans échec (budget de temps de l'exécutant épuisé) : un autre le reprendra.
create function public.release_analysis_job(p_job_id uuid, p_worker text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.analysis_jobs
  set status = 'queued', next_run_at = now(), lease_owner = null, lease_expires_at = null
  where id = p_job_id and status = 'running' and lease_owner = p_worker;
  return found;
end;
$$;

-- Clôture atomique : résultat, verdict, statut, événement d'usage, purge des points de reprise.
-- Résultat : completed, already_completed, lease_lost, state_conflict.
create function public.finalize_analysis_job(
  p_job_id uuid,
  p_worker text,
  p_result jsonb,
  p_score_breakdown jsonb,
  p_citation_stats jsonb,
  p_metrics jsonb,
  p_verdict public.analysis_verdict,
  p_score integer,
  p_confidence public.confidence_level,
  p_coverage integer,
  p_versions jsonb,
  p_usage jsonb
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_job public.analysis_jobs;
  v_status public.analysis_status;
begin
  select j.* into v_job from public.analysis_jobs j where j.id = p_job_id for update;
  if not found then
    return 'lease_lost';
  end if;
  if v_job.status = 'succeeded' then
    return 'already_completed';
  end if;
  if v_job.status <> 'running' or v_job.lease_owner is distinct from p_worker then
    return 'lease_lost';
  end if;

  select a.status into v_status from public.analyses a where a.id = v_job.analysis_id for update;
  if v_status is distinct from 'analyzing' then
    return 'state_conflict';
  end if;

  insert into public.analysis_results (
    analysis_id, schema_version, prompt_version, scoring_version, model_name,
    structured_result, score_breakdown, citation_stats, coverage, metrics
  )
  values (
    v_job.analysis_id,
    p_versions ->> 'schema', p_versions ->> 'prompt', p_versions ->> 'scoring', p_versions ->> 'model',
    p_result, p_score_breakdown, p_citation_stats, p_coverage, p_metrics
  )
  on conflict (analysis_id) do update
  set schema_version = excluded.schema_version,
      prompt_version = excluded.prompt_version,
      scoring_version = excluded.scoring_version,
      model_name = excluded.model_name,
      structured_result = excluded.structured_result,
      score_breakdown = excluded.score_breakdown,
      citation_stats = excluded.citation_stats,
      coverage = excluded.coverage,
      metrics = excluded.metrics,
      created_at = now();

  update public.analyses
  set status = 'completed', verdict = p_verdict, score = p_score, confidence = p_confidence
  where id = v_job.analysis_id;

  update public.analysis_jobs
  set status = 'succeeded', stage = 'finalize', lease_owner = null, lease_expires_at = null,
      finished_at = now()
  where id = p_job_id;

  insert into public.usage_events (
    user_id, analysis_id, event_type, attempt_number, outcome, model_name, processing_strategy,
    call_count, input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens,
    duration_ms, page_count, estimated_cost_usd, pricing_version, retry_count, batch_count
  )
  values (
    v_job.user_id, v_job.analysis_id, 'analysis_attempt', v_job.run_number, 'completed',
    p_versions ->> 'model',
    (p_usage ->> 'processing_strategy')::public.processing_strategy,
    (p_usage ->> 'call_count')::integer,
    (p_usage ->> 'input_tokens')::integer,
    (p_usage ->> 'output_tokens')::integer,
    (p_usage ->> 'cache_read_input_tokens')::integer,
    (p_usage ->> 'cache_creation_input_tokens')::integer,
    (p_usage ->> 'duration_ms')::integer,
    (p_usage ->> 'page_count')::integer,
    (p_usage ->> 'estimated_cost_usd')::numeric,
    p_usage ->> 'pricing_version',
    (p_usage ->> 'retry_count')::integer,
    (p_usage ->> 'batch_count')::integer
  )
  on conflict do nothing;

  -- Les faits intermédiaires ne sont plus utiles : seul le résultat final est conservé.
  update public.analysis_job_steps set output = '{}'::jsonb where job_id = p_job_id;

  return 'completed';
end;
$$;

-- ---------------------------------------------------------------------------
-- Sécurité : RLS et privilèges
-- ---------------------------------------------------------------------------

alter table public.analysis_jobs enable row level security;
alter table public.analysis_job_steps enable row level security;

revoke all on table public.analysis_jobs, public.analysis_job_steps from public, anon, authenticated;
grant all on table public.analysis_jobs, public.analysis_job_steps to service_role;

-- Le navigateur ne lit que l'avancement de ses propres jobs : aucune écriture, aucun accès aux
-- points de reprise ni aux compteurs de consommation.
grant select (id, analysis_id, user_id, run_number, status, stage, error_code, created_at, started_at, finished_at)
  on table public.analysis_jobs to authenticated;

create policy analysis_jobs_select_own on public.analysis_jobs
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Résultats et événements d'usage : les colonnes de coût et de consommation ne sont plus
-- lisibles depuis le navigateur.
revoke select on table public.analysis_results from authenticated;
grant select (
  analysis_id, schema_version, prompt_version, scoring_version, model_name,
  structured_result, score_breakdown, citation_stats, coverage, created_at
) on table public.analysis_results to authenticated;

revoke select on table public.usage_events from authenticated;
grant select (id, user_id, analysis_id, event_type, attempt_number, outcome, created_at)
  on table public.usage_events to authenticated;

revoke all on function public.enqueue_analysis_job(uuid, uuid, jsonb, integer) from public, anon, authenticated;
revoke all on function public.claim_analysis_job(text, integer, integer, uuid) from public, anon, authenticated;
revoke all on function public.heartbeat_analysis_job(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.complete_job_step(uuid, text, text, jsonb, jsonb, public.analysis_job_stage) from public, anon, authenticated;
revoke all on function public.fail_job_attempt(uuid, text, text, boolean, integer, integer, jsonb) from public, anon, authenticated;
revoke all on function public.release_analysis_job(uuid, text) from public, anon, authenticated;
revoke all on function public.finalize_analysis_job(uuid, text, jsonb, jsonb, jsonb, jsonb, public.analysis_verdict, integer, public.confidence_level, integer, jsonb, jsonb) from public, anon, authenticated;

grant execute on function public.enqueue_analysis_job(uuid, uuid, jsonb, integer) to service_role;
grant execute on function public.claim_analysis_job(text, integer, integer, uuid) to service_role;
grant execute on function public.heartbeat_analysis_job(uuid, text, integer) to service_role;
grant execute on function public.complete_job_step(uuid, text, text, jsonb, jsonb, public.analysis_job_stage) to service_role;
grant execute on function public.fail_job_attempt(uuid, text, text, boolean, integer, integer, jsonb) to service_role;
grant execute on function public.release_analysis_job(uuid, text) to service_role;
grant execute on function public.finalize_analysis_job(uuid, text, jsonb, jsonb, jsonb, jsonb, public.analysis_verdict, integer, public.confidence_level, integer, jsonb, jsonb) to service_role;
