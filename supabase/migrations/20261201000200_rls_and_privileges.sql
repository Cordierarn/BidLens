-- BidLens — Row Level Security et privilèges (Phase 1)
--
-- Principes :
--   * RLS activée sur toutes les tables contenant des données utilisateur.
--   * Le rôle `anon` n'a aucun accès.
--   * Le rôle `authenticated` (navigateur) ne peut que lire ses propres lignes, sauf :
--       - profiles : mise à jour de company_name uniquement ;
--       - company_criteria : lecture et écriture de sa propre ligne.
--   * analyses, document_pages, analysis_results, usage_events : aucune écriture depuis le
--     navigateur. Création, traitement et suppression passent par le serveur (service_role)
--     après vérification du propriétaire, afin de garantir quota, validation du fichier et
--     suppression de l'objet stocké.
--   * Les privilèges sont posés explicitement : le comportement ne dépend pas des privilèges
--     par défaut du projet Supabase.

-- ---------------------------------------------------------------------------
-- Privilèges sur les tables
-- ---------------------------------------------------------------------------

revoke all on table
  public.profiles,
  public.company_criteria,
  public.analyses,
  public.document_pages,
  public.analysis_results,
  public.usage_events
from public, anon, authenticated;

grant all on table
  public.profiles,
  public.company_criteria,
  public.analyses,
  public.document_pages,
  public.analysis_results,
  public.usage_events
to service_role;

grant select on table public.profiles to authenticated;
grant update (company_name) on table public.profiles to authenticated;

grant select, insert, update, delete on table public.company_criteria to authenticated;

grant select on table public.analyses to authenticated;
grant select on table public.document_pages to authenticated;
grant select on table public.analysis_results to authenticated;
grant select on table public.usage_events to authenticated;

-- ---------------------------------------------------------------------------
-- Privilèges sur les fonctions
-- ---------------------------------------------------------------------------

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.text_array_within_limits(text[], integer, integer) from public, anon, authenticated;
revoke all on function public.analysis_max_attempts() from public, anon, authenticated;
revoke all on function public.is_allowed_analysis_transition(public.analysis_status, public.analysis_status) from public, anon, authenticated;
revoke all on function public.enforce_analysis_insert() from public, anon, authenticated;
revoke all on function public.enforce_analysis_update() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_email_change() from public, anon, authenticated;
revoke all on function public.fail_stalled_analyses(interval) from public, anon, authenticated;
revoke all on function public.fail_expired_uploads(interval) from public, anon, authenticated;

-- Appelée par les contraintes CHECK de company_criteria lors d'une écriture utilisateur.
grant execute on function public.text_array_within_limits(text[], integer, integer) to authenticated, service_role;

grant execute on function public.set_updated_at() to service_role;
grant execute on function public.analysis_max_attempts() to service_role;
grant execute on function public.is_allowed_analysis_transition(public.analysis_status, public.analysis_status) to service_role;
grant execute on function public.enforce_analysis_insert() to service_role;
grant execute on function public.enforce_analysis_update() to service_role;
grant execute on function public.fail_stalled_analyses(interval) to service_role;
grant execute on function public.fail_expired_uploads(interval) to service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.company_criteria enable row level security;
alter table public.analyses enable row level security;
alter table public.document_pages enable row level security;
alter table public.analysis_results enable row level security;
alter table public.usage_events enable row level security;

-- profiles
create policy profiles_select_own on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy profiles_update_own on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- company_criteria
create policy company_criteria_select_own on public.company_criteria
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy company_criteria_insert_own on public.company_criteria
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy company_criteria_update_own on public.company_criteria
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy company_criteria_delete_own on public.company_criteria
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- analyses (lecture seule)
create policy analyses_select_own on public.analyses
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- document_pages (lecture seule, via l'analyse parente)
create policy document_pages_select_own on public.document_pages
  for select to authenticated
  using (
    exists (
      select 1
      from public.analyses a
      where a.id = document_pages.analysis_id
        and a.user_id = (select auth.uid())
    )
  );

-- analysis_results (lecture seule, via l'analyse parente)
create policy analysis_results_select_own on public.analysis_results
  for select to authenticated
  using (
    exists (
      select 1
      from public.analyses a
      where a.id = analysis_results.analysis_id
        and a.user_id = (select auth.uid())
    )
  );

-- usage_events (lecture seule)
create policy usage_events_select_own on public.usage_events
  for select to authenticated
  using ((select auth.uid()) = user_id);
