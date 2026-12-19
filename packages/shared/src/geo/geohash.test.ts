import { describe, expect, it } from 'vitest';
import { encodeGeohash, geohashPrefix } from './geohash.js';

describe('geohash helpers', () => {
  it('encodes Patna coordinates consistently and slices prefix 5', () => {
    const hash = encodeGeohash(25.5941, 85.1376, 7);
    expect(hash).toHaveLength(7);
    expect(geohashPrefix(hash, 5)).toBe(hash.slice(0, 5));
    // Known prefix for Patna, Bihar (25.5941, 85.1376 -> tus9977)
    expect(hash).toBe('tus9977');
    expect(hash.startsWith('tus9')).toBe(true);
  });

  it('throws on out-of-range coordinates', () => {
    expect(() => encodeGeohash(91, 85)).toThrow();
    expect(() => encodeGeohash(25, 181)).toThrow();
  });
});
