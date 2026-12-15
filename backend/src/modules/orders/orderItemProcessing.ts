import { randomBytes } from 'node:crypto';
import type { OrderItemStatus, SellerItemRejectionReasonCode } from './order.model.js';

export const SELLER_CONFIRMATION_WINDOW_MS = 10 * 60 * 1000;

export interface SellerRejectionReasonOption {
  code: SellerItemRejectionReasonCode;
  labelEn: string;
  labelHi: string;
}

export const SELLER_ITEM_REJECTION_REASONS: readonly SellerRejectionReasonOption[] = [
  {
    code: 'out_of_stock',
    labelEn: 'Product is out of stock.',
    labelHi: 'उत्पाद स्टॉक में नहीं है।',
  },
  {
    code: 'variant_unavailable',
    labelEn: 'Selected size, colour, design or variant is unavailable.',
    labelHi: 'चुना गया साइज़, रंग, डिज़ाइन या वेरिएंट उपलब्ध नहीं है।',
  },
  {
    code: 'quantity_unavailable',
    labelEn: 'Requested quantity is unavailable.',
    labelHi: 'मांगी गई मात्रा उपलब्ध नहीं है।',
  },
  {
    code: 'damaged_unsellable',
    labelEn: 'Product is damaged or not suitable for sale.',
    labelHi: 'उत्पाद क्षतिग्रस्त है या बिक्री के योग्य नहीं है।',
  },
  {
    code: 'expired',
    labelEn: 'Product has expired or crossed its validity date, where applicable.',
    labelHi: 'उत्पाद की वैधता समाप्त हो गई है।',
  },
  {
    code: 'listing_or_price_incorrect',
    labelEn: 'Product listing or price information is incorrect.',
    labelHi: 'उत्पाद की जानकारी या मूल्य गलत है।',
  },
  {
    code: 'discontinued',
    labelEn: 'Product has been discontinued.',
    labelHi: 'यह उत्पाद बंद कर दिया गया है।',
  },
  {
    code: 'shop_unable_to_fulfil',
    labelEn: 'Shop is temporarily unable to fulfil this product.',
    labelHi: 'दुकान अस्थायी रूप से इस उत्पाद की पूर्ति करने में असमर्थ है।',
  },
  {
    code: 'other',
    labelEn: 'Other.',
    labelHi: 'अन्य।',
  },
] as const;

export const SELLER_REJECTION_REASON_MAP = new Map<SellerItemRejectionReasonCode, SellerRejectionReasonOption>(
  SELLER_ITEM_REJECTION_REASONS.map((r) => [r.code, r]),
);

export const INACTIVE_ITEM_STATUSES = new Set<string>(['rejected', 'confirmation_timeout', 'cancelled']);
const LOCKED_POST_PICKUP_ITEM_STATUSES = new Set<string>(['picked_up', 'out_for_delivery', 'delivered']);
const PRE_DISPATCH_PARENT_STATUSES = new Set<string>([
  'placed',
  'order_confirmed',
  'partially_confirmed',
  'accepted',
  'preparing',
  'partially_cancelled',
  'ready_for_pickup',
]);

export function resolveEffectiveItemStatus(
  item: { itemStatus?: string | null | undefined },
  parentFulfilmentStatus?: string | null | undefined,
): OrderItemStatus {
  if (item.itemStatus) return item.itemStatus as OrderItemStatus;
  if (parentFulfilmentStatus === 'cancelled') return 'cancelled';
  if (parentFulfilmentStatus === 'delivered' || parentFulfilmentStatus === 'completed') return 'delivered';
  if (parentFulfilmentStatus === 'out_for_delivery') return 'out_for_delivery';
  if (parentFulfilmentStatus === 'picked_up') return 'picked_up';
  if (parentFulfilmentStatus === 'ready_for_pickup' || parentFulfilmentStatus === 'delivery_partner_assigned' || parentFulfilmentStatus === 'out_for_pickup') {
    return 'ready_for_pickup';
  }
  if (parentFulfilmentStatus === 'preparing') return 'preparing';
  if (parentFulfilmentStatus === 'accepted') return 'confirmed';
  return 'pending_confirmation';
}

export function isItemInactive(
  item: { itemStatus?: string | null | undefined },
  parentFulfilmentStatus?: string | null | undefined,
): boolean {
  return INACTIVE_ITEM_STATUSES.has(resolveEffectiveItemStatus(item, parentFulfilmentStatus));
}

export function isOrderPrepaid(order: { paymentMethod?: string | null; paymentStatus?: string | null }): boolean {
  const method = String(order.paymentMethod || '').toLowerCase();
  if (method === 'cash' || method === 'doorstep_upi') return false;
  return order.paymentStatus === 'confirmed' || order.paymentStatus === 'refunded';
}

export function getRejectionReasonLabel(code: SellerItemRejectionReasonCode, lang: 'en' | 'hi' = 'en'): string {
  const entry = SELLER_REJECTION_REASON_MAP.get(code);
  if (!entry) return lang === 'hi' ? 'उत्पाद उपलब्ध नहीं है।' : 'Product unavailable.';
  return lang === 'hi' ? entry.labelHi : entry.labelEn;
}

export function buildCustomerItemUnavailableNotice(
  item: {
    itemStatus?: string | null;
    productName?: string | null;
    rejection?: {
      reasonCode?: string | null;
      reasonLabel?: string | null;
      explanation?: string | null;
      timedOut?: boolean | null;
    } | null;
  },
  lang: 'en' | 'hi' = 'en',
) {
  const isTimeout = item.itemStatus === 'confirmation_timeout' || Boolean(item.rejection?.timedOut);
  if (isTimeout) {
    return lang === 'hi'
      ? {
          title: 'उत्पाद उपलब्ध नहीं है',
          summary: 'यह उत्पाद वर्तमान में उपलब्ध नहीं है और आपके ऑर्डर से हटा दिया गया है।',
          reason: 'वर्तमान में उत्पाद उपलब्ध नहीं है।',
          explanation: 'इस उत्पाद की उपलब्धता की पुष्टि नहीं हो सकी। यदि आपने पहले से भुगतान किया है तो राशि स्वतः रिफंड कर दी जाएगी।',
        }
      : {
          title: 'Product unavailable',
          summary: 'This product is currently unavailable and has been removed from your order.',
          reason: 'Product currently unavailable.',
          explanation: 'Availability could not be confirmed for this item. If you paid online, the item amount will be refunded automatically.',
        };
  }
  const code = item.rejection?.reasonCode as SellerItemRejectionReasonCode | undefined;
  const reasonLabel = code
    ? getRejectionReasonLabel(code, lang)
    : item.rejection?.reasonLabel || (lang === 'hi' ? 'उत्पाद उपलब्ध नहीं है।' : 'Product unavailable.');
  const explanation = item.rejection?.explanation?.trim() || '';
  return lang === 'hi'
    ? {
        title: 'उत्पाद उपलब्ध नहीं है',
        summary: 'विक्रेता इस उत्पाद की पूर्ति नहीं कर सका।',
        reason: reasonLabel,
        explanation,
      }
    : {
        title: 'Product unavailable',
        summary: 'This product could not be fulfilled by the Seller.',
        reason: reasonLabel,
        explanation,
      };
}

function toIdString(val: unknown): string {
  if (!val) return '';
  return String(val);
}

function makeRefundId(): string {
  return `RFND-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;
}

export interface RecalculatedOrderSummary {
  totalItemsCount: number;
  activeItemsCount: number;
  inactiveItemsCount: number;
  pendingConfirmationCount: number;
  confirmedOrActiveCount: number;
  activeSellersCount: number;
  cancelledSellersCount: number;
  allConfirmationsResolved: boolean;
  allActiveSellersReady: boolean;
  parentCancelled: boolean;
  subtotalPaise: number;
  rejectedItemsSubtotalPaise: number;
  totalPaise: number;
}

/**
 * Single source of truth for recalculating an order's active subtotal, total payable,
 * Seller sub-order statuses, Delivery Partner pickup manifest (excluding rejected items
 * & fully cancelled seller stops), and Parent Order fulfilmentStatus while preserving
 * the original Parent Order ID and item-level pricing/tax/commission snapshots.
 */
export function recalculateOrderFromItems(order: any, now = new Date()): RecalculatedOrderSummary {
  const items: any[] = Array.isArray(order.items) ? order.items : [];
  const rawTotalItemSum = items.reduce((sum, it) => sum + (Number(it.lineTotalPaise) || 0), 0);

  if (order.originalSubtotalPaise == null) {
    order.originalSubtotalPaise = rawTotalItemSum;
  }
  if (order.originalTotalPaise == null) {
    order.originalTotalPaise = (order.originalSubtotalPaise || 0) + (Number(order.deliveryFeePaise) || 0);
  }

  const activeItems: any[] = [];
  const inactiveItems: any[] = [];
  let pendingConfirmationCount = 0;

  for (const item of items) {
    const eff = resolveEffectiveItemStatus(item, order.fulfilmentStatus);
    if (!item.itemStatus) item.itemStatus = eff;
    if (INACTIVE_ITEM_STATUSES.has(eff)) {
      inactiveItems.push(item);
    } else {
      activeItems.push(item);
      if (eff === 'pending_confirmation') pendingConfirmationCount += 1;
    }
  }

  const activeSubtotalPaise = activeItems.reduce((sum, it) => sum + (Number(it.lineTotalPaise) || 0), 0);
  const rejectedItemsSubtotalPaise = inactiveItems.reduce((sum, it) => sum + (Number(it.lineTotalPaise) || 0), 0);
  const deliveryFeePaise = Number(order.deliveryFeePaise) || 0;

  order.subtotalPaise = activeSubtotalPaise;
  order.rejectedItemsSubtotalPaise = rejectedItemsSubtotalPaise;
  order.totalPaise = activeItems.length === 0 ? 0 : activeSubtotalPaise + deliveryFeePaise;

  // Update Seller sub-orders cleanly from item statuses
  const subOrders: any[] = Array.isArray(order.subOrders) ? order.subOrders : [];
  const existingStopsBySeller = new Map<string, any>();
  for (const stop of Array.isArray(order.pickupStops) ? order.pickupStops : []) {
    if (stop.sellerId) existingStopsBySeller.set(toIdString(stop.sellerId), stop);
  }

  const singleSellerFallback = subOrders.length === 1;
  let activeSellersCount = 0;
  let cancelledSellersCount = 0;
  let readyActiveSellersCount = 0;

  for (const sub of subOrders) {
    const sId = toIdString(sub.sellerId);
    const sellerItems = items.filter((it) => {
      const itSeller = toIdString(it.sellerId);
      return itSeller ? itSeller === sId : singleSellerFallback;
    });
    const sellerActive = sellerItems.filter((it) => !INACTIVE_ITEM_STATUSES.has(resolveEffectiveItemStatus(it, order.fulfilmentStatus)));
    sub.subtotalPaise = sellerActive.reduce((sum, it) => sum + (Number(it.lineTotalPaise) || 0), 0);
    sub.itemCount = sellerActive.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

    if (sellerActive.length === 0) {
      sub.prepStatus = 'cancelled';
      cancelledSellersCount += 1;
      continue;
    }

    activeSellersCount += 1;
    const statuses = sellerActive.map((it) => resolveEffectiveItemStatus(it, order.fulfilmentStatus));
    const hasPending = statuses.some((st) => st === 'pending_confirmation');
    const allPickedOrBeyond = statuses.every((st) => LOCKED_POST_PICKUP_ITEM_STATUSES.has(st));
    const allReadyOrBeyond = !hasPending && statuses.every((st) => st === 'ready_for_pickup' || LOCKED_POST_PICKUP_ITEM_STATUSES.has(st));
    const anyConfirmedOrBeyond = statuses.some((st) => st !== 'pending_confirmation');

    if (allPickedOrBeyond) {
      sub.prepStatus = 'picked_up';
      if (!sub.pickedUpAt) sub.pickedUpAt = now;
      readyActiveSellersCount += 1;
    } else if (allReadyOrBeyond) {
      sub.prepStatus = 'ready_for_pickup';
      if (!sub.confirmedAt) sub.confirmedAt = now;
      if (!sub.preparingAt) sub.preparingAt = now;
      if (!sub.readyAt) sub.readyAt = now;
      readyActiveSellersCount += 1;
    } else if (!hasPending && anyConfirmedOrBeyond) {
      sub.prepStatus = 'preparing';
      if (!sub.confirmedAt) sub.confirmedAt = now;
      if (!sub.preparingAt) sub.preparingAt = now;
    } else if (hasPending && anyConfirmedOrBeyond) {
      sub.prepStatus = 'partially_confirmed';
    } else {
      sub.prepStatus = 'placed';
    }
  }

  // Rebuild pickupStops[] to include ONLY active sellers and ONLY their active items
  const activePickupStops: any[] = [];
  if (subOrders.length > 0) {
    let stopCounter = 0;
    for (const sub of subOrders) {
      if (sub.prepStatus === 'cancelled') continue;
      const sId = toIdString(sub.sellerId);
      const sellerActive = activeItems.filter((it) => {
        const itSeller = toIdString(it.sellerId);
        return itSeller ? itSeller === sId : singleSellerFallback;
      });
      if (sellerActive.length === 0) continue;
      stopCounter += 1;
      const prevStop = existingStopsBySeller.get(sId);
      activePickupStops.push({
        stopIndex: stopCounter,
        sellerId: sub.sellerId,
        sellerName: prevStop?.sellerName || sub.sellerName,
        ...(prevStop?.ownerName || sub.ownerName ? { ownerName: prevStop?.ownerName || sub.ownerName } : {}),
        ...(prevStop?.phoneE164 || sub.phoneE164 ? { phoneE164: prevStop?.phoneE164 || sub.phoneE164 } : {}),
        address: prevStop?.address || sub.shopAddress || order.sellerPickup?.address || '',
        ...(prevStop?.locality || sub.locality ? { locality: prevStop?.locality || sub.locality } : {}),
        city: prevStop?.city || sub.city || order.sellerPickup?.city || order.address?.city || '',
        ...(prevStop?.pincode || sub.pincode ? { pincode: prevStop?.pincode || sub.pincode } : {}),
        ...(typeof (prevStop?.latitude ?? sub.latitude) === 'number' ? { latitude: prevStop?.latitude ?? sub.latitude } : {}),
        ...(typeof (prevStop?.longitude ?? sub.longitude) === 'number' ? { longitude: prevStop?.longitude ?? sub.longitude } : {}),
        items: sellerActive.map((it) => ({
          ...(it._id ? { itemId: it._id } : {}),
          ...(it.productId ? { productId: it.productId } : {}),
          ...(it.variantId ? { variantId: it.variantId } : {}),
          ...(it.sku ? { sku: it.sku } : {}),
          ...(it.imageUrl ? { imageUrl: it.imageUrl } : {}),
          ...(it.variantAttributes
            ? {
                variantAttributes:
                  it.variantAttributes instanceof Map
                    ? Object.fromEntries(it.variantAttributes)
                    : it.variantAttributes,
              }
            : {}),
          productName: it.productName,
          quantity: it.quantity,
        })),
        pickedUp: Boolean(prevStop?.pickedUp),
        ...(prevStop?.pickedUpAt ? { pickedUpAt: prevStop.pickedUpAt } : {}),
      });
    }
    order.pickupStops = activePickupStops;
  } else if (Array.isArray(order.pickupStops) && order.pickupStops.length > 0) {
    order.pickupStops = activeItems.length === 0
      ? []
      : order.pickupStops.map((stop: any, idx: number) => {
          const stopObj = typeof stop.toObject === 'function' ? stop.toObject() : { ...stop };
          return {
            ...stopObj,
            stopIndex: idx + 1,
            items: activeItems.map((it) => ({
              ...(it._id ? { itemId: it._id } : {}),
              ...(it.productId ? { productId: it.productId } : {}),
              ...(it.variantId ? { variantId: it.variantId } : {}),
              ...(it.sku ? { sku: it.sku } : {}),
              ...(it.imageUrl ? { imageUrl: it.imageUrl } : {}),
              productName: it.productName,
              quantity: it.quantity,
            })),
          };
        });
  }

  const allConfirmationsResolved = pendingConfirmationCount === 0;
  const allActiveSellersReady =
    activeItems.length > 0 &&
    allConfirmationsResolved &&
    (subOrders.length > 0
      ? activeSellersCount > 0 && readyActiveSellersCount === activeSellersCount
      : activeItems.every((it) => {
          const st = resolveEffectiveItemStatus(it, order.fulfilmentStatus);
          return st === 'ready_for_pickup' || LOCKED_POST_PICKUP_ITEM_STATUSES.has(st);
        }));

  const parentCancelled = activeItems.length === 0;

  if (parentCancelled) {
    order.fulfilmentStatus = 'cancelled';
    if (!order.cancellationReason) {
      order.cancellationReason = 'All products in this order were unavailable and cancelled.';
    }
  } else if (PRE_DISPATCH_PARENT_STATUSES.has(order.fulfilmentStatus || 'placed')) {
    if (allActiveSellersReady) {
      order.fulfilmentStatus = 'ready_for_pickup';
    } else if (subOrders.length > 0) {
      const anySubPreparingOrReady = subOrders.some(
        (sub) => sub.prepStatus === 'preparing' || sub.prepStatus === 'ready_for_pickup' || sub.prepStatus === 'picked_up',
      );
      const anySubPartiallyConfirmed = subOrders.some((sub) => sub.prepStatus === 'partially_confirmed');

      if (anySubPreparingOrReady) {
        order.fulfilmentStatus = 'preparing';
      } else if (anySubPartiallyConfirmed || inactiveItems.length > 0) {
        order.fulfilmentStatus = 'partially_confirmed';
      } else {
        order.fulfilmentStatus = 'placed';
      }
    } else {
      const anyConfirmed = activeItems.some((it) => resolveEffectiveItemStatus(it, order.fulfilmentStatus) !== 'pending_confirmation');

      if (allConfirmationsResolved && anyConfirmed) {
        order.fulfilmentStatus = 'preparing';
      } else if (anyConfirmed || inactiveItems.length > 0) {
        order.fulfilmentStatus = 'partially_confirmed';
      } else {
        order.fulfilmentStatus = 'placed';
      }
    }
  }

  return {
    totalItemsCount: items.length,
    activeItemsCount: activeItems.length,
    inactiveItemsCount: inactiveItems.length,
    pendingConfirmationCount,
    confirmedOrActiveCount: activeItems.length - pendingConfirmationCount,
    activeSellersCount,
    cancelledSellersCount,
    allConfirmationsResolved,
    allActiveSellersReady,
    parentCancelled,
    subtotalPaise: order.subtotalPaise,
    rejectedItemsSubtotalPaise: order.rejectedItemsSubtotalPaise,
    totalPaise: order.totalPaise,
  };
}

/**
 * Creates an idempotent item-level prepaid refund record (never duplicates for the same item).
 * When ALL items in a prepaid order are cancelled, also issues an idempotent refund record for
 * the delivery fee so the customer receives their full paid amount.
 */
export function ensurePrepaidRefundForCancelledItem(
  order: any,
  item: any,
  opts: { reason: string; now?: Date; parentCancelled?: boolean },
): { refundCreated: boolean; deliveryFeeRefundCreated: boolean; totalItemRefundPaise: number } {
  if (!isOrderPrepaid(order)) {
    return { refundCreated: false, deliveryFeeRefundCreated: false, totalItemRefundPaise: 0 };
  }
  const now = opts.now ?? new Date();
  if (!Array.isArray(order.itemRefunds)) order.itemRefunds = [];

  const itemIdStr = toIdString(item._id) || `${toIdString(item.productId)}:${toIdString(item.variantId) || 'base'}:${item.productName}`;
  const itemRefundKey = `item:${itemIdStr}`;
  const gateway: 'payu' | 'razorpay' | 'bank_transfer' | 'upi' =
    order.paymentMethod === 'razorpay'
      ? 'razorpay'
      : order.paymentMethod === 'payu'
        ? 'payu'
        : order.paymentMethod === 'upi'
          ? 'upi'
          : 'bank_transfer';

  let refundCreated = false;
  const existingItemRefund = order.itemRefunds.find((r: any) => r.refundKey === itemRefundKey);
  if (!existingItemRefund && !item.refund?.refundId) {
    const amountPaise = Number(item.lineTotalPaise) || 0;
    const refundId = makeRefundId();
    const record = {
      refundKey: itemRefundKey,
      refundId,
      ...(item._id ? { itemId: item._id } : {}),
      ...(item.productId ? { productId: item.productId } : {}),
      ...(item.sellerId ? { sellerId: item.sellerId } : {}),
      productName: item.productName,
      amountPaise,
      status: 'pending' as const,
      gateway,
      reason: opts.reason,
      initiatedAt: now,
    };
    order.itemRefunds.push(record);
    item.refund = {
      refundId,
      amountPaise,
      status: 'pending',
      gateway,
      reason: opts.reason,
      initiatedAt: now,
    };
    refundCreated = true;
  }

  let deliveryFeeRefundCreated = false;
  const deliveryFeePaise = Number(order.deliveryFeePaise) || 0;
  if (opts.parentCancelled && deliveryFeePaise > 0) {
    const feeKey = 'order:delivery_fee';
    const existingFeeRefund = order.itemRefunds.find((r: any) => r.refundKey === feeKey);
    if (!existingFeeRefund) {
      order.itemRefunds.push({
        refundKey: feeKey,
        refundId: makeRefundId(),
        productName: 'Delivery Fee Refund (Full Order Cancelled)',
        amountPaise: deliveryFeePaise,
        status: 'pending',
        gateway,
        reason: 'All products unavailable — full paid amount refunded including delivery fee.',
        initiatedAt: now,
      });
      deliveryFeeRefundCreated = true;
    }
  }

  const totalItemRefundPaise = order.itemRefunds.reduce((sum: number, r: any) => sum + (Number(r.amountPaise) || 0), 0);
  return { refundCreated, deliveryFeeRefundCreated, totalItemRefundPaise };
}

export function findSellerOrderItem(order: any, sellerId: string, itemId: string): any | null {
  const items: any[] = Array.isArray(order.items) ? order.items : [];
  const isSingleSeller = !Array.isArray(order.subOrders) || order.subOrders.length <= 1;
  return (
    items.find((it, index) => {
      const belongs = toIdString(it.sellerId) === sellerId || (!it.sellerId && isSingleSeller);
      if (!belongs) return false;
      if (it._id && toIdString(it._id) === itemId) return true;
      // Fallback for legacy order items without _id
      if (`idx-${index}` === itemId || toIdString(it.productId) === itemId) return true;
      return false;
    }) ?? null
  );
}

export function applySellerItemConfirmation(
  order: any,
  params: { sellerId: string; itemId: string; actorId?: unknown; now?: Date },
): { item: any; alreadyConfirmed: boolean; previousStatus: OrderItemStatus; summary: RecalculatedOrderSummary } {
  const now = params.now ?? new Date();
  const item = findSellerOrderItem(order, params.sellerId, params.itemId);
  if (!item) {
    const err = new Error('Order item not found for this Seller.');
    (err as any).code = 'ITEM_NOT_FOUND';
    throw err;
  }

  const prev = resolveEffectiveItemStatus(item, order.fulfilmentStatus);
  if (INACTIVE_ITEM_STATUSES.has(prev)) {
    const err = new Error('This product has already been rejected or cancelled and cannot be confirmed.');
    (err as any).code = 'ITEM_ALREADY_CANCELLED';
    throw err;
  }

  if (prev !== 'pending_confirmation') {
    const summary = recalculateOrderFromItems(order, now);
    return { item, alreadyConfirmed: true, previousStatus: prev, summary };
  }

  item.itemStatus = 'preparing';
  item.confirmedAt = now;
  if (params.actorId) item.confirmedBy = params.actorId;
  if (!Array.isArray(item.itemStatusHistory)) item.itemStatusHistory = [];
  item.itemStatusHistory.push({
    status: 'preparing',
    changedAt: now,
    actorType: 'user',
    ...(params.actorId ? { actorId: params.actorId } : {}),
    note: 'Seller confirmed product availability; preparation started automatically.',
  });

  const summary = recalculateOrderFromItems(order, now);
  return { item, alreadyConfirmed: false, previousStatus: prev, summary };
}

export function applySellerItemRejection(
  order: any,
  params: {
    sellerId: string;
    itemId: string;
    reasonCode: SellerItemRejectionReasonCode;
    explanation: string;
    actorId?: unknown;
    now?: Date;
  },
): {
  item: any;
  alreadyRejected: boolean;
  shouldRestoreStock: boolean;
  previousStatus: OrderItemStatus;
  reasonLabel: string;
  refundCreated: boolean;
  deliveryFeeRefundCreated: boolean;
  summary: RecalculatedOrderSummary;
} {
  const now = params.now ?? new Date();
  const reasonEntry = SELLER_REJECTION_REASON_MAP.get(params.reasonCode);
  if (!reasonEntry) {
    const err = new Error('A valid rejection reason must be selected.');
    (err as any).code = 'INVALID_REJECTION_REASON';
    throw err;
  }
  const cleanExplanation = (params.explanation || '').trim();
  if (!cleanExplanation) {
    const err = new Error('Please explain why you cannot fulfil this product.');
    (err as any).code = 'EXPLANATION_REQUIRED';
    throw err;
  }

  const item = findSellerOrderItem(order, params.sellerId, params.itemId);
  if (!item) {
    const err = new Error('Order item not found for this Seller.');
    (err as any).code = 'ITEM_NOT_FOUND';
    throw err;
  }

  const prev = resolveEffectiveItemStatus(item, order.fulfilmentStatus);
  if (LOCKED_POST_PICKUP_ITEM_STATUSES.has(prev)) {
    const err = new Error('Cannot reject a product that has already been picked up or delivered.');
    (err as any).code = 'ITEM_ALREADY_DISPATCHED';
    throw err;
  }

  if (INACTIVE_ITEM_STATUSES.has(prev)) {
    const summary = recalculateOrderFromItems(order, now);
    return {
      item,
      alreadyRejected: true,
      shouldRestoreStock: false,
      previousStatus: prev,
      reasonLabel: item.rejection?.reasonLabel || reasonEntry.labelEn,
      refundCreated: false,
      deliveryFeeRefundCreated: false,
      summary,
    };
  }

  if (prev !== 'pending_confirmation') {
    const err = new Error('A product can only be marked unavailable before the Seller confirms it.');
    (err as any).code = 'ITEM_ALREADY_CONFIRMED';
    throw err;
  }

  item.itemStatus = 'rejected';
  item.rejection = {
    reasonCode: params.reasonCode,
    reasonLabel: reasonEntry.labelEn,
    explanation: cleanExplanation,
    ...(params.actorId ? { rejectedBy: params.actorId } : {}),
    rejectedAt: now,
    previousStatus: prev,
    newStatus: 'rejected',
    timedOut: false,
  };
  if (!Array.isArray(item.itemStatusHistory)) item.itemStatusHistory = [];
  item.itemStatusHistory.push({
    status: 'rejected',
    changedAt: now,
    actorType: 'user',
    ...(params.actorId ? { actorId: params.actorId } : {}),
    note: `Seller rejected product (${reasonEntry.labelEn}): ${cleanExplanation}`,
  });

  const summary = recalculateOrderFromItems(order, now);
  const refundResult = ensurePrepaidRefundForCancelledItem(order, item, {
    reason: `Seller rejected product: ${reasonEntry.labelEn}`,
    now,
    parentCancelled: summary.parentCancelled,
  });

  return {
    item,
    alreadyRejected: false,
    shouldRestoreStock: !item.stockRestored,
    previousStatus: prev,
    reasonLabel: reasonEntry.labelEn,
    refundCreated: refundResult.refundCreated,
    deliveryFeeRefundCreated: refundResult.deliveryFeeRefundCreated,
    summary,
  };
}

/**
 * Expires ONLY still-pending_confirmation items after the 10-minute confirmation window.
 * Never cancels already-confirmed items. Idempotent on repeated calls.
 */
export function applyConfirmationTimeoutToOrder(
  order: any,
  now = new Date(),
): {
  timedOutItems: any[];
  refundsCreated: number;
  summary: RecalculatedOrderSummary;
} {
  const deadline = order.confirmationDeadlineAt
    ? new Date(order.confirmationDeadlineAt)
    : order.createdAt
      ? new Date(new Date(order.createdAt).getTime() + SELLER_CONFIRMATION_WINDOW_MS)
      : null;

  if (!deadline || deadline.getTime() > now.getTime()) {
    return {
      timedOutItems: [],
      refundsCreated: 0,
      summary: recalculateOrderFromItems(order, now),
    };
  }

  const items: any[] = Array.isArray(order.items) ? order.items : [];
  const timedOutItems: any[] = [];

  for (const item of items) {
    const eff = resolveEffectiveItemStatus(item, order.fulfilmentStatus);
    if (eff !== 'pending_confirmation') continue;

    item.itemStatus = 'confirmation_timeout';
    item.rejection = {
      reasonCode: 'shop_unable_to_fulfil',
      reasonLabel: 'Product currently unavailable.',
      explanation: 'Availability could not be confirmed within the confirmation window.',
      rejectedAt: now,
      previousStatus: 'pending_confirmation',
      newStatus: 'confirmation_timeout',
      timedOut: true,
    };
    if (!Array.isArray(item.itemStatusHistory)) item.itemStatusHistory = [];
    item.itemStatusHistory.push({
      status: 'confirmation_timeout',
      changedAt: now,
      actorType: 'system',
      note: 'Item marked unavailable after 10-minute Seller confirmation window elapsed.',
    });
    timedOutItems.push(item);
  }

  const summary = recalculateOrderFromItems(order, now);

  let refundsCreated = 0;
  for (const item of timedOutItems) {
    const res = ensurePrepaidRefundForCancelledItem(order, item, {
      reason: 'Product unavailable (confirmation window elapsed).',
      now,
      parentCancelled: summary.parentCancelled,
    });
    if (res.refundCreated) refundsCreated += 1;
    if (res.deliveryFeeRefundCreated) refundsCreated += 1;
  }

  return { timedOutItems, refundsCreated, summary };
}

export function applyCustomerItemCancellation(
  order: any,
  params: {
    itemId: string;
    reason?: string;
    actorId?: unknown;
    now?: Date;
  },
): {
  item: any;
  previousStatus: OrderItemStatus;
  shouldRestoreStock: boolean;
  refundCreated: boolean;
  deliveryFeeRefundCreated: boolean;
  summary: RecalculatedOrderSummary;
} {
  const now = params.now ?? new Date();
  const item = (Array.isArray(order.items) ? order.items : []).find(
    (candidate: any) => toIdString(candidate._id) === params.itemId,
  );
  if (!item) {
    const err = new Error('Order item not found.');
    (err as any).code = 'ITEM_NOT_FOUND';
    throw err;
  }

  const prev = resolveEffectiveItemStatus(item, order.fulfilmentStatus);
  if (prev !== 'pending_confirmation') {
    const err = new Error('This product can no longer be cancelled because the Seller has already confirmed it or it is no longer awaiting confirmation.');
    (err as any).code = 'ITEM_CANCELLATION_NOT_ALLOWED';
    throw err;
  }

  item.itemStatus = 'cancelled';
  if (!Array.isArray(item.itemStatusHistory)) item.itemStatusHistory = [];
  item.itemStatusHistory.push({
    status: 'cancelled',
    changedAt: now,
    actorType: 'user',
    ...(params.actorId ? { actorId: params.actorId } : {}),
    note: `Customer cancelled before Seller confirmation.${params.reason ? ` Reason: ${params.reason}` : ''}`,
  });

  const summary = recalculateOrderFromItems(order, now);
  const refundResult = ensurePrepaidRefundForCancelledItem(order, item, {
    reason: 'Customer cancelled product before Seller confirmation.',
    now,
    parentCancelled: summary.parentCancelled,
  });

  return {
    item,
    previousStatus: prev,
    shouldRestoreStock: !item.stockRestored,
    refundCreated: refundResult.refundCreated,
    deliveryFeeRefundCreated: refundResult.deliveryFeeRefundCreated,
    summary,
  };
}
