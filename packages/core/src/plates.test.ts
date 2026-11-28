import { describe, expect, it } from 'vitest';
import { displayPlate, normalizePlate, plateKey, isPlausiblePlate } from './plates.js';

describe('plates', () => {
  it('normalizes', () => expect(normalizePlate(' ab12-cde ')).toBe('AB12CDE'));
  it('folds look-alike characters', () => {
    expect(plateKey('AB12 CDE')).toBe(plateKey('A812 CDE'));
    expect(plateKey('KO70 RTA')).toBe(plateKey('K070 RTA'));
  });
  it('formats UK plates', () => expect(displayPlate('ab12cde')).toBe('AB12 CDE'));
  it('keeps other formats readable', () => expect(displayPlate('lag-123ab')).toBe('LAG-123AB'));
  it('rejects junk', () => {
    expect(isPlausiblePlate('A')).toBe(false);
    expect(isPlausiblePlate('ABCDEFGHIJK')).toBe(false);
    expect(isPlausiblePlate('LAG 123AB')).toBe(true);
  });
});
