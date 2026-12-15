import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { Order } from '../orders/order.model.js';
import { PenaltyLedger } from '../orders/penaltyLedger.model.js';
import { cityAdminReturnArbitrationSchema, cityAdminResolveDeliveryFailureSchema, orderPaginationQuerySchema } from '../orders/order.schemas.js';
import { resolveOrderSellerPickup } from '../orders/order.controller.js';
import { enqueueOrderStatusNotification } from '../notifications/orderNotification.service.js';
import { CustomerNotification } from '../notifications/customerNotification.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import {
  canAssignDeliveryPartner,
  haversineDistanceKm,
  statusAfterDeliveryPartnerAssignment,
} from '../orders/order.transitions.js';
import { autoAssignBestPartnerForOrder, autoAssignOrderById } from '../orders/autoDispatch.worker.js';
import { evaluateParentOrderReadiness } from '../orders/orderReadiness.js';
import { buildDistrictOrderScope } from './cityAdminActivity.controller.js';
import { Product } from '../catalog/product.model.js';
import {
  deriveParentFulfilmentStatusFromReturns,
  findReturnRequestById,
  generateReturnRequestId,
  returnPickupFeePaise,
  syncLegacyReturnRequestSnapshot,
} from '../orders/returnPolicy.js';

const orderParamsSchema = z.object({ orderId: z.string().regex(/^[a-f\d]{24}$/i) });
const assignPartnerSchema = z.object({
  partnerId: z.string().regex(/^[a-f\d]{24}$/i),
  reassignmentReason: z.string().trim().min(10).max(1000).optional(),
}).strict();

const ACTIVE_TRACKING_STATES = new Set([
  'delivery_partner_assigned',
  'out_for_pickup',
  'picked_up',
  'out_for_delivery',
  'return_partner_assigned',
  'return_picked_up',
]);

const COMPLETED_TRACKING_STATES = new Set([
  'delivered',
  'completed',
  'return_delivered_to_seller',
  'ready_for_refund',
  'refund_completed',
]);

function cityScope(req: Parameters<RequestHandler>[0]): string {
  const city = req.user?.assignedCity?.trim();
  if (!city) throw new AppError(403, 'CITY_SCOPE_REQUIRED', 'This City Admin account has no assigned city.');
  return city;
}

function cityFilter(city: string): RegExp {
  return new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

function localityMatches(localities: string[], locality: string): boolean {
  return localities.some((eligible) => eligible.localeCompare(locality, undefined, { sensitivity: 'accent' }) === 0);
}

export const getCityAdminOrder: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { orderId } = orderParamsSchema.parse(req.params);
  const { scopeFilter, sellerShopNames } = await buildDistrictOrderScope(city);
  const order = await Order.findOne({ $and: [{ _id: orderId }, scopeFilter] }).lean();
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found in your assigned city.');

  const sellerIds = [
    ...new Set(
      [
        ...order.items.map((item) => item.sellerId?.toString()),
        ...(order.subOrders || []).map((s) => s.sellerId?.toString()),
        order.sellerPickup?.sellerId?.toString(),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const productIds = [...new Set(order.items.map((it) => String(it.productId)).filter(Boolean))];
  const historyActorIds = [
    ...new Set(
      (order.statusHistory || [])
        .map((h) => (h.actorId ? String(h.actorId) : ''))
        .filter((id) => mongoose.Types.ObjectId.isValid(id)),
    ),
  ];

  const [sellers, sellerApps, sellerPickup, products, historyActors] = await Promise.all([
    sellerIds.length ? User.find({ _id: { $in: sellerIds } }).select('name phoneE164').lean() : Promise.resolve([]),
    sellerIds.length
      ? SellerApplication.find({ sellerId: { $in: sellerIds }, status: 'approved' })
          .select('sellerId shgName representative phoneE164 pickupAddress registeredAddress')
          .lean()
      : Promise.resolve([]),
    resolveOrderSellerPickup(order),
    productIds.length ? Product.find({ _id: { $in: productIds } }).select('_id imageUrls variants').lean() : Promise.resolve([]),
    historyActorIds.length ? User.find({ _id: { $in: historyActorIds } }).select('_id name role').lean() : Promise.resolve([]),
  ]);

  const appBySeller = new Map(sellerApps.map((app) => [String(app.sellerId), app]));
  const userBySeller = new Map(sellers.map((s) => [String(s._id), s]));
  const productImgMap = new Map(products.map((p) => [String(p._id), p.imageUrls?.[0] || '']));
  const actorMap = new Map(historyActors.map((a) => [String(a._id), a]));

  const enrichedItems = order.items.map((item: any) => {
    const sid = item.sellerId ? String(item.sellerId) : sellerPickup.sellerId || '';
    const app = appBySeller.get(sid);
    const u = userBySeller.get(sid);
    const shopName = app?.shgName || sellerShopNames.get(sid) || u?.name || sellerPickup.sellerName || 'Seller';
    const variantObj = item.variantAttributes instanceof Map ? Object.fromEntries(item.variantAttributes) : item.variantAttributes;
    return {
      ...item,
      imageUrl: item.imageUrl || productImgMap.get(String(item.productId)) || undefined,
      variantAttributes: variantObj,
      sellerName: shopName,
    };
  });

  // Build structured Seller-wise breakdown (whether subOrders[] was populated or single-seller)
  const stopBySeller = new Map((order.pickupStops || []).map((st) => [st.sellerId ? String(st.sellerId) : '', st]));
  const sellerBreakdown = (
    order.subOrders && order.subOrders.length > 0
      ? order.subOrders
      : [
          {
            _id: order._id,
            sellerId: order.sellerPickup?.sellerId || order.items[0]?.sellerId,
            sellerName: sellerPickup.sellerName,
            shopAddress: sellerPickup.address,
            subtotalPaise: order.subtotalPaise,
            itemCount: order.items.reduce((s, i) => s + i.quantity, 0),
            prepStatus: ['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup'].includes(order.fulfilmentStatus)
              ? 'ready_for_pickup'
              : ['picked_up', 'out_for_delivery', 'delivered', 'completed'].includes(order.fulfilmentStatus)
                ? 'picked_up'
                : order.fulfilmentStatus === 'cancelled'
                  ? 'cancelled'
                  : 'preparing',
          },
        ]
  ).map((sub: any) => {
    const sid = sub.sellerId ? String(sub.sellerId) : '';
    const app = appBySeller.get(sid);
    const u = userBySeller.get(sid);
    const stop = stopBySeller.get(sid);
    const myItems = enrichedItems.filter((it: any) =>
      sid && it.sellerId ? String(it.sellerId) === sid : true,
    );
    return {
      subOrderId: String(sub._id || sid || '1'),
      sellerId: sid,
      shopName: sub.sellerName || app?.shgName || sellerShopNames.get(sid) || u?.name || 'Local Shop',
      sellerOwnerName: app?.representative || u?.name || sub.sellerName || 'Seller',
      phoneE164: stop?.phoneE164 || app?.phoneE164 || u?.phoneE164 || sellerPickup.phoneE164 || undefined,
      shopAddress: sub.shopAddress || stop?.address || (app as any)?.pickupAddress || sellerPickup.address || undefined,
      prepStatus: sub.prepStatus || 'placed',
      pickedUp: Boolean(stop?.pickedUp || sub.prepStatus === 'picked_up'),
      pickedUpAt: stop?.pickedUpAt || sub.pickedUpAt || undefined,
      subtotalPaise: myItems.reduce((sum: number, i: any) => sum + (i.lineTotalPaise || 0), 0) || sub.subtotalPaise || 0,
      items: myItems,
    };
  });

  // Build complete chronological Order Activity Timeline with previousStatus -> newStatus & actor
  const rawHistory = [...(order.statusHistory || [])].sort(
    (a, b) => new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime(),
  );
  const activityTimeline = rawHistory.map((entry, idx) => {
    const prev = idx > 0 ? rawHistory[idx - 1]?.status : 'none';
    const actorIdStr = entry.actorId ? String(entry.actorId) : '';
    const actor = actorMap.get(actorIdStr);
    const shopLabel = sellerShopNames.get(actorIdStr);
    const actorName =
      entry.actorType === 'system'
        ? 'Quicky Dispatch System'
        : shopLabel || actor?.name || (actorIdStr === String(order.customerId) ? order.customerName : 'Authorized User');
    const actorRole = entry.actorType === 'system' ? 'system' : actor?.role || 'user';
    return {
      index: idx + 1,
      changedAt: entry.changedAt,
      previousStatus: prev || 'none',
      newStatus: entry.status,
      actorName,
      actorRole,
      note: entry.note || `Order moved to ${entry.status.replaceAll('_', ' ')}.`,
    };
  });

  const readiness = evaluateParentOrderReadiness(order as any);

  sendData(res, {
    ...order,
    sellerPickup,
    items: enrichedItems,
    sellerBreakdown,
    readiness,
    activityTimeline,
  });
};

export const trackCityAdminOrderPartner: RequestHandler = async (req, res) => {
  const { orderId } = orderParamsSchema.parse(req.params);
  let query: Record<string, unknown> = { _id: orderId };
  if (req.user?.role === 'city_admin') {
    const city = cityScope(req);
    const { scopeFilter } = await buildDistrictOrderScope(city);
    query = { $and: [{ _id: orderId }, scopeFilter] };
  }
  const order = await Order.findOne(query).lean();
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

  const sellerPickup = await resolveOrderSellerPickup(order);
  const sellerNode = {
    sellerName: sellerPickup.sellerName,
    phoneE164: sellerPickup.phoneE164,
    address: sellerPickup.address,
    city: sellerPickup.city,
    latitude: sellerPickup.latitude ?? 23.8388,
    longitude: sellerPickup.longitude ?? 79.4422,
  };
  const customerNode = {
    name: order.address?.name || order.customerName,
    phoneE164: order.address?.phoneE164 || order.customerPhoneE164,
    address: order.address?.formattedAddress || [order.address?.addressLine1, order.address?.locality, order.address?.city, order.address?.postalCode].filter(Boolean).join(', ') || 'Customer Address',
    locality: order.address?.locality || 'Damoh',
    city: order.address?.city || sellerPickup.city || 'Damoh',
    latitude: order.address?.latitude ?? 23.8342,
    longitude: order.address?.longitude ?? 79.4385,
  };

  const isReverseCompleted = ['return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(order.fulfilmentStatus);
  const isCompleted = COMPLETED_TRACKING_STATES.has(order.fulfilmentStatus);
  const isActive = ACTIVE_TRACKING_STATES.has(order.fulfilmentStatus) && Boolean(order.deliveryPartner);

  if (isCompleted || !isActive) {
    const deliveredEvent = [...(order.statusHistory ?? [])].reverse().find((e) => COMPLETED_TRACKING_STATES.has(e.status));
    const terminalLat = isReverseCompleted
      ? sellerNode.latitude
      : isCompleted
        ? customerNode.latitude
        : (order.deliveryPartner?.latitude ?? sellerNode.latitude);
    const terminalLng = isReverseCompleted
      ? sellerNode.longitude
      : isCompleted
        ? customerNode.longitude
        : (order.deliveryPartner?.longitude ?? sellerNode.longitude);

    sendData(res, {
      orderId: String(order._id),
      orderReference: order.orderReference,
      fulfilmentStatus: order.fulfilmentStatus,
      streamStatus: 'GPS_STREAM_INACTIVE' as const,
      active: false,
      terminatedReason: isReverseCompleted
        ? 'RETURN_DELIVERED_TO_SELLER'
        : isCompleted
          ? 'ORDER_DELIVERED'
          : 'NOT_IN_ACTIVE_TRANSIT',
      terminatedAt: deliveredEvent?.changedAt ? new Date(deliveredEvent.changedAt).toISOString() : new Date().toISOString(),
      sellerNode,
      customerNode,
      partnerLocation: order.deliveryPartner
        ? {
            partnerId: order.deliveryPartner.userId ? String(order.deliveryPartner.userId) : undefined,
            name: order.deliveryPartner.name,
            phoneE164: order.deliveryPartner.phoneE164,
            latitude: terminalLat,
            longitude: terminalLng,
            frozen: true,
            updatedAt: deliveredEvent?.changedAt ? new Date(deliveredEvent.changedAt).toISOString() : new Date().toISOString(),
          }
        : null,
      distanceToSellerKm: isReverseCompleted
        ? 0
        : isCompleted
          ? (haversineDistanceKm(sellerNode.latitude, sellerNode.longitude, customerNode.latitude, customerNode.longitude) ?? 0)
          : 0,
      distanceToCustomerKm: isReverseCompleted
        ? (haversineDistanceKm(sellerNode.latitude, sellerNode.longitude, customerNode.latitude, customerNode.longitude) ?? 0)
        : 0,
      estimatedEtaMinutes: 0,
      signalQuality: 'terminated' as const,
    });
    return;
  }

  const partnerUser = order.deliveryPartner?.userId
    ? await User.findById(order.deliveryPartner.userId).select('name phoneE164 isOnline availabilityStatus currentLocation').lean()
    : null;

  const lastUpdated = partnerUser?.currentLocation?.updatedAt ? new Date(partnerUser.currentLocation.updatedAt) : null;
  const isFreshSignal = Boolean(lastUpdated && Date.now() - lastUpdated.getTime() < 5 * 60_000);

  let partnerLat = partnerUser?.currentLocation?.latitude ?? order.deliveryPartner?.latitude;
  let partnerLng = partnerUser?.currentLocation?.longitude ?? order.deliveryPartner?.longitude;
  let signalQuality: 'live' | 'fallback_checkpoint' = isFreshSignal ? 'live' : 'fallback_checkpoint';

  if (partnerLat == null || partnerLng == null) {
    signalQuality = 'fallback_checkpoint';
    if (order.fulfilmentStatus === 'delivery_partner_assigned' || order.fulfilmentStatus === 'out_for_pickup') {
      partnerLat = sellerNode.latitude + 0.0025;
      partnerLng = sellerNode.longitude + 0.0025;
    } else if (order.fulfilmentStatus === 'picked_up') {
      partnerLat = sellerNode.latitude;
      partnerLng = sellerNode.longitude;
    } else if (order.fulfilmentStatus === 'return_partner_assigned') {
      partnerLat = customerNode.latitude + 0.002;
      partnerLng = customerNode.longitude + 0.002;
    } else {
      partnerLat = (sellerNode.latitude + customerNode.latitude) / 2;
      partnerLng = (sellerNode.longitude + customerNode.longitude) / 2;
    }
  }

  const distanceToSellerKm = haversineDistanceKm(partnerLat, partnerLng, sellerNode.latitude, sellerNode.longitude) ?? 0;
  const distanceToCustomerKm = haversineDistanceKm(partnerLat, partnerLng, customerNode.latitude, customerNode.longitude) ?? 0;
  const isReverseActive = ['return_partner_assigned', 'return_picked_up'].includes(order.fulfilmentStatus);
  const remainingKm = isReverseActive
    ? order.fulfilmentStatus === 'return_partner_assigned'
      ? distanceToCustomerKm + (haversineDistanceKm(customerNode.latitude, customerNode.longitude, sellerNode.latitude, sellerNode.longitude) ?? 0)
      : distanceToSellerKm
    : ['delivery_partner_assigned', 'out_for_pickup'].includes(order.fulfilmentStatus)
      ? distanceToSellerKm + (haversineDistanceKm(sellerNode.latitude, sellerNode.longitude, customerNode.latitude, customerNode.longitude) ?? 0)
      : distanceToCustomerKm;
  const estimatedEtaMinutes = Math.max(2, Math.round((remainingKm / 22) * 60));

  sendData(res, {
    orderId: String(order._id),
    orderReference: order.orderReference,
    fulfilmentStatus: order.fulfilmentStatus,
    streamStatus: 'GPS_STREAM_ACTIVE' as const,
    active: true,
    sellerNode,
    customerNode,
    partnerLocation: {
      partnerId: order.deliveryPartner?.userId ? String(order.deliveryPartner.userId) : undefined,
      name: partnerUser?.name || order.deliveryPartner?.name || 'Delivery Partner',
      phoneE164: partnerUser?.phoneE164 || order.deliveryPartner?.phoneE164 || '',
      latitude: partnerLat,
      longitude: partnerLng,
      frozen: false,
      updatedAt: lastUpdated ? lastUpdated.toISOString() : new Date().toISOString(),
    },
    distanceToSellerKm,
    distanceToCustomerKm,
    estimatedEtaMinutes,
    signalQuality,
  });
};

export const assignCityAdminDeliveryPartner: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { orderId } = orderParamsSchema.parse(req.params);
  const { partnerId, reassignmentReason } = assignPartnerSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let updated;

  try {
    updated = await session.withTransaction(async () => {
      const { scopeFilter } = await buildDistrictOrderScope(city);
      const order = await Order.findOne({ $and: [{ _id: orderId }, scopeFilter] }).session(session);
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found in your assigned city.');
      if (order.fulfilmentMethod !== 'delivery' || !canAssignDeliveryPartner(order.fulfilmentStatus, Boolean(order.deliveryPartner))) {
        throw new AppError(409, 'DELIVERY_PARTNER_NOT_ALLOWED', 'Delivery partner can only be assigned once all sellers mark the order Ready for Pickup, or reassigned after a failed delivery.');
      }
      const readiness = evaluateParentOrderReadiness(order as any);
      if (!readiness.allSellersReady) {
        throw new AppError(
          409,
          'SELLERS_NOT_ALL_READY',
          `Cannot assign a Delivery Partner yet: only ${readiness.readySellers} of ${readiness.totalSellers} participating sellers are Ready for Pickup. Wait until every seller is ready.`,
        );
      }
      if (order.deliveryPartner && !reassignmentReason) {
        throw new AppError(400, 'REASSIGNMENT_REASON_REQUIRED', 'A reason is required to reassign a delivery partner.');
      }
      if (!order.address?.locality) throw new AppError(409, 'DELIVERY_LOCALITY_REQUIRED', 'A locality is required to check partner eligibility.');

      const partner = await User.findOne({
        _id: partnerId,
        role: 'delivery_partner',
        status: 'active',
        $or: [{ assignedCity: cityFilter(city) }, { assignedCity: { $exists: false } }, { assignedCity: null }, { assignedCity: '' }],
      })
        .select('_id name phoneE164 serviceableLocalities assignedCity isOnline availabilityStatus currentLocation')
        .session(session)
        .lean();
      if (!partner) throw new AppError(404, 'DELIVERY_PARTNER_NOT_FOUND', 'No active delivery partner for this city was found.');
      if (partner.isOnline === false || partner.availabilityStatus === 'offline') {
        throw new AppError(409, 'PARTNER_OFFLINE', 'The selected delivery partner is currently offline. Please select an ONLINE and AVAILABLE partner.');
      }
      // Quicky Rule: No fixed delivery partner zones within Damoh municipal service boundaries.
      // Any verified active delivery partner assigned to Damoh can be assigned across all localities.

      const resolvedPickup = await resolveOrderSellerPickup(order.toObject());
      order.sellerPickup = {
        ...(resolvedPickup.sellerId ? { sellerId: new mongoose.Types.ObjectId(resolvedPickup.sellerId) } : {}),
        sellerName: resolvedPickup.sellerName,
        ...(resolvedPickup.phoneE164 ? { phoneE164: resolvedPickup.phoneE164 } : {}),
        address: resolvedPickup.address,
        city: resolvedPickup.city,
        latitude: resolvedPickup.latitude,
        longitude: resolvedPickup.longitude,
        ...(resolvedPickup.hasGst !== undefined ? { hasGst: resolvedPickup.hasGst } : {}),
        ...(resolvedPickup.taxType ? { taxType: resolvedPickup.taxType } : {}),
        ...(resolvedPickup.gstin ? { gstin: resolvedPickup.gstin } : {}),
        ...(resolvedPickup.enrolmentId ? { enrolmentId: resolvedPickup.enrolmentId } : {}),
        ...(resolvedPickup.panNumber ? { panNumber: resolvedPickup.panNumber } : {}),
      };

      const partnerLat = partner.currentLocation?.latitude ?? 23.8415;
      const partnerLng = partner.currentLocation?.longitude ?? 79.445;
      const distanceKm = haversineDistanceKm(
        resolvedPickup.latitude,
        resolvedPickup.longitude,
        partnerLat,
        partnerLng,
      );

      const priorAssignment = order.deliveryPartner;
      if (priorAssignment) {
        order.deliveryPartnerHistory.push({
          ...(priorAssignment.userId ? { userId: priorAssignment.userId } : {}),
          name: priorAssignment.name,
          phoneE164: priorAssignment.phoneE164,
          assignedAt: priorAssignment.assignedAt,
          assignedBy: priorAssignment.assignedBy,
          unassignedAt: new Date(),
          unassignedBy: new mongoose.Types.ObjectId(actorId),
          changeReason: reassignmentReason,
        });
      }
      order.deliveryPartner = {
        userId: partner._id,
        name: partner.name || 'Delivery Partner',
        phoneE164: partner.phoneE164,
        distanceKm,
        latitude: partnerLat,
        longitude: partnerLng,
        assignedAt: new Date(),
        assignedBy: new mongoose.Types.ObjectId(actorId),
      };

      order.deliveryStatus = 'ASSIGNED';
      if (order.fulfilmentStatus === 'delivery_failed' || (order as any).deliveryStatus === 'ESCALATED_TO_ADMIN') {
        order.fulfilmentStatus = statusAfterDeliveryPartnerAssignment(order.fulfilmentStatus);
        order.adminResolution = {
          resolvedBy: new mongoose.Types.ObjectId(actorId),
          resolvedAt: new Date(),
          action: 'REASSIGN_NEW_RIDER',
          adminNotes: reassignmentReason || 'Reassigned to new delivery partner by City Admin',
        };
        order.statusHistory.push({
          status: order.fulfilmentStatus,
          changedAt: new Date(),
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(actorId),
          note: reassignmentReason || 'Partner reassigned after delivery failed.',
        });
      } else {
        order.fulfilmentStatus = 'delivery_partner_assigned';
        order.statusHistory.push({
          status: 'delivery_partner_assigned',
          changedAt: new Date(),
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(actorId),
          note: `Delivery Partner (${partner.name || 'Partner'}) assigned by City Admin — Proximity: ${distanceKm} km from Seller, Status: ONLINE & AVAILABLE.`,
        });
      }

      await order.save({ session });
      await User.updateOne(
        { _id: partner._id },
        {
          $set: {
            isOnline: true,
            availabilityStatus: 'busy',
            currentLocation: {
              latitude: partnerLat,
              longitude: partnerLng,
              updatedAt: new Date(),
            },
          },
        },
        { session },
      );
      await enqueueOrderStatusNotification(order, order.fulfilmentStatus, session);
      await AuditLog.create([{
        actorId,
        action: priorAssignment ? 'order.city_admin_delivery_partner_reassigned' : 'order.city_admin_delivery_partner_assigned',
        resourceType: 'order',
        resourceId: order.id,
        metadata: {
          city,
          partnerId: partner._id.toString(),
          distanceKm,
          fulfilmentStatus: order.fulfilmentStatus,
          ...(reassignmentReason ? { reassignmentReason } : {}),
        },
      }], { session });
      return order;
    });
  } finally {
    await session.endSession();
  }
  if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'The delivery partner could not be assigned.');
  sendData(res, updated);
};

export const arbitrateCityAdminReturnDispute: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { orderId } = orderParamsSchema.parse(req.params);
  const input = cityAdminReturnArbitrationSchema.parse(req.body);
  const actorId = authenticatedUserId(req);

  const { scopeFilter } = await buildDistrictOrderScope(city);
  const order = await Order.findOne({ $and: [{ _id: orderId }, scopeFilter] });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found in your assigned city.');

  const targetReturn = input.returnId
    ? findReturnRequestById(order, input.returnId)
    : (order.returnRequests || []).find((r: any) => r.status === 'requested') || order.returnRequest;

  if (!targetReturn || targetReturn.status !== 'requested') {
    throw new AppError(409, 'RETURN_ARBITRATION_NOT_ALLOWED', 'Only pending Return Requests in REQUESTED state can be reviewed by City Admin.');
  }
  if (!targetReturn.returnRequestId) {
    const idx = Array.isArray(order.returnRequests)
      ? Math.max(0, order.returnRequests.findIndex((r: any) => String(r._id) === String(targetReturn._id)))
      : 0;
    targetReturn.returnRequestId = generateReturnRequestId(order.orderReference, idx + 1);
  }

  const resolvedPickup = await resolveOrderSellerPickup(order.toObject());
  const extraPenaltyPaise = Math.round((input.penaltyAmountRupees ?? 0) * 100);
  const faultAttribution = input.decision === 'approved' ? (input.faultAttribution ?? 'no_fault') : 'no_fault';
  // Quicky Policy: On seller_fault returns, the Seller automatically bears the reverse pickup fee
  // (₹10 up to 3 km + ₹5/started km) plus any optional additional penalty logged by City Admin.
  const autoReturnPickupFeePaise =
    input.decision === 'approved' && faultAttribution === 'seller_fault'
      ? returnPickupFeePaise(order.deliveryDistanceKm ?? 0)
      : 0;
  const penaltyPaise = autoReturnPickupFeePaise + extraPenaltyPaise;

  let createdLedgerId: mongoose.Types.ObjectId | undefined;
  let penaltyPartyId: mongoose.Types.ObjectId | undefined;

  if (input.decision === 'approved' && faultAttribution === 'seller_fault' && penaltyPaise > 0) {
    const sellerIdStr =
      targetReturn.sellerId?.toString() ||
      resolvedPickup.sellerId ||
      order.items.find((i) => i.sellerId)?.sellerId?.toString();
    if (sellerIdStr) {
      penaltyPartyId = new mongoose.Types.ObjectId(sellerIdStr);
      const distanceLabel =
        typeof order.deliveryDistanceKm === 'number' && order.deliveryDistanceKm > 0
          ? ` (${order.deliveryDistanceKm.toFixed(1)} km)`
          : '';
      const feeBreakdown =
        extraPenaltyPaise > 0
          ? `Seller-fault return pickup fee ₹${(autoReturnPickupFeePaise / 100).toFixed(2)}${distanceLabel} + penalty ₹${(extraPenaltyPaise / 100).toFixed(2)}`
          : `Seller-fault return pickup fee ₹${(autoReturnPickupFeePaise / 100).toFixed(2)}${distanceLabel}`;
      const ledgerEntry = await PenaltyLedger.create({
        orderId: order._id,
        orderReference: order.orderReference,
        city,
        partyType: 'seller',
        partyId: penaltyPartyId,
        partyName: targetReturn.sellerName || resolvedPickup.sellerName || 'Quicky Seller',
        penaltyAmountPaise: penaltyPaise,
        reason: `${feeBreakdown} on ${targetReturn.returnRequestId || `Order #${order.orderReference}`} (${targetReturn.productName || 'Product'}): ${input.reviewNote}`,
        faultType: 'seller_fault',
        cityAdminId: new mongoose.Types.ObjectId(actorId),
        settlementStatus: 'SELLER_PENALTY_PENDING',
      });
      createdLedgerId = ledgerEntry._id;
    }
  }

  const nextStatus: 'return_accepted' | 'return_rejected' = input.decision === 'approved' ? 'return_accepted' : 'return_rejected';
  const now = new Date();
  targetReturn.status = input.decision === 'approved' ? 'accepted' : 'rejected';
  targetReturn.arbitration = {
    decision: input.decision,
    faultAttribution,
    penaltyAmountPaise: penaltyPaise,
    ...(penaltyPartyId ? { penaltyPartyId } : {}),
    ...(createdLedgerId ? { penaltyLedgerId: createdLedgerId } : {}),
    reviewNote: input.reviewNote,
    reviewedBy: new mongoose.Types.ObjectId(actorId),
    reviewedAt: now,
  };
  if (!Array.isArray(targetReturn.auditHistory)) targetReturn.auditHistory = [];
  targetReturn.auditHistory.push({
    status: targetReturn.status,
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note:
      input.decision === 'approved'
        ? `City Admin approved return (${faultAttribution.replaceAll('_', ' ')}): ${input.reviewNote}`
        : `City Admin rejected return: ${input.reviewNote}`,
  });

  const faultLabel =
    faultAttribution === 'seller_fault'
      ? 'Seller Fault (Seller pays return charge; full eligible refund)'
      : faultAttribution === 'customer_fault'
        ? 'Customer Fault (₹10/3 km + ₹5/started km + ₹5 Quicky commission deducted)'
        : 'Standard Review';
  const penaltySummaryText =
    input.decision === 'approved'
      ? ` | ${faultLabel}${penaltyPaise > 0 ? ` · Penalty ₹${(penaltyPaise / 100).toFixed(2)} logged` : ''}`
      : '';

  const rrPrefix = targetReturn.returnRequestId ? `${targetReturn.returnRequestId} (${targetReturn.productName || 'Product'}) — ` : '';
  order.statusHistory.push({
    status: nextStatus,
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note:
      input.decision === 'approved'
        ? `${rrPrefix}Return Approved by City Admin: ${input.reviewNote}${penaltySummaryText}`
        : `${rrPrefix}Return Rejected by City Admin: ${input.reviewNote}`,
  });

  // Autonomous Reverse Partner Fetch & Auto-Assignment specifically for THIS Return Request
  let assignedPartnerId: mongoose.Types.ObjectId | null = null;
  if (input.decision === 'approved') {
    const customerLat = order.address?.latitude ?? 23.8342;
    const customerLng = order.address?.longitude ?? 79.4385;
    const onlinePartners = await User.find({
      role: 'delivery_partner',
      status: 'active',
      isOnline: true,
      availabilityStatus: { $ne: 'offline' },
      $or: [
        { assignedCity: cityFilter(city) },
        { assignedCity: { $exists: false } },
        { assignedCity: null },
        { assignedCity: '' },
      ],
    }).select('_id name phoneE164 currentLocation serviceableLocalities').lean();

    let closestPartner: (typeof onlinePartners)[0] | null = null;
    let shortestDist = Infinity;

    for (const p of onlinePartners) {
      const pLat = p.currentLocation?.latitude ?? 23.8415;
      const pLng = p.currentLocation?.longitude ?? 79.445;
      const dist = haversineDistanceKm(customerLat, customerLng, pLat, pLng) ?? 999;
      if (dist < shortestDist) {
        shortestDist = dist;
        closestPartner = p;
      }
    }

    if (closestPartner) {
      assignedPartnerId = closestPartner._id;
      const reversePartnerPayload = {
        userId: closestPartner._id,
        name: closestPartner.name || 'Delivery Partner',
        phoneE164: closestPartner.phoneE164,
        distanceKm: shortestDist,
        latitude: closestPartner.currentLocation?.latitude ?? 23.8415,
        longitude: closestPartner.currentLocation?.longitude ?? 79.445,
        assignedAt: now,
        assignedBy: new mongoose.Types.ObjectId(actorId),
      };
      targetReturn.status = 'partner_assigned';
      targetReturn.reverseDeliveryPartner = reversePartnerPayload;
      targetReturn.auditHistory.push({
        status: 'partner_assigned',
        changedAt: now,
        actorType: 'system',
        note: `Return Pickup Partner Assigned: ${closestPartner.name} (${shortestDist.toFixed(1)} km away) for ${targetReturn.productName || 'product'}.`,
      });
      order.deliveryPartner = reversePartnerPayload;
      order.statusHistory.push({
        status: 'return_partner_assigned',
        changedAt: now,
        actorType: 'system',
        note: `${rrPrefix}Return Pickup Partner Assigned: ${closestPartner.name} (${shortestDist.toFixed(1)} km away).`,
      });
    }
  }

  syncLegacyReturnRequestSnapshot(order, targetReturn);
  if (!Array.isArray(order.returnRequests) || order.returnRequests.length === 0) {
    order.markModified('returnRequest');
  }
  order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;

  await order.save();
  if (assignedPartnerId) {
    await User.updateOne(
      { _id: assignedPartnerId },
      { $set: { isOnline: true, availabilityStatus: 'busy' } },
    ).catch(() => null);
  }
  if (input.decision === 'approved' && targetReturn.status === 'accepted') {
    await autoAssignBestPartnerForOrder(order).catch(() => null);
  }
  if (order.customerId) {
    await CustomerNotification.create({
      userId: order.customerId,
      category: 'cancellation_refund',
      title:
        input.decision === 'approved'
          ? `Return Approved (${targetReturn.returnRequestId || `#${order.orderReference}`})`
          : `Return Request Rejected (${targetReturn.returnRequestId || `#${order.orderReference}`})`,
      body:
        input.decision === 'approved'
          ? `City Admin approved your return request for ${targetReturn.productName || 'your item'} (${faultLabel}). A Delivery Partner is assigned for pickup. Refund is processed after Seller receipt and City Admin final verification.`
          : `City Admin reviewed your return request for ${targetReturn.productName || 'your item'} and could not approve it. Reason: ${input.reviewNote}`,
      orderId: order._id,
      orderReference: order.orderReference,
    }).catch(() => {});
  }
  await AuditLog.create({
    actorId,
    action: `order.return_${input.decision}`,
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      returnRequestId: targetReturn.returnRequestId || String(targetReturn._id),
      productName: targetReturn.productName,
      orderReference: order.orderReference,
      faultAttribution,
      penaltyAmountPaise: penaltyPaise,
      ...(createdLedgerId ? { penaltyLedgerId: String(createdLedgerId) } : {}),
    },
  });

  sendData(res, {
    ...order.toObject(),
    sellerPickup: resolvedPickup,
  });
};

export const assignCityAdminReverseDeliveryPartner: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { orderId } = orderParamsSchema.parse(req.params);
  const { partnerId, returnId, note } = z.object({
    partnerId: z.string().regex(/^[a-f\d]{24}$/i),
    returnId: z.string().trim().min(3).max(64).optional(),
    note: z.string().trim().max(500).optional(),
  }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);

  const { scopeFilter } = await buildDistrictOrderScope(city);
  const order = await Order.findOne({ $and: [{ _id: orderId }, scopeFilter] });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found in your assigned city.');

  const targetReturn = returnId
    ? findReturnRequestById(order, returnId)
    : (order.returnRequests || []).find((r: any) => ['accepted', 'partner_assigned'].includes(r.status)) || order.returnRequest;

  if (!targetReturn || !['accepted', 'partner_assigned'].includes(targetReturn.status)) {
    throw new AppError(409, 'REVERSE_PARTNER_NOT_ALLOWED', 'Only approved return requests can be assigned a reverse pickup partner.');
  }

  const partner = await User.findOne({
    _id: partnerId,
    role: 'delivery_partner',
    status: 'active',
  }).select('_id name phoneE164 isOnline availabilityStatus currentLocation').lean();

  if (!partner) throw new AppError(404, 'DELIVERY_PARTNER_NOT_FOUND', 'Active delivery partner not found.');
  if (partner.isOnline === false || partner.availabilityStatus === 'offline') {
    throw new AppError(409, 'PARTNER_OFFLINE', 'Select an ONLINE & AVAILABLE delivery partner for reverse pickup.');
  }

  const resolvedPickup = await resolveOrderSellerPickup(order.toObject());
  const customerLat = order.address?.latitude ?? 23.8342;
  const customerLng = order.address?.longitude ?? 79.4385;
  const partnerLat = partner.currentLocation?.latitude ?? 23.8415;
  const partnerLng = partner.currentLocation?.longitude ?? 79.445;
  const distanceKm = haversineDistanceKm(customerLat, customerLng, partnerLat, partnerLng);
  const now = new Date();

  const partnerPayload = {
    userId: partner._id,
    name: partner.name || 'Delivery Partner',
    phoneE164: partner.phoneE164,
    distanceKm,
    latitude: partnerLat,
    longitude: partnerLng,
    assignedAt: now,
    assignedBy: new mongoose.Types.ObjectId(actorId),
  };

  targetReturn.status = 'partner_assigned';
  targetReturn.reverseDeliveryPartner = partnerPayload;
  if (!Array.isArray(targetReturn.auditHistory)) targetReturn.auditHistory = [];
  targetReturn.auditHistory.push({
    status: 'partner_assigned',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note: note || `Reverse Logistics Partner (${partner.name || 'Partner'}) assigned for ${targetReturn.productName || 'product'} (${distanceKm} km away).`,
  });

  order.deliveryPartner = partnerPayload;
  syncLegacyReturnRequestSnapshot(order, targetReturn);
  order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;

  order.statusHistory.push({
    status: 'return_partner_assigned',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note: note || `${targetReturn.returnRequestId ? `${targetReturn.returnRequestId} — ` : ''}Reverse Logistics Partner (${partner.name || 'Partner'}) assigned for return pickup of ${targetReturn.productName || 'product'} (${distanceKm} km away).`,
  });

  await order.save();
  await User.updateOne(
    { _id: partner._id },
    {
      $set: {
        isOnline: true,
        availabilityStatus: 'busy',
      },
    },
  );

  await AuditLog.create({
    actorId,
    action: 'order.reverse_partner_assigned',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      returnRequestId: targetReturn.returnRequestId || String(targetReturn._id),
      productName: targetReturn.productName,
      orderReference: order.orderReference,
      partnerId: String(partner._id),
      distanceKm,
    },
  });

  sendData(res, {
    ...order.toObject(),
    sellerPickup: resolvedPickup,
  });
};

export const escalateCityAdminOrderRefund: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { orderId } = orderParamsSchema.parse(req.params);
  const { note, returnId, exceptionalResolution } = z.object({
    note: z.string().trim().max(500).optional(),
    returnId: z.string().trim().min(3).max(64).optional(),
    exceptionalResolution: z.boolean().optional(),
  }).strict().parse(req.body ?? {});
  const actorId = authenticatedUserId(req);

  const { scopeFilter } = await buildDistrictOrderScope(city);
  const order = await Order.findOne({ $and: [{ _id: orderId }, scopeFilter] });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found in your assigned city.');
  const targetReturn = returnId
    ? findReturnRequestById(order, returnId)
    : (order.returnRequests || []).find((r: any) => ['delivered_to_seller', 'seller_refused'].includes(r.status)) ||
      order.returnRequest ||
      (order.returnRequests || [])[0];
  if (!targetReturn) {
    throw new AppError(409, 'REFUND_ESCALATION_NOT_ALLOWED', 'No return request found on this order.');
  }
  if (!['delivered_to_seller', 'seller_refused'].includes(targetReturn.status)) {
    throw new AppError(
      409,
      'REFUND_ESCALATION_NOT_ALLOWED',
      `Return request ${targetReturn.returnRequestId || ''} is currently ${targetReturn.status.replaceAll('_', ' ')} and not ready for final verification.`,
    );
  }
  // PRD Step 7: Refund stays strictly on hold until Seller presses "Received" on THIS specific Return Request
  const hasReceipt = Boolean(targetReturn.sellerReceiptConfirmed);

  if (!hasReceipt && !exceptionalResolution) {
    throw new AppError(
      409,
      'SELLER_RECEIPT_REQUIRED',
      'Seller must press "Received" in the Seller dashboard to confirm physical receipt of the returned parcel before City Admin can complete final verification and approve the refund.',
    );
  }
  if (exceptionalResolution && (!note || note.length < 10)) {
    throw new AppError(
      400,
      'EXCEPTIONAL_REASON_REQUIRED',
      'Provide a detailed documented reason (at least 10 characters) when approving a refund via exceptional resolution.',
    );
  }

  const now = new Date();
  targetReturn.status = 'ready_for_refund';
  targetReturn.escalatedToSuperAdminBy = new mongoose.Types.ObjectId(actorId);
  targetReturn.escalatedToSuperAdminAt = now;
  if (exceptionalResolution) {
    targetReturn.exceptionalResolution = {
      approved: true,
      reason: note!,
      approvedBy: new mongoose.Types.ObjectId(actorId),
      approvedAt: now,
    };
  }
  if (!Array.isArray(targetReturn.auditHistory)) targetReturn.auditHistory = [];
  targetReturn.auditHistory.push({
    status: 'ready_for_refund',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note: note || 'City Admin completed final verification after Seller receipt and approved refund for Super Admin execution (target T+2 days).',
  });

  syncLegacyReturnRequestSnapshot(order, targetReturn);
  order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;
  order.statusHistory.push({
    status: 'ready_for_refund',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note: `${targetReturn.returnRequestId ? `${targetReturn.returnRequestId} (${targetReturn.productName || 'Product'}) — ` : ''}${note || 'City Admin completed final verification after Seller receipt and approved refund for Super Admin execution (target T+2 days).'}`,
  });

  await order.save();

  // Release Delivery Partner if they have no other active forward or return assignments
  const reversePartnerId = targetReturn.reverseDeliveryPartner?.userId || order.deliveryPartner?.userId;
  if (reversePartnerId) {
    const hasAnotherActiveOnSameOrder = (order.returnRequests || []).some(
      (r: any) =>
        String(r._id) !== String(targetReturn._id) &&
        String(r.reverseDeliveryPartner?.userId || '') === String(reversePartnerId) &&
        (['partner_assigned', 'picked_up', 'seller_refused'].includes(r.status) ||
          (r.status === 'delivered_to_seller' && !r.sellerReceiptConfirmed)),
    );
    if (!hasAnotherActiveOnSameOrder) {
      const remainingActive = await Order.countDocuments({
        _id: { $ne: order._id },
        $or: [
          { 'deliveryPartner.userId': reversePartnerId },
          { 'returnRequest.reverseDeliveryPartner.userId': reversePartnerId },
          { 'returnRequests.reverseDeliveryPartner.userId': reversePartnerId },
        ],
        $and: [
          {
            $or: [
              {
                fulfilmentStatus: {
                  $in: [
                    'delivery_partner_assigned',
                    'out_for_pickup',
                    'picked_up',
                    'out_for_delivery',
                    'return_partner_assigned',
                    'return_picked_up',
                    'return_seller_refused',
                  ],
                },
              },
              {
                returnRequests: {
                  $elemMatch: {
                    'reverseDeliveryPartner.userId': reversePartnerId,
                    status: { $in: ['partner_assigned', 'picked_up', 'seller_refused'] },
                  },
                },
              },
              {
                returnRequests: {
                  $elemMatch: {
                    'reverseDeliveryPartner.userId': reversePartnerId,
                    status: 'delivered_to_seller',
                    sellerReceiptConfirmed: { $ne: true },
                  },
                },
              },
            ],
          },
        ],
      });
      if (remainingActive === 0) {
        await User.updateOne(
          { _id: reversePartnerId, isOnline: true },
          { $set: { availabilityStatus: 'available' } },
        ).catch(() => null);
      }
    }
  }

  if (order.customerId) {
    await CustomerNotification.create({
      userId: order.customerId,
      category: 'cancellation_refund',
      title: `Refund Approved (${targetReturn.returnRequestId || `#${order.orderReference}`})`,
      body: `City Admin completed final verification for ${targetReturn.productName || 'your returned product'} and approved your refund. Super Admin will execute the payout (target: T+2 days, subject to bank/gateway processing).`,
      orderId: order._id,
      orderReference: order.orderReference,
    }).catch(() => {});
  }
  await AuditLog.create({
    actorId,
    action: 'order.escalated_ready_for_refund',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      returnRequestId: targetReturn.returnRequestId || String(targetReturn._id),
      productName: targetReturn.productName,
      orderReference: order.orderReference,
      city,
      exceptionalResolution: Boolean(exceptionalResolution),
      reason: note || null,
    },
  });

  const resolvedPickup = await resolveOrderSellerPickup(order.toObject());
  sendData(res, {
    ...order.toObject(),
    sellerPickup: resolvedPickup,
  });
};


export const listCityAdminFailedDeliveries: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = orderPaginationQuerySchema.parse(req.query);
  const { scopeFilter } = await buildDistrictOrderScope(city);
  const filter: Record<string, any> = {
    $and: [
      scopeFilter,
      {
        $or: [
          { deliveryStatus: { $in: ['DELIVERY_FAILED', 'ESCALATED_TO_ADMIN', 'RETURN_TO_ORIGIN'] } },
          { fulfilmentStatus: { $in: ['delivery_failed', 'return_partner_assigned', 'return_picked_up', 'return_delivered_to_seller'] } },
          { 'deliveryExceptions.0': { $exists: true } },
        ],
      },
    ],
  };

  const [orders, total] = await Promise.all([
    Order.find(filter as any)
      .sort({ updatedAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter as any),
  ]);

  const rawOrders = orders as any[];
  const sellerIds = [...new Set(rawOrders.flatMap((o) => (o.items || []).map((i: any) => i.sellerId?.toString())).filter(Boolean))];
  const [sellers, sellerApps] = await Promise.all([
    sellerIds.length ? User.find({ _id: { $in: sellerIds }, role: 'seller' }).select('name phoneE164').lean() : [],
    sellerIds.length ? SellerApplication.find({ sellerId: { $in: sellerIds }, status: 'approved' }).select('sellerId shgName representative').lean() : [],
  ]);
  const appNames = new Map(sellerApps.map((a: any) => [String(a.sellerId), a.shgName || a.representative]));
  const sellerNames = new Map(sellers.map((s: any) => [String(s._id), s.name || appNames.get(String(s._id)) || s.phoneE164 || 'Seller']));

  const enriched = await Promise.all(
    rawOrders.map(async (order) => {
      const sellerPickup = await resolveOrderSellerPickup(order);
      return {
        ...order,
        sellerPickup,
        items: (order.items || []).map((item: any) => ({
          ...item,
          sellerName: item.sellerId ? sellerNames.get(item.sellerId.toString()) || appNames.get(item.sellerId.toString()) || 'Seller' : 'Unassigned',
        })),
      };
    }),
  );

  sendPage(res, enriched, query.page, query.limit, total);
};

export const resolveCityAdminDeliveryFailure: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { orderId } = orderParamsSchema.parse(req.params);
  const { action, newRiderId, partnerId, adminNotes } = cityAdminResolveDeliveryFailureSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let updated;

  try {
    updated = await session.withTransaction(async () => {
      const { scopeFilter } = await buildDistrictOrderScope(city);
      const order = await Order.findOne({ $and: [{ _id: orderId }, scopeFilter] }).session(session);
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found in your assigned city.');

      const resolvedAt = new Date();
      const resolution = {
        resolvedBy: new mongoose.Types.ObjectId(actorId),
        resolvedAt,
        action,
        adminNotes: adminNotes || '',
      };

      order.adminResolution = resolution;

      if (action === 'REASSIGN_NEW_RIDER') {
        const targetPartnerId = newRiderId || partnerId;
        if (!targetPartnerId) throw new AppError(400, 'PARTNER_ID_REQUIRED', 'A new delivery partner is required.');

        const partner = await User.findOne({
          _id: targetPartnerId,
          role: 'delivery_partner',
          status: 'active',
          $or: [{ assignedCity: cityFilter(city) }, { assignedCity: { $exists: false } }, { assignedCity: null }, { assignedCity: '' }],
        }).session(session).lean();
        if (!partner) throw new AppError(404, 'DELIVERY_PARTNER_NOT_FOUND', 'Delivery partner not found in this city.');
        if (partner.isOnline === false || partner.availabilityStatus === 'offline') {
          throw new AppError(409, 'PARTNER_OFFLINE', 'Selected delivery partner is currently offline.');
        }

        const resolvedPickup = await resolveOrderSellerPickup(order.toObject());
        const partnerLat = partner.currentLocation?.latitude ?? 23.8415;
        const partnerLng = partner.currentLocation?.longitude ?? 79.445;
        const distanceKm = haversineDistanceKm(resolvedPickup.latitude, resolvedPickup.longitude, partnerLat, partnerLng);

        if (order.deliveryPartner) {
          order.deliveryPartnerHistory.push({
            ...(order.deliveryPartner.userId ? { userId: order.deliveryPartner.userId } : {}),
            name: order.deliveryPartner.name,
            phoneE164: order.deliveryPartner.phoneE164,
            assignedAt: order.deliveryPartner.assignedAt,
            assignedBy: order.deliveryPartner.assignedBy,
            unassignedAt: resolvedAt,
            unassignedBy: new mongoose.Types.ObjectId(actorId),
            changeReason: adminNotes || 'Reassigned after delivery failure by City Admin',
          });
        }

        order.deliveryPartner = {
          userId: partner._id,
          name: partner.name || 'Delivery Partner',
          phoneE164: partner.phoneE164,
          distanceKm,
          latitude: partnerLat,
          longitude: partnerLng,
          assignedAt: resolvedAt,
          assignedBy: new mongoose.Types.ObjectId(actorId),
        };

        order.deliveryStatus = 'ASSIGNED';
        order.fulfilmentStatus = 'delivery_partner_assigned';
        order.statusHistory.push({
          status: 'delivery_partner_assigned',
          changedAt: resolvedAt,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(actorId),
          note: `Reassigned to new Delivery Partner (${partner.name || 'Partner'}) by City Admin: ${adminNotes || 'Failure escalation resolved'}`,
        });

        await User.updateOne(
          { _id: partner._id },
          { $set: { isOnline: true, availabilityStatus: 'busy' } },
          { session },
        );
      } else if (action === 'REASSIGN_SAME_RIDER') {
        let riderIdToKeep = order.deliveryPartner?.userId;
        let riderNameToKeep = order.deliveryPartner?.name;
        let riderPhoneToKeep = order.deliveryPartner?.phoneE164;

        if (!riderIdToKeep && order.deliveryExceptions.length > 0) {
          const lastException = order.deliveryExceptions[order.deliveryExceptions.length - 1];
          if (lastException && lastException.riderId) {
            const riderId = lastException.riderId;
            riderIdToKeep = riderId;
            const existingUser = await User.findById(riderId).session(session).lean();
            if (existingUser) {
              riderNameToKeep = existingUser.name || 'Delivery Partner';
              riderPhoneToKeep = existingUser.phoneE164;
            }
          }
        }

        if (riderIdToKeep) {
          order.deliveryPartner = {
            userId: riderIdToKeep,
            name: riderNameToKeep || 'Delivery Partner',
            phoneE164: riderPhoneToKeep || '',
            assignedAt: resolvedAt,
            assignedBy: new mongoose.Types.ObjectId(actorId),
          };
          await User.updateOne(
            { _id: riderIdToKeep },
            { $set: { isOnline: true, availabilityStatus: 'busy' } },
            { session },
          );
        }

        order.deliveryStatus = 'ASSIGNED';
        order.fulfilmentStatus = 'out_for_delivery';
        order.statusHistory.push({
          status: 'out_for_delivery',
          changedAt: resolvedAt,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(actorId),
          note: `City Admin instructed same partner to retry delivery: ${adminNotes || 'Retry delivery attempt'}`,
        });
      } else if (action === 'RESCHEDULE_LATER') {
        order.deliveryStatus = 'ASSIGNED';
        order.fulfilmentStatus = 'ready_for_pickup';
        order.statusHistory.push({
          status: 'ready_for_pickup',
          changedAt: resolvedAt,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(actorId),
          note: `Delivery rescheduled for later by City Admin: ${adminNotes || 'Awaiting reschedule window'}`,
        });
      } else if (action === 'TRIGGER_RTO') {
        order.deliveryStatus = 'RETURN_TO_ORIGIN';
        order.fulfilmentStatus = 'return_requested';
        order.returnRequest = {
          requestType: 'return' as const,
          status: 'requested',
          reasonCode: 'other',
          reasonText: adminNotes || 'Delivery failed: Return To Origin (RTO) triggered by City Admin.',
          variantAttributes: {},
          returnAllowedSnapshot: null,
          boxConditionImages: [],
          productFaultImages: [],
          sellerReceiptConfirmed: false,
          sellerRefused: false,
          requestedBy: new mongoose.Types.ObjectId(actorId),
          requestedAt: resolvedAt,
          auditHistory: [],
        } as any;
        order.statusHistory.push({
          status: 'return_requested',
          changedAt: resolvedAt,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(actorId),
          note: `Return-To-Origin (RTO) initiated by City Admin: ${adminNotes || 'Customer unreachable / refused delivery'}`,
        });
      }

      await order.save({ session });
      await AuditLog.create([{
        actorId,
        action: 'order.delivery_escalation_resolved',
        resourceType: 'order',
        resourceId: String(order._id),
        metadata: { action, adminNotes },
      }], { session });

      await enqueueOrderStatusNotification(order, order.fulfilmentStatus, session);
      return order;
    });
  } finally {
    await session.endSession();
  }

  const resolvedPickup = await resolveOrderSellerPickup(updated.toObject());
  sendData(res, {
    ...updated.toObject(),
    sellerPickup: resolvedPickup,
  });
};
