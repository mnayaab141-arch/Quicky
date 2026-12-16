import type mongoose from 'mongoose';
import { calculateSellerCommissionPaise } from '../catalog/commissionRates.js';
import { computeSellerStatutoryTaxSummary, getIndianFinancialYearBounds } from '../catalog/pricingTaxEngine.js';
import { INACTIVE_ITEM_STATUSES } from '../orders/orderItemProcessing.js';
import {
  RETURN_COMMISSION_PAISE,
  computeReturnRefund,
  returnPickupFeePaise,
} from '../orders/returnPolicy.js';
import { resolveOrderPartnerPayoutPaise } from '../orders/order.service.js';

/**
 * All post-delivery fulfilment states where delivered non-returned items remain valid for settlement.
 * Including intermediate return statuses guarantees that returning one item in a multi-item order
 * never temporarily hides another seller's (or the same seller's) kept items or the rider's forward trip.
 */
export const POST_DELIVERY_FULFILMENT_STATUSES = [
  'delivered',
  'completed',
  'return_requested',
  'return_cancelled',
  'return_rejected',
  'return_accepted',
  'return_partner_assigned',
  'return_picked_up',
  'return_delivered_to_seller',
  'return_seller_refused',
  'ready_for_refund',
  'refund_completed',
] as const;

export const IN_FLIGHT_RETURN_STATUSES = new Set([
  'requested',
  'accepted',
  'partner_assigned',
  'picked_up',
  'delivered_to_seller',
  'seller_refused',
  'ready_for_refund',
  'hub_pending',
]);

export const REVERSE_PICKUP_COMPLETED_RETURN_STATUSES = new Set([
  'delivered_to_seller',
  'ready_for_refund',
  'refund_completed',
]);

export const SELLER_FAULT_CHARGEABLE_RETURN_STATUSES = new Set([
  'accepted',
  'partner_assigned',
  'picked_up',
  'delivered_to_seller',
  'seller_refused',
  'ready_for_refund',
  'refund_completed',
]);

export const REVERSE_PICKUP_BONUS_PAISE = 3500;

export interface SettlementOrderItemLike {
  _id?: mongoose.Types.ObjectId | string | undefined;
  productId?: mongoose.Types.ObjectId | string | undefined;
  variantId?: mongoose.Types.ObjectId | string | undefined;
  sellerId?: mongoose.Types.ObjectId | string | null | undefined;
  lineTotalPaise?: number | undefined;
  commissionPaise?: number | null | undefined;
  quantity?: number | undefined;
  productName?: string | undefined;
  sku?: string | undefined;
  itemStatus?: string | undefined;
}

export interface SettlementReturnRequestLike {
  _id?: mongoose.Types.ObjectId | string | undefined;
  returnRequestId?: string | undefined;
  orderItemId?: mongoose.Types.ObjectId | string | undefined;
  productId?: mongoose.Types.ObjectId | string | undefined;
  variantId?: mongoose.Types.ObjectId | string | undefined;
  sellerId?: mongoose.Types.ObjectId | string | undefined;
  productName?: string | undefined;
  quantity?: number | undefined;
  reasonCode?: string | undefined;
  eligibleAmountPaise?: number | undefined;
  returnChannel?: 'app' | 'physical_store' | undefined;
  status?: string | undefined;
  arbitration?: {
    decision?: string | undefined;
    faultAttribution?: string | undefined;
    penaltyAmountPaise?: number | undefined;
    penaltyLedgerId?: mongoose.Types.ObjectId | string | undefined;
  } | undefined;
  refund?: {
    refundAmountPaise?: number | undefined;
    deductionAmountPaise?: number | undefined;
  } | undefined;
  reverseDeliveryPartner?: {
    userId?: mongoose.Types.ObjectId | string | undefined;
  } | undefined;
}

export interface SettlementOrderLike {
  _id?: mongoose.Types.ObjectId | string | undefined;
  orderReference?: string | undefined;
  subtotalPaise?: number | undefined;
  totalPaise?: number | undefined;
  deliveryFeePaise?: number | undefined;
  deliveryDistanceKm?: number | undefined;
  deliveryPartnerPayoutPaise?: number | null | undefined;
  deliveryPricingSnapshot?: { deliveryPartnerPayoutPaise?: number | null | undefined } | null | undefined;
  fulfilmentStatus: string;
  paymentStatus?: string | undefined;
  address?: { city?: string | undefined } | undefined;
  items?: SettlementOrderItemLike[] | undefined;
  sellerPickup?: { sellerId?: mongoose.Types.ObjectId | string | undefined; phoneE164?: string | undefined } | undefined;
  deliveryPartner?: { userId?: mongoose.Types.ObjectId | string | undefined } | undefined;
  returnRequest?: SettlementReturnRequestLike | undefined;
  returnRequests?: SettlementReturnRequestLike[] | undefined;
  createdAt?: Date | string | undefined;
  updatedAt?: Date | string | undefined;
}

export interface SettlementPenaltyLike {
  _id?: mongoose.Types.ObjectId | string | undefined;
  orderId?: mongoose.Types.ObjectId | string | undefined;
  partyType?: string | undefined;
  partyId?: mongoose.Types.ObjectId | string | undefined;
  penaltyAmountPaise?: number | undefined;
  faultType?: string | undefined;
  settlementStatus?: string | undefined;
}

export interface SettlementPayoutLike {
  beneficiaryType?: string | undefined;
  beneficiaryId?: mongoose.Types.ObjectId | string | undefined;
  netPaidPaise?: number | undefined;
}

/**
 * Authoritative fault resolution for a return request.
 * Explicit City Admin arbitration takes precedence over initial customer reason codes.
 */
export function resolveReturnFault(ret: {
  arbitration?: { faultAttribution?: string | null | undefined } | null | undefined;
  reasonCode?: string | null | undefined;
}): 'customer' | 'seller' {
  const attr = ret?.arbitration?.faultAttribution;
  if (attr === 'seller_fault') return 'seller';
  if (attr === 'customer_fault' || attr === 'no_fault') return 'customer';
  if (ret?.reasonCode === 'changed_mind' || ret?.reasonCode === 'size_fit') return 'customer';
  return 'seller';
}

function getOrderReturns(order: SettlementOrderLike): SettlementReturnRequestLike[] {
  if (Array.isArray(order.returnRequests) && order.returnRequests.length > 0) {
    return order.returnRequests;
  }
  if (order.returnRequest) {
    return [order.returnRequest];
  }
  return [];
}

function matchReturnToOrderItem(
  order: SettlementOrderLike,
  ret: SettlementReturnRequestLike,
  sellerId?: string,
): SettlementOrderItemLike | undefined {
  const activeItems = (order.items ?? []).filter((it) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
  const matchesSeller = (it: SettlementOrderItemLike) => {
    if (!sellerId) return true;
    if (it.sellerId) return String(it.sellerId) === sellerId;
    return Boolean(order.sellerPickup?.sellerId && String(order.sellerPickup.sellerId) === sellerId);
  };

  if (ret.orderItemId) {
    const byOrderItemId = activeItems.find(
      (it) => it._id && String(it._id) === String(ret.orderItemId) && matchesSeller(it),
    );
    if (byOrderItemId) return byOrderItemId;
  }

  if (ret.productId) {
    const byProductAndVariant = activeItems.find(
      (it) =>
        it.productId &&
        String(it.productId) === String(ret.productId) &&
        (!ret.variantId || !it.variantId || String(it.variantId) === String(ret.variantId)) &&
        matchesSeller(it),
    );
    if (byProductAndVariant) return byProductAndVariant;
  }

  // Fallback for legacy single-item returns where productId was omitted
  if (!ret.productId && !ret.orderItemId) {
    return activeItems.find((it) => matchesSeller(it));
  }
  return undefined;
}

function returnBelongsToSeller(
  order: SettlementOrderLike,
  ret: SettlementReturnRequestLike,
  sellerId: string,
  matchedItem?: SettlementOrderItemLike,
): boolean {
  if (matchedItem) return true;
  if (ret.sellerId) return String(ret.sellerId) === sellerId;
  if (!ret.sellerId && order.sellerPickup?.sellerId) return String(order.sellerPickup.sellerId) === sellerId;
  return false;
}

function isReturnRefundCompleted(order: SettlementOrderLike, ret: SettlementReturnRequestLike): boolean {
  if (ret.status === 'refund_completed') return true;
  // Legacy single-return orders without explicit returnRequest.status
  if (!order.returnRequests?.length && !ret.status && order.fulfilmentStatus === 'refund_completed') {
    return true;
  }
  return false;
}

/**
 * PRD Return Policy §16 & Seller Policy §21:
 * Computes finalized refunded returns AND in-flight held returns for a seller on a single order.
 *
 * IMPORTANT ACCOUNTING INVARIANT:
 * - `returnedGrossPaise` = gross value of refunded items
 * - `reversedCommissionPaise` = platform commission reversed on refunded items
 * - `netReturnAdjustmentPaise` = `returnedGrossPaise - reversedCommissionPaise` (seller's original net share reversed)
 * When computing net seller payable, NEVER subtract BOTH `reversedCommissionPaise` from commission
 * AND `netReturnAdjustmentPaise` from gross — subtract `returnedGrossPaise` from gross and
 * `reversedCommissionPaise` from commission so a refunded item nets to exactly ₹0!
 */
export function computeSellerReturnAdjustmentForOrder(
  order: SettlementOrderLike,
  sellerId: string,
): {
  returnedGrossPaise: number;
  reversedCommissionPaise: number;
  netReturnAdjustmentPaise: number;
  heldReturnGrossPaise: number;
  heldReturnCommissionPaise: number;
  heldNetAdjustmentPaise: number;
} {
  const returnsList = getOrderReturns(order);
  if (returnsList.length === 0) {
    return {
      returnedGrossPaise: 0,
      reversedCommissionPaise: 0,
      netReturnAdjustmentPaise: 0,
      heldReturnGrossPaise: 0,
      heldReturnCommissionPaise: 0,
      heldNetAdjustmentPaise: 0,
    };
  }

  let returnedGrossPaise = 0;
  let reversedCommissionPaise = 0;
  let heldReturnGrossPaise = 0;
  let heldReturnCommissionPaise = 0;

  for (const ret of returnsList) {
    // Physical store returns handled outside the Quicky app NEVER reverse Quicky commission or Quicky settlement.
    if (ret.returnChannel === 'physical_store') continue;

    const completed = isReturnRefundCompleted(order, ret);
    const inFlight = !completed && Boolean(ret.status && IN_FLIGHT_RETURN_STATUSES.has(ret.status));
    if (!completed && !inFlight) continue;

    const matchedItem = matchReturnToOrderItem(order, ret, sellerId);
    if (!returnBelongsToSeller(order, ret, sellerId, matchedItem)) continue;

    const gross = ret.eligibleAmountPaise ?? matchedItem?.lineTotalPaise ?? order.subtotalPaise ?? 0;
    const comm = matchedItem
      ? calculateSellerCommissionPaise([matchedItem], 0)
      : calculateSellerCommissionPaise([], gross);

    if (completed) {
      returnedGrossPaise += gross;
      reversedCommissionPaise += comm;
    } else if (inFlight) {
      heldReturnGrossPaise += gross;
      heldReturnCommissionPaise += comm;
    }
  }

  return {
    returnedGrossPaise,
    reversedCommissionPaise,
    netReturnAdjustmentPaise: Math.max(0, returnedGrossPaise - reversedCommissionPaise),
    heldReturnGrossPaise,
    heldReturnCommissionPaise,
    heldNetAdjustmentPaise: Math.max(0, heldReturnGrossPaise - heldReturnCommissionPaise),
  };
}

export interface SellerSettlementCalculationResult {
  grossSalesPaise: number;
  returnedGrossPaise: number;
  heldReturnGrossPaise: number;
  netSalesPaise: number;
  commissionDeductionsPaise: number;
  reversedCommissionPaise: number;
  returnAdjustmentsPaise: number;
  tcsDeductionPaise: number;
  tdsDeductionPaise: number;
  statutoryTax: ReturnType<typeof computeSellerStatutoryTaxSummary>;
  grossArtisanSharePaise: number;
  ledgerPenaltyDeductionsPaise: number;
  unloggedSellerFaultFeePaise: number;
  penaltyDeductionsPaise: number;
  alreadyDisbursedPaise: number;
  netLockedPayablePaise: number;
  negativeCarryForwardPaise: number;
  unitsSold: number;
  completedOrdersCount: number;
  returnedOrdersCount: number;
  recentOrders: Array<{ orderReference: string; itemTotalPaise: number; productName: string }>;
}

/**
 * Single Source of Truth for Seller settlement calculation across:
 * - Super Admin Payout Desk (`getSuperAdminSellerSettlements`)
 * - Super Admin Disbursement Lock (`recordSuperAdminDisbursement`)
 * - Super Admin Settlements Ledger (`getSuperAdminSettlementsLedger`)
 * - Super Admin Seller Detail (`getSuperAdminSeller`)
 * - Seller Bank Passbook (`getSellerSettlements`)
 */
export function computeSellerSettlement(params: {
  sellerId: string;
  sellerPhoneE164?: string | null | undefined;
  orders: SettlementOrderLike[];
  penalties: SettlementPenaltyLike[];
  disbursedPayouts: SettlementPayoutLike[];
  taxDetails?: {
    hasGst?: boolean | undefined;
    gstin?: string | undefined;
    enrolmentId?: string | undefined;
    panNumber?: string | undefined;
  } | null | undefined;
  referenceDate?: Date | undefined;
}): SellerSettlementCalculationResult {
  const { sellerId, sellerPhoneE164, orders, penalties, disbursedPayouts, taxDetails, referenceDate } = params;
  const { fyStart, fyEnd } = getIndianFinancialYearBounds(referenceDate);

  const allSellerPenalties = penalties.filter(
    (p) => (!p.partyType || p.partyType === 'seller') && String(p.partyId) === sellerId,
  );
  const activeSellerPenalties = allSellerPenalties.filter((p) => p.settlementStatus !== 'WAIVED');
  const penaltyById = new Map(allSellerPenalties.filter((p) => p._id).map((p) => [String(p._id), p]));
  const sellerFaultOrderIdsWithPenalty = new Set(
    allSellerPenalties
      .filter((p) => p.faultType === 'seller_fault' && p.orderId)
      .map((p) => String(p.orderId)),
  );

  let grossSalesPaise = 0;
  let returnedGrossPaise = 0;
  let heldReturnGrossPaise = 0;
  let initialCommissionPaise = 0;
  let reversedCommissionPaise = 0;
  let heldCommissionPaise = 0;
  let returnAdjustmentsPaise = 0;
  let fyNetSalesPaise = 0;
  let unloggedSellerFaultFeePaise = 0;
  let unitsSold = 0;
  let completedOrdersCount = 0;
  let returnedOrdersCount = 0;
  const recentOrders: Array<{ orderReference: string; itemTotalPaise: number; productName: string }> = [];

  for (const order of orders) {
    if (order.paymentStatus && !['confirmed', 'refunded'].includes(order.paymentStatus)) continue;
    const isSingleSellerMatch =
      (order.sellerPickup?.sellerId && String(order.sellerPickup.sellerId) === sellerId) ||
      Boolean(sellerPhoneE164 && order.sellerPickup?.phoneE164 === sellerPhoneE164);

    let orderMatchedByItem = false;
    let orderSellerGross = 0;
    const sellerItems: SettlementOrderItemLike[] = [];

    for (const item of order.items ?? []) {
      if (INACTIVE_ITEM_STATUSES.has(item.itemStatus || '')) continue;
      if (
        (item.sellerId && String(item.sellerId) === sellerId) ||
        (!item.sellerId && isSingleSellerMatch)
      ) {
        const line = item.lineTotalPaise ?? 0;
        orderSellerGross += line;
        unitsSold += item.quantity ?? 1;
        sellerItems.push(item);
        orderMatchedByItem = true;
        recentOrders.push({
          orderReference: order.orderReference || '',
          itemTotalPaise: line,
          productName: item.productName || 'Order item',
        });
      }
    }

    if (!orderMatchedByItem && isSingleSellerMatch) {
      const sub = order.subtotalPaise ?? 0;
      if (sub > 0) {
        orderSellerGross += sub;
        recentOrders.push({
          orderReference: order.orderReference || '',
          itemTotalPaise: sub,
          productName: order.items?.[0]?.productName || 'Order items',
        });
      }
    }

    if (orderSellerGross <= 0) continue;

    grossSalesPaise += orderSellerGross;
    const orderInitialComm = calculateSellerCommissionPaise(sellerItems, orderMatchedByItem ? 0 : orderSellerGross);
    initialCommissionPaise += orderInitialComm;

    const retAdj = computeSellerReturnAdjustmentForOrder(order, sellerId);
    const cappedReturnedGross = Math.min(orderSellerGross, retAdj.returnedGrossPaise);
    const cappedHeldGross = Math.min(Math.max(0, orderSellerGross - cappedReturnedGross), retAdj.heldReturnGrossPaise);
    const cappedReversedComm = Math.min(orderInitialComm, retAdj.reversedCommissionPaise);
    const cappedHeldComm = Math.min(Math.max(0, orderInitialComm - cappedReversedComm), retAdj.heldReturnCommissionPaise);

    returnedGrossPaise += cappedReturnedGross;
    heldReturnGrossPaise += cappedHeldGross;
    reversedCommissionPaise += cappedReversedComm;
    heldCommissionPaise += cappedHeldComm;
    returnAdjustmentsPaise += Math.max(0, cappedReturnedGross - cappedReversedComm);

    const orderKeptGross = Math.max(0, orderSellerGross - cappedReturnedGross - cappedHeldGross);
    if (orderKeptGross > 0) completedOrdersCount += 1;
    if (cappedReturnedGross > 0 || cappedHeldGross > 0) returnedOrdersCount += 1;

    const createdDate = order.createdAt ? new Date(order.createdAt) : null;
    if (createdDate && createdDate >= fyStart && createdDate <= fyEnd) {
      fyNetSalesPaise += orderKeptGross;
    }

    // Legacy safety net: if an approved/completed seller_fault return was never logged in PenaltyLedger
    // (and wasn't waived), still deduct the PRD reverse pickup fee so seller never escapes seller-fault delivery cost.
    const orderReturns = getOrderReturns(order);
    const orderIdStr = order._id ? String(order._id) : '';
    for (const ret of orderReturns) {
      if (ret.returnChannel === 'physical_store') continue;
      const completed = isReturnRefundCompleted(order, ret);
      if (!completed && (!ret.status || !SELLER_FAULT_CHARGEABLE_RETURN_STATUSES.has(ret.status))) continue;
      const matchedItem = matchReturnToOrderItem(order, ret, sellerId);
      if (!returnBelongsToSeller(order, ret, sellerId, matchedItem)) continue;
      if (resolveReturnFault(ret) !== 'seller') continue;

      const linkedId = ret.arbitration?.penaltyLedgerId ? String(ret.arbitration.penaltyLedgerId) : '';
      if (linkedId && penaltyById.has(linkedId)) continue; // Already accounted (or intentionally waived) in PenaltyLedger
      if (orderIdStr && sellerFaultOrderIdsWithPenalty.has(orderIdStr)) continue;

      unloggedSellerFaultFeePaise += returnPickupFeePaise(order.deliveryDistanceKm ?? 0);
    }
  }

  const netSalesPaise = Math.max(0, grossSalesPaise - returnedGrossPaise - heldReturnGrossPaise);
  const commissionDeductionsPaise = Math.max(0, initialCommissionPaise - reversedCommissionPaise - heldCommissionPaise);

  const statutoryTax = computeSellerStatutoryTaxSummary({
    fyGrossSalesPaise: Math.max(fyNetSalesPaise, netSalesPaise),
    periodGrossSalesPaise: netSalesPaise,
    hasGst: taxDetails?.hasGst,
    gstin: taxDetails?.gstin,
    enrolmentId: taxDetails?.enrolmentId,
    panNumber: taxDetails?.panNumber,
    referenceDate,
  });

  const tcsDeductionPaise = statutoryTax.tcsTotalPaise;
  const tdsDeductionPaise = statutoryTax.tds194OPaise;

  const grossArtisanSharePaise = Math.max(
    0,
    netSalesPaise - commissionDeductionsPaise - tcsDeductionPaise - tdsDeductionPaise,
  );

  const ledgerPenaltyDeductionsPaise = activeSellerPenalties.reduce(
    (sum, p) => sum + (p.penaltyAmountPaise ?? 0),
    0,
  );
  const penaltyDeductionsPaise = ledgerPenaltyDeductionsPaise + unloggedSellerFaultFeePaise;

  const alreadyDisbursedPaise = disbursedPayouts
    .filter((p) => (!p.beneficiaryType || p.beneficiaryType === 'seller') && String(p.beneficiaryId) === sellerId)
    .reduce((sum, p) => sum + (p.netPaidPaise ?? 0), 0);

  const rawNetBalance =
    netSalesPaise -
    commissionDeductionsPaise -
    tcsDeductionPaise -
    tdsDeductionPaise -
    penaltyDeductionsPaise -
    alreadyDisbursedPaise;

  const netLockedPayablePaise = Math.max(0, rawNetBalance);
  const negativeCarryForwardPaise = rawNetBalance < 0 ? Math.abs(rawNetBalance) : 0;

  return {
    grossSalesPaise,
    returnedGrossPaise,
    heldReturnGrossPaise,
    netSalesPaise,
    commissionDeductionsPaise,
    reversedCommissionPaise,
    returnAdjustmentsPaise,
    tcsDeductionPaise,
    tdsDeductionPaise,
    statutoryTax,
    grossArtisanSharePaise,
    ledgerPenaltyDeductionsPaise,
    unloggedSellerFaultFeePaise,
    penaltyDeductionsPaise,
    alreadyDisbursedPaise,
    netLockedPayablePaise,
    negativeCarryForwardPaise,
    unitsSold,
    completedOrdersCount,
    returnedOrdersCount,
    recentOrders,
  };
}

/**
 * Partner-specific payout for an order (forward distance pay + ₹35 per completed reverse pickup
 * actually handled by THIS partner — preventing double-payment when forward and reverse partners differ).
 */
export function computePartnerOrderPayoutPaise(order: SettlementOrderLike, partnerId: string): number {
  let payout = 0;
  const forwardPartnerId = order.deliveryPartner?.userId ? String(order.deliveryPartner.userId) : '';
  if (forwardPartnerId && forwardPartnerId === partnerId) {
    payout += resolveOrderPartnerPayoutPaise(order);
  }

  const returnsList = getOrderReturns(order);
  if (returnsList.length > 0) {
    for (const ret of returnsList) {
      const reverseCompleted = Boolean(
        (ret.status && REVERSE_PICKUP_COMPLETED_RETURN_STATUSES.has(ret.status)) ||
        (!order.returnRequests?.length &&
          !ret.status &&
          ['return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(order.fulfilmentStatus)),
      );
      if (!reverseCompleted) continue;

      const revPartnerId = ret.reverseDeliveryPartner?.userId ? String(ret.reverseDeliveryPartner.userId) : '';
      if (revPartnerId) {
        if (revPartnerId === partnerId) payout += REVERSE_PICKUP_BONUS_PAISE;
      } else if (forwardPartnerId && forwardPartnerId === partnerId) {
        // Legacy fallback when reverseDeliveryPartner wasn't tracked separately
        payout += REVERSE_PICKUP_BONUS_PAISE;
      }
    }
  } else if (
    forwardPartnerId === partnerId &&
    ['return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(order.fulfilmentStatus)
  ) {
    payout += REVERSE_PICKUP_BONUS_PAISE;
  }

  return payout;
}

export function computePartnerSettlement(params: {
  partnerId: string;
  orders: SettlementOrderLike[];
  penalties: SettlementPenaltyLike[];
  disbursedPayouts: SettlementPayoutLike[];
}): {
  tripsCompleted: number;
  grossEarningsPaise: number;
  penaltyDeductionsPaise: number;
  alreadyDisbursedPaise: number;
  netLockedPayablePaise: number;
  partnerOrders: Array<{ order: SettlementOrderLike; payoutPaise: number }>;
  activePenalties: SettlementPenaltyLike[];
} {
  const { partnerId, orders, penalties, disbursedPayouts } = params;
  const partnerOrders: Array<{ order: SettlementOrderLike; payoutPaise: number }> = [];
  let grossEarningsPaise = 0;

  for (const order of orders) {
    const payoutPaise = computePartnerOrderPayoutPaise(order, partnerId);
    if (payoutPaise > 0) {
      grossEarningsPaise += payoutPaise;
      partnerOrders.push({ order, payoutPaise });
    }
  }

  const activePenalties = penalties.filter(
    (p) =>
      p.partyType === 'delivery_partner' &&
      String(p.partyId) === partnerId &&
      p.settlementStatus !== 'WAIVED',
  );
  const penaltyDeductionsPaise = activePenalties.reduce((sum, p) => sum + (p.penaltyAmountPaise ?? 0), 0);

  const alreadyDisbursedPaise = disbursedPayouts
    .filter(
      (p) =>
        (!p.beneficiaryType || p.beneficiaryType === 'delivery_partner') &&
        String(p.beneficiaryId) === partnerId,
    )
    .reduce((sum, p) => sum + (p.netPaidPaise ?? 0), 0);

  const netLockedPayablePaise = Math.max(0, grossEarningsPaise - penaltyDeductionsPaise - alreadyDisbursedPaise);

  return {
    tripsCompleted: partnerOrders.length,
    grossEarningsPaise,
    penaltyDeductionsPaise,
    alreadyDisbursedPaise,
    netLockedPayablePaise,
    partnerOrders,
    activePenalties,
  };
}

export interface PlatformRevenueSummary {
  grossSalesPaise: number;
  returnedSalesPaise: number;
  productCommissionsPaise: number;
  platformCommissionsPaise: number;
  returnCommissionPaise: number;
  deliveryMarginPaise: number;
  deliveryMarginRawPaise: number;
  penaltyIncomePaise: number;
  quickyGrossRevenuePaise: number;
}

/**
 * Computes Quicky's truthful net platform income across all income streams:
 * 1. Net Product Commissions (category commission on active kept items, minus reversed/held commissions on returns)
 * 2. Return Commissions (₹5 per completed customer-fault return across all multi-item returnRequests[])
 * 3. Net Delivery Margin (customer delivery fees + return pickup fees recovered from customers/sellers − delivery partner forward & reverse payouts)
 * 4. Extra Penalty Recoveries (non-waived seller/partner penalties above return pickup fee recoveries, avoiding double counting)
 */
export function computePlatformRevenueSummary(params: {
  orders: SettlementOrderLike[];
  penalties: SettlementPenaltyLike[];
}): PlatformRevenueSummary {
  const { orders, penalties } = params;
  const postDeliverySet = new Set<string>(POST_DELIVERY_FULFILMENT_STATUSES);

  const nonWaivedPenalties = penalties.filter((p) => p.settlementStatus !== 'WAIVED');
  const penaltyById = new Map(penalties.filter((p) => p._id).map((p) => [String(p._id), p]));
  const sellerFaultPenaltiesByOrderId = new Map<string, SettlementPenaltyLike[]>();
  for (const p of penalties) {
    if (p.faultType === 'seller_fault' && p.orderId) {
      const oid = String(p.orderId);
      const list = sellerFaultPenaltiesByOrderId.get(oid) ?? [];
      list.push(p);
      sellerFaultPenaltiesByOrderId.set(oid, list);
    }
  }

  let totalActiveGrossPaise = 0;
  let returnedSalesPaise = 0;
  let productCommissionsPaise = 0;
  let returnCommissionPaise = 0;
  let forwardFeesCollectedPaise = 0;
  let forwardPartnerPayoutsPaise = 0;
  let returnPickupFeesRecoveredPaise = 0;
  let returnPickupFeesInsideLedgerPaise = 0;
  let reversePartnerPayoutsPaise = 0;

  for (const order of orders) {
    if (order.fulfilmentStatus === 'cancelled') continue;

    const activeItems = (order.items ?? []).filter((it) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
    const orderGross = activeItems.length > 0
      ? activeItems.reduce((sum, it) => sum + (it.lineTotalPaise ?? 0), 0)
      : (order.subtotalPaise ?? 0);
    const orderInitialComm = calculateSellerCommissionPaise(activeItems, activeItems.length > 0 ? 0 : orderGross);

    let orderReturnedOrHeldGross = 0;
    let orderReversedOrHeldComm = 0;

    const returnsList = getOrderReturns(order);
    const seenReturnIds = new Set<string>();
    const orderIdStr = order._id ? String(order._id) : '';
    const orderSellerFaultPenalties = orderIdStr ? (sellerFaultPenaltiesByOrderId.get(orderIdStr) ?? []) : [];

    for (const ret of returnsList) {
      // Quicky commission reverses ONLY for returns processed via the Quicky app, never for physical store visits.
      if (ret.returnChannel === 'physical_store') continue;

      const dedupeKey = ret._id ? String(ret._id) : ret.returnRequestId || '';
      if (dedupeKey && seenReturnIds.has(dedupeKey)) continue;
      if (dedupeKey) seenReturnIds.add(dedupeKey);

      const completed = isReturnRefundCompleted(order, ret);
      const inFlight = !completed && Boolean(ret.status && IN_FLIGHT_RETURN_STATUSES.has(ret.status));
      const reverseCompleted = Boolean(
        (ret.status && REVERSE_PICKUP_COMPLETED_RETURN_STATUSES.has(ret.status)) ||
        (!order.returnRequests?.length &&
          !ret.status &&
          ['return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(order.fulfilmentStatus)),
      );

      if (completed || inFlight) {
        const matchedItem = matchReturnToOrderItem(order, ret);
        const gross = ret.eligibleAmountPaise ?? matchedItem?.lineTotalPaise ?? orderGross;
        const comm = matchedItem
          ? calculateSellerCommissionPaise([matchedItem], 0)
          : calculateSellerCommissionPaise([], gross);
        orderReturnedOrHeldGross += gross;
        orderReversedOrHeldComm += comm;
      }

      const fault = resolveReturnFault(ret);
      const calc = computeReturnRefund(ret.eligibleAmountPaise ?? orderGross, order.deliveryDistanceKm ?? 0, fault);

      if (completed && fault === 'customer') {
        const deduction = ret.refund?.deductionAmountPaise ?? calc.deductionPaise;
        if (deduction > 0) {
          const commEarned = Math.min(RETURN_COMMISSION_PAISE, deduction);
          returnCommissionPaise += commEarned;
          returnPickupFeesRecoveredPaise += Math.max(0, deduction - commEarned);
        }
      } else if (
        fault === 'seller' &&
        (completed || (ret.status && SELLER_FAULT_CHARGEABLE_RETURN_STATUSES.has(ret.status)))
      ) {
        const linkedId = ret.arbitration?.penaltyLedgerId ? String(ret.arbitration.penaltyLedgerId) : '';
        const linkedPenalty = linkedId ? penaltyById.get(linkedId) : undefined;
        if (linkedPenalty) {
          if (linkedPenalty.settlementStatus !== 'WAIVED') {
            returnPickupFeesRecoveredPaise += calc.pickupFeePaise;
            returnPickupFeesInsideLedgerPaise += Math.min(calc.pickupFeePaise, linkedPenalty.penaltyAmountPaise ?? 0);
          }
        } else if (orderSellerFaultPenalties.length > 0) {
          const activeOrderPenalties = orderSellerFaultPenalties.filter((p) => p.settlementStatus !== 'WAIVED');
          if (activeOrderPenalties.length > 0) {
            const activeSum = activeOrderPenalties.reduce((s, p) => s + (p.penaltyAmountPaise ?? 0), 0);
            returnPickupFeesRecoveredPaise += calc.pickupFeePaise;
            returnPickupFeesInsideLedgerPaise += Math.min(calc.pickupFeePaise, activeSum);
          }
        } else {
          returnPickupFeesRecoveredPaise += calc.pickupFeePaise;
        }
      }

      if (reverseCompleted) {
        reversePartnerPayoutsPaise += REVERSE_PICKUP_BONUS_PAISE;
      }
    }

    const cappedReturned = Math.min(orderGross, orderReturnedOrHeldGross);
    const cappedReversedComm = Math.min(orderInitialComm, orderReversedOrHeldComm);

    totalActiveGrossPaise += Math.max(0, orderGross - cappedReturned);
    returnedSalesPaise += cappedReturned;
    productCommissionsPaise += Math.max(0, orderInitialComm - cappedReversedComm);

    if (postDeliverySet.has(order.fulfilmentStatus)) {
      forwardFeesCollectedPaise += order.deliveryFeePaise ?? 0;
      forwardPartnerPayoutsPaise += resolveOrderPartnerPayoutPaise(order);
    }
  }

  const totalNonWaivedPenaltiesPaise = nonWaivedPenalties.reduce(
    (sum, p) => sum + (p.penaltyAmountPaise ?? 0),
    0,
  );
  // Penalties above return pickup fee recoveries (e.g., handover failure 50% penalty or extra City Admin penalties)
  const penaltyIncomePaise = Math.max(0, totalNonWaivedPenaltiesPaise - returnPickupFeesInsideLedgerPaise);

  const deliveryMarginRawPaise =
    forwardFeesCollectedPaise +
    returnPickupFeesRecoveredPaise -
    forwardPartnerPayoutsPaise -
    reversePartnerPayoutsPaise;
  const deliveryMarginPaise = Math.max(0, deliveryMarginRawPaise);

  const quickyGrossRevenuePaise = Math.max(
    0,
    productCommissionsPaise + returnCommissionPaise + deliveryMarginRawPaise + penaltyIncomePaise,
  );

  return {
    grossSalesPaise: totalActiveGrossPaise,
    returnedSalesPaise,
    productCommissionsPaise,
    platformCommissionsPaise: productCommissionsPaise,
    returnCommissionPaise,
    deliveryMarginPaise,
    deliveryMarginRawPaise,
    penaltyIncomePaise,
    quickyGrossRevenuePaise,
  };
}
