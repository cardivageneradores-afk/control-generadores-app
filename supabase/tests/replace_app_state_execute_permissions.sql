-- Isolated staging only, after the timestamp migration. Never run on production.
-- Opt in after confirming the connected database:
-- SET app.allow_rpc_permissions_test = 'yes';
begin;

do $$
begin
  if current_setting('app.allow_rpc_permissions_test', true) is distinct from 'yes' then
    raise exception 'Set app.allow_rpc_permissions_test=yes to run this isolated test.';
  end if;
end;
$$;

-- Reproduce direct grants that REVOKE FROM PUBLIC alone does not remove.
grant execute on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) to anon, authenticated;

do $$
declare
  v_function regprocedure := 'public.replace_app_state(jsonb,jsonb,jsonb,jsonb,bigint)'::regprocedure;
begin
  execute pg_get_functiondef(v_function);
  if not has_function_privilege('anon', v_function, 'execute')
    or not has_function_privilege('authenticated', v_function, 'execute') then
    raise exception 'Existing direct grants did not survive CREATE OR REPLACE.';
  end if;
end;
$$;

revoke all on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) to service_role;

do $$
declare
  v_function regprocedure := 'public.replace_app_state(jsonb,jsonb,jsonb,jsonb,bigint)'::regprocedure;
begin
  if has_function_privilege('anon', v_function, 'execute')
    or has_function_privilege('authenticated', v_function, 'execute')
    or not has_function_privilege('service_role', v_function, 'execute') then
    raise exception 'RPC execute permissions are not restricted to the service role.';
  end if;
  raise notice 'RPC execute permission checks passed; rolling back all changes.';
end;
$$;

rollback;
