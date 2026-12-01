-- TESTS UNIQUEMENT — ne jamais exécuter sur un projet Supabase.
--
-- Reproduit, sur un PostgreSQL nu, le strict minimum de l'environnement Supabase dont les
-- migrations dépendent : rôles, schéma `auth` (users, uid()), table storage.buckets, et les
-- privilèges par défaut permissifs historiques de Supabase sur le schéma public.
-- Ce n'est PAS Supabase : l'authentification, l'API et le stockage réels ne sont pas couverts.

do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

create schema auth;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb,
  created_at timestamptz not null default now()
);

-- Même logique que la fonction auth.uid() de Supabase.
create function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create schema storage;

create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Privilèges par défaut permissifs (comportement historique de Supabase) : les migrations
-- doivent rester sûres même dans ce cas.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
