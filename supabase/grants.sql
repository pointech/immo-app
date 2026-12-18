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
