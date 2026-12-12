import { describe, expect, it } from 'vitest';
import { normalizeVariantAttributes, resolveVariantPricePaise } from '../src/modules/catalog/productVariants.js';

describe('product variants', () => {
  it('uses the selected variant price and keeps legacy product-price fallback', () => {
    expect(resolveVariantPricePaise(49900, 54900)).toBe(54900);
    expect(resolveVariantPricePaise(49900, undefined)).toBe(49900);
  });

  it('normalizes stored map and object attributes for cart/order snapshots', () => {
    expect(normalizeVariantAttributes(new Map([['Color', 'Black'], ['Size', 'M']]))).toEqual({
      Color: 'Black',
      Size: 'M',
    });
    expect(normalizeVariantAttributes({ Pattern: 'Striped' })).toEqual({ Pattern: 'Striped' });
  });
});
