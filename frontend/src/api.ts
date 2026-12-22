import * as engine from './engine/simulador.js';
import type {
  ApiError,
  EntrantChoice,
  SchedulingPolicy,
  SimulationCreated,
  StepResponse,
} from './types';

// El nucleo (lexer, parser, validador y VM de monitores) esta escrito en Java y vive en
// nucleo/src/main/java. TeaVM lo compila a engine/simulador.js, asi que corre entero
// dentro del navegador: no hay servidor, ni red, ni latencia.

export class ApiRequestError extends Error {
  line: number | null;
  constructor(message: string, line: number | null) {
    super(message);
    this.line = line;
  }
}

/** El puente devuelve o el DTO pedido o un ApiError; los distingue el campo `error`. */
function parse<T>(json: string): T {
  const data = JSON.parse(json) as T | ApiError;
  if (data !== null && typeof data === 'object' && 'error' in data) {
    const err = data as ApiError;
    throw new ApiRequestError(err.error, err.line);
  }
  return data as T;
}

export const api = {
  create(code: string, seed?: number): SimulationCreated {
    return parse<SimulationCreated>(engine.create(code, seed ?? -1));
  },

  reset(): SimulationCreated {
    return parse<SimulationCreated>(engine.restart());
  },

  step(policy: SchedulingPolicy, chosenProcessId?: number): StepResponse {
    return parse<StepResponse>(engine.step(policy, chosenProcessId ?? -1));
  },

  /** Marca o desmarca al proceso como el proximo en entrar al monitor por el que compite. */
  toggleChosenEntrant(processId: number): EntrantChoice {
    return parse<EntrantChoice>(engine.toggleChosenEntrant(processId));
  },

  remove(): void {
    engine.release();
  },
};
