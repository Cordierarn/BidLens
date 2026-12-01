-- BidLens — déclenchement périodique des analyses (Phase 3)
--
-- Pourquoi : le traitement d'une analyse démarre dès son lancement, mais l'invocation qui le
-- porte peut être interrompue (arrêt de l'instance, limite de durée, incident). Un déclencheur
-- périodique, indépendant de tout navigateur, relance alors la route interne de l'application,
-- qui reprend les jobs en attente ou dont le bail a expiré.
--
-- AUCUN SECRET DANS CETTE MIGRATION. L'adresse de la route interne et son secret sont lus dans
-- Supabase Vault ; leurs valeurs s'ajoutent hors migration (voir docs/analysis-engine.md) :
--   bidlens_worker_url     adresse complète de la route interne
--   bidlens_worker_secret  même valeur que la variable WORKER_SECRET de l'application
-- Tant qu'ils sont absents, le déclencheur ne fait rien.
--
-- À savoir sur pg_net : la requête (adresse et en-têtes, donc le secret) est écrite le temps de
-- son envoi dans la table net.http_request_queue, et la réponse est conservée quelques heures
-- dans net._http_response. Ces tables ne sont lisibles que par les rôles d'administration de la
-- base ; le schéma `net` n'est pas exposé par l'API.
--
-- Retour arrière (manuel) : select cron.unschedule('bidlens-dispatch-analysis-worker');
-- select cron.unschedule('bidlens-maintenance'); drop function public.dispatch_analysis_worker();

-- Extensions, activées seulement là où elles existent (elles sont absentes d'un PostgreSQL de test).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron with schema pg_catalog';
  end if;
end
$$;

-- Le balayage des traitements bloqués ne concerne plus que l'extraction : la phase d'analyse IA
-- est désormais gouvernée par les baux des jobs (claim_analysis_job), qui gèrent eux-mêmes
-- l'expiration et les nouvelles tentatives.
create or replace function public.fail_stalled_analyses(p_timeout interval default interval '15 minutes')
returns setof uuid
language sql
set search_path = ''
as $$
  update public.analyses
  set status = 'failed', error_code = 'processing_timeout'
  where status = 'extracting'
    and coalesce(processing_heartbeat_at, processing_started_at) < now() - p_timeout
  returning id;
$$;

-- Demande à l'application de traiter les jobs disponibles.
-- Résultat : idle (rien à faire), not_configured (secrets absents du coffre), dispatched.
create function public.dispatch_analysis_worker()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due integer;
  v_url text;
  v_secret text;
begin
  select count(*) into v_due
  from public.analysis_jobs j
  where j.status in ('queued', 'running')
    and j.next_run_at <= now()
    and (j.status = 'queued' or j.lease_expires_at < now());
  if v_due = 0 then
    return 'idle';
  end if;

  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'bidlens_worker_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'bidlens_worker_secret';
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
  return 'dispatched';
end;
$$;

-- Fonction interne : aucun rôle applicatif ne peut l'appeler.
revoke all on function public.dispatch_analysis_worker() from public, anon, authenticated, service_role;

-- Planification, là où pg_cron est disponible.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule(
      'bidlens-dispatch-analysis-worker',
      '* * * * *',
      'select public.dispatch_analysis_worker()'
    );
    perform cron.schedule(
      'bidlens-maintenance',
      '*/5 * * * *',
      'select public.fail_stalled_analyses(); select public.fail_expired_uploads();'
    );
  end if;
end
$$;
