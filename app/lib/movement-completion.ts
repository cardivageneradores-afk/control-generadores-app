import { locationAfterConfirmedMovements } from './generator-location.ts';

export const COMPLETION_ACTIONS = ['entregado', 'recogido'] as const;
export type CompletionAction = (typeof COMPLETION_ACTIONS)[number];

interface MovementLike {
  id: string;
  generador_id: string;
  fecha: string;
  hora_recogida?: string;
  origen: string;
  destino: string;
  estado: string;
  completado_en?: string | null;
  resultado?: string | null;
  completado_por?: string | null;
  recogido_en?: string | null;
  recogido_por?: string | null;
  entregado_en?: string | null;
  entregado_por?: string | null;
  nota_entrega?: string | null;
  nota_recogida?: string | null;
  editado_en?: string | null;
}

export function parseCompletionAction(value: unknown): CompletionAction | null {
  return typeof value === 'string' && (COMPLETION_ACTIONS as readonly string[]).includes(value.trim().toLowerCase())
    ? (value.trim().toLowerCase() as CompletionAction)
    : null;
}

export const MAX_COMPLETION_NOTE_LENGTH = 500;

// Nota opcional del transportista: texto, sin caracteres de control, espacios normalizados y límite de longitud.
export function sanitizeCompletionNote(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_COMPLETION_NOTE_LENGTH)
    .trim();
  return cleaned || null;
}

export type CompletionFailure = 'not_found' | 'already_completed' | 'already_picked_up' | 'not_picked_up' | 'already_delivered';

// Flujo: primero Recogido (estado 'pendiente', resultado 'recogido') y después Entregado, que cierra el movimiento.
// Compatibilidad: un movimiento antiguo 'pendiente' con resultado 'entregado' (flujo previo) se cierra con Entregado.
export function isPickedUp(movement: { estado: string; resultado?: string | null }) {
  return movement.estado === 'pendiente' && movement.resultado === 'recogido';
}

export function isDelivered(movement: { estado: string; resultado?: string | null }) {
  return movement.estado === 'pendiente' && movement.resultado === 'entregado';
}

export function movementStatusLabel(movement: { estado: string; resultado?: string | null }) {
  return isDelivered(movement) ? 'entregado' : isPickedUp(movement) ? 'recogido' : movement.estado;
}

export function completeMovementWithAction<T extends MovementLike>(
  movements: T[],
  id: string,
  action: CompletionAction,
  completedBy: string,
  now: Date,
  note: string | null = null,
): { ok: true; movimientos: T[]; movimiento: T } | { ok: false; error: CompletionFailure } {
  const target = movements.find((movement) => movement.id === id);
  if (!target) return { ok: false, error: 'not_found' };
  if (target.estado !== 'pendiente') return { ok: false, error: 'already_completed' };
  if (action === 'recogido') {
    if (target.resultado === 'recogido') return { ok: false, error: 'already_picked_up' };
    if (target.resultado === 'entregado') return { ok: false, error: 'already_delivered' };
  } else if (target.resultado !== 'recogido' && target.resultado !== 'entregado') {
    return { ok: false, error: 'not_picked_up' };
  }
  const at = now.toISOString();
  const movimiento = (
    action === 'recogido'
      ? { ...target, resultado: 'recogido', recogido_por: completedBy, recogido_en: at, nota_recogida: note, editado_en: at }
      : { ...target, estado: 'completado', resultado: 'entregado', completado_por: completedBy, completado_en: at, entregado_por: completedBy, entregado_en: at, nota_entrega: note, editado_en: at }
  ) as T;
  return { ok: true, movimiento, movimientos: movements.map((movement) => (movement.id === id ? movimiento : movement)) };
}

// Sincroniza la ubicación física con el último movimiento confirmado en orden cronológico.
export function applyCompletionLocation<G extends {
  id: string;
  ubicacion?: unknown;
  ubicacion_desde?: string | null;
  ubicacion_editada_en?: string | null;
}>(
  generators: G[],
  movements: Array<Pick<MovementLike, 'id' | 'generador_id' | 'origen' | 'destino' | 'resultado' | 'estado' | 'fecha' | 'hora_recogida' | 'recogido_en' | 'entregado_en' | 'completado_en'>>,
  generadorId: string,
  confirmedMovementId: string,
): G[] {
  return generators.map((generator) => {
    if (generator.id !== generadorId) return generator;
    const place = locationAfterConfirmedMovements(generator, movements, confirmedMovementId);
    return place === undefined || place === generator.ubicacion ? generator : { ...generator, ubicacion: place };
  });
}
