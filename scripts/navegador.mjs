// Un Chrome sin ventana manejado por el protocolo de DevTools, sin dependencias: lo usan las
// capturas de la guía, el control de desborde y las pruebas de punta a punta.
//
// El protocolo viaja por dos tuberías del proceso (--remote-debugging-pipe) y no por un
// puerto: no hay puerto que elegir ni que pueda estar ocupado, y no hace falta el WebSocket
// global, que recién existe desde Node 22.
//
// Variables: CHROME (ruta de un Chrome o Chromium; si falta, se busca uno instalado o el que
// descarga Playwright) y CHROME_ARGS (opciones de más, separadas por espacios).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Dónde deja Playwright sus navegadores en cada sistema, y el ejecutable dentro de cada uno. */
function playwrightCandidates() {
  const caches = [
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
    join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright'),
  ];
  const inside = [
    ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
    ['chrome-linux64', 'chrome'],
    ['chrome-linux', 'chrome'],
    ['chrome-win64', 'chrome.exe'],
    ['chrome-win', 'chrome.exe'],
  ];
  const found = [];
  for (const cache of caches) {
    if (!existsSync(cache)) continue;
    // el más nuevo primero
    const versions = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const version of versions) for (const parts of inside) found.push(join(cache, version, ...parts));
  }
  return found;
}

/** Un Chrome o Chromium instalado en los lugares habituales de cada sistema. */
function installedCandidates() {
  const programFiles = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    ...programFiles.map((dir) => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  ];
}

/**
 * Ruta del navegador: la de CHROME, el Chromium de Playwright o un Chrome instalado.
 *
 * @throws {Error} si no hay ninguno; el mensaje dice cómo indicarlo
 */
export function findChrome() {
  if (process.env.CHROME) {
    if (!existsSync(process.env.CHROME)) throw new Error(`CHROME apunta a un archivo que no existe: ${process.env.CHROME}`);
    return process.env.CHROME;
  }
  const found = [...playwrightCandidates(), ...installedCandidates()].find((path) => existsSync(path));
  if (!found) {
    throw new Error('No se encontró Chrome ni Chromium. Instalá Chrome o indicá la ruta: CHROME=/ruta/al/chrome node scripts/...');
  }
  return found;
}

/**
 * Abre un navegador sin ventana con una página en blanco.
 *
 * @param {object} [options]
 * @param {number} [options.width=1280] ancho de la ventana, en px
 * @param {number} [options.height=780] alto de la ventana, en px
 * @param {number} [options.scale=1] densidad de píxeles (2 para capturas nítidas)
 * @param {string[]} [options.args] opciones de más para Chrome
 * @returns {Promise<{
 *   cdp: (method: string, params?: object) => Promise<any>,
 *   evaluate: (expression: string) => Promise<any>,
 *   on: (event: string, listener: (params: any) => void) => void,
 *   close: () => Promise<void>,
 * }>} `cdp` manda un comando del protocolo y devuelve su resultado; `evaluate` corre una
 *   expresión en la página (espera si es una promesa) y lanza si la expresión lanza
 */
export async function openPage({ width = 1280, height = 780, scale = 1, args = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'simulador-chrome-'));
  const extra = [...args, ...(process.env.CHROME_ARGS ?? '').split(/\s+/).filter(Boolean)];
  // como root o en un CI, Chrome no arranca con su aislamiento de procesos
  if (process.getuid?.() === 0 || process.env.CI) extra.push('--no-sandbox');
  const browser = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`,
    // un navegador de prueba no busca actualizaciones ni sincroniza nada
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-default-apps', ...extra, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , toBrowser, fromBrowser] = browser.stdio;

  let lastId = 0;
  const pending = new Map();
  const listeners = new Map();
  let exited = false;
  const failAll = (reason) => {
    for (const { reject } of pending.values()) reject(new Error(reason));
    pending.clear();
  };
  browser.on('exit', () => { exited = true; failAll('El navegador se cerró antes de responder.'); });
  browser.on('error', (e) => { exited = true; failAll(`No se pudo abrir el navegador: ${e.message}`); });
  toBrowser.on('error', () => { /* el navegador ya se cerró */ });

  // cada mensaje es un JSON terminado en un byte 0
  let buffer = '';
  fromBrowser.setEncoding('utf8');
  fromBrowser.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id !== undefined) {
        const waiting = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) waiting?.reject(new Error(`${waiting.method}: ${message.error.message}`));
        else waiting?.resolve(message.result);
      } else {
        for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      }
    }
  });

  const send = (method, params, sessionId) => new Promise((resolve, reject) => {
    if (exited) { reject(new Error('El navegador se cerró.')); return; }
    const id = ++lastId;
    pending.set(id, { resolve, reject, method });
    toBrowser.write(`${JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })}\0`);
  });

  const close = async () => {
    if (!exited) {
      browser.kill();
      await new Promise((resolve) => browser.once('exit', resolve));
    }
    // el perfil es de usar y tirar; si el sistema todavía lo tiene tomado, queda en la carpeta temporal
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* nada */ }
  };

  try {
    const { targetInfos } = await send('Target.getTargets');
    const target = targetInfos.find((t) => t.type === 'page')
      ?? { targetId: (await send('Target.createTarget', { url: 'about:blank' })).targetId };
    const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const cdp = (method, params = {}) => send(method, params, sessionId);
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text ?? 'error en la página');
      return result.value;
    };
    const on = (event, listener) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]); };
    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    return { cdp, evaluate, on, close };
  } catch (e) {
    await close();
    throw e;
  }
}
