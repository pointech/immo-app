-- Test d'accès : enregistre vos critères "comme l'application", avec votre compte.
-- À coller dans Supabase > SQL Editor > Run. Ne modifie que votre propre ligne de critères.
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users order by created_at limit 1), 'role', 'authenticated')::text, false);
set role authenticated;
insert into public.preferences (user_id) values (auth.uid())
  on conflict (user_id) do update set updated_at = now();
select 'OK : la base accepte l''enregistrement pour ' || auth.uid()::text as resultat,
       (select count(*) from public.preferences) as lignes_visibles;
reset role;
