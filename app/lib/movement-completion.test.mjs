import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyCompletionLocation, completeMovementWithAction, isDelivered, isPickedUp, movementStatusLabel, parseCompletionAction, sanitizeCompletionNote, MAX_COMPLETION_NOTE_LENGTH } from './movement-completion.ts';

const now = new Date('2026-10-16T09:30:00Z');
const pending = (overrides = {}) => ({ id: 'm1', generador_id: 'g1', origen: 'Oficina', destino: 'Obra Norte', estado: 'pendiente', ...overrides });

test('parseCompletionAction solo acepta entregado o recogido', () => {
  assert.equal(parseCompletionAction('entregado'), 'entregado');
  assert.equal(parseCompletionAction(' Recogido '), 'recogido');
  for (const value of ['completado', '', null, undefined, 1, {}]) assert.equal(parseCompletionAction(value), null);
});

test('recogido es el primer paso: mantiene el movimiento activo y guarda quien/cuando', () => {
  const other = pending({ id: 'm2' });
  const result = completeMovementWithAction([pending(), other], 'm1', 'recogido', 'Transportista', now);
  assert.equal(result.ok, true);
  assert.equal(result.movimiento.estado, 'pendiente');
  assert.equal(result.movimiento.resultado, 'recogido');
  assert.equal(result.movimiento.recogido_por, 'Transportista');
  assert.equal(result.movimiento.recogido_en, now.toISOString());
  assert.equal(result.movimiento.completado_en ?? null, null);
  assert.equal(isPickedUp(result.movimiento), true);
  assert.equal(movementStatusLabel(result.movimiento), 'recogido');
  assert.equal(result.movimientos[1], other);
  assert.deepEqual(completeMovementWithAction(result.movimientos, 'm1', 'recogido', 'x', now), { ok: false, error: 'already_picked_up' });
});

test('entregado exige recogido antes y cierra el movimiento', () => {
  assert.deepEqual(completeMovementWithAction([pending()], 'm1', 'entregado', 'x', now), { ok: false, error: 'not_picked_up' });
  const picked = completeMovementWithAction([pending()], 'm1', 'recogido', 'Ana', now).movimientos;
  const later = new Date('2026-10-17T10:00:00Z');
  const result = completeMovementWithAction(picked, 'm1', 'entregado', 'Luis', later);
  assert.equal(result.ok, true);
  assert.equal(result.movimiento.estado, 'completado');
  assert.equal(result.movimiento.resultado, 'entregado');
  assert.equal(result.movimiento.recogido_por, 'Ana');
  assert.equal(result.movimiento.completado_por, 'Luis');
  assert.equal(result.movimiento.entregado_por, 'Luis');
  assert.equal(result.movimiento.completado_en, later.toISOString());
  assert.equal(movementStatusLabel(result.movimiento), 'completado');
});

test('compatibilidad: un movimiento antiguo pendiente+entregado se cierra con Entregado y no admite Recogido', () => {
  const legacy = pending({ resultado: 'entregado', entregado_por: 'Ana' });
  assert.equal(isDelivered(legacy), true);
  assert.deepEqual(completeMovementWithAction([legacy], 'm1', 'recogido', 'x', now), { ok: false, error: 'already_delivered' });
  const result = completeMovementWithAction([legacy], 'm1', 'entregado', 'Luis', now);
  assert.equal(result.movimiento.estado, 'completado');
});

test('la migracion anade columnas y no toca app_state_revision', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261019150000_movement_delivered_step.sql', import.meta.url), 'utf8');
  assert.match(sql, /entregado_en/);
  assert.match(sql, /entregado_por/);
  assert.match(sql, /replace_app_state/);
  assert.doesNotMatch(sql, /alter table[^;]*app_state_revision/i);
});

test('la migración de timestamp manual mantiene el RPC legacy y marca conservadoramente ubicaciones heredadas', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261203090000_generator_location_edit_timestamp.sql', import.meta.url), 'utf8');
  assert.match(sql, /add column ubicacion_editada_en timestamptz/i);
  assert.match(sql, /where ubicacion_desde is not null\s+and ubicacion_editada_en is null/i);
  assert.match(sql, /begin;\s+do \$\$/i);
  assert.match(sql, /commit;\s*$/i);
  assert.match(sql, /insert into public\.generadores[\s\S]*ubicacion_editada_en[\s\S]*generator_rows\([\s\S]*ubicacion_editada_en timestamptz/i);
  assert.match(sql, /replace_app_state\(\s*p_usuarios jsonb,[\s\S]*p_expected_revision bigint/);
  assert.match(sql, /revoke all on function public\.replace_app_state\(jsonb, jsonb, jsonb, jsonb, bigint\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.replace_app_state\(jsonb, jsonb, jsonb, jsonb, bigint\) to service_role;/i);
  assert.match(sql, /update public\.app_state_revision\s+set revision = revision \+ 1/i);
  assert.match(sql, /alter table public\.generadores add column ubicacion_editada_en timestamptz/i);
  assert.match(sql, /existing\.ubicacion_editada_en/i);
  assert.match(sql, /generator\.value ->> 'id' = any\(legacy_manual_location_ids\)/i);
  assert.match(sql, /old_movement\.recogido_en is distinct from new_movement\.recogido_en/i);
  assert.match(sql, /old_movement\.entregado_en is distinct from new_movement\.entregado_en/i);
  assert.match(sql, /old_movement\.completado_en is distinct from new_movement\.completado_en/i);

  const integrationSql = readFileSync(new URL('../../supabase/tests/location_timestamp_rolling_compatibility.sql', import.meta.url), 'utf8');
  assert.match(integrationSql, /app\.allow_rolling_location_test/);
  assert.match(integrationSql, /Legacy manual edit did not advance the old timestamp/);
  assert.match(integrationSql, /Legacy completion failed to persist its location while preserving the manual timestamp/);
  assert.match(integrationSql, /New app explicit manual timestamp was not persisted/);
  assert.match(integrationSql, /"ubicacion":"Manual legacy","estado":"estable","ubicacion_desde":"2026-12-03"\}/);
  assert.match(integrationSql, /"ubicacion":"Destino","estado":"estable"\}/);
  assert.match(integrationSql, /Stale app_state_revision was not rejected/);
  assert.match(integrationSql, /A failed RPC left a partial state change/);
  assert.match(integrationSql, /rollback;\s*$/i);
});

test('la migración de permisos y su prueba reproducen grants directos preexistentes', () => {
  const migration = readFileSync(new URL('../../supabase/migrations/20261203130000_restrict_replace_app_state_execute.sql', import.meta.url), 'utf8');
  const integrationSql = readFileSync(new URL('../../supabase/tests/replace_app_state_execute_permissions.sql', import.meta.url), 'utf8');
  const revoke = /revoke all on function public\.replace_app_state\(jsonb, jsonb, jsonb, jsonb, bigint\) from public, anon, authenticated;/i;
  const grant = /grant execute on function public\.replace_app_state\(jsonb, jsonb, jsonb, jsonb, bigint\) to service_role;/i;
  assert.match(migration, revoke);
  assert.match(migration, grant);
  assert.match(integrationSql, /app\.allow_rpc_permissions_test/);
  assert.match(integrationSql, /grant execute on function public\.replace_app_state\(jsonb, jsonb, jsonb, jsonb, bigint\) to anon, authenticated;/i);
  assert.match(integrationSql, /execute pg_get_functiondef\(v_function\)/i);
  assert.match(integrationSql, revoke);
  assert.match(integrationSql, grant);
  assert.match(integrationSql, /has_function_privilege\('anon', v_function, 'execute'\)/);
  assert.match(integrationSql, /has_function_privilege\('authenticated', v_function, 'execute'\)/);
  assert.match(integrationSql, /has_function_privilege\('service_role', v_function, 'execute'\)/);
  assert.match(integrationSql, /rollback;\s*$/i);
});

test('la migración restringe los RPC internos y la prueba ejecuta las mismas concesiones', () => {
  const migration = readFileSync(new URL('../../supabase/migrations/20261203140000_restrict_internal_rpc_execute.sql', import.meta.url), 'utf8');
  const integrationSql = readFileSync(new URL('../../supabase/tests/internal_rpc_execute_permissions.sql', import.meta.url), 'utf8');
  const functions = [
    'read_app_state()',
    'bootstrap_first_editor(text, text, text)',
    'consume_login_attempt(text, text)',
    'clear_login_attempts(text, text)',
    'replace_app_state(jsonb, jsonb, jsonb, jsonb)',
  ];
  for (const signature of functions) {
    for (const statement of [
      `revoke all on function public.${signature} from public, anon, authenticated;`,
      `grant execute on function public.${signature} to service_role;`,
    ]) {
      assert.ok(migration.includes(statement), statement);
      assert.ok(integrationSql.includes(statement), statement);
    }
    assert.ok(integrationSql.includes(`grant execute on function public.${signature} to anon, authenticated;`));
  }
  assert.match(integrationSql, /app\.allow_internal_rpc_permissions_test/);
  assert.match(integrationSql, /set local role anon;[\s\S]*perform public\.read_app_state\(\)/i);
  assert.match(integrationSql, /set local role service_role;[\s\S]*public\.read_app_state\(\)/i);
  assert.match(integrationSql, /rollback;\s*$/i);
});

test('movimiento inexistente o ya completado se rechaza', () => {
  assert.deepEqual(completeMovementWithAction([pending()], 'zz', 'recogido', 'x', now), { ok: false, error: 'not_found' });
  const done = pending({ estado: 'completado', resultado: 'entregado' });
  assert.deepEqual(completeMovementWithAction([done], 'm1', 'entregado', 'x', now), { ok: false, error: 'already_completed' });
});

test('la ubicación física se deriva del último movimiento confirmado por fecha y hora', () => {
  const generators = [{ id: 'g1', ubicacion: 'CIMA' }, { id: 'g2', ubicacion: 'Oficina' }];
  const base = { generador_id: 'g1', fecha: '2026-10-28', origen: 'HM Sant Jordi', destino: 'Clínica Corachan', estado: 'pendiente' };
  assert.deepEqual(applyCompletionLocation(generators, [{ ...base, resultado: 'entregado' }], 'g1', 'm1'), [{ id: 'g1', ubicacion: 'Clínica Corachan' }, generators[1]]);
  assert.equal(applyCompletionLocation(generators, [{ ...base, resultado: 'recogido' }], 'g1', 'm1')[0].ubicacion, 'HM Sant Jordi');
  assert.deepEqual(applyCompletionLocation(generators, [{ ...base, resultado: null }], 'g1', 'm1'), generators);
  assert.deepEqual(applyCompletionLocation(generators, [{ ...base, destino: '  ', resultado: 'entregado' }], 'g1', 'm1'), generators);
});

test('confirmar un movimiento solo puede actualizar el generador asociado', () => {
  const generators = [
    { id: 'g1', ubicacion: 'Oficina' },
    { id: 'g2', ubicacion: 'Ubicación manual ajena', ubicacion_desde: '2026-10-28' },
  ];
  const movements = [
    { id: 'm1', generador_id: 'g1', fecha: '2026-10-28', origen: 'Oficina', destino: 'CIMA', estado: 'completado', resultado: 'entregado' },
    { id: 'm2', generador_id: 'g2', fecha: '2026-10-28', origen: 'Taller', destino: 'Puerto', estado: 'completado', resultado: 'entregado' },
  ];
  const updated = applyCompletionLocation(generators, movements, 'g1', 'm1');
  assert.equal(updated[0].ubicacion, 'CIMA');
  assert.equal(updated[1], generators[1]);
});

test('confirmar fuera de orden no revierte la ubicación a un movimiento anterior del mismo día', () => {
  const generators = [{ id: 'g1', ubicacion: 'Oficina' }];
  const first = pending({ id: 'm1', fecha: '2026-10-28', hora_recogida: '09:00', origen: 'Clínica Corachán', destino: 'Hospital Vall d’Hebron' });
  const second = pending({ id: 'm2', fecha: '2026-10-28', hora_recogida: '14:00', origen: 'Hospital Vall d’Hebron', destino: 'CIMA' });
  const confirm = (movements, id) => {
    const pickedUp = completeMovementWithAction(movements, id, 'recogido', 'Ana', now).movimientos;
    return completeMovementWithAction(pickedUp, id, 'entregado', 'Ana', now).movimientos;
  };

  const secondFirst = confirm([first, second], 'm2');
  assert.equal(applyCompletionLocation(generators, secondFirst, 'g1', 'm2')[0].ubicacion, 'CIMA');
  const both = confirm(secondFirst, 'm1');
  assert.equal(applyCompletionLocation(generators, both, 'g1', 'm1')[0].ubicacion, 'CIMA');

  const firstFirst = confirm([first, second], 'm1');
  assert.equal(applyCompletionLocation(generators, firstFirst, 'g1', 'm1')[0].ubicacion, 'Hospital Vall d’Hebron');
  assert.equal(applyCompletionLocation(generators, confirm(firstFirst, 'm2'), 'g1', 'm2')[0].ubicacion, 'CIMA');
});

test('la ubicación física ignora movimientos pendientes y respeta ubicaciones fijadas manualmente', () => {
  const movement = { id: 'm1', generador_id: 'g1', fecha: '2026-10-28', origen: 'Oficina', destino: 'Vall d’Hebron', estado: 'completado', resultado: 'entregado' };
  const future = { ...movement, id: 'm2', fecha: '2026-11-02', origen: 'Vall d’Hebron', destino: 'CIMA', estado: 'pendiente', resultado: null };
  assert.equal(applyCompletionLocation([{ id: 'g1', ubicacion: 'Oficina' }], [movement, future], 'g1', 'm1')[0].ubicacion, 'Vall d’Hebron');
  const manuallySet = { id: 'g1', ubicacion: 'Taller', ubicacion_desde: '2026-10-28' };
  assert.equal(applyCompletionLocation([manuallySet], [movement], 'g1', 'legacy')[0], manuallySet);
  const laterMovement = { ...movement, id: 'm3', fecha: '2026-10-29', origen: 'Taller', destino: 'CIMA' };
  assert.equal(applyCompletionLocation([manuallySet], [movement, laterMovement], 'g1', 'm3')[0].ubicacion, 'CIMA');
});

test('un movimiento nuevo del mismo día supera una edición manual heredada sin timestamp', () => {
  const manual = { id: 'g1', ubicacion: 'Taller', ubicacion_desde: '2026-10-28' };
  const movement = {
    id: 'm1',
    generador_id: 'g1',
    fecha: '2026-10-28',
    origen: 'Oficina',
    destino: 'CIMA',
    estado: 'completado',
    resultado: 'entregado',
    entregado_en: '2026-10-28T15:00:00.000Z',
  };
  assert.equal(applyCompletionLocation([manual], [movement], 'g1', 'm1')[0].ubicacion, 'CIMA');
  assert.equal(applyCompletionLocation([manual], [movement], 'g1', 'old-id')[0], manual);
});

test('una entrega del mismo día prevalece sobre la edición manual si su timestamp es posterior', () => {
  const manual = {
    id: 'g1',
    ubicacion: 'Taller',
    ubicacion_desde: '2026-10-28',
    ubicacion_editada_en: '2026-10-28T10:00:00.000Z',
  };
  const movement = {
    id: 'm1',
    generador_id: 'g1',
    fecha: '2026-10-28',
    origen: 'Taller',
    destino: 'CIMA',
    estado: 'completado',
    resultado: 'entregado',
    entregado_en: '2026-10-28T10:00:00.001Z',
  };
  assert.equal(applyCompletionLocation([manual], [movement], 'g1', 'm1')[0].ubicacion, 'CIMA');
  assert.equal(
    applyCompletionLocation([manual], [{ ...movement, entregado_en: '2026-10-28T09:59:59.999Z' }], 'g1', 'm1')[0],
    manual,
  );
});
const read = (path) => readFileSync(new URL(`../api/${path}`, import.meta.url), 'utf8');

test('permisos: completar abre a lector pero exige sesión; el resto exige editor', () => {
  const complete = read('movimientos/[id]/completar/route.ts');
  const generator = read('generadores/[id]/route.ts');
  assert.match(complete, /getPublicUserFromRequest/);
  assert.match(complete, /timestampAfterKnownEvents/);
  assert.match(generator, /ubicacion_editada_en/);
  assert.match(generator, /movementLocationTimestamp/);
  assert.doesNotMatch(complete, /getEditorFromRequest/);
  assert.match(complete, /status: 401/);
  assert.match(complete, /status: 409/);
  for (const path of [
    'movimientos/route.ts',
    'movimientos/[id]/route.ts',
    'movimientos/[id]/editar/route.ts',
    'generadores/route.ts',
    'generadores/[id]/route.ts',
    'destinatarios/route.ts',
    'destinatarios/[email]/route.ts',
    'usuarios/route.ts',
    'usuarios/[email]/route.ts',
    'enviar-resumen/route.ts',
  ]) {
    assert.match(read(path), /getEditorFromRequest/, `${path} debe exigir editor`);
  }
});

test('sanitizeCompletionNote limpia, recorta a 500 y devuelve null si esta vacia', () => {
  assert.equal(sanitizeCompletionNote('  Puerta  cerrada\u0000  '), 'Puerta cerrada');
  assert.equal(sanitizeCompletionNote('   '), null);
  assert.equal(sanitizeCompletionNote(42), null);
  assert.equal(sanitizeCompletionNote('a'.repeat(900)).length, MAX_COMPLETION_NOTE_LENGTH);
  assert.equal(sanitizeCompletionNote('<script>x</script>'), '<script>x</script>');
});

test('cada paso guarda su propia nota y entregado conserva la de recogida', () => {
  const picked = completeMovementWithAction([pending()], 'm1', 'recogido', 'Ana', now, 'Sin llave').movimientos;
  assert.equal(picked[0].nota_recogida, 'Sin llave');
  assert.equal(picked[0].nota_entrega ?? null, null);
  const done = completeMovementWithAction(picked, 'm1', 'entregado', 'Luis', now, 'Golpe en carcasa');
  assert.equal(done.movimiento.nota_recogida, 'Sin llave');
  assert.equal(done.movimiento.nota_entrega, 'Golpe en carcasa');
  assert.equal(completeMovementWithAction(picked, 'm1', 'entregado', 'L', now).movimiento.nota_entrega, null);
  assert.deepEqual(completeMovementWithAction(picked, 'm1', 'recogido', 'x', now, 'otra'), { ok: false, error: 'already_picked_up' });
});

test('la migracion del paso de recogida anade columnas y no toca app_state_revision', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261030120000_movement_pickup_step.sql', import.meta.url), 'utf8');
  assert.match(sql, /recogido_en/);
  assert.match(sql, /recogido_por/);
  assert.match(sql, /replace_app_state\(\s*p_usuarios jsonb,[\s\S]*p_expected_revision bigint/);
  assert.doesNotMatch(sql, /alter table[^;]*app_state_revision/i);
});

test('la ruta sanea la nota, la pasa al push y la migracion añade las columnas', () => {
  const route = read('movimientos/[id]/completar/route.ts');
  assert.match(route, /sanitizeCompletionNote\(body\?\.nota\)/);
  assert.match(route, /note,\s*\n\s*\}\)/);
  const sql = readFileSync(new URL('../../supabase/migrations/20261019170000_movement_completion_notes.sql', import.meta.url), 'utf8');
  assert.match(sql, /nota_entrega/);
  assert.match(sql, /nota_recogida/);
  assert.doesNotMatch(sql, /alter table[^;]*app_state_revision/i);
});