-- Isolated staging only. Never run on production.
-- SET app.allow_internal_rpc_permissions_test = 'yes';
begin;

do $$
begin
  if current_setting('app.allow_internal_rpc_permissions_test', true) is distinct from 'yes' then
    raise exception 'Set app.allow_internal_rpc_permissions_test=yes to run this isolated test.';
  end if;
end;
$$;

grant execute on function public.read_app_state() to anon, authenticated;
grant execute on function public.bootstrap_first_editor(text, text, text) to anon, authenticated;
grant execute on function public.consume_login_attempt(text, text) to anon, authenticated;
grant execute on function public.clear_login_attempts(text, text) to anon, authenticated;
grant execute on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb) to anon, authenticated;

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

do $$
declare
  v_function regprocedure;
begin
  foreach v_function in array array[
    'public.read_app_state()'::regprocedure,
    'public.bootstrap_first_editor(text,text,text)'::regprocedure,
    'public.consume_login_attempt(text,text)'::regprocedure,
    'public.clear_login_attempts(text,text)'::regprocedure,
    'public.replace_app_state(jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ] loop
    if has_function_privilege('anon', v_function, 'execute')
      or has_function_privilege('authenticated', v_function, 'execute')
      or not has_function_privilege('service_role', v_function, 'execute') then
      raise exception 'Unexpected execute privileges for %', v_function;
    end if;
  end loop;
end;
$$;

set local role anon;
do $$
begin
  begin
    perform public.read_app_state();
    raise exception 'Anonymous state read was allowed';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
reset role;

set local role authenticated;
do $$
begin
  begin
    perform public.read_app_state();
    raise exception 'Authenticated state read was allowed';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
reset role;

set local role service_role;
do $$
declare
  v_ip_hash text := repeat('a', 64);
  v_identity_hash text := repeat('b', 64);
begin
  if public.read_app_state() is null then
    raise exception 'Service role could not read application state';
  end if;

  perform public.clear_login_attempts(v_ip_hash, v_identity_hash);
  for attempt in 1..5 loop
    if public.consume_login_attempt(v_ip_hash, v_identity_hash) then
      raise exception 'Login rate limit blocked too early';
    end if;
  end loop;
  if not public.consume_login_attempt(v_ip_hash, v_identity_hash) then
    raise exception 'Login rate limit did not block the sixth attempt';
  end if;
  perform public.clear_login_attempts(v_ip_hash, v_identity_hash);
  if public.consume_login_attempt(v_ip_hash, v_identity_hash) then
    raise exception 'Login rate limit did not reset';
  end if;

  begin
    perform public.replace_app_state('[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb);
    raise exception 'Legacy state replacement did not reject the request';
  exception when sqlstate '55000' then
    if sqlerrm <> 'app_state_revision_required' then
      raise;
    end if;
  end;
end;
$$;
reset role;

rollback;
