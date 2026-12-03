-- Also apply this after the timestamp migration in databases where its previous
-- version was already executed. CREATE OR REPLACE preserves existing grants.
begin;

revoke all on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) to service_role;

commit;
