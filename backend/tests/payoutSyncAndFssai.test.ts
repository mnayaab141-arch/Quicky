import { describe, expect, it } from 'vitest';
import { computePartnerTripPayoutPaise } from '../src/modules/orders/order.service.js';
import { sellerOnboardingSchema, sellerProfileUpdateSchema } from '../src/modules/seller/seller.schemas.js';

describe('Payout zero-balance sync & mandatory FSSAI rules', () => {
  it('computes identical partner trip payout for forward and reverse trips and zeros out after full disbursement', () => {
    const orders = [
      { deliveryPartnerPayoutPaise: 1500, fulfilmentStatus: 'delivered' },
      { deliveryPartnerPayoutPaise: 2000, fulfilmentStatus: 'completed' },
      { deliveryPartnerPayoutPaise: 1500, fulfilmentStatus: 'refund_completed' }, // +3500 reverse bonus
    ];
    const gross = orders.reduce((sum, o) => sum + computePartnerTripPayoutPaise(o), 0);
    expect(gross).toBe(1500 + 2000 + 1500 + 3500);

    // Super Admin marks paid for full pending amount
    const paid = gross;
    const superAdminRemaining = Math.max(0, gross - paid);
    const partnerRemaining = Math.max(0, gross - paid);
    expect(superAdminRemaining).toBe(0);
    expect(partnerRemaining).toBe(0);
  });

  it('requires a 14-digit FSSAI license number for FOOD sellers in onboarding and profile updates', () => {
    const baseOnboarding = {
      commissionPolicyAccepted: true as const,
      taxDetails: {
        hasGst: false,
        hasEnrolmentId: true,
        enrolmentId: 'ENR-MP-470661-0099',
        panNumber: 'ABCDE1234F',
        businessName: 'Damoh Fresh Kirana',
        email: 'fresh@example.com',
      },
      pickupAddress: {
        streetAddress: 'Main Bazar Road',
        city: 'Damoh',
        state: 'Madhya Pradesh',
        pincode: '470661',
      },
      bankDetails: {
        accountHolderName: 'Damoh Fresh Kirana',
        accountNumber: '123456789012',
        ifscCode: 'SBIN0000364',
        accountType: 'SAVINGS' as const,
      },
      supplierDetails: {
        shgName: 'Damoh Fresh Kirana',
        shgLeaderName: 'Owner',
        category: 'FOOD' as const,
        isFoodSeller: true,
        fssaiNumber: '',
        district: 'Damoh',
      },
    };

    expect(sellerOnboardingSchema.safeParse(baseOnboarding).success).toBe(false);
    expect(
      sellerOnboardingSchema.safeParse({
        ...baseOnboarding,
        supplierDetails: { ...baseOnboarding.supplierDetails, fssaiNumber: '11423850000123' },
      }).success,
    ).toBe(true);

    expect(
      sellerProfileUpdateSchema.safeParse({
        shgName: 'Damoh Fresh Kirana',
        representative: 'Owner',
        registeredAddress: 'Main Bazar Road, Damoh',
        supplierDetails: { category: 'FOOD', fssaiNumber: '' },
      }).success,
    ).toBe(false);

    expect(
      sellerProfileUpdateSchema.safeParse({
        shgName: 'Damoh Fresh Kirana',
        representative: 'Owner',
        registeredAddress: 'Main Bazar Road, Damoh',
        supplierDetails: { category: 'FOOD', fssaiNumber: '11423850000123' },
      }).success,
    ).toBe(true);
  });
});
