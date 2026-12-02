// Tests del corredor de casos: programas chicos corridos de verdad en el motor compilado.
// Se corren con: node --test scripts/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRun, runCase } from './check.mjs';
import { parseDirectives } from './directives.mjs';
import { run } from './engine.mjs';

/** Un caso: título, directivas y programa. */
const caseOf = (directives, program) => ['// caso de prueba', ...directives.map((d) => `// ${d}`), program].join('\n');

const COUNTER = `#define N 4
monitor M { int total = 0; procedure sumar() { total++; } }
process P[id: 0..N-1] { M.sumar(); write("sumé ", id); }`;

/** Buffer de un lugar; con `guard` = "if" un productor despertado puede pisar un dato sin consumir. */
const buffer = (guard) => `#define N 3
monitor Buffer { int cantidad = 0; cond no_lleno, no_vacio;
  procedure depositar() { ${guard} (cantidad == 1) wait(no_lleno); cantidad++; signal(no_vacio); }
  procedure retirar() { ${guard} (cantidad == 0) wait(no_vacio); cantidad--; signal(no_lleno); } }
process Productor[id: 0..N-1] { for (1..3) { Buffer.depositar(); } }
process Consumidor[id: 0..N-1] { for (1..3) { Buffer.retirar(); } }`;

const SERVER = `monitor Cola1 { int pendientes = 0; int hechos = 0; cond hay;
  procedure pedir() { pendientes++; signal(hay); }
  procedure tomar() { while (pendientes == 0) wait(hay); pendientes--; hechos++; } }
process Cliente[id: 0..2] { Cola1.pedir(); }
process Servidor { while (true) { Cola1.tomar(); } }`;

test('aCorrectProgramPassesWithEverySeedAndBothPolicies', () => {
  const report = runCase(caseOf(['espera: fin', 'final: M.total == N', 'siempre: M.total <= N', 'salida: 4 líneas'], COUNTER), { seeds: 10 });
  assert.equal(report.status, 'ok', JSON.stringify(report.failures));
  assert.equal(report.runs, 20, '10 semillas × 2 políticas de turnos');
  assert.equal(report.failed, 0);
});

test('theOneLineFormatOfTheExamplesChecksFinalValues', () => {
  assert.equal(runCase(caseOf(['espera: fin M.total=4'], COUNTER), { seeds: 3 }).status, 'ok');
  const report = runCase(caseOf(['espera: fin M.total=5'], COUNTER), { seeds: 3 });
  assert.equal(report.status, 'failed');
  assert.match(report.failures[0].messages[0], /al final M\.total vale 4 y se esperaba 5/);
});

test('anInvariantBrokenInSomeInterleavingsIsFoundAndExplained', () => {
  const directives = ['espera: fin', 'siempre: Buffer.cantidad >= 0 and Buffer.cantidad <= 1'];
  assert.equal(runCase(caseOf(directives, buffer('while')), { seeds: 40 }).status, 'ok');

  const report = runCase(caseOf(directives, buffer('if')), { seeds: 40 });
  assert.equal(report.status, 'failed');
  assert.ok(report.failed > 0 && report.failed < report.runs, `falla solo en algunos entrelazados: ${report.failed} de ${report.runs}`);
  const [first] = report.failures;
  assert.match(first.messages[0], /^en el instante \d+ no se cumple "siempre: Buffer\.cantidad >= 0 and Buffer\.cantidad <= 1" \(Buffer\.cantidad = (2|-1)\)$/);

  // la falla se repite con la misma semilla y la misma política: es lo que permite verla en el simulador
  const again = runCase(caseOf(directives, buffer('if')), { onlySeed: first.seed, policies: [first.policy] });
  assert.equal(again.runs, 1);
  assert.deepEqual(again.failures[0].messages, first.messages);
});

test('aKnownDefectCountsAsDetectedOnlyIfSomeRunFails', () => {
  const directives = ['espera: fin', 'siempre: Buffer.cantidad >= 0 and Buffer.cantidad <= 1'];
  const detected = runCase(caseOf([...directives, 'defecto: espera con if'], buffer('if')), { seeds: 40 });
  assert.equal(detected.status, 'defect-detected');
  assert.equal(detected.defect, 'espera con if');
  const missed = runCase(caseOf([...directives, 'defecto: no tiene ninguno'], buffer('while')), { seeds: 5 });
  assert.equal(missed.status, 'defect-missed');
});

test('constantsRunTheCaseWithEachValue', () => {
  const report = runCase(caseOf(['espera: fin', 'final: M.total == N', 'constantes: N=1..5'], COUNTER), { seeds: 2 });
  assert.equal(report.status, 'ok', JSON.stringify(report.failures));
  assert.equal(report.runs, 5 * 2 * 2);
  // el "Monitor.var=valor" de una línea vale para las cantidades del archivo, no para las otras
  assert.equal(runCase(caseOf(['espera: fin M.total=4', 'constantes: N=1..5'], COUNTER), { seeds: 2 }).status, 'ok');
  const one = runCase(caseOf(['espera: fin', 'final: M.total == 2'], COUNTER), { seeds: 1, constants: { N: 2 } });
  assert.equal(one.status, 'ok', JSON.stringify(one.failures));
});

test('finSalvoAcceptsServersLeftAsleep', () => {
  assert.equal(runCase(caseOf(['espera: fin salvo Servidor', 'final: Cola1.hechos == 3'], SERVER), { seeds: 5 }).status, 'ok');
  const plain = runCase(caseOf(['espera: fin'], SERVER), { seeds: 2 });
  assert.match(plain.failures[0].messages[0], /se esperaba que termine y quedó en deadlock en el instante \d+ \(Servidor en Cola1\.hay\)/);
  const wrong = runCase(caseOf(['espera: fin salvo Cliente'], SERVER), { seeds: 2 });
  assert.match(wrong.failures[0].messages[0], /quedaron sin terminar: Servidor en Cola1\.hay/);
});

test('deadlockEndlessAndCompileErrorsCanBeExpected', () => {
  const deadlock = 'monitor M { cond c; procedure f() { wait(c); } }\nprocess P { M.f(); }';
  assert.equal(runCase(caseOf(['espera: deadlock'], deadlock), { seeds: 2 }).status, 'ok');
  assert.match(runCase(caseOf(['espera: deadlock'], COUNTER), { seeds: 1 }).failures[0].messages[0], /se esperaba deadlock y terminó/);

  const endless = 'monitor M { int n = 0; procedure f() { n++; } }\nprocess P { while (true) { M.f(); } }';
  assert.equal(runCase(caseOf(['espera: no termina', 'pasos: 50', 'siempre: M.n >= 0'], endless), { seeds: 2 }).status, 'ok');
  assert.match(runCase(caseOf(['espera: fin', 'pasos: 50'], endless), { seeds: 1 }).failures[0].messages[0], /seguía corriendo después de 50 instantes/);
  assert.match(runCase(caseOf(['espera: no termina', 'pasos: 50'], COUNTER), { seeds: 1 }).failures[0].messages[0], /no tenía que terminar y terminó/);

  const broken = 'monitor M { procedure f() { x = 1; } }\nprocess P { M.f(); }';
  assert.equal(runCase(caseOf(['espera: no compila "Nombre no declarado"'], broken), { seeds: 1 }).status, 'ok');
  assert.match(runCase(caseOf(['espera: no compila "otro mensaje"'], broken), { seeds: 1 }).failures[0].messages[0], /se esperaba uno que dijera "otro mensaje"/);
  assert.match(runCase(caseOf(['espera: fin'], broken), { seeds: 1 }).failures[0].messages[0], /^no compila: Línea \d+: Nombre no declarado/);
  assert.match(runCase(caseOf(['espera: no compila'], COUNTER), { seeds: 1 }).failures[0].messages[0], /el programa compiló/);
});

test('runtimeErrorsFailUnlessTheCaseExpectsThem', () => {
  const division = 'monitor M { int x = 0; procedure f() { x = 10 / x; } }\nprocess P { M.f(); }';
  assert.match(runCase(caseOf(['espera: fin'], division), { seeds: 1 }).failures[0].messages[0], /error de ejecución en P, línea \d+: División por cero/);
  assert.equal(runCase(caseOf(['espera: fin', 'error: "División por cero"'], division), { seeds: 1 }).status, 'ok');
  assert.match(runCase(caseOf(['espera: fin', 'error: "Desborde"'], division), { seeds: 1 }).failures[0].messages[0], /se esperaba un error de ejecución que dijera "Desborde" y hubo: División por cero/);
  assert.match(runCase(caseOf(['espera: fin', 'error: "División"'], COUNTER), { seeds: 1 }).failures[0].messages[0], /y no hubo ninguno/);
});

test('outputChecksLookAtWhatTheProgramWrote', () => {
  const order = (first, then) => `process P { write("${first}"); write("${then}"); }`;
  const failuresOf = (directive, program) => runCase(caseOf(['espera: fin', directive], program), { seeds: 1, policies: ['RANDOM'] }).failures.flatMap((f) => f.messages);
  assert.deepEqual(failuresOf('salida: "abre" antes de "cierra"', order('abre', 'cierra')), []);
  assert.match(failuresOf('salida: "abre" antes de "cierra"', order('cierra', 'abre'))[0], /"cierra" salió antes que "abre"/);
  assert.match(failuresOf('salida: "abre" antes de "cierra"', 'process P { write("cierra"); }')[0], /"cierra" salió antes que "abre"/);
  assert.deepEqual(failuresOf('salida: "abre" antes de "cierra"', 'process P { write("nada"); }'), []);
  assert.match(failuresOf('salida: contiene "listo"', order('a', 'b'))[0], /la salida no contiene "listo"/);
  assert.match(failuresOf('salida: no contiene "ERROR"', order('ERROR: mal', 'b'))[0], /la salida contiene "ERROR": "ERROR: mal"/);
  assert.match(failuresOf('salida: 3 líneas', order('a', 'b'))[0], /la salida tiene 2 líneas y se esperaban 3/);
});

test('aDirectiveThatNamesSomethingMissingMakesTheCaseInvalid', () => {
  const report = runCase(caseOf(['espera: fin', 'siempre: M.totales >= 0'], COUNTER), { seeds: 3 });
  assert.equal(report.status, 'invalid');
  assert.match(report.problems[0], /línea 3, "siempre: M\.totales >= 0": el monitor M no tiene una variable totales/);
  const numeric = runCase(caseOf(['espera: fin', 'final: M.total + 1'], COUNTER), { seeds: 1 });
  assert.match(numeric.problems[0], /tiene que dar verdadero o falso y da 5/);
  const legacy = runCase(caseOf(['espera: fin M.nada=1'], COUNTER), { seeds: 1 });
  assert.match(legacy.problems[0], /"espera:" nombra M\.nada, que no existe/);
  assert.equal(runCase('// sin directivas\nprocess P { skip; }').status, 'invalid');
});

test('theSameSeedAndPolicyGiveTheSameRun', () => {
  const spec = parseDirectives(caseOf(['espera: fin'], buffer('while')));
  const trace = (seed, policy) => {
    const events = [];
    checkRun(spec, caseOf(['espera: fin'], buffer('while')), { seed, policy, onEntries: (entries) => events.push(...entries.map((e) => `${e.instant}:${e.processId}:${e.kind}`)) });
    return events.join(' ');
  };
  assert.equal(trace(11, 'RANDOM'), trace(11, 'RANDOM'));
  assert.equal(trace(11, 'ROUND_ROBIN'), trace(11, 'ROUND_ROBIN'));
  assert.notEqual(trace(11, 'RANDOM'), trace(12, 'RANDOM'), 'otra semilla da otro entrelazado');
});

test('theEngineNeverThrowsThroughRun', () => {
  assert.equal(run('esto no es un programa', { seed: 1 }).outcome, 'compile-error');
  assert.equal(run('', { seed: 1 }).outcome, 'compile-error');
  const stopped = run(COUNTER, { seed: 1, onSnapshot: (s) => s.instant === 2 });
  assert.equal(stopped.outcome, 'stopped');
  assert.equal(stopped.snapshot.instant, 2);
});
