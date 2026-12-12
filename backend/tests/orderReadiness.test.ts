import { describe, expect, it } from 'vitest';
import { evaluateParentOrderReadiness } from '../src/modules/orders/orderReadiness.js';

function makeSubOrders(statuses: string[]) {
  return statuses.map((prepStatus, i) => ({
    sellerId: `507f1f77bcf86cd79943901${i}`,
    sellerName: `Seller ${String.fromCharCode(65 + i)}`,
    prepStatus,
  }));
}

describe('One Parent Order = One Delivery Partner (All Sellers Ready Rule)', () => {
  it('1-Seller order: eligible only after that seller marks ready_for_pickup', () => {
    const preparing = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'preparing',
      subOrders: makeSubOrders(['preparing']),
    });
    expect(preparing.allSellersReady).toBe(false);
    expect(preparing.isEligibleForPartnerAssignment).toBe(false);

    const ready = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'ready_for_pickup',
      subOrders: makeSubOrders(['ready_for_pickup']),
    });
    expect(ready.allSellersReady).toBe(true);
    expect(ready.isEligibleForPartnerAssignment).toBe(true);
    expect(ready.overallReadinessStatus).toBe('ready_for_assignment');
  });

  it('2-Seller order: blocks assignment when only 1 of 2 sellers is ready', () => {
    const partial = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'preparing',
      subOrders: makeSubOrders(['ready_for_pickup', 'preparing']),
    });
    expect(partial.readySellers).toBe(1);
    expect(partial.pendingSellers).toBe(1);
    expect(partial.allSellersReady).toBe(false);
    expect(partial.isEligibleForPartnerAssignment).toBe(false);
    expect(partial.overallReadinessStatus).toBe('waiting_for_all_sellers');
  });

  it('3-Seller order: blocks when 1 seller is still placed/unconfirmed', () => {
    const partial = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'preparing',
      subOrders: makeSubOrders(['ready_for_pickup', 'placed', 'ready_for_pickup']),
    });
    expect(partial.readySellers).toBe(2);
    expect(partial.pendingSellers).toBe(1);
    expect(partial.isEligibleForPartnerAssignment).toBe(false);
  });

  it('5-Seller order: eligible for single partner assignment only after all 5 are ready', () => {
    const fourOfFive = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'preparing',
      subOrders: makeSubOrders(['ready_for_pickup', 'ready_for_pickup', 'ready_for_pickup', 'ready_for_pickup', 'confirmed']),
    });
    expect(fourOfFive.isEligibleForPartnerAssignment).toBe(false);

    const allFive = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'ready_for_pickup',
      subOrders: makeSubOrders(['ready_for_pickup', 'ready_for_pickup', 'ready_for_pickup', 'ready_for_pickup', 'ready_for_pickup']),
    });
    expect(allFive.totalSellers).toBe(5);
    expect(allFive.readySellers).toBe(5);
    expect(allFive.allSellersReady).toBe(true);
    expect(allFive.isEligibleForPartnerAssignment).toBe(true);
  });

  it('prevents duplicate partner assignment once a partner is already assigned', () => {
    const assigned = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'delivery_partner_assigned',
      deliveryPartner: { userId: '507f1f77bcf86cd799439099', name: 'Ramesh' },
      subOrders: makeSubOrders(['ready_for_pickup', 'ready_for_pickup']),
    });
    expect(assigned.hasActiveAssignment).toBe(true);
    expect(assigned.isEligibleForPartnerAssignment).toBe(false);
    expect(assigned.overallReadinessStatus).toBe('assigned');
  });

  it('allows remaining active sellers to be assigned if one seller sub-order is cancelled, and blocks only when all sellers are cancelled', () => {
    const partialCancelledSub = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'ready_for_pickup',
      subOrders: makeSubOrders(['ready_for_pickup', 'cancelled']),
    });
    expect(partialCancelledSub.activeSellers).toBe(1);
    expect(partialCancelledSub.cancelledSellers).toBe(1);
    expect(partialCancelledSub.allSellersReady).toBe(true);
    expect(partialCancelledSub.isEligibleForPartnerAssignment).toBe(true);
    expect(partialCancelledSub.overallReadinessStatus).toBe('ready_for_assignment');

    const allCancelledSub = evaluateParentOrderReadiness({
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'preparing',
      subOrders: makeSubOrders(['cancelled', 'cancelled']),
    });
    expect(allCancelledSub.activeSellers).toBe(0);
    expect(allCancelledSub.allSellersReady).toBe(false);
    expect(allCancelledSub.isEligibleForPartnerAssignment).toBe(false);
    expect(allCancelledSub.overallReadinessStatus).toBe('cancelled');
  });
});
