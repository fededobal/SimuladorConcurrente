// Corre un caso y decide si cumple lo que declara: una ejecución por cada semilla, política
// de turnos y combinación de constantes, porque un programa concurrente está bien solo si
// está bien en todos los entrelazados que se prueben, no en uno.

import {
  constantCombinations, constantsOf, DEFAULT_MAX_STEPS, DEFAULT_SEEDS, ENDLESS_MAX_STEPS,
  parseDirectives, withConstants,
} from './directives.mjs';
import { run } from './engine.mjs';
import { environmentOf, evaluate, explain, ExpressionError } from './expression.mjs';

const ALL_POLICIES = ['RANDOM', 'ROUND_ROBIN'];

/** Una directiva mal escrita que recién se nota al evaluarla (nombra algo que no existe). */
class SpecError extends Error {}

/** Evalúa una expresión que tiene que dar verdadero o falso. */
function holds(expression, env, key) {
  let value;
  try {
    value = evaluate(expression.tree, env);
  } catch (e) {
    if (!(e instanceof ExpressionError)) throw e;
    throw new SpecError(`línea ${expression.line}, "${key}: ${expression.source}": ${e.message}`);
  }
  if (typeof value !== 'boolean') {
    throw new SpecError(`línea ${expression.line}, "${key}: ${expression.source}": tiene que dar verdadero o falso y da ${value}`);
  }
  return value;
}

/** Nombre de la familia de un proceso: "Servidor[1]" → "Servidor". */
const familyOf = (name) => name.replace(/\[.*$/, '');

function describeBlocked(snapshot) {
  const blocked = snapshot.processes.filter((p) => p.state === 'BLOCKED');
  return blocked.map((p) => `${p.name} en ${p.blockedOn ?? '?'}`).join(', ');
}

function describeOutcome(result) {
  const instant = result.snapshot?.instant ?? 0;
  switch (result.outcome) {
    case 'finished': return `terminó en el instante ${instant}`;
    case 'deadlock': return `quedó en deadlock en el instante ${instant} (${describeBlocked(result.snapshot)})`;
    case 'running': return `seguía corriendo después de ${result.steps} instantes`;
    default: return result.outcome;
  }
}

/** Compara el desenlace con el que pide "espera:". Devuelve el mensaje de la falla o null. */
function outcomeFailure(expectation, result) {
  const { snapshot } = result;
  switch (expectation.kind) {
    case 'deadlock':
      return result.outcome === 'deadlock' ? null : `se esperaba deadlock y ${describeOutcome(result)}`;
    case 'endless':
      return result.outcome === 'running' ? null : `no tenía que terminar y ${describeOutcome(result)}`;
    case 'finished': {
      if (expectation.except.length === 0) {
        return result.outcome === 'finished' ? null : `se esperaba que termine y ${describeOutcome(result)}`;
      }
      // "fin salvo Servidor": los servidores con while (true) quedan dormidos cuando ya no
      // hay nadie que los despierte; el motor lo informa como deadlock
      if (result.outcome !== 'deadlock') {
        return `se esperaba que terminen todos salvo ${expectation.except.join(', ')} y ${describeOutcome(result)}`;
      }
      const stuck = snapshot.processes.filter((p) => p.state !== 'TERMINATED' && !expectation.except.includes(familyOf(p.name)));
      return stuck.length === 0 ? null
        : `tenían que terminar todos salvo ${expectation.except.join(', ')} y quedaron sin terminar: ${stuck.map((p) => `${p.name} en ${p.blockedOn ?? p.state}`).join(', ')}`;
    }
    default: return null;
  }
}

function outputFailure(check, lines) {
  const has = (text) => lines.some((l) => l.includes(text));
  switch (check.kind) {
    case 'contains': return has(check.text) ? null : `la salida no contiene "${check.text}"`;
    case 'not-contains': {
      const line = lines.find((l) => l.includes(check.text));
      return line === undefined ? null : `la salida contiene "${check.text}": "${line}"`;
    }
    case 'lines': return lines.length === check.count ? null : `la salida tiene ${lines.length} líneas y se esperaban ${check.count}`;
    case 'before': {
      const first = lines.findIndex((l) => l.includes(check.first));
      const early = lines.findIndex((l) => l.includes(check.then));
      if (early < 0 || (first >= 0 && first < early)) return null;
      return `"${check.then}" salió antes que "${check.first}": "${lines[early]}"`;
    }
    default: return null;
  }
}

/**
 * Una ejecución del caso, con todo lo que declara verificado.
 *
 * @param {object} spec especificación de `parseDirectives`
 * @param {string} code programa (con las directivas)
 * @param {object} options
 * @param {number} options.seed
 * @param {'RANDOM'|'ROUND_ROBIN'} options.policy
 * @param {Readonly<Record<string, number>>} [options.constants] valores para sus `#define`
 * @param {(entries: object[]) => void} [options.onEntries] eventos de cada instante (traza)
 * @returns {{failures: string[], outcome: string, instant: number, program: string}}
 * @throws {SpecError} si una directiva nombra algo que el programa no tiene
 */
export function checkRun(spec, code, { seed, policy, constants = {}, onEntries }) {
  const varied = Object.keys(constants).length > 0;
  const program = varied ? withConstants(code, constants) : code;
  const defined = constantsOf(program);
  const maxSteps = spec.maxSteps ?? (spec.expectation.kind === 'endless' ? ENDLESS_MAX_STEPS : DEFAULT_MAX_STEPS);
  const failures = [];

  const onSnapshot = spec.invariants.length === 0 ? undefined : (snapshot) => {
    const env = environmentOf(snapshot, defined);
    for (const invariant of spec.invariants) {
      if (holds(invariant, env, 'siempre')) continue;
      failures.push(`en el instante ${snapshot.instant} no se cumple "siempre: ${invariant.source}" (${explain(invariant.tree, env).join(', ')})`);
      return true;
    }
    return false;
  };
  const result = run(program, { seed, policy, maxSteps, onSnapshot, onEntries });
  const done = (extra) => ({
    failures: extra ? [...failures, extra] : failures,
    outcome: result.outcome,
    instant: result.snapshot?.instant ?? 0,
    program,
  });

  if (result.outcome === 'engine-error') return done(`error interno del motor: ${result.message}`);
  if (result.outcome === 'compile-error') {
    if (spec.expectation.kind !== 'compile-error') return done(`no compila: ${result.message}`);
    const { text } = spec.expectation;
    return done(text === null || result.message.includes(text) ? null
      : `el error de compilación es "${result.message}" y se esperaba uno que dijera "${text}"`);
  }
  if (spec.expectation.kind === 'compile-error') return done('se esperaba un error de compilación y el programa compiló');
  if (result.outcome === 'stopped') return done(null);

  const { snapshot } = result;
  const wrongOutcome = outcomeFailure(spec.expectation, result);
  if (wrongOutcome) failures.push(wrongOutcome);

  const errors = snapshot.processes.filter((p) => p.error !== null);
  if (spec.runtimeError !== null) {
    if (!errors.some((p) => p.error.includes(spec.runtimeError))) {
      failures.push(`se esperaba un error de ejecución que dijera "${spec.runtimeError}"${errors.length ? ` y hubo: ${errors.map((p) => p.error).join('; ')}` : ' y no hubo ninguno'}`);
    }
  } else {
    for (const p of errors) failures.push(`error de ejecución en ${p.name}, línea ${p.line}: ${p.error}`);
  }

  // los valores finales solo dicen algo si la ejecución llegó adonde tenía que llegar
  if (!wrongOutcome) {
    const env = environmentOf(snapshot, defined);
    // "Monitor.var=valor" vale para las cantidades que trae el archivo, no para otras constantes
    for (const f of varied ? [] : (spec.expectation.legacyFinals ?? [])) {
      const actual = snapshot.monitors.find((m) => m.name === f.monitor)?.vars.find((v) => v.name === f.variable)?.value;
      if (actual === undefined) throw new SpecError(`"espera:" nombra ${f.monitor}.${f.variable}, que no existe`);
      if (actual !== f.value) failures.push(`al final ${f.monitor}.${f.variable} vale ${actual} y se esperaba ${f.value}`);
    }
    for (const final of spec.finals) {
      if (!holds(final, env, 'final')) {
        failures.push(`al final no se cumple "final: ${final.source}" (${explain(final.tree, env).join(', ')})`);
      }
    }
  }

  // las líneas sin proceso son avisos del simulador (salida recortada), no del programa
  const lines = snapshot.output.filter((l) => l.process !== '').map((l) => l.text);
  for (const check of spec.output) {
    const failure = outputFailure(check, lines);
    if (failure) failures.push(failure);
  }
  return done(null);
}

/**
 * Todas las ejecuciones de un caso.
 *
 * @param {string} code texto del archivo .mon
 * @param {object} [options]
 * @param {number} [options.seeds] semillas si el caso no pide una cantidad (0, 1, 2...)
 * @param {number} [options.onlySeed] corre solo esa semilla (para repetir una falla)
 * @param {Array<'RANDOM'|'ROUND_ROBIN'>} [options.policies] fuerza las políticas de turnos
 * @param {Readonly<Record<string, number>>} [options.constants] corre solo con esas constantes
 * @param {(entries: object[]) => void} [options.onEntries] eventos de cada instante (traza)
 * @returns {object} `status`: 'ok', 'failed', 'defect-detected', 'defect-missed' o 'invalid'
 */
export function runCase(code, { seeds = DEFAULT_SEEDS, onlySeed, policies, constants, onEntries } = {}) {
  const started = performance.now();
  const spec = parseDirectives(code);
  const report = {
    title: spec.title, origin: spec.origin, defect: spec.defect, status: 'ok',
    runs: 0, failed: 0, failures: [], problems: spec.problems.map((p) => `línea ${p.line}: ${p.message}`), ms: 0,
  };
  const finish = (status) => ({ ...report, status, ms: Math.round(performance.now() - started) });
  if (report.problems.length > 0) return finish('invalid');

  const seedList = onlySeed !== undefined ? [onlySeed]
    : Array.from({ length: spec.seeds ?? seeds }, (_, i) => i);
  const policyList = policies ?? spec.policies ?? ALL_POLICIES;
  try {
    for (const combination of constants ? [constants] : constantCombinations(spec.constants)) {
      for (const seed of seedList) {
        for (const policy of policyList) {
          const result = checkRun(spec, code, { seed, policy, constants: combination, onEntries });
          report.runs++;
          if (result.failures.length === 0) continue;
          report.failed++;
          // con las primeras alcanza para entender qué pasa; el resto se cuenta
          if (report.failures.length < 3) {
            report.failures.push({ seed, policy, constants: combination, instant: result.instant, messages: result.failures, program: result.program });
          }
        }
      }
    }
  } catch (e) {
    if (!(e instanceof SpecError)) throw e;
    report.problems.push(e.message);
    return finish('invalid');
  }
  if (spec.defect !== null) return finish(report.failed > 0 ? 'defect-detected' : 'defect-missed');
  return finish(report.failed === 0 ? 'ok' : 'failed');
}
