// Tests de la lectura de directivas de un caso. Se corren con: node --test scripts/
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { constantCombinations, constantsOf, parseDirectives, withConstants } from './directives.mjs';
import { ROOT } from './engine.mjs';

const messages = (spec) => spec.problems.map((p) => `${p.line}: ${p.message}`);

test('readsEveryDirectiveOfACase', () => {
  const spec = parseDirectives([
    '// Práctica 3, ejercicio 4',
    '// origen: Práctica 3',
    '// espera: fin salvo Servidor, Reloj',
    '// final: M.total == N',
    '// siempre: M.total >= 0',
    '// siempre: M.total <= N',
    '// salida: contiene "listo"',
    '// salida: no contiene "ERROR"',
    '// salida: 12 líneas',
    '// salida: "empieza" antes de "termina"',
    '// error: "División por cero"',
    '// semillas: 80',
    '// turnos: ronda',
    '// pasos: 500',
    '// constantes: N=1..3, M=2,8',
    '// defecto: no vuelve a chequear la condición',
    '#define N 4',
    'process P { skip; }',
  ].join('\n'));
  assert.deepEqual(messages(spec), []);
  assert.equal(spec.title, 'Práctica 3, ejercicio 4');
  assert.equal(spec.origin, 'Práctica 3');
  assert.deepEqual(spec.expectation, { kind: 'finished', except: ['Servidor', 'Reloj'], legacyFinals: [] });
  assert.deepEqual(spec.finals.map((e) => e.source), ['M.total == N']);
  assert.deepEqual(spec.invariants.map((e) => [e.source, e.line]), [['M.total >= 0', 5], ['M.total <= N', 6]]);
  assert.deepEqual(spec.output.map((check) => Object.fromEntries(Object.entries(check).filter(([key]) => key !== 'line'))), [
    { kind: 'contains', text: 'listo' },
    { kind: 'not-contains', text: 'ERROR' },
    { kind: 'lines', count: 12 },
    { kind: 'before', first: 'empieza', then: 'termina' },
  ]);
  assert.equal(spec.runtimeError, 'División por cero');
  assert.equal(spec.seeds, 80);
  assert.deepEqual(spec.policies, ['ROUND_ROBIN']);
  assert.equal(spec.maxSteps, 500);
  assert.deepEqual(spec.constants, { N: [1, 2, 3], M: [2, 8] });
  assert.equal(spec.defect, 'no vuelve a chequear la condición');
});

test('readsTheOneLineFormatOfTheExamples', () => {
  const spec = parseDirectives('// Vector de monitores\n// espera: fin Caja[0].atendidos=2 Admin.C=<> M.d=2.5\nprocess P { skip; }');
  assert.deepEqual(messages(spec), []);
  assert.deepEqual(spec.expectation.legacyFinals, [
    { monitor: 'Caja[0]', variable: 'atendidos', value: '2' },
    { monitor: 'Admin', variable: 'C', value: '<>' },
    { monitor: 'M', variable: 'd', value: '2.5' },
  ]);
});

test('readsTheOtherOutcomes', () => {
  const expectation = (text) => parseDirectives(`// t\n// espera: ${text}\nprocess P { skip; }`).expectation;
  assert.deepEqual(expectation('deadlock'), { kind: 'deadlock' });
  assert.deepEqual(expectation('no termina'), { kind: 'endless' });
  assert.deepEqual(expectation('no compila'), { kind: 'compile-error', text: null });
  assert.deepEqual(expectation('no compila "Nombre no declarado"'), { kind: 'compile-error', text: 'Nombre no declarado' });
});

test('everyExampleOfTheMenuIsAValidCase', () => {
  const dir = join(ROOT, 'ejemplos');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mon'))) {
    assert.deepEqual(messages(parseDirectives(readFileSync(join(dir, file), 'utf8'))), [], file);
  }
});

test('directivesEndAtTheFirstLineOfCode', () => {
  const spec = parseDirectives('// t\n// espera: fin\nprocess P {\n  // final: esto es un comentario del programa\n  skip;\n}');
  assert.deepEqual(messages(spec), []);
  assert.equal(spec.finals.length, 0);
});

test('reportsWhatIsWrongWithItsLine', () => {
  const problems = (...lines) => messages(parseDirectives(['// t', ...lines, 'process P { skip; }'].join('\n')));
  assert.match(problems()[0], /^1: falta la directiva "\/\/ espera:"/);
  assert.match(problems('// espera: termina')[0], /^2: "termina" no es un desenlace/);
  assert.match(problems('// espera: fin', '// espera: deadlock')[0], /^3: hay más de una directiva "espera:"/);
  assert.match(problems('// espera: fin', '// siempe: M.x > 0')[0], /^3: "siempe:" no es una directiva; ¿quisiste escribir "siempre:"\?/);
  assert.match(problems('// espera: fin', '// siempre: M.x = 0')[0], /^3: "siempre: M\.x = 0": .*la igualdad se escribe ==/);
  assert.match(problems('// espera: fin', '// salida: tiene "x"')[0], /^3: no se entiende la directiva de salida/);
  assert.match(problems('// espera: fin', '// semillas: muchas')[0], /^3: "semillas:" necesita un número mayor que cero/);
  assert.match(problems('// espera: fin', '// turnos: fifo')[0], /^3: "turnos:" va con azar, ronda o ambos/);
  assert.match(problems('// espera: fin', '// constantes: N=uno')[0], /^3: "uno" no es un valor para la constante N/);
  assert.match(problems('// espera: fin', '// constantes: A=1..9, B=1..9')[0], /pide 81 combinaciones y el tope es 64/);
  assert.match(problems('// espera: fin M.x:1')[0], /^2: no se entiende "M\.x:1": se esperaba Monitor\.variable=valor/);
  assert.match(problems('// espera: fin', '// error: División')[0], /^3: "error:" lleva, entre comillas/);
});

test('ordinaryCommentsAreNotDirectives', () => {
  const spec = parseDirectives('// t\n// espera: fin\n// Nota: el monitor arbitra el acceso.\n// Ejemplo de la Teoría 4: por eso se usa while.\nprocess P { skip; }');
  assert.deepEqual(messages(spec), []);
});

test('constantsAreReadAndReplacedLikeTheConstantsMenu', () => {
  const code = '#define N 5\n  #define  MAX   12\nprocess P[i: 0..N-1] { skip; }';
  assert.deepEqual(constantsOf(code), { N: 5, MAX: 12 });
  assert.equal(withConstants(code, { N: 2 }), '#define N 2\n  #define  MAX   12\nprocess P[i: 0..N-1] { skip; }');
  assert.deepEqual(constantCombinations({}), [{}]);
  assert.deepEqual(constantCombinations({ N: [1, 2], M: [7] }), [{ N: 1, M: 7 }, { N: 2, M: 7 }]);
});
