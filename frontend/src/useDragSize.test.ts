import { describe, expect, it } from 'vitest';
import { separatorValues } from './useDragSize';

describe('separatorValues', () => {
  it('reportsThePanelSizeBetweenItsLimits', () => {
    expect(separatorValues('x', 420.4, 1440)).toEqual({ min: 340, max: 1080, now: 420 });
    expect(separatorValues('y', 180, 900)).toEqual({ min: 80, max: 740, now: 180 });
  });

  it('keepsTheValueInsideTheLimits', () => {
    // la línea de tiempo vacía mide menos que el mínimo al que se la puede llevar arrastrando
    expect(separatorValues('y', 34, 900).now).toBe(80);
    expect(separatorValues('x', 2000, 1440).now).toBe(1080);
  });

  it('neverReportsAMaximumBelowTheMinimum', () => {
    // un teléfono: la ventana es más angosta que el mínimo más lo que se le deja al editor
    expect(separatorValues('x', 390, 390)).toEqual({ min: 340, max: 340, now: 340 });
  });
});
