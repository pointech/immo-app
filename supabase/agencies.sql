-- Agences immobilières surveillées (trouvées sur OpenStreetMap ou ajoutées à la main).
-- À coller dans Supabase > SQL Editor > New query > Run.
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
