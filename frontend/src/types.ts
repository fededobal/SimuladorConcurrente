// Espejo de los records del nucleo (ar.edu.unlp.info.simulator.vm.Snapshot / LogEntry).

export interface ProcRef {
  id: number;
  name: string;
  color: string;
}

export interface VarView {
  name: string;
  type: string;
  value: string;
  isArray: boolean;
  lastWriterId: number | null;
  /** Instante de la ultima escritura; null si nunca se escribio o si es una variable local. */
  lastWriteInstant: number | null;
  /** Elementos de un arreglo o una cola (los primeros 50); null en un escalar. */
  elements: string[] | null;
  /** Cantidad total de elementos; 0 en un escalar. */
  size: number;
}

export interface CondView {
  name: string;
  queue: ProcRef[];
}

export interface MonitorView {
  name: string;
  vars: VarView[];
  conds: CondView[];
  lockOwner: ProcRef | null;
  entryQueue: ProcRef[];
}

export type ProcessState = 'READY' | 'RUNNING' | 'BLOCKED' | 'TERMINATED';

export interface ProcessView {
  id: number;
  name: string;
  color: string;
  state: ProcessState;
  blockReason: 'MONITOR_ENTRY' | 'COND_WAIT' | 'DELAY' | null;
  blockedOn: string | null;
  location: string | null;
  line: number;
  locals: VarView[];
  error: string | null;
  /** true si avanzo en el ultimo instante (se muestra como "ejecutando"). */
  advanced: boolean;
  /** Posicion en el turno del ultimo instante (0 el primero que avanzo), o -1 si no avanzo. */
  advanceOrder: number;
  /** Monitores que tiene tomados (con llamadas cerradas, puede retener uno mientras espera en otro). */
  holding: string[];
  /** Instantes que le quedan demorado por un delay (0: sigue en el proximo), o null si no lo esta. */
  delayRemaining: number | null;
  /** true si el usuario lo eligio para entrar primero al monitor por el que compite (ADR 0011). */
  chosenToEnter: boolean;
}

export interface OutputLine {
  instant: number;
  process: string;
  color: string;
  text: string;
}

export interface Snapshot {
  instant: number;
  processes: ProcessView[];
  monitors: MonitorView[];
  output: OutputLine[];
}

export interface LogEntry {
  id: string;
  instant: number;
  processId: number | null;
  processColor: string | null;
  kind: string;
  resource: string;
  message: string;
}

export interface SimulationCreated {
  id: string;
  seed: number;
  snapshot: Snapshot;
  finished: boolean;
  deadlock: boolean;
}

/** Respuesta de elegir quien entra al monitor: el estado con la eleccion, en el mismo instante. */
export interface EntrantChoice {
  instant: number;
  snapshot: Snapshot;
  finished: boolean;
  deadlock: boolean;
}

export interface StepResponse {
  entries: LogEntry[];
  snapshot: Snapshot;
  finished: boolean;
  deadlock: boolean;
  instant: number;
  /** true si nadie puede avanzar pero hay procesos esperando que termine su delay. */
  waiting: boolean;
}

export interface ApiError {
  error: string;
  line: number | null;
}

export type SchedulingPolicy = 'RANDOM' | 'ROUND_ROBIN';
