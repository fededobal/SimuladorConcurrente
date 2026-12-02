import { describe, expect, it } from 'vitest';
import { tabAfterKey } from './tabKeys';

const TABS = ['monitors', 'processes', 'output'] as const;

describe('tabKeys', () => {
  it('arrowsMoveToTheNeighbourAndWrapAround', () => {
    expect(tabAfterKey(TABS, 'monitors', 'ArrowRight')).toBe('processes');
    expect(tabAfterKey(TABS, 'output', 'ArrowRight')).toBe('monitors');
    expect(tabAfterKey(TABS, 'processes', 'ArrowLeft')).toBe('monitors');
    expect(tabAfterKey(TABS, 'monitors', 'ArrowLeft')).toBe('output');
  });

  it('homeAndEndGoToTheEdges', () => {
    expect(tabAfterKey(TABS, 'processes', 'Home')).toBe('monitors');
    expect(tabAfterKey(TABS, 'processes', 'End')).toBe('output');
  });

  it('otherKeysDoNotMoveTheSelection', () => {
    for (const key of ['Enter', ' ', 'Tab', 'ArrowDown', 'a', 'F10']) {
      expect(tabAfterKey(TABS, 'processes', key)).toBeNull();
    }
    expect(tabAfterKey(TABS, 'otra' as never, 'ArrowRight')).toBeNull();
    expect(tabAfterKey([], 'monitors', 'ArrowRight')).toBeNull();
  });
});
