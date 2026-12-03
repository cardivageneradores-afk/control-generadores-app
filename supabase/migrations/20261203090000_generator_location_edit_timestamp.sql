-- Guarda el instante de edición manual para poder ordenarlo frente a confirmaciones del mismo día.
-- Requiere 20261103120000. La fecha/hora de corte para datos históricos es conservadora: no atribuye
-- una hora pasada a la edición; evita que movimientos anteriores al despliegue la sobrescriban.
-- Mantiene compatibilidad con instancias antiguas durante un despliegue progresivo e invalida
-- snapshots anteriores al cambio de esquema.

begin;

do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'generadores'
      and column_name = 'ubicacion_editada_en'
  ) then
      alter table public.generadores add column ubicacion_editada_en timestamptz;

      update public.app_state_revision
      set revision = revision + 1
      where id = true;
  end if;
end;
$$;

update public.generadores
set ubicacion_editada_en = transaction_timestamp()
where ubicacion_desde is not null
  and ubicacion_editada_en is null;

create or replace function public.replace_app_state(
  p_usuarios jsonb,
  p_generadores jsonb,
  p_movimientos jsonb,
  p_destinatarios jsonb,
  p_expected_revision bigint
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  current_revision bigint;
  legacy_manual_location_ids text[];
  generators_with_location_timestamps jsonb;
begin
  select revision
  into current_revision
  from public.app_state_revision
  where id = true
  for update;

  if p_expected_revision is null or p_expected_revision <> current_revision then
    raise exception 'app_state_revision_conflict' using errcode = '40001';
  end if;

  -- Versiones antiguas pueden omitir o reenviar una marca obsoleta. Inferir una edición
  -- manual solo cuando cambian ubicación/fecha y no cambia ningún movimiento del generador.
  -- Si la señal es ambigua, preservar el timestamp existente en vez de inventar un orden.
  select coalesce(array_agg(existing.id), array[]::text[])
  into legacy_manual_location_ids
  from public.generadores as existing
  join jsonb_array_elements(coalesce(p_generadores, '[]'::jsonb)) as incoming(value)
    on incoming.value ->> 'id' = existing.id
  where (
      existing.ubicacion is distinct from (incoming.value ->> 'ubicacion')
      or (
        incoming.value ? 'ubicacion_desde'
        and existing.ubicacion_desde is distinct from (incoming.value ->> 'ubicacion_desde')::date
      )
    )
    and not exists (
      select 1
      from public.movimientos as old_movement
      full join jsonb_to_recordset(coalesce(p_movimientos, '[]'::jsonb)) as new_movement(
        id text,
        generador_id text,
        estado text,
        resultado text,
        recogido_en timestamptz,
        entregado_en timestamptz,
        completado_en timestamptz
      ) on new_movement.id = old_movement.id
      where coalesce(old_movement.generador_id, new_movement.generador_id) = existing.id
        and (
          old_movement.id is null
          or new_movement.id is null
          or old_movement.generador_id is distinct from new_movement.generador_id
          or old_movement.estado is distinct from new_movement.estado
          or old_movement.resultado is distinct from new_movement.resultado
          or old_movement.recogido_en is distinct from new_movement.recogido_en
          or old_movement.entregado_en is distinct from new_movement.entregado_en
          or old_movement.completado_en is distinct from new_movement.completado_en
        )
    );

  -- El RPC antiguo puede omitir o reenviar una marca obsoleta: preservarla en escrituras
  -- normales, pero avanzar de forma estricta y posterior a eventos conocidos en edición manual.
  select coalesce(
    jsonb_agg(
      case
        when timestamp_value.ubicacion_editada_en is null
          then generator.value - 'ubicacion_editada_en'
        else jsonb_set(
          generator.value,
          '{ubicacion_editada_en}',
          to_jsonb(timestamp_value.ubicacion_editada_en),
          true
        )
      end
    ),
    '[]'::jsonb
  )
  into generators_with_location_timestamps
  from jsonb_array_elements(coalesce(p_generadores, '[]'::jsonb)) as generator(value)
  left join public.generadores as existing
    on existing.id = generator.value ->> 'id'
  cross join lateral (
    select case
      when generator.value ->> 'id' = any(legacy_manual_location_ids)
        then greatest(
          transaction_timestamp(),
          coalesce((generator.value ->> 'ubicacion_editada_en')::timestamptz, '-infinity'::timestamptz),
          coalesce(existing.ubicacion_editada_en + interval '1 microsecond', '-infinity'::timestamptz),
          coalesce(
            (
              select max(event_times.event_at) + interval '1 microsecond'
              from public.movimientos as known_movement
              cross join lateral (
                values
                  (known_movement.recogido_en),
                  (known_movement.entregado_en),
                  (known_movement.completado_en)
              ) as event_times(event_at)
              where known_movement.generador_id = existing.id
            ),
            '-infinity'::timestamptz
          )
        )
      else greatest(
        (generator.value ->> 'ubicacion_editada_en')::timestamptz,
        existing.ubicacion_editada_en
      )
    end as ubicacion_editada_en
  ) as timestamp_value;

  -- Preserve the prior location-effective date when an older client omits the column.
  select coalesce(
    jsonb_agg(
      case
        when coalesce((generator.value ->> 'ubicacion_desde')::date, existing.ubicacion_desde) is null
          then generator.value
        else jsonb_set(
          generator.value,
          '{ubicacion_desde}',
          to_jsonb(coalesce(
            (generator.value ->> 'ubicacion_desde')::date,
            existing.ubicacion_desde
          )),
          true
        )
      end
    ),
    '[]'::jsonb
  )
  into generators_with_location_timestamps
  from jsonb_array_elements(generators_with_location_timestamps) as generator(value)
  left join public.generadores as existing
    on existing.id = generator.value ->> 'id';

  delete from public.movimientos where true;
  delete from public.generadores where true;
  delete from public.usuarios where true;
  delete from public.destinatarios where true;

  insert into public.usuarios (id, email, nombre, rol, password_hash)
  select id, email, nombre, rol, password_hash
  from jsonb_to_recordset(coalesce(p_usuarios, '[]'::jsonb)) as user_rows(
    id uuid,
    email text,
    nombre text,
    rol text,
    password_hash text
  );

  insert into public.generadores (
    id,
    codigo,
    modelo,
    ubicacion,
    estado,
    ubicacion_desde,
    ubicacion_editada_en
  )
  select
    id,
    codigo,
    modelo,
    ubicacion,
    estado,
    ubicacion_desde,
    ubicacion_editada_en
  from jsonb_to_recordset(generators_with_location_timestamps) as generator_rows(
    id text,
    codigo text,
    modelo text,
    ubicacion text,
    estado text,
    ubicacion_desde date,
    ubicacion_editada_en timestamptz
  );

  insert into public.movimientos (
    id,
    generador_id,
    fecha,
    origen,
    destino,
    tipo_transporte,
    notas,
    hora_recogida,
    hora_entrega,
    estado,
    usuario,
    creado_en,
    completado_en,
    editado_en,
    resultado,
    completado_por,
    entregado_en,
    entregado_por,
    nota_entrega,
    nota_recogida,
    recogido_en,
    recogido_por
  )
  select
    id,
    generador_id,
    fecha,
    origen,
    destino,
    tipo_transporte,
    notas,
    hora_recogida,
    hora_entrega,
    estado,
    usuario,
    coalesce(creado_en, now()),
    completado_en,
    editado_en,
    resultado,
    completado_por,
    entregado_en,
    entregado_por,
    nota_entrega,
    nota_recogida,
    recogido_en,
    recogido_por
  from jsonb_to_recordset(coalesce(p_movimientos, '[]'::jsonb)) as movement_rows(
    id text,
    generador_id text,
    fecha date,
    origen text,
    destino text,
    tipo_transporte text,
    notas text,
    hora_recogida time,
    hora_entrega time,
    estado text,
    usuario text,
    creado_en timestamptz,
    completado_en timestamptz,
    editado_en timestamptz,
    resultado text,
    completado_por text,
    entregado_en timestamptz,
    entregado_por text,
    nota_entrega text,
    nota_recogida text,
    recogido_en timestamptz,
    recogido_por text
  );

  insert into public.destinatarios (email)
  select email
  from jsonb_array_elements_text(coalesce(p_destinatarios, '[]'::jsonb)) as recipient_rows(email);

  update public.app_state_revision
  set revision = revision + 1
  where id = true
  returning revision into current_revision;

  return current_revision;
end;
$$;

revoke all on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.replace_app_state(jsonb, jsonb, jsonb, jsonb, bigint) to service_role;

commit;
