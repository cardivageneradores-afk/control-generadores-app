-- These RPCs are called by the server with service_role, not by browser roles.
-- Revoke direct grants as well as PUBLIC, including on already-created functions.
begin;

revoke all on function public.read_app_state() from public, anon, authenticated;
revoke all on function public.bootstrap_first_editor(text, text, text) from public, anon, authenticated;
revoke all on function public.consume_login_attempt(text, text) from public, anon, authenticated;
revoke all on function public.clear_login_attempts(text, text) from public, anon, authenticated;
revoke all on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;

grant execute on function public.read_app_state() to service_role;
grant execute on function public.bootstrap_first_editor(text, text, text) to service_role;
grant execute on function public.consume_login_attempt(text, text) to service_role;
grant execute on function public.clear_login_attempts(text, text) to service_role;
grant execute on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb) to service_role;

commit;
