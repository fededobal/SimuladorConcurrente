#!/usr/bin/env node
// Pruebas de punta a punta de la interfaz: abre el simulador en un Chrome sin ventana y lo usa
// como un alumno (teclas, clics, enlaces), mirando lo que queda en pantalla.
//
//   cd frontend && npm run build        el simulador que se prueba es el compilado (frontend/dist)
//   node scripts/e2e.mjs                todas las pruebas
//   node scripts/e2e.mjs deadlock enlace     solo las que contienen esas palabras
//
// Desde frontend/, `npm run e2e` compila y corre todo.
//
// Variables: URL (un simulador ya levantado, por ejemplo http://localhost:5173, en lugar de
// servir frontend/dist), DIST (otra carpeta compilada para servir) y CHROME (ver
// scripts/navegador.mjs). Si una prueba falla, guarda una
// captura de la pantalla en la carpeta temporal y dice dónde. Termina con código 1 si alguna falla.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCase } from './casos/check.mjs';
import { POLICY_PARAM, shareFragment } from './casos/report.mjs';
import { openPage, sleep } from './navegador.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const DIST = process.env.DIST ? resolve(process.env.DIST) : join(ROOT, 'frontend', 'dist');

// --- el simulador compilado, servido desde esta misma máquina ---

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

/** Sirve frontend/dist en un puerto libre y devuelve su dirección y cómo cerrarlo. */
function serveDist() {
  if (!existsSync(join(DIST, 'index.html'))) {
    throw new Error(`No hay un simulador compilado en ${DIST}: compilá primero con "cd frontend && npm run build" (o indicá URL=...).`);
  }
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    let file = join(DIST, path);
    if (!file.startsWith(DIST)) { response.writeHead(403).end(); return; }
    // una carpeta se sirve con su index.html y una página de la guía, sin el .html
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
    if (!existsSync(file)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    response.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      // las conexiones que el navegador dejó abiertas no tienen que demorar la salida
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } });
    });
  });
}

// --- manejar la página ---

const KEYS = {
  F5: 116, F10: 121, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Escape: 27,
};
const SHIFT = 8;
const ENDED = /Terminó|Deadlock|Fin con errores|Error/;

/**
 * Abre el simulador en un navegador nuevo (sin nada guardado) y devuelve cómo usarlo.
 *
 * @param {string} base dirección del simulador
 * @param {string} [hash] fragmento de la dirección: un enlace para compartir o "#ejemplo=..."
 */
async function openApp(base, hash = '', { width = 1440, height = 900 } = {}) {
  const page = await openPage({ width, height });
  const errors = [];
  const dialogs = [];
  page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
  });
  page.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type === 'error') errors.push(`console.error: ${args.map((a) => a.value ?? a.description).join(' ')}`);
  });
  // un confirm o prompt sin responder deja la página esperando para siempre
  page.on('Page.javascriptDialogOpening', ({ message }) => {
    dialogs.push(message);
    page.cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });

  const evaluate = (expression) => page.evaluate(expression);
  /** Espera a que la expresión dé algo verdadero y lo devuelve. */
  const waitFor = async (expression, what, ms = 4000) => {
    const limit = Date.now() + ms;
    for (;;) {
      const value = await evaluate(expression);
      if (value) return value;
      if (Date.now() > limit) throw new Error(`No pasó a tiempo: ${what}`);
      await sleep(25);
    }
  };
  const goTo = async (fragment) => {
    // por una página en blanco: cambiar solo el fragmento no vuelve a cargar el simulador
    await page.cdp('Page.navigate', { url: 'about:blank' });
    await page.cdp('Page.navigate', { url: `${base}/${fragment}` });
    await waitFor("Boolean(document.querySelector('header [role=status]') && document.querySelector('textarea'))", 'que cargue el simulador', 8000);
  };
  const press = async (key, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await page.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: KEYS[key], modifiers });
    }
  };
  const status = () => evaluate("document.querySelector('header [role=status]').textContent");
  const instant = async () => Number(await evaluate("document.querySelector('header [role=status]').parentElement.lastElementChild.textContent"));
  /** Un Paso (F10): espera a que la pantalla muestre el instante nuevo o el final. */
  const step = async () => {
    const before = `${await status()}@${await instant()}`;
    await press('F10');
    await waitFor(`(() => { const s = document.querySelector('header [role=status]'); return s.textContent + '@' + Number(s.parentElement.lastElementChild.textContent) !== ${JSON.stringify(before)}; })()`, `que avance desde ${before}`);
  };
  /** Da pasos hasta que el estado cumpla la expresión regular. */
  const stepUntil = async (pattern, max = 400) => {
    for (let i = 0; i < max; i++) {
      if (pattern.test(await status())) return;
      await step();
    }
    assert.match(await status(), pattern, `después de ${max} pasos`);
  };
  /** Clic en el primer botón cuyo texto o etiqueta empieza así. */
  const click = async (label) => {
    const found = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()).startsWith(${JSON.stringify(label)}));
      if (!b || b.disabled) return false;
      b.click();
      return true;
    })()`);
    assert.ok(found, `no hay un botón habilitado "${label}"`);
  };
  const text = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
  /** Valor que muestra la tabla de variables de un monitor. */
  const variable = (monitor, name) => evaluate(`(() => {
    const rows = [...document.querySelectorAll('section[aria-label="Monitor ${monitor}"] table tbody tr')];
    const row = rows.find((r) => r.cells[0].textContent.trim() === ${JSON.stringify(name)});
    return row ? row.cells[2].textContent.trim() : null;
  })()`);
  const screenshot = async (file) => {
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(data, 'base64'));
  };

  await goTo(hash);
  return { page, errors, dialogs, evaluate, waitFor, goTo, press, status, instant, step, stepUntil, click, text, variable, screenshot, close: page.close };
}

// --- programas de prueba ---

const link = (name, code, seed = 48213, policy = 'RANDOM') => `#${shareFragment({ name, code, seed, policy })}`;

const GREETINGS = `monitor Mesa {
  int servidos = 0;
  procedure servir(id: in int) { servidos++; write("plato ", id); }
}
process Mozo[id: 0..2] { Mesa.servir(id); }
`;

/** Buffer de un lugar con if en vez de while: en algunos entrelazados la cantidad se pasa de 1. */
const BROKEN_BUFFER = `// Buffer con if
// espera: fin
// siempre: Buffer.cantidad >= 0 and Buffer.cantidad <= 1
#define N 3
monitor Buffer { int cantidad = 0; cond no_lleno, no_vacio;
  procedure depositar() { if (cantidad == 1) wait(no_lleno); cantidad++; signal(no_vacio); }
  procedure retirar() { if (cantidad == 0) wait(no_vacio); cantidad--; signal(no_lleno); } }
process Productor[id: 0..N-1] { for (1..3) { Buffer.depositar(); } }
process Consumidor[id: 0..N-1] { for (1..3) { Buffer.retirar(); } }
`;

/** Contraste WCAG entre el texto de un elemento y su fondo, componiendo los fondos translúcidos. */
const CONTRAST = `((selector) => {
  const parse = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return { rgb: m.slice(0, 3), a: m[3] ?? 1 }; };
  const el = document.querySelector(selector);
  let background = [255, 255, 255];
  const layers = [];
  for (let e = el; e; e = e.parentElement) layers.unshift(parse(getComputedStyle(e).backgroundColor));
  for (const { rgb, a } of layers) background = background.map((v, i) => rgb[i] * a + v * (1 - a));
  const luminance = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [light, dark] = [luminance(parse(getComputedStyle(el).color).rgb), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
})`;

// --- las pruebas: [nombre, función] ---

const TESTS = [
  ['abre sin errores y con la estructura que anuncia', async ({ open }) => {
    const app = await open();
    assert.equal(await app.status(), 'Sin ejecutar');
    const structure = await app.evaluate(`({
      h1: [...document.querySelectorAll('h1')].map((h) => h.getAttribute('aria-label') ?? h.textContent),
      mains: document.querySelectorAll('main').length,
      outside: [...document.querySelectorAll('[role=separator], [role=tablist], textarea')].filter((e) => !e.closest('main')).length,
      tablistChildren: [...document.querySelector('[role=tablist]').children].map((c) => c.getAttribute('role')),
      expandInTablist: document.querySelector('[role=tablist] [aria-label="Ampliar el panel"]') !== null,
      expandButton: document.querySelector('[aria-label="Ampliar el panel"]') !== null,
      title: document.title,
    })`);
    assert.deepEqual(structure.h1, ['Simulador de Monitores'], 'un solo título de página');
    assert.equal(structure.mains, 1, 'una región principal');
    assert.equal(structure.outside, 0, 'el editor, las pestañas y las asas están dentro de la región principal');
    assert.deepEqual(structure.tablistChildren, ['tab', 'tab', 'tab'], 'en la lista de pestañas solo hay pestañas');
    assert.equal(structure.expandInTablist, false);
    assert.equal(structure.expandButton, true, 'el botón de ampliar sigue estando, al lado');
    assert.match(structure.title, /Simulador de Monitores/);
  }],

  ['la tecla del botón Ejecutar se lee en los dos temas', async ({ open }) => {
    const app = await open();
    // el tema inicial sigue al del sistema: se mide el que toque y después el otro
    const startsDark = await app.evaluate("document.documentElement.dataset.theme === 'dark'");
    const themes = startsDark ? ['oscuro', 'claro'] : ['claro', 'oscuro'];
    for (const theme of themes) {
      const ratio = await app.evaluate(`${CONTRAST}('.btn-main kbd')`);
      assert.ok(ratio >= 4.5, `tema ${theme}: contraste ${ratio.toFixed(2)}:1, y el mínimo es 4,5:1`);
      if (theme === themes[0]) {
        const other = themes[1];
        await app.click(`Pasar al tema ${other}`);
        await app.waitFor(`document.documentElement.dataset.theme ${other === 'oscuro' ? '===' : '!=='} 'dark'`, `el tema ${other}`);
        // el color del botón cambia con una transición
        await sleep(400);
      }
    }
  }],

  ['Paso avanza de a un instante y Detener vuelve al principio', async ({ open }) => {
    const app = await open(link('Mesa', GREETINGS));
    assert.equal(await app.evaluate("document.querySelector('textarea').value"), GREETINGS);
    await app.step();
    assert.equal(await app.status(), 'En pausa');
    const first = await app.instant();
    await app.step();
    await app.step();
    assert.equal(await app.instant(), first + 2);
    assert.match(await app.text('footer'), /3 procesos · 1 monitor/);
    assert.match(await app.text('footer'), /semilla\s+48213/, 'la primera ejecución usa la semilla del enlace');
    await app.press('F5', SHIFT);
    await app.waitFor("document.querySelector('header [role=status]').textContent === 'Sin ejecutar'", 'que Detener vuelva al principio');
  }],

  ['Ejecutar corre solo hasta el final y la salida queda en su pestaña', async ({ open }) => {
    const app = await open(link('Mesa', GREETINGS));
    await app.press('F5');
    await app.waitFor("/Terminó/.test(document.querySelector('header [role=status]').textContent)", 'que termine', 20000);
    assert.equal(await app.variable('Mesa', 'servidos'), '3');
    await app.evaluate("document.getElementById('tab-output').click()");
    const output = await app.waitFor("document.getElementById('inspector-panel').innerText", 'la salida');
    for (const id of [0, 1, 2]) assert.match(output, new RegExp(`plato ${id}`));
    assert.match(await app.text('#tab-output'), /Salida\s*3/, 'la pestaña cuenta las líneas');
  }],

  ['Repetir da la misma ejecución, instante por instante', async ({ open }) => {
    const app = await open(link('Mesa', GREETINGS, 7));
    const run = async () => {
      const trace = [];
      for (let i = 0; i < 100 && !ENDED.test(await app.status()); i++) {
        await app.step();
        trace.push(`${await app.instant()}:${await app.variable('Mesa', 'servidos')}:${await app.text('section[aria-label="Monitor Mesa"] header')}`);
      }
      return trace;
    };
    const first = await run();
    assert.match(await app.status(), /Terminó/);
    await app.click('Repetir la ejecución');
    await app.waitFor("!/Terminó/.test(document.querySelector('header [role=status]').textContent)", 'que Repetir vuelva al instante 0');
    assert.deepEqual(await run(), first);
    assert.match(await app.text('footer'), /semilla\s+7\b/);
  }],

  ['la falla que informa el corredor de casos se ve en el simulador', async ({ open }) => {
    // el corredor encuentra una ejecución que rompe el invariante y arma el enlace para verla
    const report = runCase(BROKEN_BUFFER, { seeds: 40 });
    assert.equal(report.status, 'failed');
    const failure = report.failures[0];
    const told = /en el instante (\d+) .*\(Buffer\.cantidad = (-?\d+)\)/.exec(failure.messages[0]);
    assert.ok(told, failure.messages[0]);

    const app = await open(link(report.title, failure.program, failure.seed, failure.policy));
    assert.equal(await app.evaluate("document.querySelector('textarea').value"), BROKEN_BUFFER);
    while (await app.instant() < Number(told[1]) && !ENDED.test(await app.status())) await app.step();
    assert.equal(await app.instant(), Number(told[1]));
    assert.equal(await app.variable('Buffer', 'cantidad'), told[2], 'en ese instante la pantalla muestra el valor que informó el corredor');
    const footer = await app.text('footer');
    assert.match(footer, new RegExp(`semilla\\s+${failure.seed}\\b`));
    assert.match(footer, failure.policy === 'RANDOM' ? /Turnos al azar/ : /Turnos en ronda/);
    assert.ok(POLICY_PARAM[failure.policy]);
  }],

  ['un deadlock se anuncia y dice quién espera a quién', async ({ open }) => {
    const app = await open('#ejemplo=20-deadlock');
    await app.stepUntil(/Deadlock/, 200);
    const reached = await app.instant();
    const banner = await app.waitFor("document.querySelector('[role=alert][aria-label=Deadlock]')?.innerText", 'el cartel de deadlock');
    assert.match(banner, new RegExp(`Deadlock en el instante ${reached}`));
    assert.match(banner, /Ningún proceso puede avanzar/);
    const why = await app.text('section[aria-label="Por qué nadie avanza"]');
    assert.match(why, /Cliente/);
    assert.match(why, /Empleado/);
    // después del deadlock no hay más pasos de esa ejecución
    assert.equal(await app.evaluate("[...document.querySelectorAll('header button')].find((b) => b.getAttribute('aria-label') === 'Detener').disabled"), true);
  }],

  ['un error de compilación dice la línea y no arranca nada', async ({ open }) => {
    const app = await open(link('Roto', 'monitor M {\n  procedure f() { x = 1; }\n}\nprocess P { M.f(); }\n'));
    await app.press('F10');
    await app.waitFor("document.querySelector('header [role=status]').textContent === 'Error'", 'el estado Error');
    const message = await app.text('section[aria-label=Editor] [role=alert]');
    assert.match(message, /línea 2: Nombre no declarado en este alcance: x/);
    assert.doesNotMatch(message, /Exception|java\.|at \w+\./, 'sin nombres de clases ni trazas');
    assert.equal(await app.evaluate("document.querySelectorAll('section[aria-label^=\"Monitor \"]').length"), 0);
  }],

  ['lo que se escribe se guarda solo y sigue ahí al recargar', async ({ open }) => {
    const app = await open();
    const mark = '// prueba de punta a punta: ñandú';
    await app.evaluate("(() => { const t = document.querySelector('textarea'); t.focus(); t.setSelectionRange(0, 0); })()");
    await app.page.cdp('Input.insertText', { text: `${mark}\n` });
    await app.waitFor(`document.querySelector('textarea').value.startsWith(${JSON.stringify(mark)})`, 'que el editor tome el texto');
    await app.waitFor(`(localStorage.getItem('simulador.programa.abierto') ?? '').includes(${JSON.stringify(mark)})`, 'el autoguardado', 5000);
    await app.page.cdp('Page.reload');
    await app.waitFor(`document.querySelector('textarea')?.value.startsWith(${JSON.stringify(mark)})`, 'el programa después de recargar', 8000);
  }],

  ['las pestañas del inspector se recorren con las flechas', async ({ open }) => {
    const app = await open();
    const state = () => app.evaluate(`({
      focused: document.activeElement.id,
      selected: [...document.querySelectorAll('[role=tab]')].filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.id),
      reachable: [...document.querySelectorAll('[role=tab]')].filter((t) => t.tabIndex === 0).map((t) => t.id),
      panel: document.getElementById('inspector-panel').getAttribute('aria-labelledby'),
    })`);
    await app.evaluate("document.getElementById('tab-monitors').focus()");
    for (const [key, tab] of [['ArrowRight', 'tab-processes'], ['End', 'tab-output'], ['ArrowRight', 'tab-monitors'], ['ArrowLeft', 'tab-output'], ['Home', 'tab-monitors']]) {
      await app.press(key);
      await app.waitFor(`document.activeElement.id === '${tab}'`, `${key} lleva a ${tab}`);
      assert.deepEqual(await state(), { focused: tab, selected: [tab], reachable: [tab], panel: tab }, key);
    }
  }],

  ['las asas de los paneles dicen su tamaño y responden al teclado', async ({ open }) => {
    const app = await open();
    const handles = await app.evaluate(`[...document.querySelectorAll('[role=separator][tabindex="0"]')].map((s) => ({
      label: s.getAttribute('aria-label'), now: s.getAttribute('aria-valuenow'),
      min: s.getAttribute('aria-valuemin'), max: s.getAttribute('aria-valuemax'),
    }))`);
    assert.ok(handles.length >= 2);
    for (const handle of handles) {
      assert.match(handle.now ?? '', /^\d+$/, `${handle.label} informa su valor`);
      // el valor, el mínimo y el máximo: un lector de pantalla dice cuánto falta para cada borde
      assert.ok(Number(handle.min) <= Number(handle.now) && Number(handle.now) <= Number(handle.max),
        `${handle.label} informa su mínimo y su máximo (${handle.min} ≤ ${handle.now} ≤ ${handle.max})`);
    }

    const read = () => app.evaluate(`(() => {
      const s = document.querySelector('[role=separator][aria-label="Cambiar el ancho del inspector"]');
      return { now: Number(s.getAttribute('aria-valuenow')), min: Number(s.getAttribute('aria-valuemin')), max: Number(s.getAttribute('aria-valuemax')),
        text: s.getAttribute('aria-valuetext'), width: Math.round(s.parentElement.getBoundingClientRect().width) };
    })()`);
    const before = await read();
    assert.equal(before.now, before.width);
    assert.ok(before.min <= before.now && before.now <= before.max);
    await app.evaluate(`document.querySelector('[role=separator][aria-label="Cambiar el ancho del inspector"]').focus()`);
    await app.press('ArrowLeft');
    await app.waitFor(`Number(document.querySelector('[role=separator][aria-label="Cambiar el ancho del inspector"]').getAttribute('aria-valuenow')) === ${before.now + 24}`, 'que el asa informe el ancho nuevo');
    const after = await read();
    assert.equal(after.width, before.now + 24);
    assert.equal(after.text, `${after.now} píxeles`);
  }],

  ['cada ejemplo del menú abre y compila', async ({ open }) => {
    const app = await open();
    const examples = readdirSync(join(ROOT, 'ejemplos')).filter((f) => f.endsWith('.mon')).sort();
    assert.ok(examples.length >= 20);
    for (const file of examples) {
      const id = file.replace(/\.mon$/, '');
      await app.goTo(`#ejemplo=${id}`);
      const code = await app.evaluate("document.querySelector('textarea').value");
      const source = readFileSync(join(ROOT, 'ejemplos', file), 'utf8');
      assert.equal(code.split('\n')[0], source.split('\n')[0], `${id}: abre ese ejemplo`);
      assert.doesNotMatch(code, /^\/\/\s*espera:/m, `${id}: la línea "espera:" es para los tests, no para el alumno`);
      await app.press('F10');
      await app.waitFor("document.querySelector('header [role=status]').textContent !== 'Sin ejecutar'", `${id}: el primer paso`);
      assert.notEqual(await app.status(), 'Error', `${id}: ${await app.text('section[aria-label=Editor] [role=alert]')}`);
    }
    assert.deepEqual(app.dialogs, [], 'abrir un ejemplo sin cambios propios no pregunta nada');
  }],

  ['en un teléfono entra todo sin desplazar de costado', async ({ open }) => {
    const app = await open(link('Mesa', GREETINGS), { width: 390, height: 844 });
    await app.stepUntil(/Terminó/, 100);
    const page = await app.evaluate('({ wide: document.documentElement.scrollWidth, view: window.innerWidth, h1: document.querySelectorAll("h1").length })');
    assert.ok(page.wide <= page.view, `la página mide ${page.wide} px de ancho en una ventana de ${page.view}`);
    assert.equal(page.h1, 1, 'el título sigue estando aunque su texto no se muestre');
  }],

  ['la guía abre desde el simulador', async ({ open, served }) => {
    if (!served) return 'salteada: con URL se prueba un simulador sin la guía compilada';
    const app = await open();
    const href = await app.evaluate("[...document.querySelectorAll('header a')].find((a) => a.textContent.includes('Guía'))?.getAttribute('href')");
    assert.ok(href, 'hay un enlace a la guía en la barra');
    await app.page.cdp('Page.navigate', { url: new URL(href, `${served}/`).href });
    const heading = await app.waitFor("document.querySelector('main h1, .VPDoc h1, h1')?.textContent", 'el título de la guía', 8000);
    assert.ok(heading.trim().length > 0);
    return undefined;
  }],
];

// --- corredor ---

const words = process.argv.slice(2);
const chosen = TESTS.filter(([name]) => words.every((w) => name.includes(w)));
if (chosen.length === 0) { console.error('Ninguna prueba contiene esas palabras.'); process.exit(1); }

const server = process.env.URL ? null : await serveDist();
const base = (process.env.URL ?? server.url).replace(/\/$/, '');
console.log(`Pruebas de punta a punta en ${base}${server ? ` (${process.env.DIST ? DIST : 'frontend/dist'})` : ''}:`);

let failed = 0;
const started = performance.now();
for (const [name, body] of chosen) {
  const apps = [];
  const open = async (hash, size) => { const app = await openApp(base, hash, size); apps.push(app); return app; };
  const from = performance.now();
  let note;
  try {
    note = await body({ open, served: server ? base : null });
    for (const app of apps) assert.deepEqual(app.errors, [], 'errores en la consola de la página');
    console.log(`  OK    ${name}  (${((performance.now() - from) / 1000).toFixed(1).replace('.', ',')} s)${note ? `  ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FALLA ${name}`);
    for (const line of String(e.message).split('\n').slice(0, 12)) console.log(`          ${line}`);
    const folder = join(tmpdir(), 'simulador-e2e');
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${name.replace(/[^\p{L}\p{N}]+/gu, '-')}.png`);
    try { await apps.at(-1)?.screenshot(file); console.log(`          captura: ${file}`); } catch { /* el navegador ya no responde */ }
  } finally {
    for (const app of apps) await app.close().catch(() => {});
  }
}
server?.close();
const seconds = ((performance.now() - started) / 1000).toFixed(1).replace('.', ',');
console.log(failed === 0 ? `${chosen.length} pruebas bien · ${seconds} s` : `${failed} de ${chosen.length} pruebas con fallas · ${seconds} s`);
process.exitCode = failed === 0 ? 0 : 1;
