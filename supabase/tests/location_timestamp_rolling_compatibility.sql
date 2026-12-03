-- Run only against an isolated staging database after applying all prerequisites and
-- 20261203090000_generator_location_edit_timestamp.sql.
-- This test replaces the app state inside an open transaction and always rolls back.
-- It holds the app_state_revision row lock for its duration; do not run on production.
-- Opt in only after confirming the connected database is staging:
-- SET app.allow_rolling_location_test = 'yes';
begin;

do $$
declare
  revision bigint;
  original_revision bigint;
  baseline_timestamp timestamptz;
  manual_timestamp timestamptz;
  latest_timestamp timestamptz;
  persisted_location text;
  persisted_since date;
  stale_revision_rejected boolean := false;
  rollback_preserved_state boolean := false;
begin
  if current_setting('app.allow_rolling_location_test', true) <> 'yes' then
    raise exception 'Set app.allow_rolling_location_test=yes to run this isolated test.';
  end if;

  select revision into original_revision
  from public.app_state_revision
  where id = true;

  if original_revision is null then
    raise exception 'app_state_revision row is missing; apply its prerequisite migration first.';
  end if;

  -- Existing row with a location date and timestamp from before this test.
  select public.replace_app_state(
    '[]'::jsonb,
    '[{"id":"rolling-test-generator","codigo":"ROLLING-TEST","modelo":"test","ubicacion":"Origen","estado":"estable","ubicacion_desde":"2026-12-01","ubicacion_editada_en":"2026-12-02T09:00:00Z"}]'::jsonb,
    '[{"id":"rolling-test-movement","generador_id":"rolling-test-generator","fecha":"2026-12-03","origen":"Origen","destino":"Destino","tipo_transporte":"Local","hora_recogida":"09:00","estado":"pendiente","resultado":"recogido","recogido_en":"2026-12-03T08:00:00Z"}]'::jsonb,
    '[]'::jsonb,
    original_revision
  ) into revision;

  -- Old app manual edit: location/date change without a movement completion.
  select public.replace_app_state(
    '[]'::jsonb,
    '[{"id":"rolling-test-generator","codigo":"ROLLING-TEST","modelo":"test","ubicacion":"Manual legacy","estado":"estable","ubicacion_desde":"2026-12-03","ubicacion_editada_en":"2026-12-02T09:00:00Z"}]'::jsonb,
    '[{"id":"rolling-test-movement","generador_id":"rolling-test-generator","fecha":"2026-12-03","origen":"Origen","destino":"Destino","tipo_transporte":"Local","hora_recogida":"09:00","estado":"pendiente","resultado":"recogido","recogido_en":"2026-12-03T08:00:00Z"}]'::jsonb,
    '[]'::jsonb,
    revision
  ) into revision;

  select ubicacion_editada_en into manual_timestamp
  from public.generadores
  where id = 'rolling-test-generator';
  baseline_timestamp := '2026-12-02T09:00:00Z'::timestamptz;
  if manual_timestamp is null or manual_timestamp <= baseline_timestamp then
    raise exception 'Legacy manual edit did not advance the old timestamp.';
  end if;
  if manual_timestamp <= '2026-12-03T08:00:00Z'::timestamptz then
    raise exception 'Legacy manual edit did not sort after the known same-day movement event.';
  end if;

  -- Old app write omits the field without changing the location: preserve it.
  select public.replace_app_state(
    '[]'::jsonb,
    '[{"id":"rolling-test-generator","codigo":"ROLLING-TEST","modelo":"test","ubicacion":"Manual legacy","estado":"estable","ubicacion_editada_en":"2026-12-02T09:00:00Z"}]'::jsonb,
    '[{"id":"rolling-test-movement","generador_id":"rolling-test-generator","fecha":"2026-12-03","origen":"Origen","destino":"Destino","tipo_transporte":"Local","hora_recogida":"09:00","estado":"pendiente","resultado":"recogido","recogido_en":"2026-12-03T08:00:00Z"}]'::jsonb,
    '[]'::jsonb,
    revision
  ) into revision;

  select ubicacion_editada_en, ubicacion_desde
  into latest_timestamp, persisted_since
  from public.generadores
  where id = 'rolling-test-generator';
  if latest_timestamp is distinct from manual_timestamp or persisted_since <> '2026-12-03'::date then
    raise exception 'Legacy write that omitted location metadata erased or changed it.';
  end if;

  -- Old app completion changes the movement and location together. This is ambiguous
  -- as a manual edit and must preserve, not advance, the previous manual timestamp.
  select public.replace_app_state(
    '[]'::jsonb,
    '[{"id":"rolling-test-generator","codigo":"ROLLING-TEST","modelo":"test","ubicacion":"Destino","estado":"estable","ubicacion_desde":"2026-12-03","ubicacion_editada_en":"2026-12-02T09:00:00Z"}]'::jsonb,
    '[{"id":"rolling-test-movement","generador_id":"rolling-test-generator","fecha":"2026-12-03","origen":"Origen","destino":"Destino","tipo_transporte":"Local","hora_recogida":"09:00","estado":"completado","resultado":"entregado","recogido_en":"2026-12-03T08:00:00Z","completado_en":"2026-12-03T10:00:00Z","entregado_en":"2026-12-03T10:00:00Z"}]'::jsonb,
    '[]'::jsonb,
    revision
  ) into revision;

  select ubicacion_editada_en, ubicacion
  into latest_timestamp, persisted_location
  from public.generadores
  where id = 'rolling-test-generator';
  if latest_timestamp is distinct from manual_timestamp or persisted_location <> 'Destino' then
    raise exception 'Legacy completion failed to persist its location while preserving the manual timestamp.';
  end if;

  -- New app manual edit supplies an explicit timestamp, including a same-day edit.
  select public.replace_app_state(
    '[]'::jsonb,
    '[{"id":"rolling-test-generator","codigo":"ROLLING-TEST","modelo":"test","ubicacion":"Manual new","estado":"estable","ubicacion_desde":"2026-12-03","ubicacion_editada_en":"2030-01-01T00:00:00Z"}]'::jsonb,
    '[{"id":"rolling-test-movement","generador_id":"rolling-test-generator","fecha":"2026-12-03","origen":"Origen","destino":"Destino","tipo_transporte":"Local","hora_recogida":"09:00","estado":"completado","resultado":"entregado","recogido_en":"2026-12-03T08:00:00Z","completado_en":"2026-12-03T10:00:00Z","entregado_en":"2026-12-03T10:00:00Z"}]'::jsonb,
    '[]'::jsonb,
    revision
  ) into revision;

  select ubicacion_editada_en, ubicacion
  into latest_timestamp, persisted_location
  from public.generadores
  where id = 'rolling-test-generator';
  if latest_timestamp <> '2030-01-01T00:00:00Z'::timestamptz or persisted_location <> 'Manual new' then
    raise exception 'New app explicit manual timestamp was not persisted.';
  end if;

  -- A stale snapshot must be rejected before any state is replaced.
  begin
    perform public.replace_app_state(
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      revision - 1
    );
  exception
    when serialization_failure then stale_revision_rejected := true;
  end;
  if not stale_revision_rejected then
    raise exception 'Stale app_state_revision was not rejected.';
  end if;

  -- A failure after the delete statements must roll back the entire RPC call.
  begin
    perform public.replace_app_state(
      '[{"id":"not-a-uuid","email":"invalid","nombre":"invalid","rol":"editor","password_hash":"invalid"}]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      revision
    );
  exception
    when invalid_text_representation then null;
  end;

  select (ubicacion = 'Manual new'
      and ubicacion_editada_en = '2030-01-01T00:00:00Z'::timestamptz)
  into rollback_preserved_state
  from public.generadores
  where id = 'rolling-test-generator';
  if not coalesce(rollback_preserved_state, false) then
    raise exception 'A failed RPC left a partial state change.';
  end if;

  raise notice 'Rolling location timestamp compatibility checks passed; stale snapshots are rejected and failures roll back.';
end;
$$;

rollback;
