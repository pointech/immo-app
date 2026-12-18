-- Réparation des droits d'accès (à coller dans Supabase > SQL Editor > Run).
-- Toutes les tables gardent leur sécurité par utilisateur (RLS) : ces droits ne
-- permettent que ce que les règles RLS autorisent.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select on public.app_settings to anon;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;

-- Vérification : la liste doit montrer "authenticated" avec SELECT, INSERT, UPDATE, DELETE.
select grantee, string_agg(privilege_type, ', ' order by privilege_type) as droits
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'preferences'
group by grantee order by grantee;
