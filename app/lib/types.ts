export type UserRole = 'editor' | 'lector';
export type GeneratorStatus = 'estable' | 'en-oficina' | 'en-transito';
export type MovementStatus = 'pendiente' | 'completado';
export type TransportType = 'Propio' | 'Local' | 'Nacex';

export interface User {
  id: string;
  email: string;
  nombre: string;
  rol: UserRole;
  rolInvalido?: string;
  passwordHash: string;
}

export interface Generator {
  id: string;
  codigo: string;
  modelo: string;
  ubicacion: string;
  ubicacion_desde?: string | null;
  ubicacion_editada_en?: string | null;
  estado: GeneratorStatus;
}

export interface Movement {
  id: string;
  generador_id: string;
  fecha: string;
  origen: string;
  destino: string;
  tipo_transporte: TransportType;
  notas?: string;
  hora_recogida?: string;
  hora_entrega?: string;
  estado: MovementStatus;
  usuario?: string;
  creado_en?: string;
  completado_en?: string;
  resultado?: 'entregado' | 'recogido' | null;
  completado_por?: string | null;
  recogido_en?: string | null;
  recogido_por?: string | null;
  entregado_en?: string | null;
  entregado_por?: string | null;
  nota_entrega?: string | null;
  nota_recogida?: string | null;
  editado_en?: string | null;
}

export interface AppState {
  revision: number;
  usuarios: User[];
  generadores: Generator[];
  movimientos: Movement[];
  ubicaciones: string[];
  destinatarios: string[];
  me: User | null;
}
