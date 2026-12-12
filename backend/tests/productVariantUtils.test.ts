import { describe, expect, it } from 'vitest';
import { parseProductVariantCsv } from '../../frontend/src/modules/seller/productVariantUtils.js';

describe('Product variant CSV import', () => {
  it('groups rows by colour/design and preserves quoted fields and shared photos', () => {
    const csv = [
      'color,pattern,size,price,mrp,stock,sku,image_urls',
      'Black,"Plain, cotton",S,499,799,10,BLACK-S,https://example.test/black.jpg',
      'Black,"Plain, cotton",M,499,799,15,BLACK-M,',
      'White,Striped,S,599,899,5,WHITE-S,',
    ].join('\r\n');

    const designs = parseProductVariantCsv(csv);
    expect(designs).toHaveLength(2);
    expect(designs[0]?.pattern).toBe('Plain, cotton');
    expect(designs[0]?.sizes).toHaveLength(2);
    expect(designs[0]?.sizes[1]?.stock).toBe('15');
    expect(designs[0]?.imageUrls).toEqual(['https://example.test/black.jpg']);
  });

  it('rejects duplicate sizes within one design and duplicate SKUs across designs', () => {
    expect(() => parseProductVariantCsv([
      'color,pattern,size,price,mrp,stock,sku,image_urls',
      'Black,Plain,S,499,799,10,BLACK-S,',
      'Black,Plain,S,499,799,5,BLACK-S-2,',
    ].join('\n'))).toThrow(/duplicate size/);

    expect(() => parseProductVariantCsv([
      'color,pattern,size,price,mrp,stock,sku,image_urls',
      'Black,Plain,S,499,799,10,SAME-SKU,',
      'White,Plain,S,499,799,5,SAME-SKU,',
    ].join('\n'))).toThrow(/SKU.*duplicated/);
  });
});
