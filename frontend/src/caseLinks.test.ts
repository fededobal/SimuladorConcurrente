// Contrato entre el corredor de casos (scripts/casos) y la interfaz: el enlace que imprime
// una falla tiene que abrirse acá con el mismo programa, la misma semilla y los mismos turnos.
import { describe, expect, it } from 'vitest';
import { decodeShare, encodeShare } from './shareLink';
import type { SchedulingPolicy } from './types';

interface CaseLink { name: string; code: string; seed: number; policy: SchedulingPolicy }
interface ReportModule { shareFragment: (link: CaseLink) => string; POLICY_PARAM: Record<SchedulingPolicy, string> }

// el corredor es JavaScript sin tipos y vive fuera de src: se carga por ruta
const REPORT = '../../scripts/casos/report.mjs';
const { shareFragment, POLICY_PARAM } = (await import(/* @vite-ignore */ REPORT)) as ReportModule;

const LINK: CaseLink = {
  name: 'Práctica 3, ej. 5: cancha',
  code: '// espera: fin\nmonitor Cancha {\n  cond lleno; // ¿11 o 10?\n}\nprocess P { write("llegó → ñ"); }\n',
  seed: 137,
  policy: 'ROUND_ROBIN',
};

describe('caseLinks', () => {
  it('theLinkOfAFailedCaseOpensWithTheSameRun', () => {
    expect(decodeShare('#' + shareFragment(LINK))).toEqual(LINK);
    expect(decodeShare(shareFragment({ ...LINK, seed: 0, policy: 'RANDOM' }))).toEqual({ ...LINK, seed: 0, policy: 'RANDOM' });
  });

  it('isTheSameFragmentTheInterfaceWrites', () => {
    expect(shareFragment(LINK)).toBe(encodeShare(LINK));
  });

  it('namesEveryPolicyAsTheInterfaceDoes', () => {
    for (const policy of Object.keys(POLICY_PARAM) as SchedulingPolicy[]) {
      expect(decodeShare(shareFragment({ ...LINK, policy }))?.policy).toBe(policy);
    }
  });
});
