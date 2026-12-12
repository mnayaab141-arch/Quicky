import mongoose from 'mongoose';
import { Order } from './order.model.js';
import { User } from '../auth/user.model.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { PenaltyLedger } from './penaltyLedger.model.js';
import { logger } from '../../utils/logger.js';
import { haversineDistanceKm } from './order.transitions.js';
import { resolveOrderSellerPickup } from './order.controller.js';
import { calculateRiderPickupRoute, isValidCoordinatePair } from './deliveryPricing.service.js';
import {
  CUSTOMER_PARTNER_REASSIGNING_MESSAGE,
  evaluateParentOrderReadiness,
  getExcludedUnassignPartnerIds,
  PARTNER_UNASSIGN_REASON_PREFIX,
  resolvePostUnassignPartnerAvailability,
} from './orderReadiness.js';
import { INACTIVE_ITEM_STATUSES } from './orderItemProcessing.js';
import { processSellerConfirmationTimeouts } from './sellerConfirmation.worker.js';
import {
  deriveParentFulfilmentStatusFromReturns,
  syncLegacyReturnRequestSnapshot,
} from './returnPolicy.js';

export {
  CUSTOMER_PARTNER_REASSIGNING_MESSAGE,
  getExcludedUnassignPartnerIds,
  PARTNER_UNASSIGN_REASON_PREFIX,
  resolvePostUnassignPartnerAvailability,
};

const PARTNER_REMINDER_MS = 5 * 60 * 1000; // 5 minutes acceptance reminder
const CITY_ADMIN_ESCALATION_MS = 10 * 60 * 1000; // 10 minutes without acceptance -> notify City Admin (NO auto-reassignment)

/**
 * Autonomous Smart Dispatch:
 * Finds the best on-duty delivery partner who is free and nearest to the pickup location.
 * Handles both Forward Deliveries (ready_for_pickup) and Reverse Pickups (return_accepted).
 */
export async function autoAssignBestPartnerForOrder(
  order: any,
  options?: { excludePartnerIds?: string[] },
): Promise<boolean> {
  // PRD: Only City Admin–approved returns (`accepted`) may be dispatched for reverse pickup.
  // Never auto-dispatch a `requested` return before City Admin approval.
  // Each distinct approved product Return Request gets its own independent Return Pickup assignment.
  const pendingAcceptedReturn = Array.isArray(order.returnRequests)
    ? order.returnRequests.find(
        (r: any) => r.status === 'accepted' && !r.reverseDeliveryPartner?.userId,
      )
    : undefined;
  const hasLegacyPendingReturn =
    !pendingAcceptedReturn &&
    order.fulfilmentStatus === 'return_accepted' &&
    !order.returnRequest?.reverseDeliveryPartner?.userId &&
    (!Array.isArray(order.returnRequests) || order.returnRequests.length === 0);
  const isReturn = Boolean(pendingAcceptedReturn) || hasLegacyPendingReturn;

  // Strict Quicky Rule: Forward assignment ONLY when ALL participating Sellers are Ready for Pickup and no active Partner is already assigned
  const readiness = evaluateParentOrderReadiness(order);
  const isForward = !isReturn && readiness.isEligibleForPartnerAssignment;

  if (!isReturn && !isForward) return false;

  // 1. Determine pickup coordinates
  let pickupLat = 23.8388;
  let pickupLng = 79.4422;

  if (isReturn) {
    // Reverse logistics: Agent picks up from Customer address
    pickupLat = order.address?.latitude ?? 23.8342;
    pickupLng = order.address?.longitude ?? 79.4385;
  } else {
    // Forward logistics: Agent picks up from Seller address
    try {
      const sellerPickup = await resolveOrderSellerPickup(order.toObject ? order.toObject() : order);
      pickupLat = sellerPickup.latitude ?? 23.8388;
      pickupLng = sellerPickup.longitude ?? 79.4422;
    } catch {
      pickupLat = order.sellerPickup?.latitude ?? 23.8388;
      pickupLng = order.sellerPickup?.longitude ?? 79.4422;
    }
  }

  // 2. Query all on-duty / active delivery partners (excluding partners who unassigned this order)
  const orderCity = (order.address?.city || 'Damoh').toString().trim().toLowerCase();
  const excludedPartnerIds = getExcludedUnassignPartnerIds(order, options?.excludePartnerIds);
  const rawAvailablePartners = await User.find({
    role: 'delivery_partner',
    status: 'active',
    isOnline: true,
    availabilityStatus: { $in: ['available', 'busy'] },
  })
    .select('_id name phoneE164 assignedCity serviceableLocalities availabilityStatus currentLocation')
    .lean();
  const availablePartners = rawAvailablePartners.filter((p) => !excludedPartnerIds.has(String(p._id)));

  if (!availablePartners.length) {
    logger.warn(`AutoDispatch: No eligible online delivery partners found for order #${order.orderReference}.`);
    return false;
  }

  // City-eligible filter
  let cityEligiblePartners = availablePartners.filter((p) => {
    const pCity = (p.assignedCity || 'Damoh').toString().trim().toLowerCase();
    return pCity === orderCity || pCity === 'damoh';
  });

  if (!cityEligiblePartners.length) {
    cityEligiblePartners = availablePartners;
  }

  const partnerIds = cityEligiblePartners.map((p) => p._id);

  // 3. Aggregate active workloads (forward deliveries + per-product reverse return pickups)
  const activeOrdersForWorkload = await Order.find({
    $or: [
      {
        'deliveryPartner.userId': { $in: partnerIds },
        fulfilmentStatus: {
          $in: [
            'delivery_partner_assigned',
            'out_for_pickup',
            'picked_up',
            'out_for_delivery',
            'return_partner_assigned',
            'return_picked_up',
          ],
        },
      },
      {
        'returnRequest.reverseDeliveryPartner.userId': { $in: partnerIds },
        fulfilmentStatus: { $in: ['return_partner_assigned', 'return_picked_up'] },
      },
      {
        returnRequests: {
          $elemMatch: {
            'reverseDeliveryPartner.userId': { $in: partnerIds },
            status: { $in: ['partner_assigned', 'picked_up', 'seller_refused'] },
          },
        },
      },
    ],
  })
    .select('fulfilmentStatus deliveryPartner.userId returnRequest.reverseDeliveryPartner.userId returnRequests.status returnRequests.reverseDeliveryPartner.userId')
    .lean();

  const partnerIdSet = new Set(partnerIds.map((id) => String(id)));
  const workloadMap = new Map<string, number>();
  const bumpLoad = (uid?: unknown) => {
    const key = uid ? String(uid) : '';
    if (key && partnerIdSet.has(key)) {
      workloadMap.set(key, (workloadMap.get(key) ?? 0) + 1);
    }
  };
  for (const ord of activeOrdersForWorkload as any[]) {
    if (
      ['delivery_partner_assigned', 'out_for_pickup', 'picked_up', 'out_for_delivery'].includes(
        ord.fulfilmentStatus,
      )
    ) {
      bumpLoad(ord.deliveryPartner?.userId);
    }
    if (Array.isArray(ord.returnRequests) && ord.returnRequests.length > 0) {
      for (const ret of ord.returnRequests) {
        if (['partner_assigned', 'picked_up', 'seller_refused'].includes(ret.status)) {
          bumpLoad(ret.reverseDeliveryPartner?.userId);
        }
      }
    } else if (['return_partner_assigned', 'return_picked_up'].includes(ord.fulfilmentStatus)) {
      bumpLoad(ord.returnRequest?.reverseDeliveryPartner?.userId || ord.deliveryPartner?.userId);
    }
  }

  // 4. Score candidates: (Distance Km * 1.0) + (Workload * 2.5) + (Busy Penalty: 3)
  type CandidateScore = {
    partner: (typeof cityEligiblePartners)[0];
    distanceKm: number;
    currentLoad: number;
    score: number;
  };

  const candidates: CandidateScore[] = [];

  for (const partner of cityEligiblePartners) {
    const currentLoad = workloadMap.get(String(partner._id)) ?? 0;
    if (currentLoad >= 4) continue; // Max concurrent capacity

    // COD Safety Check: Skip if rider holds > ₹2,000 in unremitted cash
    if (order.paymentMethod === 'cash') {
      const partnerCashOrders = await Order.find({
        'deliveryPartner.userId': partner._id,
        fulfilmentStatus: { $in: ['delivered', 'completed'] },
        $or: [{ paymentMethod: 'cash' }, { 'doorstepPayment.mode': 'cash' }],
        'doorstepPayment.remittedToCityAdmin': { $ne: true },
      })
        .select('totalPaise')
        .lean();
      const unremittedCashPaise = partnerCashOrders.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
      if (unremittedCashPaise > 200000) {
        continue;
      }
    }

    const pLat = partner.currentLocation?.latitude ?? 23.8415;
    const pLng = partner.currentLocation?.longitude ?? 79.445;
    const distanceKm = haversineDistanceKm(pickupLat, pickupLng, pLat, pLng) ?? 1.2;

    const busyPenalty = partner.availabilityStatus === 'busy' ? 3.0 : 0.0;
    const score = distanceKm * 1.0 + currentLoad * 2.5 + busyPenalty;

    candidates.push({ partner, distanceKm, currentLoad, score });
  }

  if (!candidates.length) {
    logger.warn(`AutoDispatch: All candidates are at full capacity or offline for order #${order.orderReference}.`);
    return false;
  }

  // Sort ascending by composite score (lowest score = closest + freest agent)
  candidates.sort((a, b) => a.score - b.score);
  const best = candidates[0];
  if (!best) return false;
  const chosenPartner = best.partner;

  // Resolve assignedBy actor
  const cityAdmin = await User.findOne({
    role: { $in: ['city_admin', 'super_admin', 'admin'] },
    $or: [{ assignedCity: new RegExp(orderCity, 'i') }, { role: 'super_admin' }, { role: 'admin' }],
  })
    .select('_id')
    .lean();
  const assignedByActorId = (cityAdmin?._id || chosenPartner._id) as unknown as mongoose.Types.ObjectId;
  const assignedAt = new Date();

  const partnerPayload = {
    userId: chosenPartner._id,
    name: chosenPartner.name || `Partner ${chosenPartner.phoneE164.slice(-4)}`,
    phoneE164: chosenPartner.phoneE164,
    distanceKm: best.distanceKm,
    latitude: chosenPartner.currentLocation?.latitude ?? 23.8415,
    longitude: chosenPartner.currentLocation?.longitude ?? 79.445,
    assignedAt,
    assignedBy: assignedByActorId,
  };

  const cancelledSellerIds = new Set<string>(
    (Array.isArray(order.subOrders) ? order.subOrders : [])
      .filter((s: any) => s.prepStatus === 'cancelled')
      .map((s: any) => String(s.sellerId)),
  );
  const eligibleStops = Array.isArray(order.pickupStops)
    ? order.pickupStops.filter((stop: any) => {
        if (stop.sellerId && cancelledSellerIds.has(String(stop.sellerId))) return false;
        if (Array.isArray(stop.items) && stop.items.length === 0) return false;
        return true;
      })
    : order.pickupStops;

  let updatedPickupStops = eligibleStops;
  if (
    !isReturn &&
    Array.isArray(eligibleStops) &&
    eligibleStops.length > 1 &&
    isValidCoordinatePair(partnerPayload.latitude, partnerPayload.longitude) &&
    isValidCoordinatePair(order.address?.latitude, order.address?.longitude) &&
    eligibleStops.every((stop: any) => stop.pickedUp || isValidCoordinatePair(stop.latitude, stop.longitude))
  ) {
    const route = calculateRiderPickupRoute({
      riderLocation: { latitude: partnerPayload.latitude, longitude: partnerPayload.longitude },
      shops: eligibleStops.map((stop: any) => ({
        ...(typeof stop.toObject === 'function' ? stop.toObject() : stop),
        sellerId: stop.sellerId ? String(stop.sellerId) : String(stop.stopIndex),
      })),
      customerLocation: { latitude: order.address.latitude, longitude: order.address.longitude },
    });
    const completedStops = eligibleStops.filter((s: any) => s.pickedUp);
    updatedPickupStops = [
      ...completedStops,
      ...route.orderedStops.map((entry, idx) => ({
        ...entry.stop,
        stopIndex: completedStops.length + idx + 1,
      })),
    ];
  } else if (!isReturn && Array.isArray(eligibleStops)) {
    updatedPickupStops = eligibleStops.map((stop: any, idx: number) => ({
      ...(typeof stop.toObject === 'function' ? stop.toObject() : stop),
      stopIndex: idx + 1,
    }));
  }

  const activeItemsCount = Array.isArray(order.items)
    ? order.items.filter((it: any) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || '')).length
    : 1;
  if (!isReturn && activeItemsCount === 0) {
    return false;
  }

  // Atomic assignment lock: prevents duplicate assignments under concurrent Seller readiness updates
  const returnReqLabel = pendingAcceptedReturn
    ? `${pendingAcceptedReturn.returnRequestId || String(pendingAcceptedReturn._id)} (${pendingAcceptedReturn.productName || 'product'})`
    : 'return pickup';

  const atomicFilter: Record<string, unknown> = isReturn
    ? pendingAcceptedReturn?._id
      ? {
          _id: order._id,
          returnRequests: {
            $elemMatch: {
              _id: pendingAcceptedReturn._id,
              status: 'accepted',
              'reverseDeliveryPartner.userId': null,
            },
          },
        }
      : {
          _id: order._id,
          fulfilmentStatus: 'return_accepted',
          $or: [
            { 'returnRequest.reverseDeliveryPartner.userId': { $exists: false } },
            { 'returnRequest.reverseDeliveryPartner.userId': null },
          ],
        }
    : {
        _id: order._id,
        fulfilmentMethod: 'delivery',
        fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_failed'] },
        'subOrders.prepStatus': { $nin: ['placed', 'partially_confirmed', 'confirmed', 'preparing'] },
        'items.itemStatus': { $ne: 'pending_confirmation' },
        $or: [
          { deliveryPartner: { $exists: false } },
          { deliveryPartner: null },
          { 'deliveryPartner.userId': { $exists: false } },
          { 'deliveryPartner.userId': null },
          { fulfilmentStatus: 'delivery_failed' },
        ],
      };

  const atomicUpdate: Record<string, unknown> = isReturn
    ? pendingAcceptedReturn?._id
      ? {
          $set: {
            'returnRequests.$.status': 'partner_assigned',
            'returnRequests.$.reverseDeliveryPartner': partnerPayload,
          },
          $push: {
            'returnRequests.$.auditHistory': {
              status: 'partner_assigned',
              changedAt: assignedAt,
              actorType: 'system',
              note: `Autonomous Reverse Dispatch: ${chosenPartner.name} (${chosenPartner.phoneE164}) assigned for ${returnReqLabel}.`,
            },
            statusHistory: {
              status: 'return_partner_assigned',
              changedAt: assignedAt,
              actorType: 'system',
              note: `Autonomous Reverse Dispatch [${returnReqLabel}]: Nearest available delivery partner ${chosenPartner.name} (${chosenPartner.phoneE164}) auto-assigned (${best.distanceKm.toFixed(1)} km away, load: ${best.currentLoad + 1}/4) for separate product return pickup.`,
            },
          },
        }
      : {
          $set: {
            deliveryPartner: partnerPayload,
            deliveryStatus: 'ASSIGNED',
            fulfilmentStatus: 'return_partner_assigned',
            'returnRequest.status': 'partner_assigned',
            'returnRequest.reverseDeliveryPartner': partnerPayload,
          },
          $push: {
            statusHistory: {
              status: 'return_partner_assigned',
              changedAt: assignedAt,
              actorType: 'system',
              note: `Autonomous Reverse Dispatch: Nearest available delivery partner ${chosenPartner.name} (${chosenPartner.phoneE164}) auto-assigned (${best.distanceKm.toFixed(1)} km away, load: ${best.currentLoad + 1}/4) for reverse pickup.`,
            },
          },
        }
    : {
        $set: {
          deliveryPartner: partnerPayload,
          deliveryStatus: 'ASSIGNED',
          fulfilmentStatus: 'delivery_partner_assigned',
          ...(updatedPickupStops ? { pickupStops: updatedPickupStops } : {}),
        },
        $push: {
          statusHistory: {
            status: 'delivery_partner_assigned',
            changedAt: assignedAt,
            actorType: 'system',
            note: `Autonomous Smart Dispatch: Single Delivery Partner ${chosenPartner.name} (${chosenPartner.phoneE164}) assigned for all ${readiness.activeSellers} active participating seller(s) (${best.distanceKm.toFixed(1)} km away, load: ${best.currentLoad + 1}/4).`,
          },
        },
      };

  const lockedOrder = await Order.findOneAndUpdate(atomicFilter, atomicUpdate, { new: true });
  if (!lockedOrder) {
    // Another concurrent call already assigned a partner or a seller is not ready
    return false;
  }

  if (isReturn && pendingAcceptedReturn?._id) {
    const lockedDoc = lockedOrder as any;
    const assignedRet = Array.isArray(lockedDoc.returnRequests)
      ? lockedDoc.returnRequests.find((r: any) => String(r._id) === String(pendingAcceptedReturn._id))
      : undefined;
    if (assignedRet) {
      syncLegacyReturnRequestSnapshot(lockedDoc, assignedRet);
    }
    const derived = deriveParentFulfilmentStatusFromReturns(lockedDoc);
    if (derived) {
      lockedDoc.fulfilmentStatus = derived;
    }
    await lockedDoc.save().catch(() => null);
  }

  await User.updateOne(
    { _id: chosenPartner._id, role: 'delivery_partner' },
    { $set: { availabilityStatus: 'busy' } },
  ).catch(() => null);

  logger.info(
    `AutoDispatch: Atomically assigned order #${order.orderReference} (${isReturn ? `Reverse ${returnReqLabel}` : 'Forward'}) to ${chosenPartner.name} (${chosenPartner.phoneE164})`,
  );

  try {
    await AuditLog.create([
      {
        actorType: 'system',
        action: isReturn ? 'order.return_partner_auto_assigned' : 'order.auto_dispatched',
        resourceType: 'order',
        resourceId: String(order._id),
        metadata: {
          orderReference: order.orderReference,
          assignedPartnerId: String(chosenPartner._id),
          assignedPartnerName: chosenPartner.name,
          distanceKm: best.distanceKm,
          isReturn,
        },
      },
    ]);
  } catch {
    // Non-blocking audit log
  }

  return true;
}

/**
 * On-demand auto-assignment for a single order by ID
 */
export async function autoAssignOrderById(
  orderId: string | mongoose.Types.ObjectId,
  options?: { excludePartnerIds?: string[] },
): Promise<boolean> {
  const order = await Order.findById(orderId);
  if (!order) return false;
  return autoAssignBestPartnerForOrder(order, options);
}

/**
 * Periodic dispatch scan for all pending forward and reverse orders
 */
export async function autoDispatchPendingOrders(): Promise<number> {
  const unassignedOrders = await Order.find({
    $or: [
      {
        fulfilmentMethod: 'delivery',
        fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_failed'] },
        'subOrders.prepStatus': { $nin: ['placed', 'partially_confirmed', 'confirmed', 'preparing'] },
        'items.itemStatus': { $ne: 'pending_confirmation' },
        $or: [
          { deliveryPartner: { $exists: false } },
          { deliveryPartner: null },
          { 'deliveryPartner.userId': { $exists: false } },
          { 'deliveryPartner.userId': null },
        ],
      },
      {
        fulfilmentStatus: 'return_accepted',
      },
      {
        returnRequests: {
          $elemMatch: {
            status: 'accepted',
            'reverseDeliveryPartner.userId': null,
          },
        },
      },
    ],
  })
    .sort({ createdAt: 1 })
    .limit(25);

  if (!unassignedOrders.length) return 0;

  let dispatchedCount = 0;
  for (const order of unassignedOrders) {
    try {
      let currentOrder: any = order;
      // A single combined Parent Order may have multiple distinct approved Return Requests;
      // assign a separate Return Pickup for each unassigned accepted return.
      const pendingReturnCount = Array.isArray(currentOrder.returnRequests)
        ? currentOrder.returnRequests.filter(
            (r: any) => r.status === 'accepted' && !r.reverseDeliveryPartner?.userId,
          ).length
        : 0;
      const attempts = Math.max(1, pendingReturnCount);
      for (let i = 0; i < attempts; i += 1) {
        if (i > 0) {
          currentOrder = await Order.findById(order._id);
          if (!currentOrder) break;
        }
        const assigned = await autoAssignBestPartnerForOrder(currentOrder);
        if (assigned) {
          dispatchedCount += 1;
        } else {
          break;
        }
      }
    } catch (err) {
      logger.error('AutoDispatch order error', {
        orderId: String(order._id),
        error: String(err),
      });
    }
  }

  if (dispatchedCount > 0) {
    logger.info(`Automated Smart Dispatch: Dispatched ${dispatchedCount} orders to active delivery partners.`);
  }

  return dispatchedCount;
}

export async function monitorSlaAndAutoEscalate(): Promise<number> {
  const reminderCutoff = new Date(Date.now() - PARTNER_REMINDER_MS);
  const pendingAcceptanceOrders = await Order.find({
    fulfilmentMethod: 'delivery',
    fulfilmentStatus: 'delivery_partner_assigned',
    'deliveryPartner.assignedAt': { $lte: reminderCutoff },
  }).select('_id orderReference deliveryPartner createdAt statusHistory');

  if (!pendingAcceptanceOrders.length) return 0;

  const now = Date.now();
  let escalatedCount = 0;

  for (const order of pendingAcceptanceOrders) {
    const orderDoc = order as any;
    const assignedTime = orderDoc.deliveryPartner?.assignedAt
      ? new Date(orderDoc.deliveryPartner.assignedAt).getTime()
      : new Date(orderDoc.createdAt).getTime();

    const elapsed = now - assignedTime;
    const partnerName = orderDoc.deliveryPartner?.name || 'Delivery Partner';

    // At 10 minutes without acceptance: notify City Admin for manual reassignment (DO NOT auto-reassign)
    if (elapsed >= CITY_ADMIN_ESCALATION_MS) {
      const alreadyEscalated = orderDoc.statusHistory?.some((h: any) =>
        h.note?.includes('CITY_ADMIN_ESCALATION_10M'),
      );
      if (!alreadyEscalated) {
        orderDoc.statusHistory.push({
          status: 'delivery_partner_assigned',
          changedAt: new Date(),
          actorType: 'system',
          note: `CITY_ADMIN_ESCALATION_10M: Delivery Partner ${partnerName} has not accepted within 10 minutes. City Admin notified for manual reassignment (auto-reassignment disabled).`,
        });
        await orderDoc.save().catch(() => null);
        escalatedCount += 1;

        await AuditLog.create([
          {
            actorType: 'system',
            action: 'order.partner_acceptance_timeout_city_admin_notified',
            resourceType: 'order',
            resourceId: String(orderDoc._id),
            metadata: {
              orderReference: orderDoc.orderReference,
              partnerId: orderDoc.deliveryPartner?.userId ? String(orderDoc.deliveryPartner.userId) : null,
              elapsedMinutes: Math.round(elapsed / 60000),
            },
          },
        ]).catch(() => null);
      }
    } else if (elapsed >= PARTNER_REMINDER_MS) {
      // At 5 minutes without acceptance: send Partner reminder
      const alreadyReminded = orderDoc.statusHistory?.some((h: any) =>
        h.note?.includes('PARTNER_ACCEPTANCE_REMINDER_5M'),
      );
      if (!alreadyReminded) {
        orderDoc.statusHistory.push({
          status: 'delivery_partner_assigned',
          changedAt: new Date(),
          actorType: 'system',
          note: `PARTNER_ACCEPTANCE_REMINDER_5M: Sent 5-minute acceptance reminder to Delivery Partner ${partnerName}.`,
        });
        await orderDoc.save().catch(() => null);
      }
    }
  }

  return escalatedCount;
}

const SELLER_CONFIRM_WINDOW_MS = 10 * 60 * 1000;
const SELLER_TOTAL_PREP_WINDOW_MS = 30 * 60 * 1000;

export async function processSellerPreparationTimers(): Promise<number> {
  const activeOrders = await Order.find({
    fulfilmentStatus: { $in: ['placed', 'order_confirmed', 'accepted', 'preparing'] },
    'subOrders.0': { $exists: true },
  });
  if (!activeOrders.length) return 0;

  const now = Date.now();
  let updated = 0;

  for (const order of activeOrders) {
    let dirty = false;
    const createdMs = new Date(order.createdAt).getTime();

    for (const sub of order.subOrders) {
      const subAny = sub as any;
      const confirmDeadlineRaw = sub.confirmationDeadlineAt ?? subAny.confirmDeadlineAt;
      const confirmDeadlineMs = confirmDeadlineRaw
        ? new Date(confirmDeadlineRaw).getTime()
        : createdMs + SELLER_CONFIRM_WINDOW_MS;
      const readyDeadlineMs = subAny.readyDeadlineAt
        ? new Date(subAny.readyDeadlineAt).getTime()
        : createdMs + SELLER_TOTAL_PREP_WINDOW_MS;

      if (sub.prepStatus === 'placed' && now >= confirmDeadlineMs) {
        sub.prepStatus = 'cancelled';
        dirty = true;
      } else if ((sub.prepStatus === 'confirmed' || sub.prepStatus === 'preparing') && now >= readyDeadlineMs) {
        sub.prepStatus = 'ready_for_pickup';
        sub.readyAt = new Date(now);
        dirty = true;
      }
    }

    if (dirty) {
      const activeSubs = order.subOrders.filter((s) => !['cancelled', 'unconfirmed_timeout', 'handover_failed'].includes(s.prepStatus));
      if (activeSubs.length > 0 && activeSubs.every((s) => ['ready_for_pickup', 'picked_up'].includes(s.prepStatus))) {
        order.fulfilmentStatus = 'ready_for_pickup';
      }
      await order.save().catch(() => null);
      updated += 1;
    }
  }
  return updated;
}

export async function processSlaAndAutoDispatch(): Promise<void> {
  try {
    await processSellerConfirmationTimeouts();
    await autoDispatchPendingOrders();
    await monitorSlaAndAutoEscalate();
  } catch (error) {
    logger.error('AutoDispatch and SLA worker cycle error', {
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}
