import { describe, expect, it } from 'vitest';
import { computeReturnRefund, returnPickupFeePaise } from '../src/modules/orders/returnPolicy.js';

describe('return policy', () => {
  it('pickup fee table (§9.3)', () => {
    expect([2, 3, 3.1, 4, 5].map((km) => returnPickupFeePaise(km) / 100)).toEqual([10, 10, 15, 15, 20]);
  });
  it('refund examples (§16.3)', () => {
    expect(computeReturnRefund(50000, 2, 'seller').refundPaise).toBe(50000);
    expect(computeReturnRefund(50000, 2, 'customer').refundPaise).toBe(48500);
    expect(computeReturnRefund(50000, 4, 'customer').refundPaise).toBe(48000);
  });
});
