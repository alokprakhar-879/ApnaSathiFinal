import { describe, expect, it } from 'vitest';
import { INDIA_DEFAULT_PRICING_CONFIG } from '../seed/devSeedData.js';
import { calculatePriceEstimate } from './pricingEngine.js';

describe('calculatePriceEstimate', () => {
  it('prices Errand at Rs 80 (8000 paise) per trip with 0% default commission', () => {
    const res = calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'errand',
      distanceKm: 0,
    });
    expect(res.basePaise).toBe(8000);
    expect(res.extraHoursPaise).toBe(0);
    expect(res.distancePaise).toBe(0);
    expect(res.surchargePaise).toBe(0);
    expect(res.commissionPaise).toBe(0);
    expect(res.totalPaise).toBe(8000);
    expect(res.receiptsExtraNoteKey).toBe('pricing.receiptsExtraNote');
  });

  it('prices Hospital visit for exactly 2 hours at Rs 200 (20000 paise)', () => {
    const res = calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 120,
    });
    expect(res.basePaise).toBe(20000);
    expect(res.extraHoursCount).toBe(0);
    expect(res.extraHoursPaise).toBe(0);
    expect(res.totalPaise).toBe(20000);
  });

  it('prices Hospital visit for 2h 1min (121 min) with 1 rounded-up extra hour = Rs 260', () => {
    const res = calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 121,
    });
    expect(res.basePaise).toBe(20000);
    expect(res.extraHoursCount).toBe(1);
    expect(res.extraHoursPaise).toBe(6000);
    expect(res.totalPaise).toBe(26000);
  });

  it('prices Full day for 8 hours (480 min) at Rs 600 (60000 paise)', () => {
    const res = calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'fullday',
      durationMinutes: 480,
    });
    expect(res.basePaise).toBe(60000);
    expect(res.extraHoursCount).toBe(0);
    expect(res.totalPaise).toBe(60000);
  });

  it('handles zero distance when optional distance pricing is enabled', () => {
    const cfg = {
      ...INDIA_DEFAULT_PRICING_CONFIG,
      distanceEnabled: true,
      distancePerKmPaise: 1000,
    };
    const res = calculatePriceEstimate(cfg, { serviceType: 'errand', distanceKm: 0 });
    expect(res.distancePaise).toBe(0);
    expect(res.totalPaise).toBe(8000);
  });

  it('applies optional distance, waiting, surcharge, and configurable commission accurately', () => {
    const cfg = {
      ...INDIA_DEFAULT_PRICING_CONFIG,
      distanceEnabled: true,
      distancePerKmPaise: 1000, // Rs 10/km
      waitingEnabled: true,
      waitingPerHourPaise: 4000, // Rs 40/hr
      surchargeEnabled: true,
      surchargeBasisPoints: 500, // 5%
      surchargeFlatPaise: 0,
      commissionBasisPoints: 1000, // 10%
    };

    // Errand Rs 80 + 5km (Rs 50) + 30min wait (Rs 20) = Rs 150 (15000p)
    // Surcharge 5% = Rs 7.50 (750p) -> Subtotal = 15750p
    // Commission 10% = 1575p -> Total = 17325p
    const res = calculatePriceEstimate(cfg, {
      serviceType: 'errand',
      distanceKm: 5,
      waitingMinutes: 30,
    });
    expect(res.basePaise).toBe(8000);
    expect(res.distancePaise).toBe(5000);
    expect(res.waitingPaise).toBe(2000);
    expect(res.surchargePaise).toBe(750);
    expect(res.subtotalPaise).toBe(15750);
    expect(res.commissionPaise).toBe(1575);
    expect(res.totalPaise).toBe(17325);
  });
});
