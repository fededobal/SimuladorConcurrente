// Cómo se muestra el resultado de un caso y cómo se repite una ejecución que falló.

/** Nombre de cada política de turnos en la interfaz, en las directivas y en los enlaces. */
export const POLICY_PARAM = { RANDOM: 'azar', ROUND_ROBIN: 'ronda' };
const POLICY_TEXT = { RANDOM: 'turnos al azar', ROUND_ROBIN: 'turnos en ronda' };

/**
 * Fragmento de un enlace para compartir, igual al de frontend/src/shareLink.ts: abre el
 * programa en el simulador y la primera ejecución usa esa semilla y esos turnos, así la
 * falla se ve en pantalla instante por instante.
 */
export function shareFragment({ name, code, seed, policy }) {
  const params = new URLSearchParams();
  params.set('nombre', name);
  params.set('semilla', String(seed));
  params.set('turnos', POLICY_PARAM[policy]);
  // el código al final, como en shareLink.ts
  params.set('codigo', Buffer.from(code, 'utf8').toString('base64url'));
  return params.toString();
}

const constantsText = (constants) => {
  const entries = Object.entries(constants);
  return entries.length === 0 ? '' : `, ${entries.map(([k, v]) => `${k}=${v}`).join(' ')}`;
};

const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const runsText = (n) => (n === 1 ? '1 ejecución' : `${n} ejecuciones`);

const LABEL = {
  ok: 'OK     ',
  failed: 'FALLA  ',
  'defect-detected': 'DEFECTO',
  'defect-missed': 'FALLA  ',
  invalid: 'MAL    ',
};

/**
 * Líneas de texto con el resultado de un caso.
 *
 * @param {string} path ruta del caso, relativa a la raíz del repositorio
 * @param {object} report resultado de `runCase`
 * @param {object} options
 * @param {string} options.baseUrl dirección del simulador para los enlaces
 * @param {boolean} options.links si se imprime el enlace para verlo en el simulador
 * @returns {string[]}
 */
export function formatCase(path, report, { baseUrl, links }) {
  const head = `  ${LABEL[report.status]} ${path}`;
  const out = [];
  switch (report.status) {
    case 'ok':
      out.push(`${head}  (${runsText(report.runs)}, ${seconds(report.ms)})`);
      return out;
    case 'invalid':
      out.push(`${head}  el caso está mal escrito`);
      for (const p of report.problems) out.push(`             ${p}`);
      return out;
    case 'defect-detected':
      out.push(`${head}  detectado en ${report.failed} de ${runsText(report.runs)}: ${report.defect}`);
      return out;
    case 'defect-missed':
      out.push(`${head}  no se detectó el defecto en ${runsText(report.runs)}: ${report.defect}`);
      out.push('             Subí "semillas:" o revisá las directivas: tal como está, el caso no distingue la versión con el error.');
      return out;
    default:
      out.push(`${head}  ${report.failed === 1 ? 'falló' : 'fallaron'} ${report.failed} de ${runsText(report.runs)}`);
  }
  for (const f of report.failures) {
    out.push(`             semilla ${f.seed}, ${POLICY_TEXT[f.policy]}${constantsText(f.constants)}:`);
    for (const m of f.messages) out.push(`               - ${m}`);
  }
  const first = report.failures[0];
  if (first) {
    const constants = Object.entries(first.constants).map(([k, v]) => ` --constante ${k}=${v}`).join('');
    out.push(`             repetir:  node scripts/casos.mjs ${path} --semilla ${first.seed} --turnos ${POLICY_PARAM[first.policy]}${constants} --traza`);
    if (links) {
      const fragment = shareFragment({ name: report.title || path, code: first.program, seed: first.seed, policy: first.policy });
      out.push(`             ver en el simulador:  ${baseUrl}#${fragment}`);
    }
  }
  if (report.failed > report.failures.length) {
    out.push(`             (y ${runsText(report.failed - report.failures.length)} más con fallas)`);
  }
  return out;
}

/** Línea final con los totales. */
export function formatSummary(reports, ms) {
  const count = (...statuses) => reports.filter((r) => statuses.includes(r.status)).length;
  const runs = reports.reduce((n, r) => n + r.runs, 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const parts = [plural(reports.length, 'caso', 'casos'), `${count('ok')} bien`];
  if (count('defect-detected') > 0) {
    parts.push(plural(count('defect-detected'), 'defecto conocido detectado', 'defectos conocidos detectados'));
  }
  if (count('failed', 'defect-missed') > 0) parts.push(`${count('failed', 'defect-missed')} con fallas`);
  if (count('invalid') > 0) parts.push(plural(count('invalid'), 'mal escrito', 'mal escritos'));
  parts.push(plural(runs, 'ejecución', 'ejecuciones'), seconds(ms));
  return parts.join(' · ');
}

/** true si el conjunto de resultados deja pasar el control (código de salida 0). */
export function allPassed(reports) {
  return reports.every((r) => r.status === 'ok' || r.status === 'defect-detected');
}

/** Un evento del motor como renglón de traza. */
export function formatEntry(entry) {
  return `  ${String(entry.instant).padStart(4)}  ${entry.kind.padEnd(10)} ${entry.message}`;
}
