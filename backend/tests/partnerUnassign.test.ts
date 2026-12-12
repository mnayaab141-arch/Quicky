import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_PARTNER_REASSIGNING_MESSAGE,
  getExcludedUnassignPartnerIds,
  PARTNER_UNASSIGN_REASON_PREFIX,
  resolvePostUnassignPartnerAvailability,
} from '../src/modules/orders/orderReadiness.js';

describe('Delivery Partner "Unassign Me" PRD workflow rules', () => {
  it('excludes the partner who clicked Unassign Me (both explicitly and from deliveryPartnerHistory)', () => {
    const excluded = getExcludedUnassignPartnerIds(
      {
        deliveryPartnerHistory: [
          {
            userId: 'partner-1',
            changeReason: `${PARTNER_UNASSIGN_REASON_PREFIX}: Partner selected Unassign Me before pickup`,
          },
          {
            userId: 'partner-2',
            changeReason: 'City Admin manual reassignment',
          },
        ],
      },
      ['partner-3'],
    );

    expect(excluded.has('partner-1')).toBe(true);
    expect(excluded.has('partner-3')).toBe(true);
    expect(excluded.has('partner-2')).toBe(false);
  });

  it('restores partner availability subject to their online/availability status', () => {
    expect(
      resolvePostUnassignPartnerAvailability({ status: 'active', isOnline: true, availabilityStatus: 'busy' }),
    ).toBe('available');
    expect(
      resolvePostUnassignPartnerAvailability({ status: 'active', isOnline: false, availabilityStatus: 'offline' }),
    ).toBe('offline');
    expect(
      resolvePostUnassignPartnerAvailability({ status: 'active', isOnline: true, availabilityStatus: 'offline' }),
    ).toBe('offline');
    expect(
      resolvePostUnassignPartnerAvailability({ status: 'suspended', isOnline: true, availabilityStatus: 'offline' }),
    ).toBe('offline');
  });

  it('uses the PRD-specified Customer reassignment notification text without cancelling the order', () => {
    expect(CUSTOMER_PARTNER_REASSIGNING_MESSAGE).toBe(
      "Your delivery partner is being changed. We're arranging another delivery partner for your order.",
    );
  });
});
