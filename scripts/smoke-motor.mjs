#!/usr/bin/env node
// Prueba de humo del motor COMPILADO (frontend/src/engine/simulador.js), no del Java.
// Valida lo que realmente corre en el navegador de los alumnos: si TeaVM traduce mal algo,
// los tests de JUnit pasan igual y esto lo detecta.
//
//   node scripts/smoke-motor.mjs              canonicos deben pasar; bugs conocidos se informan
//   node scripts/smoke-motor.mjs --estricto   los bugs conocidos tambien hacen fallar
//
// Cuando arregles un bug conocido, movelo de CONOCIDOS a CANONICOS.
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { runCase } from './casos/check.mjs';

const RAIZ = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const motor = await import(pathToFileURL(join(RAIZ, 'frontend', 'src', 'engine', 'simulador.js')).href);
const estricto = process.argv.includes('--estricto');

/** Corre hasta terminar/deadlock. Nunca lanza: las excepciones del motor se devuelven. */
function correr(code, { seed = 7, pasos = 5000, policy = 'RANDOM' } = {}) {
  let creado;
  try { creado = JSON.parse(motor.create(code, seed)); }
  catch (e) { return { excepcion: `create: ${e?.message ?? e}` }; }
  if (creado.error) return { compilacion: creado.error, linea: creado.line };
  let r = { finished: creado.finished, deadlock: creado.deadlock, snapshot: creado.snapshot };
  for (let i = 0; i < pasos && !r.finished && !r.deadlock; i++) {
    try { r = JSON.parse(motor.step(policy, -1)); }
    catch (e) { return { excepcion: `paso: ${e?.message ?? e}` }; }
  }
  const s = r.snapshot;
  const kinds = new Set(JSON.parse(motor.state()).log.map((l) => l.kind));
  const vars = {};
  for (const m of s.monitors) for (const v of m.vars) vars[`${m.name}.${v.name}`] = v.value;
  return { finished: r.finished, deadlock: r.deadlock, vars, kinds, snapshot: s };
}

const CANONICOS = [
  ['exclusion mutua implicita', `
    monitor Cuenta { int x = 0; int dentro = 0; int maxDentro = 0;
      procedure sumar() { dentro = dentro + 1; if (dentro > maxDentro) maxDentro = dentro;
                          x = x + 1; dentro = dentro - 1; } }
    process P[i: 0..3] { Cuenta.sumar(); }`,
    (r) => r.finished && r.vars['Cuenta.x'] === '4' && r.vars['Cuenta.maxDentro'] === '1'],
  ['buffer de un dato (signal and continue)', `
    monitor Buf { int dato = 0; bool hay = false; int suma = 0; cond p; cond c;
      procedure enviar(d: in int) { while (hay) wait(p); dato = d; hay = true; signal(c); }
      procedure recibir() { while (not hay) wait(c); suma = suma + dato; hay = false; signal(p); } }
    process Prod { for (int i = 1..5) { Buf.enviar(i); } }
    process Cons { for (int k = 1..5) { Buf.recibir(); } }`,
    (r) => r.finished && r.vars['Buf.suma'] === '15'],
  ['signal_all despierta a todos', `
    monitor Gate { bool open = false; int through = 0; cond g;
      procedure esperar() { while (not open) wait(g); through = through + 1; }
      procedure abrir() { open = true; signal_all(g); } }
    process W[i: 0..4] { Gate.esperar(); }
    process Opener { Gate.abrir(); }`,
    (r) => r.finished && r.vars['Gate.through'] === '5'],
  ['declaracion con lista de nombres', `
    monitor M { int a, b = 5; int recibido = 0;
      procedure guardar(v: in int) { recibido = v; } }
    process P { text lista, comp; int x, y = 7; M.guardar(x + y); }`,
    (r) => r.finished && r.vars['M.a'] === '0' && r.vars['M.b'] === '5' && r.vars['M.recibido'] === '7'],
  ['random(inf, sup) queda entre sus limites', `
    monitor M { int fuera = 0; int n = 0;
      procedure anotar(v: in int) { n = n + 1; if (v < 3 or v > 6) fuera = fuera + 1; } }
    process P { for (1..50) { M.anotar(random(3, 6)); } }`,
    (r) => r.finished && r.vars['M.fuera'] === '0' && r.vars['M.n'] === '50'],
  ['random con los limites al reves es error de ejecucion', `
    process P { int x = random(5, 2); }`,
    (r) => r.finished && r.kinds.has('ERROR')],
  ['deadlock real se detecta', `
    monitor M { cond c; procedure bloquear() { wait(c); } }
    process P { M.bloquear(); }`,
    (r) => r.deadlock && r.kinds.has('DEADLOCK')],
  ['error de compilacion trae linea', `
    monitor M { procedure f() { x = 1; } }
    process P { M.f(); }`,
    (r) => r.compilacion && r.linea === 2],
  ['ColaOrdenada respeta prioridad', `
    monitor M { ColaOrdenada c(int); int primero = 0;
      procedure cargar() { push(c, 3); push(c, 1); push(c, 2); }
      procedure sacar() { pop(c, primero); } }
    process P { M.cargar(); M.sacar(); }`,
    (r) => r.finished && r.vars['M.primero'] === '1'],
  ['error dentro del monitor libera el lock (B1)', `
    monitor M { int x = 0; procedure f() { x = 10 / x; } procedure g() { x = x + 1; } }
    process A { M.f(); } process B { M.g(); }`,
    (r) => r.finished && !r.deadlock && r.vars['M.x'] === '1' && r.kinds.has('ERROR')],
  ['overflow es error de ejecucion, no excepcion (B3)', `
    monitor M { int x = 9223372036854775807; procedure f() { x = x + 1; } } process A { M.f(); }`,
    (r) => !r.excepcion && r.kinds?.has('ERROR')],
  ['error en la inicializacion del monitor vuelve como error (B5)', `
    monitor M { int x = 0; x = 5 / x; procedure f() { x = 1; } } process A { M.f(); }`,
    (r) => !r.excepcion && (r.compilacion || r.kinds?.has('ERROR'))],
  ['colas y arreglos llegan con sus elementos uno por uno', `
    monitor M { Cola c(int); int a[2]; push(c, 3); push(c, 1); a[1] = 9; procedure f() { skip; } }
    process P { M.f(); }`,
    (r) => {
      const v = Object.fromEntries((r.snapshot?.monitors[0].vars ?? []).map((x) => [x.name, x]));
      return JSON.stringify(v.c?.elements) === '["3","1"]' && v.c.size === 2
        && JSON.stringify(v.a?.elements) === '["0","9"]' && v.a.size === 2;
    }],
  ['d++ sobre double no trunca (B2)', `
    monitor M { double d = 1.5; procedure f() { d++; } } process A { M.f(); }`,
    (r) => r.vars?.['M.d'] === '2.5'],
  ['literal enorme es error de compilacion (B4)', `
    monitor M { int x = 99999999999999999999; procedure f() { x = 1; } } process A { M.f(); }`,
    (r) => !!r.compilacion?.includes('fuera de rango')],
  ['el log tiene tope en una ejecucion larga (B6)', `
    monitor M { int x = 0; procedure f() { x = x + 1; } }
    process P[i: 1..4] { while (true) { M.f(); } }`,
    (r) => !r.finished && JSON.parse(motor.state()).log.length <= 2000],
  // Verificacion del 23/09/2026 (docs/verificacion-2026-09-23.md)
  ['double infinito es error de ejecucion y no rompe el puente (VB-2)', `
    process P { for (double x = 1${'0'.repeat(300)}.0 * 10000000000.0; x < 0.0; x++) { skip; } skip; }`,
    (r) => !r.excepcion && r.finished && r.kinds.has('ERROR')],
  ['anidamiento excesivo es error de compilacion (VB-3)', `
    process P { int x = ${'('.repeat(3000)}1${')'.repeat(3000)}; }`,
    (r) => !!r.compilacion?.includes('anidamiento')],
  ['digito no ASCII no es un numero (VB-3)', `
    process P { int x = \u0663; }`,
    (r) => !!r.compilacion?.includes('inesperado')],
  ['tamano negativo es error del proceso, no deadlock (VI-2, VI-3)', `
    process P { int a[-1]; skip; }`,
    (r) => !r.excepcion && r.finished && !r.deadlock && r.kinds.has('ERROR')],
  ['doubles grandes y literales largos se muestran igual que en la JVM (VB-1)', `
    process P { double m = 9223372036854775807.0 * 4.0;
      write(m, " ", -100000000000000000000000.0, " ", 0.1, " ", 0000000000000000000001.25,
            " ", 4503599627370497.5, " ", 123456789.125); }`,
    (r) => r.snapshot?.output?.[0]?.text
      === '3.68934881474191E19 -1.0E23 0.1 1.25 4503599627370498.0 1.23456789125E8'],
  ['modulo con double y comparaciones exactas (VI-7, VI-8)', `
    process P { int a = 9007199254740993; int b = 9007199254740992; write(5.5 mod 2, " ", a > b); }`,
    (r) => r.snapshot?.output?.[0]?.text === '1.5 true'],
  ['comparar tipos distintos es error de compilacion (VI-8, D-1)', `
    process P { bool b = "10" == 10; }`,
    (r) => !!r.compilacion?.includes('No se puede comparar')],
  ['un for no pisa el iterador de la familia (VI-6)', `
    process P[i: 0..1] { for (int i = 0..5) { skip; } }`,
    (r) => !!r.compilacion?.includes('Ya existe')],
  ['llamada cerrada: el llamador retiene su monitor (ADR 0007)', `
    monitor B { bool listo = false; cond c;
      procedure esperar() { while (not listo) wait(c); } procedure abrir() { listo = true; signal(c); } }
    monitor A { procedure f() { B.esperar(); } procedure g() { B.abrir(); } }
    process P { A.f(); } process Q { skip; skip; A.g(); }`,
    (r) => r.deadlock && r.snapshot.processes[0].holding.join() === 'A'],
  ['el error de ejecucion llega con el proceso y su linea (VI-1)', `
    monitor M { bool listo = false; cond c;
      procedure esperar() { while (not listo) wait(c); }
      procedure avisar() { int x = 1 / 0; listo = true; signal(c); } }
    process A { M.esperar(); } process B { skip; skip; M.avisar(); }`,
    (r) => r.deadlock && r.snapshot.processes.some((p) => p.error === 'División por cero' && p.line === 4)],
  ['el snapshot marca quien avanzo (VS-11)', `
    process A { skip; skip; } process B { skip; skip; }`,
    (r) => r.finished && r.snapshot.processes.every((p) => typeof p.advanced === 'boolean')],
  ['el snapshot numera el turno de los que avanzaron', `
    process P[i: 0..4] { skip; skip; skip; }`,
    () => {
      JSON.parse(motor.create('process P[i: 0..4] { skip; skip; skip; }', 3));
      const ps = JSON.parse(motor.step('RANDOM', -1)).snapshot.processes;
      const turnos = ps.filter((p) => p.advanced).map((p) => p.advanceOrder).sort((x, y) => x - y);
      return turnos.length > 0 && turnos.every((t, k) => t === k)
        && ps.every((p) => p.advanced === (p.advanceOrder >= 0));
    }],
  ['restart repite la ejecucion: misma semilla, mismos eventos (boton Repetir)', `
    monitor M { int x = 0; procedure f() { x = x + 1; } }
    process P[i: 0..5] { M.f(); M.f(); }`,
    () => {
      const code = `monitor M { int x = 0; procedure f() { x = x + 1; } }
        process P[i: 0..5] { M.f(); M.f(); }`;
      const traza = () => {
        let t = '';
        for (let i = 0; i < 12; i++) {
          for (const e of JSON.parse(motor.step('RANDOM', -1)).entries) t += `${e.processId}${e.kind} `;
        }
        return t;
      };
      const creada = JSON.parse(motor.create(code, 48213));
      const primera = traza();
      const reiniciada = JSON.parse(motor.restart());
      return creada.seed === 48213 && reiniciada.seed === 48213
        && reiniciada.snapshot.instant === 0 && primera.length > 0 && traza() === primera;
    }],
  ['paso con proceso elegido: en ese instante avanza solo ese', `
    process A { skip; skip; skip; } process B { skip; skip; skip; } process C { skip; skip; skip; }`,
    () => {
      JSON.parse(motor.create('process A { skip; skip; skip; } process B { skip; skip; skip; } process C { skip; skip; skip; }', 5));
      // cualquiera sea la politica, con un proceso elegido el resto no se mueve
      return ['RANDOM', 'ROUND_ROBIN'].every((politica) => [2, 3, 1].every((id) => {
        const r = JSON.parse(motor.step(politica, id));
        const avanzaron = r.snapshot.processes.filter((p) => p.advanced).map((p) => p.id);
        return avanzaron.length === 1 && avanzaron[0] === id
          && r.entries.every((e) => e.processId === id);
      }));
    }],
  ['al salir del monitor entra uno de la cola en el mismo instante (ADR 0005)', `
    monitor M { int x = 0; procedure f() { x = x + 1; } }
    process A { M.f(); } process B { M.f(); } process C { M.f(); }`,
    () => {
      JSON.parse(motor.create(`monitor M { int x = 0; procedure f() { x = x + 1; } }
        process A { M.f(); } process B { M.f(); } process C { M.f(); }`, 0));
      motor.step('ROUND_ROBIN', -1);
      motor.step('ROUND_ROBIN', -1);
      const r = JSON.parse(motor.step('ROUND_ROBIN', -1));
      const kinds = r.entries.map((e) => `${e.kind}:${e.processId}`);
      const m = r.snapshot.monitors[0];
      const dueno = m.lockOwner?.id;
      const entro = r.snapshot.processes[dueno - 1];
      return (dueno === 2 || dueno === 3) && kinds.includes('RETURN:1')
        && kinds.indexOf(`ENTER:${dueno}`) > kinds.indexOf('RETURN:1') && entro.advanced
        && m.entryQueue.map((p) => p.id).join() === String(5 - dueno);
    }],
  ['la entrada al monitor no respeta el orden de llegada (ADR 0006)', `
    monitor M { int x = 0; procedure f() { x = x + 1; } }
    process A { M.f(); } process B { M.f(); } process C { M.f(); }`,
    () => {
      const entraron = new Set();
      for (let k = 0; k < 25; k++) {
        JSON.parse(motor.create(`monitor M { int x = 0; procedure f() { x = x + 1; } }
          process A { M.f(); } process B { M.f(); } process C { M.f(); }`, 1763000000000 + k * 7919));
        motor.step('ROUND_ROBIN', -1);
        motor.step('ROUND_ROBIN', -1);
        entraron.add(JSON.parse(motor.step('ROUND_ROBIN', -1)).snapshot.monitors[0].lockOwner?.id);
      }
      return entraron.has(2) && entraron.has(3);
    }],
  ['notacion de la catedra: bool, mod y Monitor/Procedure/Process con mayuscula', `
    Monitor M { bool listo = false; int r = 0; Procedure p() { r = 7 mod 3; listo = true; } }
    Process P { M.p(); }`,
    (r) => r.finished && r.vars['M.r'] === '1' && r.vars['M.listo'] === 'true'],
  ['% se rechaza con un mensaje que dice que escribir', `
    process P { int x = 7 % 3; }`,
    (r) => !!r.compilacion?.endsWith('El resto de la división se escribe mod, no %')],
  ['parametros agrupados con ; y estilo C', `
    monitor M { int s = 0; text u = "";
      procedure f(a, b: in int; r: out text) { s = a + b; r = "ok"; }
      procedure g(int a, b; text t) { u = t; } }
    process P { text t; M.f(1, 2, t); M.g(3, 4, t); }`,
    (r) => r.finished && r.vars['M.s'] === '3' && r.vars['M.u'] === 'ok'],
  ['tuplas con y sin parentesis en push y pop', `
    monitor M { Cola c(int, text); int id = 0; text s = "";
      procedure f() { push(c, (7, "adn")); pop(c, (id, s)); } }
    process P { M.f(); }`,
    (r) => r.finished && r.vars['M.id'] === '7' && r.vars['M.s'] === 'adn'],
  ['colas con tipos: tres formas de push y pop, tupla con parentesis y clave agrupada', `
    monitor M { ColaOrdenada g(int, (text, text)); int id = 0; text n = "", a = "";
      procedure f() { push(g, (2, ("b", "B"))); push(g, (1, "a", "A")); push(g, 3, "c", "C");
                      pop(g, (id, (n, a))); } }
    process P { M.f(); }`,
    (r) => r.finished && r.vars['M.id'] === '1' && r.vars['M.n'] === 'a' && r.vars['M.a'] === 'A'
      && r.vars['M.g'] === '<(2, b, B), (3, c, C)>'],
  ['una cola sin tipos es error de compilacion con ejemplo', `
    monitor M { Cola c; procedure f() { skip; } } process P { M.f(); }`,
    (r) => !!r.compilacion?.includes('tipos de sus componentes')],
  ['empty sobre una cond se rechaza como en la practica', `
    monitor M { cond espera; bool b; procedure f() { b = empty(espera); } }
    process P { M.f(); }`,
    (r) => !!r.compilacion?.endsWith('En la práctica no se permite preguntar si una variable condición está vacía')],
  ['palabras reservadas con cualquier mayuscula; los nombres del alumno, exactos', `
    MONITOR M { INT x = 0; colaOrdenada q(Int);
      Procedure f(v: IN int; r: OUT int) { IF (v > 0 OR FALSE) Push(q, v); Pop(q, r); x = r MOD 5; } }
    Process P { int y; M.f(7, y); }`,
    (r) => r.finished && r.vars['M.x'] === '2'],
  ['un nombre con otras mayusculas no es el mismo nombre', `
    monitor M { int x = 0; procedure f() { X = 1; } } process P { M.f(); }`,
    (r) => !!r.compilacion?.endsWith('Nombre no declarado en este alcance: X')],
  ['intercambio :=: de escalares y elementos de arreglo', `
    monitor D { int actual = 0, proxima = 1; int a[3]; int x = 0;
      procedure f() { a[2] = 9; actual :=: proxima; a[0] :=: a[2]; x = a[0]; } }
    process P { D.f(); }`,
    (r) => r.finished && r.vars['D.actual'] === '1' && r.vars['D.proxima'] === '0' && r.vars['D.x'] === '9'],
  ['intercambio entre tipos distintos se rechaza', `
    process P { int a = 1; double d = 2; a :=: d; }`,
    (r) => !!r.compilacion?.endsWith("':=:' necesita dos valores del mismo tipo")],
  ['#define: una constante dimensiona familias, arreglos y arreglos de monitores', `
    #define N 4
    monitor Cancha { int cant = 0; cond espera; int llegaron[N];
      procedure llegada(id: in int) { cant ++; llegaron[id] = 1;
        if (cant < N) wait (espera) else signal_all (espera); } }
    monitor Caja[id: 0..N-1] { int usos = 0; procedure usar() { usos = usos + N; } }
    process Jugador[id: 0..N-1] { Cancha.llegada(id); Caja[id].usar(); }`,
    (r) => r.finished && r.vars['Cancha.cant'] === '4' && r.vars['Caja[3].usos'] === '4'
      && r.snapshot.processes.length === 4],
  ['#define: una constante no se declara ni se asigna', `
    #define N 5
    process P { N = 1; }`,
    (r) => !!r.compilacion?.includes("'N' es una constante del programa (#define N 5)") && r.linea === 3],
  ['ColaOrdenada desc entrega primero la clave mayor', `
    monitor M { ColaOrdenada fila(int, int) desc; int edad = 0, primero = 0;
      procedure cargar() { push(fila, 30, 0); push(fila, 70, 1); push(fila, 45, 2); push(fila, 70, 3); }
      procedure sacar() { pop(fila, edad, primero); } }
    process P { M.cargar(); M.sacar(); }`,
    (r) => r.finished && r.vars['M.primero'] === '1' && r.vars['M.edad'] === '70'
      && r.vars['M.fila'] === '<(70, 3), (45, 2), (30, 0)>'],
  ['notacion de la catedra: cond cola y else sin ; antes', `
    Monitor Cajero { bool libre = true; cond cola; int esperando = 0;
      Procedure Pasar() { if (not libre) { esperando ++; wait (cola); } else libre = false; }
      Procedure Salir() { if (esperando == 0) libre = true else { esperando --; signal (cola); } } }
    Process Persona [id: 0..3] { Cajero.Pasar(); delay(1); Cajero.Salir(); }`,
    (r) => r.finished && r.vars['Cajero.libre'] === 'true' && r.vars['Cajero.esperando'] === '0'],
  ['wait con prioridad: mensaje propio', `
    monitor S { bool libre = true; cond turno;
      procedure request(int tiempo) { if (libre) libre = false; else wait(turno, tiempo); } }
    process A { S.request(3); }`,
    (r) => !!r.compilacion?.includes('En la práctica no se permite el wait con prioridad')],
  ['arreglo de monitores: cada indice tiene su propio estado', `
    monitor E[id: 0..2] { int n = 0; procedure f(x: in int) { n = id * 10 + x; } }
    process P[k: 0..2] { E[k].f(k); }`,
    (r) => r.finished && r.vars['E[0].n'] === '0' && r.vars['E[1].n'] === '11' && r.vars['E[2].n'] === '22'],
  ['cada variable del monitor trae quien la escribio y en que instante', `
    monitor M { int a = 7; int b = 0; procedure f() { b = 1; b = 2; } }
    process P { skip; M.f(); }`,
    (r) => {
      const [a, b] = r.snapshot.monitors[0].vars;
      return r.finished && a.lastWriteInstant === null && b.lastWriterId === 1 && b.lastWriteInstant === 4;
    }],
  ['delay se mide en instantes y no es deadlock (ADR 0008)', `
    monitor M { int n = 0; procedure f() { delay(1); n++; } }
    process P { M.f(); } process Q { skip; M.f(); }`,
    (r) => r.finished && r.vars['M.n'] === '2' && r.kinds.has('DELAY')],
  ['delay(3): el instante pasa aunque nadie avance, y delayRemaining baja de a uno', `
    process P { delay(3); write("listo"); }`,
    () => {
      JSON.parse(motor.create('process P { delay(3); write("listo"); }', 1));
      const pasos = [];
      for (let i = 0; i < 5; i++) pasos.push(JSON.parse(motor.step('RANDOM', -1)));
      const resto = pasos.map((r) => r.snapshot.processes[0].delayRemaining);
      return pasos.map((r) => r.instant).join() === '1,2,3,4,5'
        && resto.join() === '3,2,1,0,' && pasos[1].entries.length === 0 && pasos[1].waiting
        && pasos[4].snapshot.output[0]?.text === 'listo';
    }],
  ['el proceso elegido de la cola de entrada es el que entra (ADR 0011)', `
    monitor M { int x = 0; procedure f() { x = x + 1; } }
    process A { M.f(); } process B { M.f(); } process C { M.f(); }`,
    () => {
      const entraElegido = (semilla) => {
        motor.create(`monitor M { int x = 0; procedure f() { x = x + 1; } }
          process A { M.f(); } process B { M.f(); } process C { M.f(); }`, semilla);
        motor.step('ROUND_ROBIN', -1);   // A entra, B y C a la cola de entrada
        const elegido = JSON.parse(motor.toggleChosenEntrant(2));
        motor.step('ROUND_ROBIN', -1);
        const r = JSON.parse(motor.step('ROUND_ROBIN', -1));
        return elegido.instant === 1 && elegido.snapshot.processes[1].chosenToEnter
          && r.snapshot.monitors[0].lockOwner?.id === 2 && !r.snapshot.processes[1].chosenToEnter;
      };
      const fueraDeLaCola = JSON.parse(motor.toggleChosenEntrant(99));
      return [1, 2, 3, 4, 5].every(entraElegido) && typeof fueraDeLaCola.error === 'string';
    }],
  ['indice mayor que un int no se trunca (VI-4)', `
    process P { int a[3]; int r; r = a[4294967296]; }`,
    (r) => r.finished && r.kinds.has('ERROR')],
  // Auditoría del 02/12/2026: duplicar un text en un ciclo dejaba la pestaña sin memoria.
  ['un text que crece sin tope corta con error de ejecución', `
    monitor M { text t = "a"; procedure f() { t = t + t; } }
    process P { for (1..18) { M.f(); } }`,
    (r) => r.kinds?.has('ERROR') && !r.excepcion],
  // Auditoría del 02/12/2026: cuatro errores que antes no se informaban o decían otra cosa.
  ['una cond en un proceso tiene su propio mensaje', `
    process P { cond c; signal(c); }`,
    (r) => !!r.compilacion?.includes('Las cond se declaran entre las variables del monitor') && r.linea === 2],
  ['la misma variable en dos out es error de compilacion', `
    monitor M { procedure f(a: out int; b: out int) { a = 1; b = 2; } }
    process P { int x; M.f(x, x); }`,
    (r) => !!r.compilacion?.includes("La variable 'x' recibe dos parámetros out")],
  ['una variable no puede llamarse como un monitor', `
    monitor M { procedure f() { skip; } }
    process P { int M = 3; M.f(); }`,
    (r) => !!r.compilacion?.includes("Ya existe un monitor llamado 'M'")],
  ['familias vacias dejan el programa sin procesos', `
    #define N 0
    process P[i: 0..N-1] { skip; }`,
    (r) => !!r.compilacion?.includes('El programa debe tener al menos un proceso')],
];

// Bugs verificados el 18/09/2026 (ver docs/informe-revision.md, seccion 3).
const CONOCIDOS = [
];

let fallas = 0;
// un valor largo (un text que creció) se recorta para que la falla se pueda leer
const recortar = (_clave, valor) => (typeof valor === 'string' && valor.length > 60 ? `${valor.slice(0, 20)}... (${valor.length} caracteres)` : valor);
const mostrar = (r) => r.excepcion ?? r.compilacion ?? JSON.stringify({ finished: r.finished, deadlock: r.deadlock, vars: r.vars }, recortar);
console.log('Canonicos');
for (const [nombre, code, ok] of CANONICOS) {
  const r = correr(code);
  const bien = !!ok(r);
  if (!bien) fallas++;
  console.log(`  ${bien ? 'OK   ' : 'FALLA'} ${nombre}${bien ? '' : '  -> ' + mostrar(r)}`);
}
// Los ejemplos de la interfaz: sus primeras líneas declaran lo esperado ("// espera: fin
// M.x=1 ..." o "// espera: deadlock"). El contrato lo lee y lo chequea el corredor de casos
// (scripts/casos/), el mismo de la práctica y los parciales; acá va una ejecución de cada
// uno, y `node scripts/casos.mjs` los corre con muchas semillas y las dos políticas.
console.log('Ejemplos');
const DIR_EJEMPLOS = join(RAIZ, 'ejemplos');
for (const archivo of readdirSync(DIR_EJEMPLOS).filter((f) => f.endsWith('.mon')).sort()) {
  const informe = runCase(readFileSync(join(DIR_EJEMPLOS, archivo), 'utf8'), { onlySeed: 7, policies: ['RANDOM'] });
  const bien = informe.status === 'ok';
  if (!bien) fallas++;
  const detalle = [...informe.problems, ...informe.failures.flatMap((f) => f.messages)].join('; ');
  console.log(`  ${bien ? 'OK   ' : 'FALLA'} ${archivo}${bien ? '' : '  -> ' + detalle}`);
}

// Paridad del azar (VB-1): misma semilla, mismo entrelazado que la JVM. La traza es la de
// SeededRandomTest#exclusionExampleTraceWithFixedSeed; si una cambia, tiene que cambiar la otra.
console.log('Paridad con la JVM');
{
  const TRAZA = '5E 3B 4B 1B | 2B 5D | | | 5A | 5R 2E |';
  motor.create(readFileSync(join(DIR_EJEMPLOS, '01-exclusion-mutua.mon'), 'utf8'), 0);
  let traza = '';
  for (let i = 0; i < 6; i++) {
    for (const e of JSON.parse(motor.step('RANDOM', -1)).entries) traza += `${e.processId}${e.kind[0]} `;
    traza += '| ';
  }
  const bien = traza.trim() === TRAZA;
  if (!bien) fallas++;
  console.log(`  ${bien ? 'OK   ' : 'FALLA'} azar con semilla 0 igual que en la JVM${bien ? '' : '  -> ' + traza.trim()}`);
}

// Paridad de random(inf, sup): mismos valores que la JVM con la misma semilla, tambien con un
// rango que no entra en un int. El programa y los valores son los de
// SeededRandomTest#randomValuesWithFixedSeed; si uno cambia, tiene que cambiar el otro.
{
  const VALORES = '61 49 30 48 16 54 92 62 20 55 1431678132 ';
  const r = correr(`
    monitor M { text valores = ""; procedure anotar(v: in int) { valores = valores + v + " "; } }
    process P { for (1..10) { M.anotar(random(1, 100)); } M.anotar(random(-5, 4000000000)); }`,
  { seed: 0, policy: 'ROUND_ROBIN' });
  const bien = r.vars?.['M.valores'] === VALORES;
  if (!bien) fallas++;
  console.log(`  ${bien ? 'OK   ' : 'FALLA'} random con semilla 0 igual que en la JVM${bien ? '' : '  -> ' + r.vars?.['M.valores']}`);
}

console.log('Bugs conocidos (se esperan en FALLA hasta arreglarlos)');
for (const [nombre, code, ok] of CONOCIDOS) {
  const r = correr(code);
  const bien = !!ok(r);
  if (!bien && estricto) fallas++;
  console.log(`  ${bien ? 'ARREGLADO (movelo a CANONICOS)' : 'pendiente'} ${nombre}${bien ? '' : '  -> ' + mostrar(r)}`);
}
process.exit(fallas ? 1 : 0);
