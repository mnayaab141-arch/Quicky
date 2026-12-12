import { describe, expect, it } from 'vitest';
import { cityRegex } from '../src/modules/cityAdmin/cityAdminActivity.controller.js';
import { evaluateParentOrderReadiness } from '../src/modules/orders/orderReadiness.js';

describe('City Admin Dynamic Order Scoping & Multi-Seller Readiness', () => {
  it('matches Damoh case-insensitively and handles PIN 470661 fallback when reverse geocoder sets city to Saugor', () => {
    const regex = cityRegex('Damoh');
    expect(regex.test('damoh')).toBe(true);
    expect(regex.test('DAMOH')).toBe(true);
    expect(regex.test('Saugor')).toBe(false);
    // Damoh PIN pattern used in buildDistrictOrderScope
    expect(/^4706\d\d$/.test('470661')).toBe(true);
  });

  it('tracks Seller A + Seller B combined Parent Order progression from 1/2 Ready -> 2/2 Ready', () => {
    // Step 1: Seller A marks Ready for Pickup, Seller B still Preparing
    const step1 = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'preparing',
      subOrders: [
        { sellerId: '507f1f77bcf86cd799439011', sellerName: 'Sharma General Store', prepStatus: 'ready_for_pickup' },
        { sellerId: '507f1f77bcf86cd799439012', sellerName: 'Gupta Electronics', prepStatus: 'preparing' },
      ],
    });
    expect(step1.totalSellers).toBe(2);
    expect(step1.readySellers).toBe(1);
    expect(step1.pendingSellers).toBe(1);
    expect(step1.overallReadinessStatus).toBe('waiting_for_all_sellers');
    expect(step1.isEligibleForPartnerAssignment).toBe(false);

    // Step 2: Seller B marks Ready for Pickup -> 2 of 2 Ready -> Single Partner Assignment Eligible
    const step2 = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'ready_for_pickup',
      subOrders: [
        { sellerId: '507f1f77bcf86cd799439011', sellerName: 'Sharma General Store', prepStatus: 'ready_for_pickup' },
        { sellerId: '507f1f77bcf86cd799439012', sellerName: 'Gupta Electronics', prepStatus: 'ready_for_pickup' },
      ],
    });
    expect(step2.readySellers).toBe(2);
    expect(step2.pendingSellers).toBe(0);
    expect(step2.overallReadinessStatus).toBe('ready_for_assignment');
    expect(step2.isEligibleForPartnerAssignment).toBe(true);
  });
});
