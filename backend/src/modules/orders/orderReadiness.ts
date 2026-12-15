export type SubOrderPrepStatus =
  | 'placed'
  | 'partially_confirmed'
  | 'confirmed'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'cancelled';

export interface SubOrderLike {
  _id?: unknown;
  sellerId?: unknown;
  sellerName?: string | null;
  shopAddress?: string | null;
  subtotalPaise?: number;
  itemCount?: number;
  prepStatus: string;
  confirmedAt?: Date | string | null;
  readyAt?: Date | string | null;
  pickedUpAt?: Date | string | null;
}

export interface OrderItemLike {
  itemStatus?: string | null;
  sellerId?: unknown;
}

export interface OrderReadinessInput {
  fulfilmentMethod?: string | null;
  fulfilmentStatus?: string | null;
  deliveryPartner?: { userId?: unknown; name?: string | null } | null;
  subOrders?: SubOrderLike[] | null;
  items?: OrderItemLike[] | null;
}

export interface ParentOrderReadiness {
  totalSellers: number;
  activeSellers: number;
  readySellers: number;
  pendingSellers: number;
  cancelledSellers: number;
  hasPendingConfirmation: boolean;
  allSellersReady: boolean;
  hasActiveAssignment: boolean;
  isEligibleForPartnerAssignment: boolean;
  overallReadinessStatus:
    | 'cancelled'
    | 'assigned'
    | 'ready_for_assignment'
    | 'waiting_for_all_sellers'
    | 'preparing';
  sellerStatuses: Array<{
    sellerId: string;
    sellerName: string;
    prepStatus: string;
    isReady: boolean;
  }>;
}

const READY_PREP_STATUSES = new Set(['ready_for_pickup', 'picked_up']);
const TERMINAL_ORDER_STATUSES = new Set(['cancelled', 'delivered', 'completed']);
const INACTIVE_ITEM_STATUSES = new Set(['rejected', 'confirmation_timeout', 'cancelled']);

/**
 * Evaluates Quicky's strict rule:
 *   One Parent Order = One Delivery Partner.
 *   Delivery Partner assignment waits until:
 *   1. ALL Seller confirmation windows have resolved (zero items in pending_confirmation).
 *   2. At least one confirmed/active product remains in the Parent Order.
 *   3. ALL remaining active (non-cancelled) Sellers are Ready for Pickup.
 *   Sellers whose items were all rejected/timed-out are excluded rather than cancelling the Parent Order.
 */
export function evaluateParentOrderReadiness(order: OrderReadinessInput): ParentOrderReadiness {
  const subs = Array.isArray(order.subOrders) ? order.subOrders : [];
  const items = Array.isArray(order.items) ? order.items : [];
  const hasActiveAssignment = Boolean(order.deliveryPartner?.userId) && order.fulfilmentStatus !== 'delivery_failed';
  const isTerminal = TERMINAL_ORDER_STATUSES.has(order.fulfilmentStatus || '');

  const hasExplicitItems = items.length > 0;
  const activeItems = hasExplicitItems
    ? items.filter((it) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''))
    : [];
  const noEligibleItemsRemain = hasExplicitItems && activeItems.length === 0;
  const hasPendingItemConfirmation = activeItems.some((it) => it.itemStatus === 'pending_confirmation');

  if (subs.length > 0) {
    const sellerStatuses = subs.map((sub) => {
      const prepStatus = sub.prepStatus || 'placed';
      return {
        sellerId: sub.sellerId ? String(sub.sellerId) : '',
        sellerName: sub.sellerName || 'Quicky Seller',
        prepStatus,
        isReady: READY_PREP_STATUSES.has(prepStatus),
      };
    });

    const totalSellers = sellerStatuses.length;
    const cancelledSellers = sellerStatuses.filter((s) => s.prepStatus === 'cancelled').length;
    const activeSellerList = sellerStatuses.filter((s) => s.prepStatus !== 'cancelled');
    const activeSellers = activeSellerList.length;
    const readySellers = activeSellerList.filter((s) => s.isReady).length;
    const pendingSellers = activeSellers - readySellers;
    const hasPendingSubConfirmation = activeSellerList.some(
      (s) => s.prepStatus === 'placed' || s.prepStatus === 'partially_confirmed',
    );
    const hasPendingConfirmation = hasPendingItemConfirmation || hasPendingSubConfirmation;

    const allCancelled = isTerminal || activeSellers === 0 || noEligibleItemsRemain;
    const allSellersReady =
      !allCancelled &&
      !hasPendingConfirmation &&
      activeSellers > 0 &&
      readySellers === activeSellers;

    const isEligibleForPartnerAssignment =
      order.fulfilmentMethod === 'delivery' &&
      !allCancelled &&
      allSellersReady &&
      !hasActiveAssignment;

    let overallReadinessStatus: ParentOrderReadiness['overallReadinessStatus'] = 'preparing';
    if (allCancelled) {
      overallReadinessStatus = 'cancelled';
    } else if (hasActiveAssignment) {
      overallReadinessStatus = 'assigned';
    } else if (allSellersReady) {
      overallReadinessStatus = 'ready_for_assignment';
    } else if (readySellers > 0) {
      overallReadinessStatus = 'waiting_for_all_sellers';
    }

    return {
      totalSellers,
      activeSellers,
      readySellers,
      pendingSellers,
      cancelledSellers,
      hasPendingConfirmation,
      allSellersReady,
      hasActiveAssignment,
      isEligibleForPartnerAssignment,
      overallReadinessStatus,
      sellerStatuses,
    };
  }

  // Fallback for legacy single-seller orders created without subOrders[]
  const legacyReady =
    order.fulfilmentStatus === 'ready_for_pickup' ||
    order.fulfilmentStatus === 'delivery_failed' ||
    order.fulfilmentStatus === 'delivery_partner_assigned' ||
    order.fulfilmentStatus === 'out_for_pickup' ||
    order.fulfilmentStatus === 'picked_up' ||
    order.fulfilmentStatus === 'out_for_delivery';

  const allCancelled = isTerminal || noEligibleItemsRemain;
  const allSellersReady = !allCancelled && !hasPendingItemConfirmation && legacyReady;
  const isEligibleForPartnerAssignment =
    order.fulfilmentMethod === 'delivery' &&
    !allCancelled &&
    !hasPendingItemConfirmation &&
    (order.fulfilmentStatus === 'ready_for_pickup' || order.fulfilmentStatus === 'delivery_failed') &&
    !hasActiveAssignment;

  return {
    totalSellers: 1,
    activeSellers: allCancelled ? 0 : 1,
    readySellers: allSellersReady ? 1 : 0,
    pendingSellers: allSellersReady || allCancelled ? 0 : 1,
    cancelledSellers: allCancelled ? 1 : 0,
    hasPendingConfirmation: hasPendingItemConfirmation,
    allSellersReady,
    hasActiveAssignment,
    isEligibleForPartnerAssignment,
    overallReadinessStatus: allCancelled
      ? 'cancelled'
      : hasActiveAssignment
        ? 'assigned'
        : allSellersReady
          ? 'ready_for_assignment'
          : 'preparing',
    sellerStatuses: [],
  };
}

export const PARTNER_UNASSIGN_REASON_PREFIX = 'PARTNER_UNASSIGN_ME';
export const CUSTOMER_PARTNER_REASSIGNING_MESSAGE =
  "Your delivery partner is being changed. We're arranging another delivery partner for your order.";

/**
 * Computes which partner IDs must be excluded from auto-reassignment for an order:
 * explicit exclusions plus any partner who previously used "Unassign Me" on this order.
 */
export function getExcludedUnassignPartnerIds(
  order: { deliveryPartnerHistory?: Array<{ userId?: unknown; changeReason?: string | null }> | null },
  explicitExcludeIds: string[] = [],
): Set<string> {
  const excluded = new Set<string>(explicitExcludeIds.filter(Boolean).map(String));
  for (const entry of order.deliveryPartnerHistory ?? []) {
    if (entry.userId && typeof entry.changeReason === 'string' && entry.changeReason.startsWith(PARTNER_UNASSIGN_REASON_PREFIX)) {
      excluded.add(String(entry.userId));
    }
  }
  return excluded;
}

/**
 * PRD Rule 1: Partner becomes available for another assignment SUBJECT TO their availability status.
 * Never forces an offline/unavailable or suspended partner back to available.
 */
export function resolvePostUnassignPartnerAvailability(partner: {
  status?: string | null;
  isOnline?: boolean | null;
  availabilityStatus?: string | null;
}): 'available' | 'busy' | 'offline' {
  if (partner.status && partner.status !== 'active') {
    return (partner.availabilityStatus as 'available' | 'busy' | 'offline') || 'offline';
  }
  if (!partner.isOnline || partner.availabilityStatus === 'offline') {
    return 'offline';
  }
  return 'available';
}

/**
 * Maps a Seller's action status to subOrder.prepStatus.
 * Seller confirmation (`accepted`) automatically enters `preparing`.
 */
export function toSubOrderPrepStatus(
  sellerActionStatus: 'accepted' | 'preparing' | 'ready_for_pickup' | 'completed',
): SubOrderPrepStatus {
  if (sellerActionStatus === 'accepted' || sellerActionStatus === 'preparing') return 'preparing';
  if (sellerActionStatus === 'ready_for_pickup') return 'ready_for_pickup';
  return 'picked_up';
}
