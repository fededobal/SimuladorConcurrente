// Lo que un caso declara que tiene que pasar. Va en los comentarios del principio del
// archivo .mon, una directiva por línea:
//
//   // Práctica 3, ejercicio 4: cancha de fútbol
//   // origen: Práctica 3, ejercicio 4
//   // espera: fin
//   // final: Cancha.cant == N
//   // siempre: Cancha.cant >= 0 and Cancha.cant <= N
//   // salida: "empieza el partido" antes de "me voy"
//   // semillas: 100
//   // constantes: N=1..8
//
// El formato de una sola línea de ejemplos/ ("// espera: fin Monitor.var=valor ...") sigue
// valiendo: los ejemplos del menú se corren con el mismo comando. La referencia completa
// está en casos/LEEME.md.

import { ExpressionError, parseExpression } from './expression.mjs';

/** Semillas por caso si el archivo no dice otra cosa: las mismas 25 que usa ExamplesTest. */
export const DEFAULT_SEEDS = 25;
/** Tope de instantes de una ejecución que tiene que terminar. */
export const DEFAULT_MAX_STEPS = 20000;
/** Instantes que se recorren de un programa que no tiene que terminar. */
export const ENDLESS_MAX_STEPS = 1000;
/** Tope de combinaciones de valores de las constantes de un caso. */
export const MAX_CONSTANT_COMBINATIONS = 64;

const KEYS = ['espera', 'final', 'siempre', 'salida', 'error', 'semillas', 'turnos', 'pasos', 'constantes', 'defecto', 'origen'];
const POLICY_NAMES = { azar: ['RANDOM'], ronda: ['ROUND_ROBIN'], ambos: ['RANDOM', 'ROUND_ROBIN'] };

/** Distancia de edición: para avisar de "siempe:" en vez de dejarla pasar como comentario. */
function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

function quoted(text) {
  const m = /^"([^"]*)"$/.exec(text.trim());
  return m ? m[1] : null;
}

/** "fin", "deadlock", "no termina", "no compila [\"texto\"]", "fin salvo A, B" y los Monitor.var=valor. */
function parseExpectation(text, problem) {
  const lower = text.toLowerCase();
  if (lower === 'deadlock') return { kind: 'deadlock' };
  if (lower === 'no termina') return { kind: 'endless' };
  if (lower.startsWith('no compila')) {
    const rest = text.slice('no compila'.length).trim();
    const fragment = rest === '' ? null : quoted(rest);
    if (rest !== '' && fragment === null) problem('después de "no compila" va, entre comillas, parte del mensaje esperado');
    return { kind: 'compile-error', text: fragment };
  }
  if (lower === 'fin' || lower.startsWith('fin ')) {
    const rest = text.slice(3).trim();
    if (rest.toLowerCase().startsWith('salvo')) {
      const except = rest.slice(5).split(',').map((n) => n.trim()).filter(Boolean);
      if (except.length === 0) problem('después de "fin salvo" van los procesos que quedan dormidos, separados por comas');
      return { kind: 'finished', except, legacyFinals: [] };
    }
    // formato de ejemplos/: Monitor.var=valor, partido en el primer '.' fuera de corchetes y el primer '='
    const legacyFinals = [];
    for (const part of rest.split(/\s+/).filter(Boolean)) {
      const m = /^([^.=]+(?:\[[^\]]*\])?)\.([^=]+)=(.*)$/.exec(part);
      if (!m) { problem(`no se entiende "${part}": se esperaba Monitor.variable=valor`); continue; }
      legacyFinals.push({ monitor: m[1], variable: m[2], value: m[3] });
    }
    return { kind: 'finished', except: [], legacyFinals };
  }
  problem(`"${text}" no es un desenlace: va fin, fin salvo <procesos>, deadlock, no termina o no compila`);
  return { kind: 'finished', except: [], legacyFinals: [] };
}

/** contiene "t" · no contiene "t" · N lineas · "a" antes de "b" */
function parseOutputCheck(text, problem) {
  let m = /^(no\s+)?contiene\s+(.+)$/i.exec(text);
  if (m && quoted(m[2]) !== null) return { kind: m[1] ? 'not-contains' : 'contains', text: quoted(m[2]) };
  m = /^(\d+)\s+l[ií]neas?$/i.exec(text);
  if (m) return { kind: 'lines', count: Number(m[1]) };
  m = /^("[^"]*")\s+antes\s+de\s+("[^"]*")$/i.exec(text);
  if (m) return { kind: 'before', first: quoted(m[1]), then: quoted(m[2]) };
  problem(`no se entiende la directiva de salida "${text}": va contiene "t", no contiene "t", N líneas o "a" antes de "b"`);
  return null;
}

/** "N=1..6, M=2,4" → { N: [1,2,3,4,5,6], M: [2,4] } */
function parseConstants(text, problem) {
  const constants = {};
  for (const part of text.split(/[;,]\s*(?=[\p{L}_][\p{L}\p{N}_]*\s*=)/u)) {
    const m = /^([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(.+)$/u.exec(part.trim());
    if (!m) { problem(`no se entiende "${part.trim()}": va NOMBRE=1..6 o NOMBRE=2,4,8`); continue; }
    const values = [];
    for (const piece of m[2].split(',').map((p) => p.trim()).filter(Boolean)) {
      const range = /^(\d+)\.\.(\d+)$/.exec(piece);
      if (range) {
        for (let v = Number(range[1]); v <= Number(range[2]) && values.length <= MAX_CONSTANT_COMBINATIONS; v++) values.push(v);
      } else if (/^\d+$/.test(piece)) {
        values.push(Number(piece));
      } else {
        problem(`"${piece}" no es un valor para la constante ${m[1]}: va un número o un rango 1..6`);
      }
    }
    if (values.length > 0) constants[m[1]] = values;
  }
  return constants;
}

function positiveInteger(text, key, problem) {
  if (/^\d+$/.test(text) && Number(text) > 0) return Number(text);
  problem(`"${key}:" necesita un número mayor que cero y dice "${text}"`);
  return null;
}

/**
 * Lee las directivas de un caso.
 *
 * @param {string} code texto completo del archivo .mon
 * @returns {object} la especificación; `problems` lista lo que está mal escrito (con línea)
 */
export function parseDirectives(code) {
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  const spec = {
    title: (lines[0] ?? '').replace(/^\/\/\s*/, '').trim(),
    origin: null,
    expectation: null,
    runtimeError: null,
    finals: [],
    invariants: [],
    output: [],
    seeds: null,
    policies: null,
    maxSteps: null,
    constants: {},
    defect: null,
    problems: [],
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '') continue;
    // las directivas viven en los comentarios del principio: después de la primera línea de
    // código, un "// final: ..." es un comentario del programa
    if (!line.startsWith('//')) break;
    const m = /^\/\/\s*([\p{L}]+)\s*:\s*(.*)$/u.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const text = m[2].trim();
    const problem = (message) => spec.problems.push({ line: i + 1, message });
    if (!KEYS.includes(key)) {
      const near = KEYS.find((k) => editDistance(k, key) <= (k.length > 5 ? 2 : 1));
      if (near && i > 0) problem(`"${m[1]}:" no es una directiva; ¿quisiste escribir "${near}:"?`);
      continue;
    }
    const expression = () => {
      try {
        return { source: text, line: i + 1, tree: parseExpression(text) };
      } catch (e) {
        if (!(e instanceof ExpressionError)) throw e;
        problem(`"${key}: ${text}": ${e.message}`);
        return null;
      }
    };
    switch (key) {
      case 'espera':
        if (spec.expectation) problem('hay más de una directiva "espera:"');
        spec.expectation = parseExpectation(text, problem);
        break;
      case 'final': { const e = expression(); if (e) spec.finals.push(e); break; }
      case 'siempre': { const e = expression(); if (e) spec.invariants.push(e); break; }
      case 'salida': { const c = parseOutputCheck(text, problem); if (c) spec.output.push({ ...c, line: i + 1 }); break; }
      case 'error':
        spec.runtimeError = quoted(text);
        if (spec.runtimeError === null) problem('"error:" lleva, entre comillas, parte del mensaje del error de ejecución esperado');
        break;
      case 'semillas': spec.seeds = positiveInteger(text, key, problem); break;
      case 'pasos': spec.maxSteps = positiveInteger(text, key, problem); break;
      case 'turnos':
        spec.policies = POLICY_NAMES[text.toLowerCase()] ?? null;
        if (!spec.policies) problem(`"turnos:" va con azar, ronda o ambos, y dice "${text}"`);
        break;
      case 'constantes': Object.assign(spec.constants, parseConstants(text, problem)); break;
      case 'defecto': spec.defect = text || 'defecto conocido'; break;
      case 'origen': spec.origin = text; break;
      default: break;
    }
  }

  if (!spec.expectation) {
    spec.problems.push({ line: 1, message: 'falta la directiva "// espera:" (fin, fin salvo <procesos>, deadlock, no termina o no compila)' });
    spec.expectation = { kind: 'finished', except: [], legacyFinals: [] };
  }
  const combinations = Object.values(spec.constants).reduce((n, values) => n * values.length, 1);
  if (combinations > MAX_CONSTANT_COMBINATIONS) {
    spec.problems.push({ line: 1, message: `"constantes:" pide ${combinations} combinaciones y el tope es ${MAX_CONSTANT_COMBINATIONS}` });
  }
  return spec;
}

/** Constantes del programa: cada línea "#define NOMBRE valor". */
export function constantsOf(code) {
  const constants = {};
  for (const m of code.matchAll(/^[ \t]*#define[ \t]+([\p{L}_][\p{L}\p{N}_]*)[ \t]+(\d+)/gmu)) {
    constants[m[1]] = Number(m[2]);
  }
  return constants;
}

/** El programa con otras cantidades en sus `#define`, como hace el menú Constantes. */
export function withConstants(code, values) {
  return code.replace(/^([ \t]*#define[ \t]+)([\p{L}_][\p{L}\p{N}_]*)([ \t]+)\d+/gmu,
    (all, head, name, gap) => (Object.hasOwn(values, name) ? `${head}${name}${gap}${values[name]}` : all));
}

/** Todas las combinaciones de valores que pide "constantes:"; una sola, vacía, si no pide. */
export function constantCombinations(constants) {
  let combinations = [{}];
  for (const [name, values] of Object.entries(constants)) {
    combinations = combinations.flatMap((c) => values.map((v) => ({ ...c, [name]: v })));
  }
  return combinations.slice(0, MAX_CONSTANT_COMBINATIONS);
}
