// Tests de punta a punta del comando: se lanza `node scripts/casos.mjs` como lo lanza una
// persona y se mira lo que imprime, el código de salida y los archivos que deja.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT } from './engine.mjs';

const CLI = join(ROOT, 'scripts', 'casos.mjs');
const dir = mkdtempSync(join(tmpdir(), 'casos-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** Escribe un caso en la carpeta temporal y devuelve su ruta. */
function fixture(name, lines) {
  const path = join(dir, name);
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

function casos(args, env = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

/** La salida sin los tiempos, que cambian de una corrida a otra. */
const withoutTimes = (text) => text.replace(/\d+,\d s/g, '_ s');

const GOOD = fixture('bien.mon', [
  '// Contador protegido',
  '// espera: fin',
  '// final: M.total == N',
  '// constantes: N=1..3',
  '#define N 2',
  'monitor M { int total = 0; procedure sumar() { total++; } }',
  'process P[id: 0..N-1] { M.sumar(); }',
]);

const buffer = (guard) => [
  '// espera: fin',
  '// siempre: Buffer.cantidad >= 0 and Buffer.cantidad <= 1',
  '#define N 3',
  'monitor Buffer { int cantidad = 0; cond no_lleno, no_vacio;',
  `  procedure depositar() { ${guard} (cantidad == 1) wait(no_lleno); cantidad++; signal(no_vacio); }`,
  `  procedure retirar() { ${guard} (cantidad == 0) wait(no_vacio); cantidad--; signal(no_lleno); } }`,
  'process Productor[id: 0..N-1] { for (1..3) { Buffer.depositar(); } }',
  'process Consumidor[id: 0..N-1] { for (1..3) { Buffer.retirar(); } }',
];
const BROKEN = fixture('falla.mon', ['// Buffer con if: áéí', ...buffer('if')]);
const DEFECT = fixture('defecto.mon', ['// Buffer con if', '// defecto: espera con if en lugar de while', ...buffer('if')]);
const TYPO = fixture('mal.mon', ['// Con un error de tipeo', '// espera: fin', '// siempe: M.x >= 0', 'monitor M { int x = 0; procedure f() { x++; } }', 'process P { M.f(); }']);

test('aPassingCaseExitsWithZeroAndCountsItsRuns', () => {
  const { code, out, err } = casos([GOOD, '--semillas', '4']);
  assert.equal(code, 0, err);
  assert.match(out, /^Casos sobre el motor compilado \(4 semillas por caso/);
  assert.match(out, new RegExp(`  OK      ${GOOD.replace(/[.\\]/g, '\\$&')}  \\(24 ejecuciones, `), '3 valores de N × 4 semillas × 2 políticas');
  assert.match(out, /1 caso · 1 bien · 24 ejecuciones · \d+,\d s\n$/);
});

test('aFailingCaseExitsWithOneAndSaysHowToRepeatIt', () => {
  const { code, out } = casos([BROKEN, '--semillas', '40'], { URL: 'http://127.0.0.1:9999/' });
  assert.equal(code, 1);
  assert.match(out, / {2}FALLA {3}.*falla\.mon {2}fallaron \d+ de 80 ejecuciones/);
  assert.match(out, /- en el instante \d+ no se cumple "siempre: Buffer\.cantidad >= 0 and Buffer\.cantidad <= 1"/);
  assert.match(out, /1 caso · 0 bien · 1 con fallas · 80 ejecuciones/);

  // el comando que propone repite exactamente esa ejecución y muestra sus eventos
  const repeat = /repetir: {2}node scripts\/casos\.mjs (\S+) --semilla (\d+) --turnos (azar|ronda) --traza/.exec(out);
  assert.ok(repeat, out);
  const again = casos([repeat[1], '--semilla', repeat[2], '--turnos', repeat[3], '--traza']);
  assert.equal(again.code, 1);
  assert.match(again.out, /falló 1 de 1 ejecución\n/);
  assert.match(again.out, /eventos \(instante, tipo, mensaje\):\n\s+1 {2}\S+/);
  assert.equal(casos([repeat[1], '--semilla', repeat[2], '--turnos', repeat[3], '--traza']).out.replace(/\d+,\d s/g, ''), again.out.replace(/\d+,\d s/g, ''), 'misma semilla, misma traza');

  // el enlace lleva el programa entero, la semilla y los turnos, en la dirección pedida
  const link = /ver en el simulador: {2}(http:\/\/127\.0\.0\.1:9999\/#\S+)/.exec(out);
  assert.ok(link, out);
  const params = new URLSearchParams(new URL(link[1]).hash.slice(1));
  assert.equal(params.get('nombre'), 'Buffer con if: áéí');
  assert.equal(params.get('semilla'), repeat[2]);
  assert.equal(params.get('turnos'), repeat[3]);
  assert.equal(Buffer.from(params.get('codigo'), 'base64url').toString('utf8'), readFileSync(BROKEN, 'utf8'));
  assert.doesNotMatch(casos([BROKEN, '--semillas', '40', '--sin-enlaces']).out, /ver en el simulador/);
});

test('aKnownDefectPassesOnlyWhileTheCaseDetectsIt', () => {
  const detected = casos([DEFECT, '--semillas', '40']);
  assert.equal(detected.code, 0);
  assert.match(detected.out, / {2}DEFECTO .*defecto\.mon {2}detectado en \d+ de 80 ejecuciones: espera con if en lugar de while/);
  assert.match(detected.out, /1 caso · 0 bien · 1 defecto conocido detectado/);

  const missed = casos([DEFECT, '--semilla', '0', '--turnos', 'ronda']);
  assert.equal(missed.code, 1, 'con una sola ejecución en ronda no aparece');
  assert.match(missed.out, /no se detectó el defecto en 1 ejecución:/);
});

test('aBadlyWrittenCaseIsReportedWithItsLine', () => {
  const { code, out } = casos([TYPO]);
  assert.equal(code, 1);
  assert.match(out, / {2}MAL {5}.*mal\.mon {2}el caso está mal escrito/);
  assert.match(out, /línea 3: "siempe:" no es una directiva; ¿quisiste escribir "siempre:"\?/);
  assert.match(out, /1 caso · 0 bien · 1 mal escrito · 0 ejecuciones/);
});

test('severalCasesKeepTheirOrderWithOneOrManyThreads', () => {
  const one = casos([dir, '--semillas', '10', '--hilos', '1']);
  const many = casos([dir, '--semillas', '10', '--hilos', '3']);
  assert.equal(one.code, 1);
  assert.equal(withoutTimes(many.out), withoutTimes(one.out));
  const order = [...one.out.matchAll(/(\w+)\.mon/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(order)], ['bien', 'defecto', 'falla', 'mal'], 'en orden alfabético');
  assert.match(one.out, /4 casos · 1 bien · 1 defecto conocido detectado · 1 con fallas · 1 mal escrito/);
});

test('theJsonReportHasOneEntryPerCase', () => {
  const file = join(dir, 'informe.json');
  casos([dir, '--semillas', '10', '--json', file]);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(data.map((d) => d.status), ['ok', 'defect-detected', 'failed', 'invalid']);
  const failed = data[2];
  assert.equal(failed.runs, 20);
  assert.ok(failed.failures.length > 0 && failed.failures.length <= 3);
  assert.deepEqual(Object.keys(failed.failures[0]).sort(), ['constants', 'instant', 'messages', 'policy', 'seed']);
});

test('constantsFromTheCommandLineReplaceTheOnesOfTheFile', () => {
  const { code, out } = casos([GOOD, '--semillas', '2', '--constante', 'N=7']);
  assert.equal(code, 0, out);
  assert.match(out, /\(4 ejecuciones, /, 'un solo valor de N × 2 semillas × 2 políticas');
});

test('wordsFilterTheCasesOfTheRepository', () => {
  const { code, out } = casos(['ej5', '--rapido']);
  assert.equal(code, 0, out);
  assert.match(out, /OK {6}casos\/explicacion-3\/ej5-partido\.mon/);
  assert.match(out, /DEFECTO casos\/explicacion-3\/ej5-ultimo-sin-jugar\.mon/);
  assert.match(out, /^2 casos · /m);
});

test('theTemplateAndTheOldExamplesAreNotCases', () => {
  const { out } = casos(['--rapido', '--hilos', '2']);
  assert.doesNotMatch(out, /plantilla\.mon|ejemplos\/anteriores/);
});

test('newCopiesTheTemplateAndRefusesToOverwrite', (t) => {
  const folder = `_prueba-${process.pid}`;
  t.after(() => rmSync(join(ROOT, 'casos', folder), { recursive: true, force: true }));
  const created = casos(['--nuevo', `${folder}/ej1`]);
  assert.equal(created.code, 0, created.err);
  assert.match(created.out, new RegExp(`Caso nuevo: casos/${folder}/ej1\\.mon`));
  const path = join(ROOT, 'casos', folder, 'ej1.mon');
  assert.equal(readFileSync(path, 'utf8'), readFileSync(join(ROOT, 'casos', 'plantilla.mon'), 'utf8'));
  // la plantilla, tal como sale, ya es un caso que pasa
  assert.equal(casos([path, '--rapido']).code, 0);
  const second = casos(['--nuevo', `${folder}/ej1`]);
  assert.equal(second.code, 1);
  assert.match(second.err, /Ya existe/);
});

test('wrongArgumentsExplainThemselves', () => {
  const cases = [
    [['--turnos', 'otro', GOOD], /--turnos va con azar o ronda, y dice "otro"/],
    [['--semillas', 'muchas', GOOD], /--semillas necesita un número y dice "muchas"/],
    [['--traza', GOOD], /--traza necesita --semilla/],
    [['--constante', 'N', GOOD], /--constante va como NOMBRE=numero/],
    [['no-existe-ningun-caso-asi'], /No hay ningún caso con esas rutas o palabras/],
    [['--inventada'], /Uso: node scripts\/casos\.mjs/],
  ];
  for (const [args, message] of cases) {
    const { code, err } = casos(args);
    assert.equal(code, 1, args.join(' '));
    assert.match(err, message);
  }
  const help = casos(['--ayuda']);
  assert.equal(help.code, 0);
  assert.match(help.out, /node scripts\/casos\.mjs --rapido/);
});
