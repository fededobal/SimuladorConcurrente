// Corre un programa en el motor COMPILADO (frontend/src/engine/simulador.js): el mismo
// JavaScript que usa el navegador de los alumnos, no el Java. Lo comparten el corredor de
// casos (scripts/casos.mjs) y sus tests.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

/** Raíz del repositorio. */
export const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

const engine = await import(pathToFileURL(join(ROOT, 'frontend', 'src', 'engine', 'simulador.js')).href);

/**
 * Corre una ejecución hasta que termina, queda en deadlock, se agotan los instantes o
 * `onSnapshot` pide cortar. Nunca lanza: lo que salga mal vuelve en `outcome`.
 *
 * @param {string} code programa
 * @param {object} options
 * @param {number} options.seed semilla del azar (0 o más)
 * @param {'RANDOM'|'ROUND_ROBIN'} [options.policy] política de turnos
 * @param {number} [options.maxSteps] tope de instantes
 * @param {(snapshot: object) => boolean} [options.onSnapshot] se llama con el estado del
 *        instante 0 y con el de cada instante; si devuelve true, la ejecución se corta
 * @param {(entries: object[]) => void} [options.onEntries] recibe los eventos de cada instante
 * @returns {{outcome: 'finished'|'deadlock'|'running'|'stopped'|'compile-error'|'engine-error',
 *            snapshot: object|null, steps: number, message: string|null, line: number|null}}
 */
export function run(code, { seed, policy = 'RANDOM', maxSteps = 20000, onSnapshot, onEntries } = {}) {
  let response;
  try {
    response = JSON.parse(engine.create(code, seed));
  } catch (e) {
    return failure('engine-error', `create: ${e?.message ?? e}`);
  }
  if (response.error) return { ...failure('compile-error', response.error), line: response.line ?? null };

  let steps = 0;
  let stopped = onSnapshot ? onSnapshot(response.snapshot) === true : false;
  while (!stopped && !response.finished && !response.deadlock && steps < maxSteps) {
    try {
      response = JSON.parse(engine.step(policy, -1));
    } catch (e) {
      return failure('engine-error', `paso ${steps + 1}: ${e?.message ?? e}`);
    }
    // el puente no lanza: un error interno del núcleo llega como { error }
    if (response.error) return failure('engine-error', response.error);
    steps++;
    if (onEntries) onEntries(response.entries);
    if (onSnapshot) stopped = onSnapshot(response.snapshot) === true;
  }
  const outcome = stopped ? 'stopped' : response.deadlock ? 'deadlock' : response.finished ? 'finished' : 'running';
  return { outcome, snapshot: response.snapshot, steps, message: null, line: null };
}

function failure(outcome, message) {
  return { outcome, snapshot: null, steps: 0, message, line: null };
}
