// Tests de las expresiones de "siempre:" y "final:". Se corren con: node --test scripts/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { environmentOf, evaluate, explain, ExpressionError, parseExpression } from './expression.mjs';

/** Estado de un instante con lo mínimo que mira una expresión. */
const SNAPSHOT = {
  processes: [{ state: 'TERMINATED' }, { state: 'BLOCKED' }, { state: 'READY' }],
  monitors: [
    {
      name: 'Buffer', lockOwner: { id: 1 }, entryQueue: [{ id: 2 }, { id: 3 }],
      vars: [
        { name: 'cantidad', type: 'int', value: '3', elements: null, size: 0 },
        { name: 'lleno', type: 'bool', value: 'true', elements: null, size: 0 },
        { name: 'promedio', type: 'double', value: '2.5', elements: null, size: 0 },
        { name: 'estado', type: 'text', value: 'abierto', elements: null, size: 0 },
        { name: 'datos', type: 'int[]', value: '[7, 8, 9]', elements: ['7', '8', '9'], size: 3 },
        { name: 'fila', type: 'Cola(int)', value: '<4, 5>', elements: ['4', '5'], size: 2 },
      ],
      conds: [{ name: 'no_lleno', queue: [{ id: 2 }] }, { name: 'turno[1]', queue: [] }],
    },
    { name: 'Caja[2]', lockOwner: null, entryQueue: [], vars: [{ name: 'atendidos', type: 'int', value: '4', elements: null, size: 0 }], conds: [] },
  ],
};
const ENV = environmentOf(SNAPSHOT, { N: 3 });
const value = (source) => evaluate(parseExpression(source), ENV);

test('readsMonitorVariablesWithTheirDeclaredType', () => {
  assert.equal(value('Buffer.cantidad'), 3);
  assert.equal(value('Buffer.lleno'), true);
  assert.equal(value('Buffer.promedio'), 2.5);
  assert.equal(value('Buffer.estado'), 'abierto');
});

test('readsMonitorArraysElementsAndConstants', () => {
  assert.equal(value('Caja[2].atendidos'), 4);
  assert.equal(value('Caja[N - 1].atendidos'), 4);
  assert.equal(value('Buffer.datos[0] + Buffer.datos[2]'), 16);
  assert.equal(value('N'), 3);
});

test('usesTheOperatorsOfTheSimulatorLanguage', () => {
  assert.equal(value('Buffer.cantidad >= 0 and Buffer.cantidad <= N'), true);
  assert.equal(value('not Buffer.lleno or Buffer.cantidad == N'), true);
  assert.equal(value('7 mod 3 == 1 and -7 mod 3 == -1'), true);
  assert.equal(value('7 / 2'), 3, 'entre enteros la división es entera, como en el lenguaje');
  assert.equal(value('7 / 2.0'), 3.5);
  assert.equal(value('Buffer.promedio * 2 / 2'), 2.5, 'con un double la división es exacta');
  assert.equal(value('2 + 3 * 4 == 14 and (2 + 3) * 4 == 20'), true);
  assert.equal(value('Buffer.estado != "cerrado"'), true);
});

test('keywordsAcceptAnyCaseLikeTheLanguage', () => {
  assert.equal(value('Buffer.lleno AND NOT (Buffer.cantidad MOD 2 == 0)'), true);
});

test('functionsLookAtQueuesAndProcesses', () => {
  assert.equal(value('largo(Buffer.fila)'), 2);
  assert.equal(value('largo(Buffer.datos)'), 3);
  assert.equal(value('dormidos(Buffer.no_lleno)'), 1);
  assert.equal(value('dormidos(Buffer.turno[1])'), 0);
  assert.equal(value('compitiendo(Buffer)'), 2);
  assert.equal(value('ocupado(Buffer) and not ocupado(Caja[2])'), true);
  assert.equal(value('terminados()'), 1);
  assert.equal(value('procesos()'), 3);
});

test('andOrStopEarlySoAGuardCanProtectAnIndex', () => {
  assert.equal(value('largo(Buffer.datos) > 5 and Buffer.datos[5] == 1'), false);
  assert.equal(value('largo(Buffer.datos) == 3 or Buffer.datos[5] == 1'), true);
});

test('explainListsEachNamedThingWithItsValueOnce', () => {
  const tree = parseExpression('Buffer.cantidad <= N and Buffer.cantidad >= 0 and dormidos(Buffer.no_lleno) == 0');
  assert.deepEqual(explain(tree, ENV), ['Buffer.cantidad = 3', 'N = 3', 'dormidos(Buffer.no_lleno) = 1']);
});

test('mistakesAreExplainedInSpanish', () => {
  const error = (source) => {
    try { value(source); } catch (e) { assert.ok(e instanceof ExpressionError, String(e)); return e.message; }
    return assert.fail(`"${source}" tenía que dar error`);
  };
  assert.match(error('Buffer.cantidad = 3'), /la igualdad se escribe ==/);
  assert.match(error('Buffer.lleno && true'), /se escribe and, or/);
  assert.match(error('Bufer.cantidad == 3'), /no existe el monitor Bufer \(monitores del programa: Buffer, Caja\[2\]\)/);
  assert.match(error('Buffer.cant == 3'), /el monitor Buffer no tiene una variable cant/);
  assert.match(error('cantidad == 3'), /no es una constante del programa; una variable se nombra Monitor\.variable/);
  assert.match(error('Buffer.cantidad == "3"'), /compara valores de distinto tipo/);
  assert.match(error('Buffer.lleno + 1 == 2'), /necesita números/);
  assert.match(error('Buffer.datos[3] == 1'), /índice 3 fuera de rango/);
  assert.match(error('dormidos(Buffer.nadie) == 0'), /no tiene una variable condición nadie/);
  assert.match(error('tamaño(Buffer.fila) == 0'), /no existe la función tamaño\(\)/);
  assert.match(error('Buffer.cantidad =='), /incompleta/);
  assert.match(error('(Buffer.cantidad == 3'), /se esperaba '\)'/);
  assert.match(error('Buffer.cantidad == 3 4'), /sobra '4'/);
  assert.match(error('1 / 0 == 1'), /división por cero/);
  assert.match(error('Buffer.estado == "abierto'), /falta cerrar las comillas/);
});
