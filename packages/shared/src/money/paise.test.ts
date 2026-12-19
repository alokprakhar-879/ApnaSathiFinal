import { describe, expect, it } from 'vitest';
import { addPaise, formatInrFromPaise, toPaise } from './paise.js';

describe('paise money helpers', () => {
  it('formats whole rupees and paise cleanly without float drift', () => {
    expect(formatInrFromPaise(19900, 'en')).toBe('₹199');
    expect(formatInrFromPaise(34950, 'en')).toBe('₹349.50');
    expect(formatInrFromPaise(100005, 'en')).toBe('₹1,000.05');
  });

  it('adds integer paise accurately', () => {
    const total = addPaise(toPaise(19900), toPaise(2500));
    expect(total).toBe(22400);
  });

  it('rejects floats and negative amounts', () => {
    expect(() => toPaise(19.99)).toThrow();
    expect(() => toPaise(-1)).toThrow();
  });
});
