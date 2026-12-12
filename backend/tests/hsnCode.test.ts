import { describe, expect, it } from 'vitest';
import { resolveSellerHsnCode } from '../src/modules/catalog/hsnCode.js';

describe('Seller product HSN resolution', () => {
  it('uses the catalog HSN for a matching product', () => {
    expect(resolveSellerHsnCode(
      true,
      "Lay's India's Magic Masala Potato Chips 50g",
      '09024020',
    )).toBe('20052000');
  });

  it('does not store HSN for non-GST sellers, even if they submit one', () => {
    expect(resolveSellerHsnCode(false, 'Custom product', '20052000')).toBeUndefined();
  });

  it('retains a seller-provided HSN when no catalog match exists', () => {
    expect(resolveSellerHsnCode(true, 'Custom product', '123456')).toBe('123456');
  });
});
