#!/usr/bin/env node
// Corredor de casos: programas de la práctica, de parciales o de las clases que declaran en
// sus primeras líneas qué tiene que pasar, y se corren con muchas semillas y con las dos
// políticas de turnos sobre el motor COMPILADO (el que usan los alumnos).
//
//   node scripts/casos.mjs                      todos (casos/ y ejemplos/)
//   node scripts/casos.mjs practica             los de una carpeta, un archivo o los que
//   node scripts/casos.mjs ej7 cancha           contengan esas palabras en la ruta
//   node scripts/casos.mjs --rapido             5 semillas por caso   (mientras se escribe)
//   node scripts/casos.mjs --a-fondo            200 semillas por caso (antes de entregar)
//   node scripts/casos.mjs --semillas 80        esa cantidad
//   node scripts/casos.mjs <caso> --semilla 4 --turnos azar --traza     repetir una falla
//   node scripts/casos.mjs --nuevo practica/p3-ej5                      caso nuevo desde la plantilla
//   node scripts/casos.mjs --json informe.json  además guarda el resultado en un archivo
//
// Termina con código 1 si algún caso falla o está mal escrito. Formato de un caso:
// casos/LEEME.md. Variable URL: dirección del simulador para los enlaces de las fallas
// (por defecto http://localhost:5173/).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { runCase } from './casos/check.mjs';
import { DEFAULT_SEEDS } from './casos/directives.mjs';
import { ROOT } from './casos/engine.mjs';
import { allPassed, formatCase, formatEntry, formatSummary, POLICY_PARAM } from './casos/report.mjs';

/** Carpetas que se recorren si no se nombra ninguna. */
const DEFAULT_DIRS = ['casos', 'ejemplos'];
/** Lo que no es un caso: versiones viejas de los ejemplos y la plantilla. */
const SKIPPED = [join('ejemplos', 'anteriores'), join('casos', 'plantilla.mon')];
const TEMPLATE = join(ROOT, 'casos', 'plantilla.mon');
const MAX_THREADS = 4;

if (!isMainThread) {
  // un hilo de trabajo: recibe casos de a uno y devuelve su resultado
  parentPort.on('message', ({ index, code, options }) => {
    parentPort.postMessage({ index, report: runCase(code, options) });
  });
} else {
  process.exitCode = await main(process.argv.slice(2));
}

function fail(message) {
  console.error(message);
  return 1;
}

/** Todos los .mon debajo de una ruta, en orden alfabético. */
function casesUnder(path) {
  if (SKIPPED.some((s) => relative(ROOT, path) === s)) return [];
  if (statSync(path).isFile()) return path.endsWith('.mon') ? [path] : [];
  return readdirSync(path).sort().flatMap((name) => casesUnder(join(path, name)));
}

/** Los archivos que piden los argumentos: rutas que existen, o palabras que filtran por ruta. */
function selectCases(args) {
  const paths = [];
  const words = [];
  for (const arg of args) {
    const candidate = [resolve(arg), join(ROOT, arg)].find((p) => existsSync(p));
    if (candidate) paths.push(candidate);
    else words.push(arg);
  }
  const roots = paths.length > 0 ? paths : DEFAULT_DIRS.map((d) => join(ROOT, d)).filter((d) => existsSync(d));
  return [...new Set(roots.flatMap(casesUnder))]
    .filter((file) => words.every((w) => relative(ROOT, file).includes(w)));
}

function createCase(target) {
  const path = join(ROOT, 'casos', target.endsWith('.mon') ? target : `${target}.mon`);
  if (existsSync(path)) return fail(`Ya existe ${relative(ROOT, path)}.`);
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(TEMPLATE, path);
  console.log(`Caso nuevo: ${relative(ROOT, path)}\nCompletá el programa y sus directivas, y probalo con:\n  node scripts/casos.mjs ${relative(ROOT, path)} --rapido`);
  return 0;
}

/** Corre los casos en hilos de trabajo y entrega cada resultado apenas está, en orden. */
function runInThreads(jobs, threads, onReport) {
  return new Promise((done, reject) => {
    const reports = new Array(jobs.length);
    let next = 0;
    let shown = 0;
    let finished = 0;
    const workers = Array.from({ length: threads }, () => new Worker(new URL(import.meta.url)));
    const feed = (worker) => {
      if (next < jobs.length) {
        worker.postMessage({ index: next, code: jobs[next].code, options: jobs[next].options });
        next++;
      }
    };
    for (const worker of workers) {
      worker.on('error', reject);
      worker.on('message', ({ index, report }) => {
        reports[index] = report;
        finished++;
        while (shown < jobs.length && reports[shown]) { onReport(shown, reports[shown]); shown++; }
        if (finished === jobs.length) {
          for (const w of workers) w.terminate();
          done(reports);
        } else {
          feed(worker);
        }
      });
      feed(worker);
    }
  });
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        semillas: { type: 'string' },
        rapido: { type: 'boolean' },
        'a-fondo': { type: 'boolean' },
        semilla: { type: 'string' },
        turnos: { type: 'string' },
        constante: { type: 'string', multiple: true },
        traza: { type: 'boolean' },
        json: { type: 'string' },
        hilos: { type: 'string' },
        'sin-enlaces': { type: 'boolean' },
        nuevo: { type: 'string' },
        ayuda: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    return fail(`${e.message}\nUso: node scripts/casos.mjs [rutas o palabras] [--rapido | --a-fondo | --semillas N] [--semilla S --turnos azar|ronda --traza]`);
  }
  const { values: flags, positionals } = parsed;
  if (flags.ayuda) {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 19).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  if (flags.nuevo) return createCase(flags.nuevo);

  const number = (text, name) => {
    if (text === undefined) return undefined;
    if (!/^\d+$/.test(text)) throw new Error(`--${name} necesita un número y dice "${text}"`);
    return Number(text);
  };
  const options = {};
  let threads;
  try {
    options.seeds = number(flags.semillas, 'semillas') ?? (flags.rapido ? 5 : flags['a-fondo'] ? 200 : DEFAULT_SEEDS);
    options.onlySeed = number(flags.semilla, 'semilla');
    threads = number(flags.hilos, 'hilos');
    if (flags.turnos !== undefined) {
      const policy = Object.keys(POLICY_PARAM).find((p) => POLICY_PARAM[p] === flags.turnos);
      if (!policy) throw new Error(`--turnos va con azar o ronda, y dice "${flags.turnos}"`);
      options.policies = [policy];
    }
    if (flags.constante) {
      options.constants = {};
      for (const pair of flags.constante) {
        const m = /^([\p{L}_][\p{L}\p{N}_]*)=(\d+)$/u.exec(pair);
        if (!m) throw new Error(`--constante va como NOMBRE=numero, y dice "${pair}"`);
        options.constants[m[1]] = Number(m[2]);
      }
    }
  } catch (e) {
    return fail(e.message);
  }
  if (flags.traza && options.onlySeed === undefined) return fail('--traza necesita --semilla: muestra los eventos de una sola ejecución.');

  const files = selectCases(positionals);
  if (files.length === 0) return fail('No hay ningún caso con esas rutas o palabras.');

  const baseUrl = process.env.URL ?? 'http://localhost:5173/';
  const format = { baseUrl, links: !flags['sin-enlaces'] };
  // dentro del repositorio, la ruta desde la raíz; un archivo de afuera, tal como está
  const label = (file) => {
    const inside = relative(ROOT, file);
    return inside.startsWith('..') ? file : inside.split(sep).join('/');
  };
  const started = performance.now();
  const seedsText = options.onlySeed !== undefined ? `semilla ${options.onlySeed}` : `${options.seeds} semillas por caso, salvo los que piden otra cantidad`;
  console.log(`Casos sobre el motor compilado (${seedsText}):`);

  let reports;
  const show = (index, report) => { for (const line of formatCase(label(files[index]), report, format)) console.log(line); };
  const jobs = files.map((file) => ({ code: readFileSync(file, 'utf8'), options }));
  threads = Math.min(threads ?? Math.min(availableParallelism(), MAX_THREADS), jobs.length);
  if (flags.traza || threads <= 1) {
    reports = jobs.map((job, index) => {
      const trace = [];
      const report = runCase(job.code, flags.traza ? { ...options, onEntries: (entries) => trace.push(...entries) } : options);
      show(index, report);
      if (flags.traza) {
        console.log('             eventos (instante, tipo, mensaje):');
        for (const entry of trace) console.log(`           ${formatEntry(entry)}`);
      }
      return report;
    });
  } else {
    reports = await runInThreads(jobs, threads, show);
  }

  console.log(formatSummary(reports, performance.now() - started));
  if (flags.json) {
    // sin el texto del programa de cada falla: ya está en el archivo del caso
    const data = reports.map((r, i) => ({
      path: label(files[i]),
      ...r,
      failures: r.failures.map((f) => ({ seed: f.seed, policy: f.policy, constants: f.constants, instant: f.instant, messages: f.messages })),
    }));
    writeFileSync(flags.json, `${JSON.stringify(data, null, 2)}\n`);
  }
  return allPassed(reports) ? 0 : 1;
}
