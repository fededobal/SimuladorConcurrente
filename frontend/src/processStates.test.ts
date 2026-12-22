import { describe, expect, it } from 'vitest';
import { isCompetingForEntry } from './processStates';
import type { ProcessView } from './types';

function proceso(cambios: Partial<ProcessView>): ProcessView {
  return {
    id: 1, name: 'P', color: '#000', state: 'READY', blockReason: null, blockedOn: null,
    location: null, line: 1, locals: [], error: null, advanced: false, advanceOrder: -1,
    holding: [], delayRemaining: null, chosenToEnter: false, ...cambios,
  };
}

describe('isCompetingForEntry', () => {
  it('solo cuenta a los que esperan en la cola de entrada de un monitor (ADR 0011)', () => {
    expect(isCompetingForEntry(proceso({ state: 'BLOCKED', blockReason: 'MONITOR_ENTRY', blockedOn: 'M' })))
      .toBe(true);
    expect(isCompetingForEntry(proceso({ state: 'BLOCKED', blockReason: 'COND_WAIT', blockedOn: 'M.c' })))
      .toBe(false);
    expect(isCompetingForEntry(proceso({ state: 'BLOCKED', blockReason: 'DELAY' }))).toBe(false);
    expect(isCompetingForEntry(proceso({ state: 'READY' }))).toBe(false);
    expect(isCompetingForEntry(proceso({ state: 'TERMINATED' }))).toBe(false);
  });
});
