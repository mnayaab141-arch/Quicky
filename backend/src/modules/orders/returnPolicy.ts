// Return & Refund Policy §9.3, §16: pickup fee ₹10 up to 3 km, +₹5 per started km beyond.
export const RETURN_BASE_FEE_PAISE = 1000;
export const RETURN_PER_KM_FEE_PAISE = 500;
export const RETURN_COMMISSION_PAISE = 500;
export const RETURN_BASE_KM = 3;

export function returnPickupFeePaise(distanceKm: number): number {
  const extraKm = Math.ceil(Math.max(0, distanceKm - RETURN_BASE_KM));
  return RETURN_BASE_FEE_PAISE + extraKm * RETURN_PER_KM_FEE_PAISE;
}

/** Seller fault: full product amount, seller bears the fee. Customer fault: amount − fee − ₹5. */
export function computeReturnRefund(eligibleAmountPaise: number, distanceKm: number, fault: 'seller' | 'customer') {
  const pickupFeePaise = returnPickupFeePaise(distanceKm);
  if (fault === 'seller') {
    return { refundPaise: eligibleAmountPaise, deductionPaise: 0, pickupFeePaise, sellerBearsFeePaise: pickupFeePaise };
  }
  const deductionPaise = pickupFeePaise + RETURN_COMMISSION_PAISE;
  return {
    refundPaise: Math.max(0, eligibleAmountPaise - deductionPaise),
    deductionPaise,
    pickupFeePaise,
    sellerBearsFeePaise: 0,
  };
}

/**
 * Direct Physical Store Return (Offline / Outside Quicky App):
 * Quicky commission is NOT reversed on physical store visits — commission is reversed ONLY when
 * the product is returned through the Quicky app. Therefore, if a Customer physically visits the
 * store to return a product and the Seller accepts it, the Customer receives ONLY the amount after
 * deducting Quicky commission (equal to the Seller's net product share).
 */
export function computeDirectPhysicalShopReturnRefund(paidAmountPaise: number, commissionPaise: number) {
  const safePaid = Math.max(0, Math.round(paidAmountPaise || 0));
  const quickyCommissionRetainedPaise = Math.max(0, Math.min(safePaid, Math.round(commissionPaise || 0)));
  return {
    paidAmountPaise: safePaid,
    quickyCommissionRetainedPaise,
    refundableAmountPaise: Math.max(0, safePaid - quickyCommissionRetainedPaise),
    commissionReversed: false as const,
  };
}

export const ORDINARY_RETURN_REASONS = new Set(['changed_mind', 'size_fit']);
export const COMPLAINT_REASONS = new Set([
  'damaged',
  'defective',
  'wrong_item',
  'expired',
  'missing_quantity',
  'materially_different',
  'box_mutilated',
]);

/**
 * PRD Return & Refund Policy §7: Return Pickup Timing in IST.
 * Before 8:00 PM: same-day pickup attempt.
 * 8:00 PM to before 9:00 PM: conditional same-day attempt else next day.
 * At or after 9:00 PM: scheduled for next day.
 */
export function resolveReturnPickupTiming(now: Date = new Date()): {
  window: 'same_day' | 'evening_conditional_next_day' | 'next_day';
  message: string;
} {
  const istDate = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const hour = istDate.getUTCHours();
  if (hour < 20) {
    return {
      window: 'same_day',
      message: 'Normal same-day pickup attempt will be made, subject to Delivery Partner availability.',
    };
  }
  if (hour === 20) {
    return {
      window: 'evening_conditional_next_day',
      message: 'Pickup may be attempted by 9:00 PM if an eligible Partner is available; otherwise it will be attempted tomorrow.',
    };
  }
  return {
    window: 'next_day',
    message: 'Your return request is accepted. Pickup is scheduled for tomorrow during Hub operating hours (9:00 AM – 9:00 PM).',
  };
}

/**
 * Generates a unique, human-readable Return Request ID retaining traceability to the Parent Order.
 * Example: Parent Order QKY-20261209-24E30 -> RR-24E30-01, RR-24E30-02
 */
export function generateReturnRequestId(orderReference: string, sequenceNumber: number): string {
  const cleanRef = (orderReference || 'ORD').replace(/[^A-Za-z0-9]/g, '').slice(-5).toUpperCase() || 'ORD';
  const seq = String(Math.max(1, sequenceNumber)).padStart(2, '0');
  return `RR-${cleanRef}-${seq}`;
}

export function getNormalizedReturnRequests<T extends { returnRequests?: any[]; returnRequest?: any }>(order: T): any[] {
  if (Array.isArray(order.returnRequests) && order.returnRequests.length > 0) {
    return order.returnRequests;
  }
  if (order.returnRequest && order.returnRequest.status) {
    return [order.returnRequest];
  }
  return [];
}

export function findReturnRequestById(
  order: { returnRequests?: any[]; returnRequest?: any },
  returnId?: string | null,
): any | undefined {
  const list = getNormalizedReturnRequests(order);
  if (!returnId) return undefined;
  const target = String(returnId).trim();
  return list.find((r) => String(r._id || '') === target || String(r.returnRequestId || '') === target);
}

/**
 * Derives a consistent summary fulfilmentStatus on the Parent Order without letting
 * one product's return status overwrite or block another product's independent Return Request.
 */
export function deriveParentFulfilmentStatusFromReturns(order: {
  fulfilmentStatus: string;
  items?: Array<{ itemStatus?: string }>;
  returnRequests?: any[];
  returnRequest?: any;
}): string {
  const list = getNormalizedReturnRequests(order);
  if (list.length === 0) return order.fulfilmentStatus;

  const activeStatuses = new Set(list.map((r) => r.status));
  if (activeStatuses.has('seller_refused')) return 'return_seller_refused';
  if (activeStatuses.has('picked_up')) return 'return_picked_up';
  if (activeStatuses.has('partner_assigned')) return 'return_partner_assigned';
  if (activeStatuses.has('delivered_to_seller')) return 'return_delivered_to_seller';
  if (activeStatuses.has('ready_for_refund')) return 'ready_for_refund';
  if (activeStatuses.has('accepted')) return 'return_accepted';
  if (activeStatuses.has('requested')) return 'return_requested';
  if (activeStatuses.has('hub_pending')) return 'hub_pending';

  const deliverableItemsCount = (order.items ?? []).filter(
    (it) => !['rejected', 'confirmation_timeout', 'cancelled'].includes(it.itemStatus || ''),
  ).length;
  const refundedCount = list.filter((r) => r.status === 'refund_completed').length;
  const rejectedCount = list.filter((r) => r.status === 'rejected').length;

  if (refundedCount > 0 && (deliverableItemsCount <= 1 || refundedCount >= deliverableItemsCount)) {
    return 'refund_completed';
  }
  if (rejectedCount > 0 && refundedCount === 0 && deliverableItemsCount <= 1) {
    return 'return_rejected';
  }
  return 'delivered';
}

export function syncLegacyReturnRequestSnapshot(order: any, preferredReturn?: any): void {
  const list = Array.isArray(order.returnRequests) ? order.returnRequests : [];
  if (list.length === 0) return;

  const activePriority = [
    'seller_refused',
    'picked_up',
    'partner_assigned',
    'delivered_to_seller',
    'ready_for_refund',
    'accepted',
    'requested',
    'hub_pending',
    'refund_completed',
    'rejected',
    'cancelled',
  ];

  let chosen = preferredReturn;
  if (!chosen || ['cancelled', 'rejected'].includes(chosen.status)) {
    for (const st of activePriority) {
      const found = [...list].reverse().find((r: any) => r.status === st);
      if (found) {
        chosen = found;
        break;
      }
    }
  }
  if (!chosen) chosen = list[list.length - 1];
  if (!chosen) return;

  const plain = typeof chosen.toObject === 'function' ? chosen.toObject() : { ...chosen };
  order.returnRequest = plain;
}
