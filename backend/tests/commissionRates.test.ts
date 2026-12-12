import { describe, expect, it } from 'vitest';
import {
  calculateSellerCommissionPaise,
  getEffectiveCommissionRates,
  resolveCategoryCommissionRate,
} from '../src/modules/catalog/commissionRates.js';

describe('category commission policy', () => {
  it('resolves confirmed slabs without applying an unknown-category default', () => {
    expect(resolveCategoryCommissionRate('womens-apparel-accessories', 'sarees-clothing')).toBe(12);
    expect(resolveCategoryCommissionRate('food-items', 'daily-grocery-staples')).toBe(5);
    expect(resolveCategoryCommissionRate('womens-apparel-accessories', 'jewellery-accessories')).toBeUndefined();
    expect(resolveCategoryCommissionRate('packaged_fmcg_snacks')).toBe(7);
    expect(resolveCategoryCommissionRate('electronics')).toBe(5);
    expect(resolveCategoryCommissionRate('unmapped-category')).toBeUndefined();
  });

  it('selects only the latest commission version effective at the order time', () => {
    const settings = {
      categoryCommissionRates: { 'clothing-fashion': 12 },
      categoryCommissionRateVersions: [
        {
          version: 2,
          rates: { 'clothing-fashion': 13 },
          effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
        },
        {
          version: 1,
          rates: { 'clothing-fashion': 12 },
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
    };

    expect(getEffectiveCommissionRates(settings, new Date('2026-12-31T23:59:59.999Z')).rates['clothing-fashion']).toBe(12);
    expect(getEffectiveCommissionRates(settings, new Date('2027-01-01T00:00:00.000Z')).rates['clothing-fashion']).toBe(13);
  });

  it('uses the locked per-item amount and matches ₹1,000 at 12% to ₹120', () => {
    expect(calculateSellerCommissionPaise([
      { lineTotalPaise: 100_000, commissionPaise: 12_000 },
    ])).toBe(12_000);
    expect(calculateSellerCommissionPaise([{ lineTotalPaise: 100_000 }])).toBe(10_000);
  });
});
