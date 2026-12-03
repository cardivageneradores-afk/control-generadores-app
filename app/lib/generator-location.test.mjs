import assert from 'node:assert/strict';
import test from 'node:test';
import { fixedLocation, locationOnDate, normalizeLocation, MAX_LOCATION_LENGTH, timestampAfterKnownEvents } from './generator-location.ts';
import { buildWeeklyMovementEmail } from './weekly-movement-email.ts';

test('normalizeLocation usa Oficina por defecto y limpia espacios', () => {
  for (const value of [undefined, null, '', '   ', 5]) assert.equal(normalizeLocation(value), 'Oficina');
  assert.equal(normalizeLocation('  Taller   Mataró '), 'Taller Mataró');
  assert.equal(normalizeLocation('x'.repeat(200)).length, MAX_LOCATION_LENGTH);
});

test('fixedLocation tolera generadores sin ubicación', () => {
  assert.equal(fixedLocation({ ubicacion: 'Puerto' }), 'Puerto');
  assert.equal(fixedLocation({}), 'Oficina');
  assert.equal(fixedLocation(undefined), 'Oficina');
});

test('timestampAfterKnownEvents asegura orden estricto frente a marcas iguales o futuras', () => {
  const now = new Date('2026-10-28T10:00:00.000Z');
  assert.equal(timestampAfterKnownEvents(now, ['2026-10-28T09:00:00.000Z']), now.toISOString());
  assert.equal(timestampAfterKnownEvents(now, ['2026-10-28T10:00:00.000Z']), '2026-10-28T10:00:00.001Z');
  assert.equal(timestampAfterKnownEvents(now, ['2026-10-28T10:00:00.010Z']), '2026-10-28T10:00:00.011Z');
});

test('el correo muestra la ubicación fija de cada generador y Oficina si falta', () => {
  const generators = [
    { id: 'g1', codigo: 'G1', modelo: 'M', ubicacion: 'Puerto de Barcelona', estado: 'estable' },
    { id: 'g2', codigo: 'G2', modelo: 'M', estado: 'estable' },
  ];
  const email = buildWeeklyMovementEmail([], generators, new Date('2026-10-09T10:00:00Z'), { logoCid: 'x' });
  assert.match(email.html, /Ubicación: Puerto de Barcelona/);
  assert.match(email.html, /Ubicación: Oficina/);
  assert.match(email.text, /Ubicación: Puerto de Barcelona/);
  assert.match(email.text, /Ubicación: Oficina/);
});

test('locationOnDate: en el centro desde la entrega hasta la devolución, no antes ni después', () => {
  const generator = { id: 'g1', ubicacion: 'Oficina' };
  const mov = (id, fecha, origen, destino, extra = {}) => ({ id, generador_id: 'g1', fecha, origen, destino, estado: 'pendiente', ...extra });
  const movements = [
    mov('a', '2026-10-28', 'Oficina', 'Mutua Terrassa'),
    mov('b', '2026-10-30', 'Mutua Terrassa', 'Oficina'),
    { ...mov('x', '2026-10-29', 'Otro', 'Otro'), generador_id: 'g2' },
  ];
  assert.equal(locationOnDate(generator, movements, '2026-10-27'), 'Oficina');
  assert.equal(locationOnDate(generator, movements, '2026-10-29'), 'Mutua Terrassa');
  assert.equal(locationOnDate(generator, movements, '2026-10-31'), 'Oficina');
});

test('locationOnDate: antes del primer movimiento pendiente manda la ubicación actual y sin movimientos la ubicación actual', () => {
  const generator = { id: 'g1', ubicacion: 'Taller' };
  assert.equal(locationOnDate(generator, [], '2026-10-29'), 'Taller');
  const later = [{ id: 'a', generador_id: 'g1', fecha: '2026-11-05', origen: 'Puerto', destino: 'Clínica', estado: 'pendiente' }];
  assert.equal(locationOnDate(generator, later, '2026-10-29'), 'Taller');
  const started = [{ ...later[0], resultado: 'entregado' }];
  assert.equal(locationOnDate(generator, started, '2026-10-29'), 'Puerto');
  assert.equal(locationOnDate(generator, later, '2026-11-06'), 'Clínica');
});

test('locationOnDate: Recogido conserva el origen y un movimiento entregado usa su destino cronológico', () => {
  const generator = { id: 'g1', ubicacion: 'Cima' };
  const recogido = [{ id: 'a', generador_id: 'g1', fecha: '2026-10-28', origen: 'Oficina', destino: 'Mutua', estado: 'pendiente', resultado: 'recogido' }];
  assert.equal(locationOnDate(generator, recogido, '2026-10-29'), 'Oficina');
  const seguido = [...recogido, { id: 'b', generador_id: 'g1', fecha: '2026-11-10', origen: 'Cima', destino: 'X', estado: 'pendiente' }];
  assert.equal(locationOnDate(generator, seguido, '2026-10-29'), 'Oficina');
  const entregado = [{ id: 'a', generador_id: 'g1', fecha: '2026-10-28', origen: 'Oficina', destino: 'Mutua', estado: 'pendiente', resultado: 'entregado' }];
  assert.equal(locationOnDate(generator, entregado, '2026-10-29'), 'Mutua');
});

test('el correo semanal muestra la ubicación según el historial del día', () => {
  const generators = [{ id: 'g1', codigo: 'G1', modelo: '', ubicacion: 'Oficina', estado: 'estable' }];
  const movements = [
    { id: 'a', generador_id: 'g1', fecha: '2026-10-26', origen: 'Oficina', destino: 'Mutua Terrassa', tipo_transporte: 'Local', estado: 'pendiente' },
    { id: 'b', generador_id: 'g1', fecha: '2026-10-30', origen: 'Mutua Terrassa', destino: 'Oficina', tipo_transporte: 'Local', estado: 'pendiente' },
  ];
  const { html } = buildWeeklyMovementEmail(movements, generators, new Date('2026-10-26T12:00:00Z'));
  const cell = (date) => html.split(`data-calendar-cell="g1:${date}"`)[1].split('</td>')[0];
  assert.match(cell('2026-10-29'), /Ubicación: Mutua Terrassa/);
  assert.match(cell('2026-10-31'), /Ubicación: Oficina/);
});
test('locationOnDate: hoy, un movimiento entregado el mismo día ya cuenta y uno pendiente no', () => {
  const generator = { id: 'g1', ubicacion: 'Mutua' };
  const base = { id: 'a', generador_id: 'g1', fecha: '2026-10-22', origen: 'Oficina', destino: 'Mutua', estado: 'pendiente' };
  assert.equal(locationOnDate(generator, [base], '2026-10-22'), 'Mutua');
  assert.equal(locationOnDate({ ...generator, ubicacion: 'Oficina' }, [base], '2026-10-22'), 'Oficina');
  assert.equal(locationOnDate(generator, [{ ...base, resultado: 'entregado' }], '2026-10-22'), 'Mutua');
});

test('locationOnDate respeta la hora entre movimientos completados del mismo día, aunque la ubicación guardada sea anterior', () => {
  const generator = { id: 'g1', ubicacion: 'Hospital Vall d’Hebron' };
  const movements = [
    { id: 'later', generador_id: 'g1', fecha: '2026-10-28', hora_recogida: '14:00', origen: 'Hospital Vall d’Hebron', destino: 'CIMA', estado: 'completado', resultado: 'entregado' },
    { id: 'earlier', generador_id: 'g1', fecha: '2026-10-28', hora_recogida: '09:00', origen: 'Clínica Corachán', destino: 'Hospital Vall d’Hebron', estado: 'completado', resultado: 'entregado' },
  ];
  assert.equal(locationOnDate(generator, movements, '2026-10-28'), 'CIMA');
  assert.equal(locationOnDate(generator, movements, '2026-10-29'), 'CIMA');
});

test('locationOnDate conserva el orden por fecha y trata movimientos sin hora antes de los que sí la tienen', () => {
  const generator = { id: 'g1', ubicacion: 'A' };
  const movements = [
    { id: 'timed', generador_id: 'g1', fecha: '2026-10-28', hora_recogida: '09:00', origen: 'B', destino: 'C', estado: 'completado', resultado: 'entregado' },
    { id: 'untimed', generador_id: 'g1', fecha: '2026-10-28', origen: 'A', destino: 'B', estado: 'completado', resultado: 'entregado' },
  ];
  assert.equal(locationOnDate(generator, movements, '2026-10-28'), 'C');
  assert.equal(locationOnDate(generator, [{ ...movements[0], fecha: '2026-10-29' }, movements[1]], '2026-10-29'), 'C');
});

test('locationOnDate: recogido (en transito) sigue en el origen y entregado deja el destino', () => {
  const generator = { id: 'g1', ubicacion: 'Oficina' };
  const base = { id: 'a', generador_id: 'g1', fecha: '2026-10-28', origen: 'Oficina', destino: 'Mutua', estado: 'pendiente' };
  assert.equal(locationOnDate(generator, [{ ...base, resultado: 'recogido' }], '2026-10-29'), 'Oficina');
  assert.equal(locationOnDate({ ...generator, ubicacion: 'Mutua' }, [{ ...base, estado: 'completado', resultado: 'entregado' }], '2026-10-29'), 'Mutua');
});

test('la etiqueta manual rige desde su fecha, hasta que un movimiento posterior se aplica', () => {
  const g = { id: 'g1', ubicacion: 'CIMA', ubicacion_desde: '2026-11-03' };
  const m = (fecha, origen, destino, extra = {}) => ({ id: fecha, generador_id: 'g1', fecha, origen, destino, estado: 'completado', resultado: 'entregado', ...extra });
  const moves = [m('2026-10-28', 'Oficina', 'Mutua Terrassa')];
  assert.equal(locationOnDate(g, moves, '2026-11-02'), 'Mutua Terrassa');
  assert.equal(locationOnDate(g, moves, '2026-11-03'), 'CIMA');
  assert.equal(locationOnDate(g, moves, '2026-11-10'), 'CIMA');
  const later = [...moves, m('2026-11-06', 'CIMA', 'Puerto', { estado: 'pendiente', resultado: null })];
  assert.equal(locationOnDate(g, later, '2026-11-05'), 'CIMA');
  assert.equal(locationOnDate(g, later, '2026-11-07'), 'Puerto');
});

test('una entrega del mismo día cambia la ubicación proyectada solo si su confirmación es posterior a la edición manual', () => {
  const g = {
    id: 'g1',
    ubicacion: 'Taller',
    ubicacion_desde: '2026-11-03',
    ubicacion_editada_en: '2026-11-03T10:00:00.000Z',
  };
  const movement = {
    id: 'm1',
    generador_id: 'g1',
    fecha: '2026-11-03',
    hora_recogida: '09:00',
    origen: 'Taller',
    destino: 'CIMA',
    estado: 'completado',
    resultado: 'entregado',
  };
  assert.equal(locationOnDate(g, [{ ...movement, entregado_en: '2026-11-03T09:59:59.999Z' }], '2026-11-04'), 'Taller');
  assert.equal(locationOnDate(g, [{ ...movement, entregado_en: '2026-11-03T10:00:00.001Z' }], '2026-11-04'), 'CIMA');
  assert.equal(locationOnDate(g, [{ ...movement, entregado_en: '2026-11-03T10:00:00.001Z' }], '2026-11-03'), 'CIMA');
});

test('el calendario semanal muestra CIMA después de dos movimientos completados el mismo día', () => {
  const generators = [{ id: 'g1', codigo: 'G1', modelo: '', ubicacion: 'Hospital Vall d’Hebron', estado: 'estable' }];
  const movements = [
    { id: 'later', generador_id: 'g1', fecha: '2026-10-28', hora_recogida: '14:00', origen: 'Hospital Vall d’Hebron', destino: 'CIMA', tipo_transporte: 'Local', estado: 'completado', resultado: 'entregado' },
    { id: 'earlier', generador_id: 'g1', fecha: '2026-10-28', hora_recogida: '09:00', origen: 'Clínica Corachán', destino: 'Hospital Vall d’Hebron', tipo_transporte: 'Local', estado: 'completado', resultado: 'entregado' },
  ];
  const { html, text } = buildWeeklyMovementEmail(movements, generators, new Date('2026-10-28T12:00:00Z'));
  const cell = html.split('data-calendar-cell="g1:2026-10-29"')[1].split('</td>')[0];
  assert.match(cell, /Ubicación: CIMA/);
  assert.match(text, /Ubicación: CIMA/);
});
