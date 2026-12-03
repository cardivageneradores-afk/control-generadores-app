export const DEFAULT_FIXED_LOCATION = 'Oficina';
export const MAX_LOCATION_LENGTH = 60;

// Ubicación actual del generador (campo ubicacion): texto libre, espacios colapsados; vacío o ausente = Oficina.
export function normalizeLocation(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_FIXED_LOCATION;
  const clean = value.replace(/\s+/g, ' ').trim().slice(0, MAX_LOCATION_LENGTH).trim();
  return clean || DEFAULT_FIXED_LOCATION;
}

export function fixedLocation(generator: { ubicacion?: unknown } | null | undefined): string {
  return normalizeLocation(generator?.ubicacion);
}

interface TimelineMovement {
  id: string;
  generador_id: string;
  fecha: string;
  origen: string;
  destino: string;
  estado: string;
  resultado?: string | null;
  hora_recogida?: string;
  completado_en?: string | null;
  entregado_en?: string | null;
  recogido_en?: string | null;
}

function compareMovements(a: TimelineMovement, b: TimelineMovement) {
  return a.fecha.localeCompare(b.fecha)
    || (a.hora_recogida ?? '').localeCompare(b.hora_recogida ?? '')
    || a.id.localeCompare(b.id);
}

// Un movimiento ya cuenta si su fecha es anterior, o si es de ese mismo día y ya está entregado/completado.
function isApplied(movement: TimelineMovement, date: string) {
  return movement.fecha < date || (movement.fecha === date && (movement.estado === 'completado' || Boolean(movement.resultado)));
}

export function movementLocationTimestamp(movement: TimelineMovement): string | undefined {
  return movement.resultado === 'recogido'
    ? movement.recogido_en ?? movement.completado_en ?? undefined
    : movement.entregado_en ?? movement.completado_en ?? undefined;
}

export function timestampAfterKnownEvents(now: Date, timestamps: Array<string | null | undefined>): string {
  let timestamp = now.getTime();
  for (const value of timestamps) {
    if (!value) continue;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed >= timestamp) timestamp = parsed + 1;
  }
  return new Date(timestamp).toISOString();
}

// La ubicación física solo cambia por movimientos confirmados posteriores a la última edición manual.
export function locationAfterConfirmedMovements(
  generator: { id: string; ubicacion_desde?: string | null; ubicacion_editada_en?: string | null },
  movements: TimelineMovement[],
  confirmedMovementId?: string,
): string | undefined {
  const latest = movements
    .filter((movement) => movement.generador_id === generator.id && (movement.estado === 'completado' || Boolean(movement.resultado)))
    .sort(compareMovements)
    .at(-1);
  if (!latest) return undefined;
  const manualTimestamp = generator.ubicacion_editada_en ? Date.parse(generator.ubicacion_editada_en) : Number.NaN;
  if (Number.isFinite(manualTimestamp)) {
    const movementTimestamp = movementLocationTimestamp(latest);
    if (!movementTimestamp || Date.parse(movementTimestamp) <= manualTimestamp) return undefined;
  } else if (
    generator.ubicacion_desde
    && (latest.fecha < generator.ubicacion_desde
      || (latest.fecha === generator.ubicacion_desde && latest.id !== confirmedMovementId))
  ) {
    // Older manual edits had only a date. A movement confirmed in this request is known to follow that snapshot.
    return undefined;
  }
  const place = latest.resultado === 'recogido' ? latest.origen : latest.destino;
  return place.trim() ? normalizeLocation(place) : undefined;
}

// Ubicación de un día sin movimientos (fecha AAAA-MM-DD), según el historial ordenado por fecha y hora.
// Los movimientos anteriores se proyectan por su resultado; antes del primero manda la ubicación actual,
// salvo si ya está iniciado, en cuyo caso se muestra su origen.
export function locationOnDate(
  generator: { id: string; ubicacion?: unknown; ubicacion_desde?: string | null; ubicacion_editada_en?: string | null },
  movements: TimelineMovement[],
  date: string,
): string {
  const own = movements.filter((movement) => movement.generador_id === generator.id).sort(compareMovements);
  const previous = own.reduce<TimelineMovement | undefined>(
    (found, movement) => (isApplied(movement, date) ? movement : found),
    undefined,
  );
  // La etiqueta manual rige hasta un movimiento cuya confirmación sea posterior a la edición.
  const since = generator.ubicacion_desde;
  if (since && date >= since) {
    const manualTimestamp = generator.ubicacion_editada_en ? Date.parse(generator.ubicacion_editada_en) : Number.NaN;
    const movementTimestamp = previous ? movementLocationTimestamp(previous) : undefined;
    const confirmedAfterEdit = Number.isFinite(manualTimestamp)
      ? Boolean(movementTimestamp && Date.parse(movementTimestamp) > manualTimestamp)
      : Boolean(previous && previous.fecha > since);
    const futureScheduledMovement = Boolean(
      previous
      && previous.fecha > since
      && previous.fecha < date
      && previous.estado === 'pendiente'
      && !previous.resultado,
    );
    if (!confirmedAfterEdit && !futureScheduledMovement) return fixedLocation(generator);
  }
  if (previous) {
    return normalizeLocation(previous.resultado === 'recogido' ? previous.origen : previous.destino);
  }
  const next = own.find((movement) => movement.fecha > date || (movement.fecha === date && !isApplied(movement, date)));
  if (next && (next.estado === 'completado' || next.resultado)) return normalizeLocation(next.origen);
  return fixedLocation(generator);
}
