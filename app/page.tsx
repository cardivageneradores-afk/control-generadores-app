"use client";

import Image from 'next/image';
import { Fragment, type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Copy, LogOut, Mail, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { buildMovementSummary, getMovementDetailFields, getMovementStepNotes } from './lib/movement-summary';
import { filterMovementsByWeek, getWeekDates } from './lib/calendar-week';
import PushToggle from './push-toggle';
import { invalidRoleMessage } from './lib/roles';
import { DEFAULT_FIXED_LOCATION, fixedLocation, locationOnDate } from './lib/generator-location';
import { isDelivered, isPickedUp, MAX_COMPLETION_NOTE_LENGTH, type CompletionAction } from './lib/movement-completion';

type Role = 'editor' | 'lector';
type GeneratorStatus = 'estable' | 'en-oficina' | 'en-transito';
type MovementStatus = 'pendiente' | 'completado';
type TransportType = 'Propio' | 'Local' | 'Nacex';

interface User {
  id: string;
  email: string;
  nombre: string;
  rol: Role;
  rolInvalido?: string;
}

interface Generator {
  id: string;
  codigo: string;
  modelo: string;
  ubicacion: string;
  ubicacion_desde?: string | null;
  ubicacion_editada_en?: string | null;
  estado: GeneratorStatus;
}

interface Movement {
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

interface AppState {
  usuarios: User[];
  generadores: Generator[];
  movimientos: Movement[];
  ubicaciones: string[];
  destinatarios: string[];
  me: User | null;
}

const initialState: AppState = {
  usuarios: [],
  generadores: [],
  movimientos: [],
  ubicaciones: [],
  destinatarios: [],
  me: null,
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Error inesperado.' }));
    throw new Error(err.error ?? 'Error inesperado.');
  }

  return res.json() as Promise<T>;
}

function isoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatDate(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
  });
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function locationPillClass(location: string) {
  return location === DEFAULT_FIXED_LOCATION ? 'pill office' : 'pill other';
}

function transportTone(type: TransportType) {
  if (type === 'Local') return 'local';
  if (type === 'Nacex') return 'nacex';
  return 'own';
}

function transportClass(type: TransportType) {
  return `transport-tag ${transportTone(type)}`;
}

export default function Page() {
  const [state, setState] = useState<AppState>(initialState);
  const [showUsers, setShowUsers] = useState(false);
  const [showRecipients, setShowRecipients] = useState(false);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [completing, setCompleting] = useState<{ movement: Movement; accion: CompletionAction } | null>(null);
  const [completionNote, setCompletionNote] = useState('');
  const [completionBusy, setCompletionBusy] = useState(false);
  const [showGeneratorModal, setShowGeneratorModal] = useState(false);
  const [editingLocation, setEditingLocation] = useState<{ id: string; codigo: string; ubicacion: string } | null>(null);
  const [editingMovId, setEditingMovId] = useState<string | null>(null);
  const [moveForm, setMoveForm] = useState({
    generadorId: '',
    fecha: isoDate(new Date()),
    origen: '',
    destino: '',
    tipoTransporte: 'Propio' as TransportType,
    notas: '',
    horaRecogida: '',
    horaEntrega: '',
  });
  const [generatorForm, setGeneratorForm] = useState({
    codigo: '',
    modelo: '',
    ubicacion: 'Oficina',
    estado: 'en-oficina' as GeneratorStatus,
  });
  const [userForm, setUserForm] = useState({ nombre: '', email: '', password: '', rol: 'editor' as Role });
  const [recipientEmail, setRecipientEmail] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [isGeneratorsOpen, setIsGeneratorsOpen] = useState(false);
  const [login, setLogin] = useState({ email: 'admin@empresa.com', password: 'admin123' });
  const [loginError, setLoginError] = useState('');
  const [weekOffset, setWeekOffset] = useState(0);
  const weekDates = getWeekDates(new Date(), weekOffset);
  const visibleWeekStart = isoDate(weekDates[0]);
  const todayLocation = (generator: Generator) => locationOnDate(generator, state.movimientos, isoDate(new Date()));

  const pendingMovements = useMemo(
    () =>
      [...state.movimientos]
        .filter((movement) => movement.estado === 'pendiente')
        .sort((a, b) => a.fecha.localeCompare(b.fecha)),
    [state.movimientos],
  );

  const isReadOnly = !state.me || state.me.rol !== 'editor';

  const refresh = async () => {
    try {
      const data = await api<AppState>('/api/state');
      setState({ ...initialState, ...data, me: data.me ?? null });
      setStateError(null);
    } catch (error) {
      if (error instanceof Error && error.message !== 'Sesión no válida.') {
        setStateError(error.message);
      }
      setState((current) => ({ ...current, me: null }));
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh();
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);


  useEffect(() => {
    // El rol se lee de la base de datos en cada petición; el cliente lo refresca al volver a la pestaña.
    let lastCheck = Date.now();
    const recheck = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 10_000) return;
      lastCheck = Date.now();
      void refresh();
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const openMoveModal = (presetGeneratorId?: string, presetDate?: string) => {
    if (isReadOnly) {
      setToast(state.me?.rolInvalido ? invalidRoleMessage(state.me.rolInvalido) : 'Estás en modo solo lectura.');
      void refresh();
      return;
    }

    const fecha = presetDate ?? isoDate(new Date());
    const generator = state.generadores.find((g) => g.id === (presetGeneratorId ?? state.generadores[0]?.id));
    setEditingMovId(null);
    setMoveForm({
      generadorId: presetGeneratorId ?? state.generadores[0]?.id ?? '',
      fecha,
      origen: generator ? locationOnDate(generator, state.movimientos, fecha) : '',
      destino: '',
      tipoTransporte: 'Propio',
      notas: '',
      horaRecogida: '',
      horaEntrega: '',
    });
    setShowMoveModal(true);
  };

  const openEditMovement = async (movementId: string) => {
    if (isReadOnly) return;
    const movement = state.movimientos.find((m) => m.id === movementId);
    if (!movement) return;

    setEditingMovId(movementId);
    setMoveForm({
      generadorId: movement.generador_id,
      fecha: movement.fecha,
      origen: movement.origen,
      destino: movement.destino,
      tipoTransporte: movement.tipo_transporte,
      notas: movement.notas ?? '',
      horaRecogida: movement.hora_recogida?.slice(0, 5) ?? '',
      horaEntrega: movement.hora_entrega?.slice(0, 5) ?? '',
    });
    setShowMoveModal(true);
  };

  const saveMovement = async () => {
    if (!moveForm.generadorId || !moveForm.fecha || !moveForm.origen || !moveForm.destino) {
      setToast('Completa generador, fecha, origen y destino.');
      return;
    }

    try {
      if (editingMovId) {
        await api(`/api/movimientos/${editingMovId}/editar`, {
          method: 'POST',
          body: JSON.stringify({
            generadorId: moveForm.generadorId,
            fecha: moveForm.fecha,
            origen: moveForm.origen,
            destino: moveForm.destino,
            tipoTransporte: moveForm.tipoTransporte,
            notas: moveForm.notas,
            horaRecogida: moveForm.horaRecogida,
            horaEntrega: moveForm.horaEntrega,
          }),
        });
        setToast('Movimiento actualizado.');
      } else {
        await api('/api/movimientos', {
          method: 'POST',
          body: JSON.stringify({
            generadorId: moveForm.generadorId,
            fecha: moveForm.fecha,
            origen: moveForm.origen,
            destino: moveForm.destino,
            tipoTransporte: moveForm.tipoTransporte,
            notas: moveForm.notas,
            horaRecogida: moveForm.horaRecogida,
            horaEntrega: moveForm.horaEntrega,
          }),
        });
        setToast('Movimiento registrado.');
      }
      setShowMoveModal(false);
      setEditingMovId(null);
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo guardar el movimiento.');
    }
  };

  const completeMovement = (movement: Movement, accion: CompletionAction) => {
    setCompletionNote('');
    setCompleting({ movement, accion });
  };

  const confirmCompletion = async () => {
    if (!completing || completionBusy) return;
    const { movement, accion } = completing;
    setCompletionBusy(true);
    try {
      await api(`/api/movimientos/${encodeURIComponent(movement.id)}/completar`, {
        method: 'POST',
        body: JSON.stringify({ accion, nota: completionNote }),
      });
      setToast(accion === 'entregado' ? 'Marcado como entregado.' : 'Marcado como recogido.');
      setCompleting(null);
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo completar.');
      setCompleting(null);
      await refresh();
    } finally {
      setCompletionBusy(false);
    }
  };
  const renderCompletionButtons = (movement: Movement) => (
    <span className="completion-actions">
      {movement.resultado !== 'recogido' && movement.resultado !== 'entregado' ? (
        <button className="mini-button primary" onClick={() => completeMovement(movement, 'recogido')} title="Recogido: el transportista ha recogido el generador en el origen; el movimiento sigue activo hasta Entregado">
          <CheckCircle2 size={12} /> Recogido
        </button>
      ) : null}
      {movement.resultado === 'recogido' || movement.resultado === 'entregado' ? (
        <button className="mini-button primary" onClick={() => completeMovement(movement, 'entregado')} title="Entregado: el generador queda en el destino y el movimiento se cierra">
          <CheckCircle2 size={12} /> Entregado
        </button>
      ) : null}
    </span>
  );

  const deleteMovement = async () => {
    if (!editingMovId) return;
    if (!window.confirm('¿Seguro que quieres eliminar este movimiento?')) return;

    try {
      await api(`/api/movimientos/${editingMovId}`, { method: 'DELETE' });
      setShowMoveModal(false);
      setEditingMovId(null);
      setToast('Movimiento eliminado.');
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo eliminar.');
    }
  };

  const createGenerator = async () => {
    if (!generatorForm.codigo.trim()) {
      setToast('El código es obligatorio.');
      return;
    }

    try {
      await api('/api/generadores', {
        method: 'POST',
        body: JSON.stringify(generatorForm),
      });
      setShowGeneratorModal(false);
      setGeneratorForm({ codigo: '', modelo: '', ubicacion: 'Oficina', estado: 'en-oficina' });
      setToast('Generador añadido.');
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo guardar.');
    }
  };

  const saveGeneratorLocation = async () => {
    if (!editingLocation) return;
    if (!editingLocation.ubicacion.trim()) {
      setToast('Indica la ubicación actual.');
      return;
    }
    try {
      await api(`/api/generadores/${encodeURIComponent(editingLocation.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ ubicacion: editingLocation.ubicacion }),
      });
      setEditingLocation(null);
      setToast('Ubicación actual actualizada.');
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo guardar la ubicación.');
    }
  };

  const deleteGenerator = async (generator: Generator) => {
    if (isReadOnly) return;
    if (!window.confirm(`¿Seguro que quieres eliminar el generador ${generator.codigo}? No se puede eliminar si tiene movimientos registrados.`)) return;

    try {
      await api(`/api/generadores/${encodeURIComponent(generator.id)}`, { method: 'DELETE' });
      setToast('Generador eliminado.');
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo eliminar el generador.');
    }
  };

  const doLogin = async () => {
    try {
      const result = await api<{ me: User; ok: boolean }>('/api/login', {
        method: 'POST',
        body: JSON.stringify(login),
      });
      setState((current) => ({ ...current, me: result.me }));
      setLoginError('');
      setToast('Sesión iniciada.');
      await refresh();
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : 'Error al iniciar sesión.');
    }
  };

  const doLogout = async () => {
    await api('/api/logout', { method: 'POST' });
    setState((current) => ({ ...current, me: null }));
    setToast('Has salido.');
  };

  const addUser = async () => {
    if (!userForm.nombre.trim() || !isValidEmail(userForm.email) || !userForm.password.trim()) {
      setToast('Nombre, email válido y contraseña son obligatorios.');
      return;
    }

    try {
      await api('/api/usuarios', {
        method: 'POST',
        body: JSON.stringify({ ...userForm, email: userForm.email.trim() }),
      });
      setUserForm({ nombre: '', email: '', password: '', rol: 'editor' });
      setToast('Usuario añadido.');
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo añadir.');
    }
  };

  const updateUserRole = async (email: string, rol: Role) => {
    const user = state.usuarios.find((u) => u.email === email);
    if (!user) return;

    try {
      await api('/api/usuarios', {
        method: 'POST',
        body: JSON.stringify({ email, nombre: user.nombre, rol }),
      });
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo actualizar el rol.');
    }
  };

  const deleteUser = async (email: string) => {
    try {
      await api(`/api/usuarios/${encodeURIComponent(email)}`, { method: 'DELETE' });
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo eliminar.');
    }
  };

  const addRecipient = async () => {
    if (!isValidEmail(recipientEmail)) {
      setToast('Introduce un email válido.');
      return;
    }

    try {
      await api('/api/destinatarios', {
        method: 'POST',
        body: JSON.stringify({ email: recipientEmail.trim() }),
      });
      setRecipientEmail('');
      setToast('Destinatario añadido.');
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo añadir el destinatario.');
    }
  };

  const removeRecipient = async (email: string) => {
    try {
      await api(`/api/destinatarios/${encodeURIComponent(email)}`, { method: 'DELETE' });
      await refresh();
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'No se pudo eliminar.');
    }
  };

  const copySummary = async () => {
    const weekMovements = filterMovementsByWeek(state.movimientos, weekDates);
    const { text } = buildMovementSummary(weekMovements, state.generadores, {
      heading: 'Resumen semanal',
      emptyMessage: 'No hay movimientos esta semana.',
    });

    try {
      await navigator.clipboard.writeText(text);
      setToast('Resumen de la semana visible copiado al portapapeles.');
    } catch {
      setToast('No se pudo copiar el resumen.');
    }
  };

  const sendSummary = async () => {
    setEmailError(null);
    try {
      const result = await api<{ mode?: string; partial?: boolean; message?: string }>('/api/enviar-resumen', {
        method: 'POST',
        body: JSON.stringify({ weekStart: visibleWeekStart }),
      });
      setToast(result.mode === 'demo'
        ? 'Envío simulado en desarrollo; no se envió ningún email.'
        : result.partial && result.message ? result.message : 'Resumen enviado por email.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo enviar el resumen.';
      setEmailError(message);
      setToast(message);
    }
  };

  return (
    <>
      {!state.me ? (
        <div className="login-shell">
          <div className="login-box">
            <Image
              src="/cardiva-logo.png"
              alt="Cardiva"
              width={224}
              height={62}
              className="brand-logo login-brand-logo"
            />
            <h3>Control de generadores</h3>
            <p>Accede con tu correo corporativo.</p>
            <div className="field">
              <label>Email</label>
              <input
                type="email"
                value={login.email}
                onChange={(event) => setLogin((current) => ({ ...current, email: event.target.value }))}
              />
            </div>
            <div className="field">
              <label>Contraseña</label>
              <input
                type="password"
                value={login.password}
                onChange={(event) => setLogin((current) => ({ ...current, password: event.target.value }))}
              />
            </div>
            <button className="button primary full" onClick={doLogin}>Entrar</button>
            {loginError ? <div className="login-error show">{loginError}</div> : null}
            {stateError ? <div className="login-error show" role="alert">{stateError}</div> : null}
          </div>
        </div>
      ) : null}

      {state.me ? (
        <div className="app-shell">
          <header className="topbar">
            <div className="topbar-heading">
              <div className="user-banner">
                <span>{state.me?.nombre ?? 'Invitado'}</span>
                <span className="role" title={state.me?.rolInvalido ? invalidRoleMessage(state.me.rolInvalido) : undefined}>
                  {state.me?.rolInvalido ? 'Rol no válido' : state.me?.rol === 'editor' ? 'Editor' : 'Solo lectura'}
                </span>
              </div>
              <div className="topbar-brand">
                <Image
                  src="/cardiva-logo.png"
                  alt="Cardiva Generadores"
                  width={224}
                  height={62}
                  className="brand-logo"
                />
                <div>
                  <h1>Control de generadores</h1>
                  <small>Movimientos y ubicación en tiempo real · Barcelona</small>
                </div>
              </div>
            </div>
            <div className="topbar-actions">
              <button className="button ghost compact-action" onClick={() => setShowUsers(true)}>
                <Users size={13} /> Usuarios
              </button>
              <button className="button ghost compact-action" onClick={() => setShowRecipients(true)}>
                <Mail size={13} /> Destinatarios
              </button>
              {!isReadOnly ? (
                <>
                  <PushToggle onMessage={setToast} />
                  <button className="button ghost compact-action" onClick={() => setShowGeneratorModal(true)}>
                    <Plus size={13} /> Generador
                  </button>
                  <button className="button primary" onClick={() => openMoveModal()}>
                    <Plus size={15} /> Registrar movimiento
                  </button>
                </>
              ) : null}
              <button className="button ghost" onClick={doLogout}>
                <LogOut size={15} /> Salir
              </button>
            </div>
          </header>

          <section>
            <p className="section-label">Próximos movimientos</p>
            {pendingMovements.length ? (
              <div className="alerts-strip">
                {pendingMovements.map((movement) => {
                  const generator = state.generadores.find((gen) => gen.id === movement.generador_id);
                  const today = new Date();
                  const target = new Date(`${movement.fecha}T00:00:00`);
                  const diff = Math.round((target.getTime() - today.setHours(0, 0, 0, 0)) / 86400000);
                  const alertType = diff < 0 ? 'urgent' : diff <= 2 ? 'soon' : 'future';
                  const label = diff < 0 ? `Retrasado ${Math.abs(diff)}d` : diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : formatDate(movement.fecha);

                  return (
                    <article key={movement.id} className={`alert-card ${alertType}`}>
                      <div className="alert-top">
                        <span>{label}</span>
                        <span className={transportClass(movement.tipo_transporte)}>{movement.tipo_transporte}</span>
                      </div>
                      <div className="alert-route">{movement.origen} → {movement.destino}</div>
                      <small>{generator?.codigo ?? 'Generador'}</small>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">No hay movimientos pendientes.</div>
            )}
          </section>

          <section className="generator-section">
            <p className="section-label generator-section-title">Generadores</p>
            <details
              className="generator-disclosure"
              open={isGeneratorsOpen}
              onToggle={(event) => setIsGeneratorsOpen(event.currentTarget.open)}
            >
              <summary className="section-label generator-disclosure-summary">Generadores</summary>
              <div className="generator-grid">
                {state.generadores.map((generator) => {
                  const related = state.movimientos.filter((m) => m.generador_id === generator.id && m.estado === 'pendiente');
                  return (
                    <article key={generator.id} className="generator-card">
                      <div className="generator-head">
                        <div>
                          <div className="generator-code">{generator.codigo}</div>
                          <div className="generator-model">{generator.modelo}</div>
                        </div>
                        {isReadOnly ? (
                          <span className={locationPillClass(todayLocation(generator))}>{todayLocation(generator)}</span>
                        ) : (
                          <button
                            type="button"
                            className={`${locationPillClass(todayLocation(generator))} pill-button`}
                            aria-label={`Ubicación actual de ${generator.codigo}: ${todayLocation(generator)}. Pulsa para cambiarla`}
                            title="Cambiar ubicación actual"
                            onClick={() => setEditingLocation({ id: generator.id, codigo: generator.codigo, ubicacion: todayLocation(generator) })}
                          >
                            {todayLocation(generator)}
                          </button>
                        )}
                      </div>
                      {related.length ? (
                        <div className="pending-box">
                          <small>Movimientos pendientes ({related.length})</small>
                          {related.map((movement) => (
                            <div key={movement.id} className="pending-line">
                              <div className="pending-route">{movement.origen} → {movement.destino}</div>
                              <div className="pending-meta">
                                <span>{formatDate(movement.fecha)}</span>
                                {!isReadOnly ? (
                                  <button className="mini-button" onClick={() => openEditMovement(movement.id)}><Pencil size={12} /></button>
                                ) : null}
                                {state.me ? renderCompletionButtons(movement) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {!isReadOnly ? (
                        <div className="generator-actions">
                          <button className="button ghost" onClick={() => openMoveModal(generator.id)}>+ Registrar movimiento</button>
                          <button className="button danger" onClick={() => deleteGenerator(generator)}>
                            <Trash2 size={15} /> Eliminar
                          </button>
                        </div>
                      ) : (
                        <div className="readonly-note">Solo lectura</div>
                      )}
                    </article>
                  );
                })}
              </div>
            </details>
          </section>

          <section>
            <div className="calendar-header">
              <div className="calendar-week-nav">
                <button
                  type="button"
                  className="button ghost calendar-week-arrow"
                  aria-label="Semana anterior"
                  title="Semana anterior"
                  onClick={() => setWeekOffset((offset) => offset - 1)}
                ><ChevronLeft size={16} /></button>
                <h3 aria-live="polite">
                  {weekDates[0].toLocaleDateString('es-ES', { day: '2-digit', month: 'short' })} – {weekDates[6].toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })}
                </h3>
                <button
                  type="button"
                  className="button ghost calendar-week-arrow"
                  aria-label="Semana siguiente"
                  title="Semana siguiente"
                  onClick={() => setWeekOffset((offset) => offset + 1)}
                ><ChevronRight size={16} /></button>
                <button
                  type="button"
                  className="button ghost calendar-week-today"
                  onClick={() => setWeekOffset(0)}
                  disabled={weekOffset === 0}
                >Hoy</button>
              </div>
              <div className="calendar-actions">
                <button className="button ghost" onClick={copySummary}><Copy size={15} /> Copiar resumen</button>
                {!isReadOnly ? (
                  <button className="button primary" onClick={sendSummary}><Mail size={15} /> Enviar resumen por email</button>
                ) : null}
              </div>
            </div>
            {emailError ? <p className="email-error" role="alert">{emailError}</p> : null}
            <div className="legend">
              <span><i className="legend-dot own"></i>Propio</span>
              <span><i className="legend-dot local"></i>Local</span>
              <span><i className="legend-dot nacex"></i>Nacex</span>
            </div>
            <div className="calendar-scroll" tabIndex={0} role="region" aria-label="Calendario semanal">
            <div className="calendar-grid">
              <div className="calendar-cell header empty"></div>
              {weekDates.map((date) => (
                <div key={date.toISOString()} className="calendar-cell header">
                  {date.toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit' })}
                </div>
              ))}
              {state.generadores.map((generator) => (
                <Fragment key={generator.id}>
                  <div key={`${generator.id}-code`} className="calendar-cell row-label">{generator.codigo}</div>
                  {weekDates.map((date) => {
                    const iso = isoDate(date);
                    const movements = state.movimientos
                      .filter((item) => item.generador_id === generator.id && item.fecha === iso)
                      .sort((a, b) => {
                        const timeOrder = (a.hora_recogida ?? '').localeCompare(b.hora_recogida ?? '');
                        return timeOrder || a.id.localeCompare(b.id);
                      });

                    return (
                      <div
                        key={`${generator.id}-${iso}`}
                        className={`calendar-cell ${movements.length ? 'movement' : 'empty-cell'}${!movements.length && !isReadOnly ? ' clickable' : ''}`}
                        {...(!movements.length && !isReadOnly
                          ? {
                              role: 'button',
                              tabIndex: 0,
                              'aria-label': `Crear movimiento generador ${generator.codigo} el día ${formatDate(iso)}`,
                              title: 'Crear movimiento',
                              onClick: () => openMoveModal(generator.id, iso),
                              onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault();
                                  openMoveModal(generator.id, iso);
                                }
                              },
                            }
                          : {})}
                      >
                        {movements.length ? (
                          <div className="calendar-movements">
                            {movements.map((movement) => {
                              const [pickup, delivery] = getMovementDetailFields(movement);
                              return (
                                <article
                                  key={movement.id}
                                  className={`calendar-movement ${transportTone(movement.tipo_transporte)}`}
                                >
                                  <div className="calendar-movement-header">
                                    <span>{movement.tipo_transporte}</span>
                                    <span className={`calendar-movement-status ${movement.estado === 'completado' ? 'done' : 'pending'}`}>
                                      {movement.estado === 'completado' ? 'Completado' : isDelivered(movement) ? 'Entregado' : isPickedUp(movement) ? 'Recogido' : 'Pendiente'}
                                    </span>
                                  </div>
                                  <div className="calendar-route">{movement.origen} → {movement.destino}</div>
                                  <div className="calendar-times">
                                    <span>Recogida: {pickup.value}</span>
                                    <span>Entrega: {delivery.value}</span>
                                  </div>
                                  {movement.notas?.trim() ? (
                                    <p className="calendar-comments">{movement.notas.trim()}</p>
                                  ) : null}
                                  {getMovementStepNotes(movement).map(({ label, value }) => (
                                    <p key={label} className="calendar-comments calendar-step-note">
                                      <strong>{label}:</strong> {value}
                                    </p>
                                  ))}
                                </article>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="calendar-location">{locationOnDate(generator, state.movimientos, iso)}</span>
                        )}
                      </div>
                    );
                  })}
                </Fragment>
              ))}
            </div>
            </div>
          </section>

          <section>
            <p className="section-label">Actividad reciente</p>
            <div className="movement-list">
              {state.movimientos
                .slice()
                .sort((a, b) => b.fecha.localeCompare(a.fecha))
                .map((movement) => {
                  const generator = state.generadores.find((gen) => gen.id === movement.generador_id);
                  const details = getMovementDetailFields(movement);
                  return (
                    <div key={movement.id} className="movement-row">
                      <div className="movement-row-main">
                        <span className="date-pill">{formatDate(movement.fecha)}</span>
                        <span className="code-pill">{generator?.codigo ?? '—'}</span>
                        <span className="route-pill">{movement.origen} → {movement.destino}</span>
                        <span className={`state-pill ${movement.estado === 'completado' ? 'done' : 'pending'}`}>
                          {movement.estado === 'completado'
                            ? movement.resultado === 'entregado' ? 'Entregado' : movement.resultado === 'recogido' ? 'Recogido' : 'Completado'
                            : isDelivered(movement) ? 'Entregado' : isPickedUp(movement) ? 'Recogido' : 'Pendiente'}
                        </span>
                        {!isReadOnly && movement.estado === 'pendiente' ? (
                          <button className="mini-button" onClick={() => openEditMovement(movement.id)}><Pencil size={12} /></button>
                        ) : null}
                        {state.me && movement.estado === 'pendiente' ? renderCompletionButtons(movement) : null}
                      </div>
                      {movement.recogido_por ? (
                        <div className="completion-meta">
                          Recogido por {movement.recogido_por}
                          {movement.recogido_en ? ` · ${new Date(movement.recogido_en).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                        </div>
                      ) : null}
                      {movement.entregado_por ? (
                        <div className="completion-meta">
                          Entregado por {movement.entregado_por}
                          {movement.entregado_en ? ` · ${new Date(movement.entregado_en).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                        </div>
                      ) : null}
                      {movement.estado === 'completado' && movement.completado_por && !movement.entregado_por ? (
                        <div className="completion-meta">
                          {movement.resultado === 'recogido' ? 'Recogido' : movement.resultado === 'entregado' ? 'Entregado' : 'Completado'} por {movement.completado_por}
                          {movement.completado_en ? ` · ${new Date(movement.completado_en).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                        </div>
                      ) : null}
                      {movement.nota_entrega ? (
                        <div className="completion-meta completion-note">Nota de entrega: {movement.nota_entrega}</div>
                      ) : null}
                      {movement.nota_recogida ? (
                        <div className="completion-meta completion-note">Nota de recogida: {movement.nota_recogida}</div>
                      ) : null}
                      <div className="movement-details">
                        {details.map(({ label, value }) => (
                          <div key={label} className={`movement-detail${label === 'Notas / comentarios' ? ' comments' : ''}`}>
                            <span className="movement-detail-label">{label}</span>
                            <span className="movement-detail-value">{value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
            </div>
          </section>
        </div>
      ) : null}

      {completing ? (
        <div className="modal-overlay" onClick={() => (completionBusy ? null : setCompleting(null))}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Confirmar movimiento" onClick={(event) => event.stopPropagation()}>
            <h3>Marcar como {completing.accion === 'entregado' ? 'ENTREGADO' : 'RECOGIDO'}</h3>
            <p className="modal-hint">
              El generador {completing.accion === 'entregado' ? 'quedará en' : 'sigue en'}: <strong>{completing.accion === 'entregado' ? completing.movement.destino : completing.movement.origen}</strong>.
                            {completing.accion === 'entregado' ? ' El movimiento se completará.' : ' El movimiento seguirá activo hasta que se marque Entregado.'}
            </p>
            <div className="field">
              <label htmlFor="completion-note">Indicaciones o incidencias (opcional)</label>
              <textarea
                id="completion-note"
                rows={4}
                maxLength={MAX_COMPLETION_NOTE_LENGTH}
                value={completionNote}
                placeholder="Escribe aquí cualquier indicación o incidencia…"
                onChange={(e) => setCompletionNote(e.target.value)}
              />
              <small>{completionNote.length}/{MAX_COMPLETION_NOTE_LENGTH}</small>
            </div>
            <div className="modal-actions">
              <button className="button ghost" disabled={completionBusy} onClick={() => setCompleting(null)}>Cancelar</button>
              <button className="button primary" disabled={completionBusy} onClick={confirmCompletion}>Confirmar</button>
            </div>
          </div>
        </div>
      ) : null}

      {showGeneratorModal ? (
        <div className="modal-overlay" onClick={() => setShowGeneratorModal(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>Nuevo generador</h3>
            <div className="field">
              <label>Código</label>
              <input value={generatorForm.codigo} onChange={(e) => setGeneratorForm({ ...generatorForm, codigo: e.target.value })} />
            </div>
            <div className="field">
              <label>Modelo</label>
              <input value={generatorForm.modelo} onChange={(e) => setGeneratorForm({ ...generatorForm, modelo: e.target.value })} />
            </div>
            <div className="field">
              <label>Ubicación actual</label>
              <input value={generatorForm.ubicacion} list="locations-list" placeholder="Oficina" maxLength={60} onChange={(e) => setGeneratorForm({ ...generatorForm, ubicacion: e.target.value })} />
            </div>
            <div className="field">
              <label>Estado</label>
              <select value={generatorForm.estado} onChange={(e) => setGeneratorForm({ ...generatorForm, estado: e.target.value as GeneratorStatus })}>
                <option value="estable">Estable</option>
                <option value="en-oficina">En oficina</option>
                <option value="en-transito">En tránsito</option>
              </select>
            </div>
            <div className="modal-actions">
              <button className="button ghost" onClick={() => setShowGeneratorModal(false)}>Cancelar</button>
              <button className="button primary" onClick={createGenerator}>Guardar</button>
            </div>
          </div>
        </div>
      ) : null}

      {editingLocation ? (
        <div className="modal-overlay" onClick={() => setEditingLocation(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>Ubicación actual · {editingLocation.codigo}</h3>
            <div className="field">
              <label>Ubicación actual</label>
              <input
                autoFocus
                value={editingLocation.ubicacion}
                list="locations-list"
                placeholder="Oficina"
                maxLength={60}
                onChange={(e) => setEditingLocation({ ...editingLocation, ubicacion: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') void saveGeneratorLocation(); }}
              />
            </div>
            <div className="modal-actions">
              <button className="button ghost" onClick={() => setEditingLocation(null)}>Cancelar</button>
              <button className="button primary" onClick={saveGeneratorLocation}>Guardar</button>
            </div>
          </div>
        </div>
      ) : null}

      {showMoveModal ? (
        <div className="modal-overlay" onClick={() => setShowMoveModal(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>{editingMovId ? 'Editar movimiento' : 'Registrar movimiento'}</h3>
            <div className="field">
              <label>Generador</label>
              <select value={moveForm.generadorId} onChange={(e) => {
                const generator = state.generadores.find((g) => g.id === e.target.value);
                setMoveForm({ ...moveForm, generadorId: e.target.value, origen: generator ? locationOnDate(generator, state.movimientos, moveForm.fecha) : moveForm.origen });
              }}>
                {state.generadores.map((generator) => (
                  <option key={generator.id} value={generator.id}>{generator.codigo}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Fecha prevista</label>
              <input type="date" value={moveForm.fecha} onChange={(e) => setMoveForm({ ...moveForm, fecha: e.target.value })} />
            </div>
            <div className="field">
              <label>Recoger en</label>
              <input value={moveForm.origen} onChange={(e) => setMoveForm({ ...moveForm, origen: e.target.value })} list="locations-list" />
            </div>
            <div className="field">
              <label>Hora de recogida</label>
              <input type="time" value={moveForm.horaRecogida} onChange={(e) => setMoveForm({ ...moveForm, horaRecogida: e.target.value })} />
            </div>
            <div className="field">
              <label>Entregar en</label>
              <input value={moveForm.destino} onChange={(e) => setMoveForm({ ...moveForm, destino: e.target.value })} list="locations-list" />
            </div>
            <div className="field">
              <label>Hora de entrega</label>
              <input type="time" value={moveForm.horaEntrega} onChange={(e) => setMoveForm({ ...moveForm, horaEntrega: e.target.value })} />
            </div>
            <div className="field">
              <label>Tipo de transporte</label>
              <select value={moveForm.tipoTransporte} onChange={(e) => setMoveForm({ ...moveForm, tipoTransporte: e.target.value as TransportType })}>
                <option value="Propio">Movimiento propio</option>
                <option value="Local">Transporte local</option>
                <option value="Nacex">Nacex</option>
              </select>
            </div>
            <div className="field">
              <label>Notas</label>
              <textarea value={moveForm.notas} onChange={(e) => setMoveForm({ ...moveForm, notas: e.target.value })} />
            </div>
            <div className="modal-actions">
              {editingMovId ? <button className="button danger" onClick={deleteMovement}>Eliminar</button> : null}
              <button className="button ghost" onClick={() => setShowMoveModal(false)}>Cancelar</button>
              <button className="button primary" onClick={saveMovement}>Guardar</button>
            </div>
          </div>
        </div>
      ) : null}

      {showUsers ? (
        <div className="modal-overlay" onClick={() => setShowUsers(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>Usuarios y permisos</h3>
            <div className="user-list">
              {state.usuarios.map((user) => (
                <div key={user.email} className="manage-row">
                  <span>{user.nombre}</span>
                  <span className="muted">{user.email}</span>
                  <select value={user.rol} onChange={(e) => updateUserRole(user.email, e.target.value as Role)}>
                    <option value="editor">Editor</option>
                    <option value="lector">Solo lectura</option>
                  </select>
                  <button className="mini-delete" onClick={() => deleteUser(user.email)}>Eliminar</button>
                </div>
              ))}
            </div>
            <div className="add-row">
              <input placeholder="Nombre" value={userForm.nombre} onChange={(e) => setUserForm({ ...userForm, nombre: e.target.value })} />
              <input placeholder="email@empresa.com" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} />
              <input type="password" placeholder="Contraseña" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} />
              <select value={userForm.rol} onChange={(e) => setUserForm({ ...userForm, rol: e.target.value as Role })}>
                <option value="editor">Editor</option>
                <option value="lector">Solo lectura</option>
              </select>
              <button className="button primary" onClick={addUser}>Añadir</button>
            </div>
            <div className="modal-actions right">
              <button className="button ghost" onClick={() => setShowUsers(false)}>Cerrar</button>
            </div>
          </div>
        </div>
      ) : null}

      {showRecipients ? (
        <div className="modal-overlay" onClick={() => setShowRecipients(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>Destinatarios de notificaciones</h3>
            <div className="user-list">
              {state.destinatarios.length ? state.destinatarios.map((email) => (
                <div key={email} className="manage-row">
                  <span className="grow">{email}</span>
                  <button className="mini-delete" onClick={() => removeRecipient(email)}>Eliminar</button>
                </div>
              )) : <p className="muted">Sin destinatarios todavía.</p>}
            </div>
            <div className="add-row">
              <input placeholder="nombre@empresa.com" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} />
              <button className="button primary" onClick={addRecipient}>Añadir</button>
            </div>
            <div className="modal-actions right">
              <button className="button ghost" onClick={() => setShowRecipients(false)}>Cerrar</button>
            </div>
          </div>
        </div>
      ) : null}

      <datalist id="locations-list">
        {Array.from(new Set([DEFAULT_FIXED_LOCATION, ...state.ubicaciones, ...state.generadores.map((g) => fixedLocation(g)), ...state.movimientos.flatMap((m) => [m.origen, m.destino])].map((v) => (v ?? '').trim()).filter(Boolean))).sort().map((location) => (
          <option key={location} value={location} />
        ))}
      </datalist>

      {toast ? <div className="toast show">{toast}</div> : null}
    </>
  );
}
