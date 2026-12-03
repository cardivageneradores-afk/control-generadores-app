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

// La ubicación física solo cambia por movimientos confirmados; una edición manual posterior prevalece.
export function locationAfterConfirmedMovements(
  generator: { id: string; ubicacion_desde?: string | null },
  movements: TimelineMovement[],
): string | undefined {
  const latest = movements
    .filter((movement) => movement.generador_id === generator.id && (movement.estado === 'completado' || Boolean(movement.resultado)))
    .sort(compareMovements)
    .at(-1);
  // ubicacion_desde solo tiene precisión de día; en un empate no se puede ordenar con
  // entregado_en/recogido_en porque no existe una marca horaria para la edición manual.
  if (!latest || (generator.ubicacion_desde && latest.fecha <= generator.ubicacion_desde)) return undefined;
  const place = latest.resultado === 'recogido' ? latest.origen : latest.destino;
  return place.trim() ? normalizeLocation(place) : undefined;
}

// Ubicación de un día sin movimientos (fecha AAAA-MM-DD), según el historial ordenado por fecha y hora.
// Los movimientos anteriores se proyectan por su resultado; antes del primero manda la ubicación actual,
// salvo si ya está iniciado, en cuyo caso se muestra su origen.
export function locationOnDate(
  generator: { id: string; ubicacion?: unknown; ubicacion_desde?: string | null },
  movements: TimelineMovement[],
  date: string,
): string {
  const own = movements.filter((movement) => movement.generador_id === generator.id).sort(compareMovements);
  // Ubicación fijada a mano en la etiqueta: rige desde esa fecha hasta que un movimiento posterior se aplique.
  const since = generator.ubicacion_desde;
  if (since && date >= since && !own.some((movement) => movement.fecha > since && isApplied(movement, date))) {
    return fixedLocation(generator);
  }
  const previousIndex = own.reduce((found, movement, index) => (isApplied(movement, date) ? index : found), -1);
  if (previousIndex >= 0) {
    const previous = own[previousIndex];
    return normalizeLocation(previous.resultado === 'recogido' ? previous.origen : previous.destino);
  }
  const next = own.find((movement) => movement.fecha > date || (movement.fecha === date && !isApplied(movement, date)));
  if (next && (next.estado === 'completado' || next.resultado)) return normalizeLocation(next.origen);
  return fixedLocation(generator);
}
