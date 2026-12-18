-- Immo alertes : structure de la base de données Supabase.
-- À coller une seule fois dans Supabase > SQL Editor > New query > Run.

-- Critères de recherche de chaque utilisateur
create table if not exists public.preferences (
  user_id uuid primary key references auth.users on delete cascade,
  regions text[] not null default '{}',          -- codes de province, ex. {'liege','namur'}
  postal_codes text[] not null default '{}',     -- codes postaux précis (optionnel)
  property_types text[] not null default '{}',   -- ex. {'house','apartment'}
  price_min integer,
  price_max integer,
  sources text[] not null default '{immoweb,immovlan,zimmo,2ememain}',
  notifications_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Abonnements aux notifications (un par téléphone / navigateur)
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Toutes les annonces trouvées (toutes sources confondues)
create table if not exists public.listings (
  id text primary key,                 -- "source:identifiant"
  source text not null,
  url text not null,
  title text,
  price integer,
  postal_code text,
  city text,
  province text,
  property_type text,
  image_url text,
  first_seen_at timestamptz not null default now()
);
create index if not exists listings_first_seen_idx on public.listings (first_seen_at desc);

-- Annonces qui correspondent aux critères d'un utilisateur
create table if not exists public.matches (
  user_id uuid not null references auth.users on delete cascade,
  listing_id text not null references public.listings on delete cascade,
  created_at timestamptz not null default now(),
  notified boolean not null default false,
  primary key (user_id, listing_id)
);
create index if not exists matches_user_created_idx on public.matches (user_id, created_at desc);

-- État de chaque source lors de la dernière recherche
create table if not exists public.source_status (
  source text primary key,
  last_run_at timestamptz,
  ok boolean,
  found integer,
  message text
);

-- Sécurité : chacun ne voit que ses propres données.
alter table public.preferences enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.listings enable row level security;
alter table public.matches enable row level security;
alter table public.source_status enable row level security;

drop policy if exists "own preferences" on public.preferences;
create policy "own preferences" on public.preferences
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own subscriptions" on public.push_subscriptions;
create policy "own subscriptions" on public.push_subscriptions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own matches" on public.matches;
create policy "own matches" on public.matches
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "read listings" on public.listings;
create policy "read listings" on public.listings
  for select to authenticated using (true);

drop policy if exists "read source status" on public.source_status;
create policy "read source status" on public.source_status
  for select to authenticated using (true);

-- Nettoyage automatique : on garde 90 jours d'annonces.
create or replace function public.purge_old_listings() returns void
language sql security definer set search_path = public as $$
  delete from public.listings where first_seen_at < now() - interval '90 days';
$$;
revoke execute on function public.purge_old_listings() from public, anon, authenticated;

-- Réglages internes (clés de notification créées automatiquement par la recherche horaire).
create table if not exists public.app_settings (
  key text primary key,
  value text not null
);
alter table public.app_settings enable row level security;
drop policy if exists "read public settings" on public.app_settings;
create policy "read public settings" on public.app_settings
  for select to anon, authenticated using (key = 'vapid_public_key');

-- Autorisations d'accès aux tables (nécessaires sur les projets Supabase récents,
-- qui ne donnent plus ces droits automatiquement). La sécurité par utilisateur (RLS) reste active.
grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on public.preferences to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select on public.listings, public.matches, public.source_status, public.app_settings to authenticated;
grant select on public.app_settings to anon;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on function public.purge_old_listings() to service_role;

-- Zones "commune + rayon" choisies dans l'application.
alter table public.preferences add column if not exists zones jsonb not null default '[]';

create table if not exists public.agencies (
  id text primary key,                    -- "osm:node/123" ou "manual:<adresse du site>"
  name text not null,
  website text not null,
  listings_url text,                      -- page "à vendre" trouvée sur le site
  lat double precision,
  lng double precision,
  address text,
  origin text not null default 'osm',     -- 'osm' ou 'manual'
  added_by uuid references auth.users on delete set null,
  last_run_at timestamptz,
  ok boolean,
  message text,
  created_at timestamptz not null default now()
);

alter table public.preferences add column if not exists agencies text[] not null default '{}';
alter table public.listings add column if not exists agency_id text references public.agencies on delete cascade;

alter table public.agencies enable row level security;
drop policy if exists "read agencies" on public.agencies;
create policy "read agencies" on public.agencies for select to authenticated using (true);
drop policy if exists "add own agency" on public.agencies;
create policy "add own agency" on public.agencies for insert to authenticated
  with check (origin = 'manual' and added_by = auth.uid());

grant select, insert on public.agencies to authenticated;
grant all on public.agencies to service_role;
