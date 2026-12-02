// Expresiones de las directivas "siempre:" y "final:" de un caso. Se escriben con la misma
// notación que el lenguaje del simulador (and, or, not, mod, ==, <=...) para que quien arma
// un caso no tenga que aprender otra: "Buffer.cantidad >= 0 and Buffer.cantidad <= N".
//
// Qué se puede nombrar:
//   Monitor.variable          una variable permanente          Buffer.cantidad
//   Monitor[2].variable       la de un monitor de un vector    Caja[2].atendidos
//   Monitor.arreglo[i]        un elemento de un arreglo        Cancha.llegaron[0]
//   N                         una constante (#define N 5)
//   largo(Monitor.cola)       elementos de una Cola, ColaOrdenada o arreglo
//   dormidos(Monitor.cond)    procesos dormidos en una variable condición
//   compitiendo(Monitor)      procesos que esperan entrar al monitor
//   ocupado(Monitor)          true si hay un proceso dentro del monitor
//   terminados()              procesos que ya terminaron
//   procesos()                procesos del programa

/** Error en el texto de una expresión o al evaluarla; el mensaje es para quien escribe el caso. */
export class ExpressionError extends Error {}

const KEYWORDS = new Set(['and', 'or', 'not', 'mod', 'true', 'false']);
const SYMBOLS = ['==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '(', ')', '[', ']', '.', ','];

/** Parte el texto en tokens: números, textos entre comillas, nombres y símbolos. */
function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(source.slice(i));
      tokens.push({ type: 'number', value: Number(m[0]), real: Boolean(m[1]) });
      i += m[0].length;
      continue;
    }
    if (c === '"') {
      const end = source.indexOf('"', i + 1);
      if (end < 0) throw new ExpressionError('falta cerrar las comillas');
      tokens.push({ type: 'text', value: source.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (/[\p{L}_]/u.test(c)) {
      const m = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(source.slice(i));
      const word = m[0];
      const lower = word.toLowerCase();
      tokens.push(KEYWORDS.has(lower) ? { type: 'keyword', value: lower } : { type: 'name', value: word });
      i += word.length;
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
    if (!symbol) {
      const hint = c === '=' ? ' (la igualdad se escribe ==)' : c === '&' || c === '|' ? ' (se escribe and, or)' : '';
      throw new ExpressionError(`carácter inesperado '${c}'${hint}`);
    }
    tokens.push({ type: 'symbol', value: symbol });
    i += symbol.length;
  }
  return tokens;
}

/** Precedencia de los operadores binarios, de menor a mayor. */
const PRECEDENCE = [['or'], ['and'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', 'mod']];

/**
 * Convierte el texto en un árbol. Nodos: num, text, bool, ref, call, unary, binary.
 *
 * @param {string} source texto de la expresión
 * @returns {object} árbol listo para `evaluate`
 */
export function parseExpression(source) {
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const is = (value) => peek() && (peek().type === 'symbol' || peek().type === 'keyword') && peek().value === value;
  const take = (value) => {
    if (!is(value)) throw new ExpressionError(`se esperaba '${value}'${peek() ? ` y se encontró '${peek().value}'` : ' al final'}`);
    pos++;
  };

  const binary = (level) => {
    if (level === PRECEDENCE.length) return unary();
    let left = binary(level + 1);
    for (;;) {
      const op = PRECEDENCE[level].find((o) => is(o));
      if (!op) return left;
      pos++;
      left = { kind: 'binary', op, left, right: binary(level + 1) };
    }
  };

  const unary = () => {
    if (is('not')) { pos++; return { kind: 'unary', op: 'not', operand: unary() }; }
    if (is('-')) { pos++; return { kind: 'unary', op: '-', operand: unary() }; }
    return primary();
  };

  const index = () => {
    if (!is('[')) return null;
    pos++;
    const expr = binary(0);
    take(']');
    return expr;
  };

  const primary = () => {
    const t = peek();
    if (!t) throw new ExpressionError('la expresión está incompleta');
    if (t.type === 'number') { pos++; return { kind: 'num', value: t.value, real: t.real }; }
    if (t.type === 'text') { pos++; return { kind: 'text', value: t.value }; }
    if (t.type === 'keyword' && (t.value === 'true' || t.value === 'false')) {
      pos++;
      return { kind: 'bool', value: t.value === 'true' };
    }
    if (is('(')) {
      pos++;
      const inner = binary(0);
      take(')');
      return inner;
    }
    if (t.type !== 'name') throw new ExpressionError(`no se esperaba '${t.value}'`);
    pos++;
    if (is('(')) {
      pos++;
      const args = [];
      while (!is(')')) {
        args.push(binary(0));
        if (!is(')')) take(',');
      }
      take(')');
      return { kind: 'call', name: t.value, args };
    }
    // Nombre, Nombre[i], Nombre.var, Nombre[i].var, Nombre.var[k]
    const ref = { kind: 'ref', owner: t.value, ownerIndex: index(), member: null, memberIndex: null };
    if (is('.')) {
      pos++;
      const member = peek();
      if (!member || member.type !== 'name') throw new ExpressionError("después del '.' va el nombre de una variable");
      pos++;
      ref.member = member.value;
      ref.memberIndex = index();
    }
    return ref;
  };

  const tree = binary(0);
  if (pos < tokens.length) throw new ExpressionError(`sobra '${tokens[pos].value}'`);
  return tree;
}

/** Valor de una variable del snapshot (siempre texto) con el tipo que declara el programa. */
function typed(value, type) {
  if (type === 'int' || type === 'double') return Number(value);
  if (type === 'bool') return value === 'true';
  return value;
}

/**
 * Lo que ve una expresión: el snapshot de un instante y las constantes del programa.
 *
 * @param {object} snapshot snapshot del motor
 * @param {Readonly<Record<string, number>>} constants constantes `#define`
 */
export function environmentOf(snapshot, constants) {
  const monitor = (name) => {
    const m = snapshot.monitors.find((x) => x.name === name);
    if (!m) {
      const known = snapshot.monitors.map((x) => x.name).join(', ') || 'ninguno';
      throw new ExpressionError(`no existe el monitor ${name} (monitores del programa: ${known})`);
    }
    return m;
  };
  return { snapshot, constants, monitor };
}

function monitorName(ref, env) {
  return ref.ownerIndex ? `${ref.owner}[${evaluate(ref.ownerIndex, env)}]` : ref.owner;
}

/** La variable permanente que nombra una referencia Monitor.variable. */
function variableOf(ref, env) {
  const name = monitorName(ref, env);
  const v = env.monitor(name).vars.find((x) => x.name === ref.member);
  if (!v) throw new ExpressionError(`el monitor ${name} no tiene una variable ${ref.member}`);
  return v;
}

function resolve(ref, env) {
  if (ref.member === null) {
    if (ref.ownerIndex === null && Object.hasOwn(env.constants, ref.owner)) return env.constants[ref.owner];
    throw new ExpressionError(`'${ref.owner}' no es una constante del programa; una variable se nombra Monitor.variable`);
  }
  const v = variableOf(ref, env);
  if (ref.memberIndex === null) return typed(v.value, v.type);
  const k = evaluate(ref.memberIndex, env);
  if (v.elements === null) throw new ExpressionError(`${ref.member} no es un arreglo`);
  if (!Number.isInteger(k) || k < 0 || k >= v.elements.length) {
    throw new ExpressionError(`índice ${k} fuera de rango para ${ref.member} (se ven ${v.elements.length} elementos)`);
  }
  return typed(v.elements[k], v.type.replace(/\[\]$/, ''));
}

/** Funciones sobre el estado de la simulación; reciben los argumentos sin evaluar. */
const FUNCTIONS = {
  largo: ([arg], env) => {
    const v = variableOf(expectRef(arg, 'largo', true), env);
    if (v.elements === null) throw new ExpressionError(`largo() necesita una cola o un arreglo, y ${v.name} no lo es`);
    return v.size;
  },
  dormidos: ([arg], env) => {
    const ref = expectRef(arg, 'dormidos', true);
    const name = monitorName(ref, env);
    const cond = ref.memberIndex ? `${ref.member}[${evaluate(ref.memberIndex, env)}]` : ref.member;
    const c = env.monitor(name).conds.find((x) => x.name === cond);
    if (!c) throw new ExpressionError(`el monitor ${name} no tiene una variable condición ${cond}`);
    return c.queue.length;
  },
  compitiendo: ([arg], env) => env.monitor(monitorName(expectRef(arg, 'compitiendo', false), env)).entryQueue.length,
  ocupado: ([arg], env) => env.monitor(monitorName(expectRef(arg, 'ocupado', false), env)).lockOwner !== null,
  terminados: (_args, env) => env.snapshot.processes.filter((p) => p.state === 'TERMINATED').length,
  procesos: (_args, env) => env.snapshot.processes.length,
};

function expectRef(arg, fn, withMember) {
  const ok = arg && arg.kind === 'ref' && (arg.member !== null) === withMember;
  if (!ok) throw new ExpressionError(`${fn}() necesita ${withMember ? 'Monitor.nombre' : 'el nombre de un monitor'}`);
  return arg;
}

function sameKind(op, a, b) {
  if (typeof a !== typeof b) {
    throw new ExpressionError(`'${op}' compara valores de distinto tipo (${describe(a)} y ${describe(b)})`);
  }
}

function numbers(op, a, b) {
  if (typeof a !== 'number' || typeof b !== 'number') {
    throw new ExpressionError(`'${op}' necesita números (hay ${describe(a)} y ${describe(b)})`);
  }
}

function describe(value) {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/**
 * Valor de la expresión en un instante.
 *
 * @param {object} node árbol de `parseExpression`
 * @param {object} env entorno de `environmentOf`
 * @returns {number|boolean|string}
 */
export function evaluate(node, env) {
  switch (node.kind) {
    case 'num': case 'text': case 'bool': return node.value;
    case 'ref': return resolve(node, env);
    case 'call': {
      const fn = Object.hasOwn(FUNCTIONS, node.name) ? FUNCTIONS[node.name] : null;
      if (!fn) throw new ExpressionError(`no existe la función ${node.name}() (hay: ${Object.keys(FUNCTIONS).join(', ')})`);
      return fn(node.args, env);
    }
    case 'unary': {
      const v = evaluate(node.operand, env);
      if (node.op === 'not') {
        if (typeof v !== 'boolean') throw new ExpressionError(`'not' necesita un valor lógico (hay ${describe(v)})`);
        return !v;
      }
      if (typeof v !== 'number') throw new ExpressionError(`'-' necesita un número (hay ${describe(v)})`);
      return -v;
    }
    case 'binary': return binaryValue(node, env);
    default: throw new ExpressionError('expresión no reconocida');
  }
}

function binaryValue(node, env) {
  const { op } = node;
  if (op === 'and' || op === 'or') {
    const left = evaluate(node.left, env);
    if (typeof left !== 'boolean') throw new ExpressionError(`'${op}' necesita valores lógicos (hay ${describe(left)})`);
    // corte como en el lenguaje: "largo(M.c) > 0 and M.a[0] == 1" no evalúa el índice si no hace falta
    if ((op === 'and' && !left) || (op === 'or' && left)) return left;
    const right = evaluate(node.right, env);
    if (typeof right !== 'boolean') throw new ExpressionError(`'${op}' necesita valores lógicos (hay ${describe(right)})`);
    return right;
  }
  const a = evaluate(node.left, env);
  const b = evaluate(node.right, env);
  switch (op) {
    case '==': sameKind(op, a, b); return a === b;
    case '!=': sameKind(op, a, b); return a !== b;
    case '<': numbers(op, a, b); return a < b;
    case '<=': numbers(op, a, b); return a <= b;
    case '>': numbers(op, a, b); return a > b;
    case '>=': numbers(op, a, b); return a >= b;
    case '+': numbers(op, a, b); return a + b;
    case '-': numbers(op, a, b); return a - b;
    case '*': numbers(op, a, b); return a * b;
    case '/':
      numbers(op, a, b);
      if (b === 0) throw new ExpressionError('división por cero');
      // entre enteros la división es entera, como en el lenguaje: 7 / 2 es 3 y 7 / 2.0 es 3.5
      return isReal(node.left, env) || isReal(node.right, env) ? a / b : Math.trunc(a / b);
    case 'mod':
      numbers(op, a, b);
      if (b === 0) throw new ExpressionError('módulo por cero');
      return a % b;
    default: throw new ExpressionError(`operador no reconocido '${op}'`);
  }
}

/** true si la expresión es de tipo double: un literal con punto, una variable double o una cuenta con alguno. */
function isReal(node, env) {
  switch (node.kind) {
    case 'num': return node.real;
    case 'ref':
      if (node.member === null) return false;
      return variableOf(node, env).type.replace(/\[\]$/, '') === 'double';
    case 'unary': return node.op === '-' && isReal(node.operand, env);
    case 'binary': return ['+', '-', '*', '/', 'mod'].includes(node.op) && (isReal(node.left, env) || isReal(node.right, env));
    default: return false;
  }
}

/**
 * Lo que nombra la expresión, con su valor: sirve para explicar por qué no se cumplió
 * ("Buffer.cantidad = 4, N = 3").
 *
 * @returns {string[]} una línea "nombre = valor" por cada cosa nombrada, sin repetir
 */
export function explain(node, env) {
  const seen = new Map();
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.kind === 'ref' || n.kind === 'call') {
      const label = render(n);
      if (!seen.has(label)) {
        try { seen.set(label, describe(evaluate(n, env))); } catch { /* ya lo informa la evaluación */ }
      }
      return;
    }
    if (n.kind === 'unary') visit(n.operand);
    if (n.kind === 'binary') { visit(n.left); visit(n.right); }
  };
  visit(node);
  return [...seen].map(([label, value]) => `${label} = ${value}`);
}

/** El texto de un nodo, para los mensajes. */
function render(n) {
  switch (n.kind) {
    case 'num': return String(n.value);
    case 'text': return `"${n.value}"`;
    case 'bool': return String(n.value);
    case 'ref': {
      const owner = n.ownerIndex ? `${n.owner}[${render(n.ownerIndex)}]` : n.owner;
      if (n.member === null) return owner;
      return `${owner}.${n.member}${n.memberIndex ? `[${render(n.memberIndex)}]` : ''}`;
    }
    case 'call': return `${n.name}(${n.args.map(render).join(', ')})`;
    case 'unary': return `${n.op === 'not' ? 'not ' : '-'}${render(n.operand)}`;
    case 'binary': return `${render(n.left)} ${n.op} ${render(n.right)}`;
    default: return '?';
  }
}
