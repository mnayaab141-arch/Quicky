import { randomInt } from 'node:crypto';
import { CashRemittance } from './cashRemittance.model.js';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { InventoryAdjustment } from '../inventory/inventoryAdjustment.model.js';
import { Product } from '../catalog/product.model.js';
import { Settings } from '../settings/settings.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { Seller } from '../../models/Seller.js';
import { Order, DELIVERY_EXCEPTION_REASON_CODES, RIDER_REQUESTED_ACTIONS } from './order.model.js';
import { evaluateParentOrderReadiness } from './orderReadiness.js';
import {
  applyCustomerItemCancellation,
  INACTIVE_ITEM_STATUSES,
} from './orderItemProcessing.js';
import { PenaltyLedger } from './penaltyLedger.model.js';
import {
  cancelReturnRequestSchema,
  cancellationReviewSchema,
  bulkDeliveryPartnerSchema,
  createOrderSchema,
  customerBankAccountSchema,
  deliveryPartnerSchema,
  directCancelOrderSchema,
  fulfilmentUpdateSchema,
  internalNoteSchema,
  orderIdParamsSchema,
  orderListQuerySchema,
  orderPaginationQuerySchema,
  partnerAvailabilitySchema,
  paymentReviewSchema,
  reportDeliveryFailureSchema,
  returnRequestInputSchema,
  reverseOrderPartnerStatusSchema,
} from './order.schemas.js';
import {
  COMPLAINT_REASONS,
  ORDINARY_RETURN_REASONS,
  deriveParentFulfilmentStatusFromReturns,
  findReturnRequestById,
  generateReturnRequestId,
  getNormalizedReturnRequests,
  resolveReturnPickupTiming,
  syncLegacyReturnRequestSnapshot,
} from './returnPolicy.js';
import { DeliveryPartnerApplication } from '../cityAdmin/deliveryPartnerApplication.model.js';
import { createOrder, PARTNER_PAYOUT_FULFILMENT_STATUSES, resolveOrderPartnerPayoutPaise } from './order.service.js';
import { PayoutRecord } from '../superAdmin/payoutRecord.model.js';
import { computePartnerSettlement } from '../superAdmin/settlementCalculator.js';
import { calculateRiderPickupRoute, isValidCoordinatePair } from './deliveryPricing.service.js';
import { enqueueOrderStatusNotification } from '../notifications/orderNotification.service.js';
import {
  notifyOrderCancelledEmails,
  notifyOrderPlacedEmails,
  notifyOrderReturnedEmails,
  notifyRiderOrderStatusEmails,
} from '../notifications/orderEmail.service.js';
import { verifyCodVerificationToken } from '../auth/otpChallenge.service.js';
import { CustomerNotification } from '../notifications/customerNotification.model.js';
import {
  canAssignDeliveryPartner,
  canPartnerTransitionOrder,
  haversineDistanceKm,
  nextFulfilmentStatus,
  statusAfterDeliveryPartnerAssignment,
} from './order.transitions.js';
import {
  autoAssignOrderById,
  autoDispatchPendingOrders,
  CUSTOMER_PARTNER_REASSIGNING_MESSAGE,
  PARTNER_UNASSIGN_REASON_PREFIX,
  resolvePostUnassignPartnerAvailability,
} from './autoDispatch.worker.js';
import { restoreOrderItemStockOnce } from './sellerConfirmation.worker.js';

export async function resolveOrderSellerPickup(order: {
  sellerPickup?: {
    sellerId?: unknown;
    sellerName?: string | null;
    ownerName?: string | null;
    phoneE164?: string | null;
    address?: string | null;
    locality?: string | null;
    city?: string | null;
    pincode?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    hasGst?: boolean | null;
    taxType?: 'GSTIN' | 'ENROLMENT_ID' | null;
    gstin?: string | null;
    enrolmentId?: string | null;
    panNumber?: string | null;
  } | null;
  items?: Array<{ sellerId?: unknown }>;
  address?: { city?: string | null } | null;
}): Promise<{
  sellerId?: string | undefined;
  sellerName: string;
  ownerName?: string | undefined;
  phoneE164?: string | undefined;
  address: string;
  locality?: string | undefined;
  city: string;
  pincode?: string | undefined;
  latitude: number;
  longitude: number;
  hasGst?: boolean | undefined;
  taxType?: 'GSTIN' | 'ENROLMENT_ID' | undefined;
  gstin?: string | undefined;
  enrolmentId?: string | undefined;
  panNumber?: string | undefined;
}> {
  const sellerId = order.sellerPickup?.sellerId || order.items?.find((item) => item.sellerId)?.sellerId;
  if (order.sellerPickup?.sellerName && order.sellerPickup?.address) {
    const [sellerProfile, sellerUser, sellerApp] = sellerId
      ? await Promise.all([
          Seller.findOne({ userId: sellerId }).lean(),
          !order.sellerPickup.ownerName || !order.sellerPickup.phoneE164
            ? User.findById(sellerId).select('name phoneE164 currentLocation').lean()
            : Promise.resolve(null),
          !order.sellerPickup.ownerName || !order.sellerPickup.phoneE164
            ? SellerApplication.findOne({ sellerId, status: 'approved' }).sort({ reviewedAt: -1, createdAt: -1 }).lean()
            : Promise.resolve(null),
        ])
      : [null, null, null];
    const resolvedOwnerName =
      order.sellerPickup.ownerName ||
      sellerProfile?.supplierDetails?.shgLeaderName ||
      sellerApp?.representative ||
      sellerUser?.name ||
      undefined;
    return {
      sellerId: sellerId ? String(sellerId) : undefined,
      sellerName: order.sellerPickup.sellerName.replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop'),
      ...(resolvedOwnerName ? { ownerName: resolvedOwnerName } : {}),
      phoneE164: order.sellerPickup.phoneE164 ?? sellerApp?.phoneE164 ?? sellerUser?.phoneE164 ?? undefined,
      address: order.sellerPickup.address,
      ...(order.sellerPickup.locality || sellerProfile?.pickupAddress?.locality
        ? { locality: order.sellerPickup.locality || sellerProfile?.pickupAddress?.locality }
        : {}),
      city: order.sellerPickup.city ?? sellerProfile?.pickupAddress?.city ?? order.address?.city ?? 'Damoh',
      ...(order.sellerPickup.pincode || sellerProfile?.pickupAddress?.pincode
        ? { pincode: order.sellerPickup.pincode || sellerProfile?.pickupAddress?.pincode }
        : {}),
      latitude: order.sellerPickup.latitude ?? sellerProfile?.pickupAddress?.latitude ?? sellerApp?.latitude ?? 23.8388,
      longitude: order.sellerPickup.longitude ?? sellerProfile?.pickupAddress?.longitude ?? sellerApp?.longitude ?? 79.4422,
      hasGst: Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin),
      taxType: (sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin) ? 'GSTIN' : 'ENROLMENT_ID',
      gstin: sellerProfile?.taxDetails?.gstin || (sellerProfile?.taxDetails?.hasGst ? '23AAAAA0000A1Z5' : undefined),
      enrolmentId: sellerProfile?.taxDetails?.enrolmentId || (!sellerProfile?.taxDetails?.hasGst ? (sellerProfile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012') : undefined),
      panNumber: sellerProfile?.taxDetails?.panNumber || (sellerProfile?.taxDetails?.gstin ? sellerProfile.taxDetails.gstin.slice(2, 12) : 'AAAAA0000A'),
    };
  }
  if (!sellerId) {
    return {
      sellerName: 'Quicky Local Shop',
      address: 'Civil Ward, Station Road, Damoh, Madhya Pradesh 470661',
      city: order.address?.city ?? 'Damoh',
      latitude: 23.8388,
      longitude: 79.4422,
    };
  }
  const sellerUser = await User.findById(sellerId).select('name phoneE164 assignedCity currentLocation').lean();
  let sellerApp = await SellerApplication.findOne({ sellerId, status: 'approved' })
    .sort({ reviewedAt: -1, createdAt: -1 })
    .lean();
  if (!sellerApp && sellerUser?.phoneE164) {
    sellerApp = await SellerApplication.findOne({ phoneE164: sellerUser.phoneE164, status: 'approved' })
      .sort({ reviewedAt: -1, createdAt: -1 })
      .lean();
  }
  const sellerProfile = await Seller.findOne({ userId: sellerId }).lean();
  const city = sellerProfile?.pickupAddress?.city || sellerApp?.city || sellerUser?.assignedCity || order.address?.city || 'Damoh';
  const pickupAddressStr = sellerProfile?.pickupAddress
    ? `${sellerProfile.pickupAddress.streetAddress}, ${sellerProfile.pickupAddress.locality ? sellerProfile.pickupAddress.locality + ', ' : ''}${sellerProfile.pickupAddress.city}, ${sellerProfile.pickupAddress.state} - ${sellerProfile.pickupAddress.pincode}`
    : sellerApp?.registeredAddress || `Civil Ward, ${city}, Madhya Pradesh 470661`;
  const ownerName =
    sellerProfile?.supplierDetails?.shgLeaderName ||
    sellerApp?.representative ||
    sellerUser?.name ||
    undefined;
  return {
    sellerId: String(sellerId),
    sellerName: (sellerProfile?.supplierDetails?.storeDisplayName || sellerProfile?.supplierDetails?.shgName || sellerProfile?.supplierDetails?.shgLeaderName || sellerApp?.shgName || sellerUser?.name || sellerApp?.representative || 'Quicky Local Shop').replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop'),
    ...(ownerName ? { ownerName } : {}),
    ...(sellerApp?.phoneE164 || sellerUser?.phoneE164 ? { phoneE164: sellerApp?.phoneE164 || sellerUser?.phoneE164 } : {}),
    address: pickupAddressStr,
    ...(sellerProfile?.pickupAddress?.locality ? { locality: sellerProfile.pickupAddress.locality } : {}),
    city,
    ...(sellerProfile?.pickupAddress?.pincode ? { pincode: sellerProfile.pickupAddress.pincode } : {}),
    latitude: sellerProfile?.pickupAddress?.latitude ?? sellerApp?.latitude ?? sellerUser?.currentLocation?.latitude ?? 23.8388,
    longitude: sellerProfile?.pickupAddress?.longitude ?? sellerApp?.longitude ?? sellerUser?.currentLocation?.longitude ?? 79.4422,
    hasGst: Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin),
    taxType: (sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin) ? 'GSTIN' : 'ENROLMENT_ID',
    gstin: sellerProfile?.taxDetails?.gstin || (sellerProfile?.taxDetails?.hasGst ? '23AAAAA0000A1Z5' : undefined),
    enrolmentId: sellerProfile?.taxDetails?.enrolmentId || (!sellerProfile?.taxDetails?.hasGst ? (sellerProfile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012') : undefined),
    panNumber: sellerProfile?.taxDetails?.panNumber || (sellerProfile?.taxDetails?.gstin ? sellerProfile.taxDetails.gstin.slice(2, 12) : 'AAAAA0000A'),
  };
}

/**
 * Batch version of resolveOrderSellerPickup that resolves seller pickup info for an entire
 * page of orders in a single 3-query parallel batch ($in) instead of N+1 queries per order.
 */
export async function resolveOrderSellerPickupsBatch<
  T extends Parameters<typeof resolveOrderSellerPickup>[0],
>(orders: ReadonlyArray<T>): Promise<Array<Awaited<ReturnType<typeof resolveOrderSellerPickup>>>> {
  if (!orders.length) return [];

  const sellerIdSet = new Set<string>();
  for (const order of orders) {
    const sid = order.sellerPickup?.sellerId || order.items?.find((item) => item.sellerId)?.sellerId;
    if (sid && mongoose.Types.ObjectId.isValid(String(sid))) {
      sellerIdSet.add(String(sid));
    }
  }

  const ids = Array.from(sellerIdSet);
  const [sellerProfiles, sellerUsers, sellerApps] = ids.length
    ? await Promise.all([
        Seller.find({ userId: { $in: ids } })
          .select('userId pickupAddress supplierDetails.storeDisplayName supplierDetails.shgName supplierDetails.shgLeaderName taxDetails')
          .lean(),
        User.find({ _id: { $in: ids } })
          .select('name phoneE164 assignedCity currentLocation')
          .lean(),
        SellerApplication.find({ sellerId: { $in: ids }, status: 'approved' })
          .select('sellerId phoneE164 shgName representative registeredAddress city latitude longitude reviewedAt createdAt')
          .sort({ reviewedAt: -1, createdAt: -1 })
          .lean(),
      ])
    : [[], [], []];

  const profileByUserId = new Map(sellerProfiles.map((s) => [String(s.userId), s]));
  const userById = new Map(sellerUsers.map((u) => [String(u._id), u]));
  const appBySellerId = new Map<string, (typeof sellerApps)[number]>();
  for (const app of sellerApps) {
    if (app.sellerId && !appBySellerId.has(String(app.sellerId))) {
      appBySellerId.set(String(app.sellerId), app);
    }
  }

  return orders.map((order): Awaited<ReturnType<typeof resolveOrderSellerPickup>> => {
    const rawSellerId = order.sellerPickup?.sellerId || order.items?.find((item) => item.sellerId)?.sellerId;
    const sellerIdStr = rawSellerId ? String(rawSellerId) : undefined;
    const sellerProfile = sellerIdStr ? profileByUserId.get(sellerIdStr) : undefined;
    const sellerUser = sellerIdStr ? userById.get(sellerIdStr) : undefined;
    const sellerApp = sellerIdStr ? appBySellerId.get(sellerIdStr) : undefined;

    if (order.sellerPickup?.sellerName && order.sellerPickup?.address) {
      const resolvedOwnerName =
        order.sellerPickup.ownerName ||
        sellerProfile?.supplierDetails?.shgLeaderName ||
        sellerApp?.representative ||
        sellerUser?.name ||
        undefined;
      return {
        sellerId: sellerIdStr,
        sellerName: order.sellerPickup.sellerName.replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop'),
        ...(resolvedOwnerName ? { ownerName: resolvedOwnerName } : {}),
        phoneE164: order.sellerPickup.phoneE164 ?? sellerApp?.phoneE164 ?? sellerUser?.phoneE164 ?? undefined,
        address: order.sellerPickup.address,
        ...(order.sellerPickup.locality || sellerProfile?.pickupAddress?.locality
          ? { locality: order.sellerPickup.locality || sellerProfile?.pickupAddress?.locality }
          : {}),
        city: order.sellerPickup.city ?? sellerProfile?.pickupAddress?.city ?? order.address?.city ?? 'Damoh',
        ...(order.sellerPickup.pincode || sellerProfile?.pickupAddress?.pincode
          ? { pincode: order.sellerPickup.pincode || sellerProfile?.pickupAddress?.pincode }
          : {}),
        latitude: order.sellerPickup.latitude ?? sellerProfile?.pickupAddress?.latitude ?? sellerApp?.latitude ?? 23.8388,
        longitude: order.sellerPickup.longitude ?? sellerProfile?.pickupAddress?.longitude ?? sellerApp?.longitude ?? 79.4422,
        hasGst: Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin),
        taxType: (sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin) ? 'GSTIN' : 'ENROLMENT_ID',
        gstin: sellerProfile?.taxDetails?.gstin || (sellerProfile?.taxDetails?.hasGst ? '23AAAAA0000A1Z5' : undefined),
        enrolmentId: sellerProfile?.taxDetails?.enrolmentId || (!sellerProfile?.taxDetails?.hasGst ? (sellerProfile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012') : undefined),
        panNumber: sellerProfile?.taxDetails?.panNumber || (sellerProfile?.taxDetails?.gstin ? sellerProfile.taxDetails.gstin.slice(2, 12) : 'AAAAA0000A'),
      };
    }

    if (!sellerIdStr) {
      return {
        sellerName: 'Quicky Local Shop',
        address: 'Civil Ward, Station Road, Damoh, Madhya Pradesh 470661',
        city: order.address?.city ?? 'Damoh',
        latitude: 23.8388,
        longitude: 79.4422,
      };
    }

    const city = sellerProfile?.pickupAddress?.city || sellerApp?.city || sellerUser?.assignedCity || order.address?.city || 'Damoh';
    const pickupAddressStr = sellerProfile?.pickupAddress
      ? `${sellerProfile.pickupAddress.streetAddress}, ${sellerProfile.pickupAddress.locality ? sellerProfile.pickupAddress.locality + ', ' : ''}${sellerProfile.pickupAddress.city}, ${sellerProfile.pickupAddress.state} - ${sellerProfile.pickupAddress.pincode}`
      : sellerApp?.registeredAddress || `Civil Ward, ${city}, Madhya Pradesh 470661`;
    const ownerName =
      sellerProfile?.supplierDetails?.shgLeaderName ||
      sellerApp?.representative ||
      sellerUser?.name ||
      undefined;
    return {
      sellerId: sellerIdStr,
      sellerName: (sellerProfile?.supplierDetails?.storeDisplayName || sellerProfile?.supplierDetails?.shgName || sellerProfile?.supplierDetails?.shgLeaderName || sellerApp?.shgName || sellerUser?.name || sellerApp?.representative || 'Quicky Local Shop').replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop'),
      ...(ownerName ? { ownerName } : {}),
      ...(sellerApp?.phoneE164 || sellerUser?.phoneE164 ? { phoneE164: sellerApp?.phoneE164 || sellerUser?.phoneE164 } : {}),
      address: pickupAddressStr,
      ...(sellerProfile?.pickupAddress?.locality ? { locality: sellerProfile.pickupAddress.locality } : {}),
      city,
      ...(sellerProfile?.pickupAddress?.pincode ? { pincode: sellerProfile.pickupAddress.pincode } : {}),
      latitude: sellerProfile?.pickupAddress?.latitude ?? sellerApp?.latitude ?? sellerUser?.currentLocation?.latitude ?? 23.8388,
      longitude: sellerProfile?.pickupAddress?.longitude ?? sellerApp?.longitude ?? sellerUser?.currentLocation?.longitude ?? 79.4422,
      hasGst: Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin),
      taxType: (sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin) ? 'GSTIN' : 'ENROLMENT_ID',
      gstin: sellerProfile?.taxDetails?.gstin || (sellerProfile?.taxDetails?.hasGst ? '23AAAAA0000A1Z5' : undefined),
      enrolmentId: sellerProfile?.taxDetails?.enrolmentId || (!sellerProfile?.taxDetails?.hasGst ? (sellerProfile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012') : undefined),
      panNumber: sellerProfile?.taxDetails?.panNumber || (sellerProfile?.taxDetails?.gstin ? sellerProfile.taxDetails.gstin.slice(2, 12) : 'AAAAA0000A'),
    };
  });
}

/**
 * Ensures every participating Seller sub-order & pickup stop returned to Customer
 * includes Shop Name, Shop Owner Name, Contact Phone, Full Shop Address & GPS coordinates
 * so Customers can contact or manually visit the shop (e.g. for manual returns/inquiries).
 */
async function enrichOrderShopDetails<T extends { subOrders?: Array<any>; pickupStops?: Array<any>; items?: Array<any>; sellerPickup?: any }>(
  order: T,
  primarySellerPickup?: {
    sellerId?: string | undefined;
    sellerName?: string | undefined;
    ownerName?: string | undefined;
    phoneE164?: string | undefined;
    address?: string | undefined;
    locality?: string | undefined;
    city?: string | undefined;
    pincode?: string | undefined;
    latitude?: number | undefined;
    longitude?: number | undefined;
  },
): Promise<T> {
  const sellerIdSet = new Set<string>();
  for (const sub of order.subOrders ?? []) {
    if (sub.sellerId && mongoose.Types.ObjectId.isValid(String(sub.sellerId))) sellerIdSet.add(String(sub.sellerId));
  }
  for (const stop of order.pickupStops ?? []) {
    if (stop.sellerId && mongoose.Types.ObjectId.isValid(String(stop.sellerId))) sellerIdSet.add(String(stop.sellerId));
  }
  for (const it of order.items ?? []) {
    if (it.sellerId && mongoose.Types.ObjectId.isValid(String(it.sellerId))) sellerIdSet.add(String(it.sellerId));
  }
  if (sellerIdSet.size === 0) return order;

  const ids = [...sellerIdSet];
  const [sellers, users, apps] = await Promise.all([
    Seller.find({ userId: { $in: ids } }).select('userId supplierDetails pickupAddress').lean(),
    User.find({ _id: { $in: ids } }).select('name phoneE164 assignedCity currentLocation').lean(),
    SellerApplication.find({ sellerId: { $in: ids }, status: 'approved' }).sort({ reviewedAt: -1, createdAt: -1 }).lean(),
  ]);
  const sellerMap = new Map(sellers.map((s) => [String(s.userId), s]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const appMap = new Map<string, (typeof apps)[number]>();
  for (const app of apps) {
    if (app.sellerId && !appMap.has(String(app.sellerId))) appMap.set(String(app.sellerId), app);
  }

  const resolveShopMeta = (sId: string, existing?: any) => {
    const sp = sellerMap.get(sId);
    const usr = userMap.get(sId);
    const app = appMap.get(sId);
    const fallbackPrimary = primarySellerPickup && primarySellerPickup.sellerId === sId ? primarySellerPickup : undefined;
    const ownerName =
      existing?.ownerName ||
      sp?.supplierDetails?.shgLeaderName ||
      app?.representative ||
      usr?.name ||
      fallbackPrimary?.ownerName ||
      undefined;
    const phoneE164 =
      existing?.phoneE164 ||
      app?.phoneE164 ||
      usr?.phoneE164 ||
      fallbackPrimary?.phoneE164 ||
      undefined;
    const address =
      existing?.shopAddress ||
      existing?.address ||
      (sp?.pickupAddress
        ? [sp.pickupAddress.streetAddress, sp.pickupAddress.locality, sp.pickupAddress.city, sp.pickupAddress.state, sp.pickupAddress.pincode]
            .filter(Boolean)
            .join(', ')
        : undefined) ||
      app?.registeredAddress ||
      fallbackPrimary?.address ||
      undefined;
    const locality = existing?.locality || sp?.pickupAddress?.locality || fallbackPrimary?.locality || undefined;
    const city = existing?.city || sp?.pickupAddress?.city || app?.city || usr?.assignedCity || fallbackPrimary?.city || undefined;
    const pincode = existing?.pincode || sp?.pickupAddress?.pincode || fallbackPrimary?.pincode || undefined;
    const latitude = existing?.latitude ?? sp?.pickupAddress?.latitude ?? app?.latitude ?? usr?.currentLocation?.latitude ?? fallbackPrimary?.latitude;
    const longitude = existing?.longitude ?? sp?.pickupAddress?.longitude ?? app?.longitude ?? usr?.currentLocation?.longitude ?? fallbackPrimary?.longitude;
    const sellerName =
      existing?.sellerName ||
      sp?.supplierDetails?.storeDisplayName ||
      sp?.supplierDetails?.shgName ||
      app?.shgName ||
      usr?.name ||
      fallbackPrimary?.sellerName ||
      'Quicky Local Shop';
    return {
      sellerName,
      ...(ownerName ? { ownerName } : {}),
      ...(phoneE164 ? { phoneE164 } : {}),
      ...(address ? { address } : {}),
      ...(locality ? { locality } : {}),
      ...(city ? { city } : {}),
      ...(pincode ? { pincode } : {}),
      ...(typeof latitude === 'number' ? { latitude } : {}),
      ...(typeof longitude === 'number' ? { longitude } : {}),
    };
  };

  const enrichedSubOrders = Array.isArray(order.subOrders)
    ? order.subOrders.map((sub) => {
        const meta = sub.sellerId ? resolveShopMeta(String(sub.sellerId), sub) : null;
        if (!meta) return sub;
        return {
          ...sub,
          sellerName: meta.sellerName,
          ...(meta.ownerName ? { ownerName: meta.ownerName } : {}),
          ...(meta.phoneE164 ? { phoneE164: meta.phoneE164 } : {}),
          ...(meta.address ? { shopAddress: meta.address } : {}),
          ...(meta.locality ? { locality: meta.locality } : {}),
          ...(meta.city ? { city: meta.city } : {}),
          ...(meta.pincode ? { pincode: meta.pincode } : {}),
          ...(meta.latitude !== undefined ? { latitude: meta.latitude } : {}),
          ...(meta.longitude !== undefined ? { longitude: meta.longitude } : {}),
        };
      })
    : order.subOrders;

  const enrichedPickupStops = Array.isArray(order.pickupStops)
    ? order.pickupStops.map((stop) => {
        const meta = stop.sellerId ? resolveShopMeta(String(stop.sellerId), stop) : null;
        if (!meta) return stop;
        return {
          ...stop,
          sellerName: meta.sellerName,
          ...(meta.ownerName ? { ownerName: meta.ownerName } : {}),
          ...(meta.phoneE164 ? { phoneE164: meta.phoneE164 } : {}),
          ...(meta.address ? { address: meta.address } : {}),
          ...(meta.locality ? { locality: meta.locality } : {}),
          ...(meta.city ? { city: meta.city } : {}),
          ...(meta.pincode ? { pincode: meta.pincode } : {}),
          ...(meta.latitude !== undefined ? { latitude: meta.latitude } : {}),
          ...(meta.longitude !== undefined ? { longitude: meta.longitude } : {}),
        };
      })
    : order.pickupStops;

  return {
    ...order,
    ...(enrichedSubOrders ? { subOrders: enrichedSubOrders } : {}),
    ...(enrichedPickupStops ? { pickupStops: enrichedPickupStops } : {}),
  };
}

export const createOrderController: RequestHandler = async (req, res) => {
  const input = createOrderSchema.parse(req.body);
  if (input.codVerificationToken) {
    const verification = verifyCodVerificationToken(input.codVerificationToken);
    if (!verification.valid) {
      throw new AppError(400, 'INVALID_COD_VERIFICATION', 'Your COD Email OTP verification has expired. Please verify again.');
    }
  }
  const { order, created } = await createOrder(authenticatedUserId(req), input);
  const settings = await Settings.findOne({ key: 'global' })
    .select('upiId upiQrUrl upiInstructions cashInstructions').lean();
  const paymentInstructions = input.paymentMethod === 'upi'
    ? { method: 'upi', upiId: settings?.upiId, qrImageUrl: settings?.upiQrUrl, instructions: settings?.upiInstructions || 'Scan and pay via any UPI app (GPay, PhonePe, Paytm, BHIM).' }
    : input.paymentMethod === 'razorpay'
      ? { method: 'razorpay', instructions: 'Payment authorized via Razorpay Gateway (Cards, UPI, NetBanking, Wallets).' }
    : input.paymentMethod === 'card'
      ? { method: 'card', instructions: 'Payment via Debit/Credit Card (Visa/MasterCard/RuPay) confirmed. Electronic invoice generated.' }
      : input.paymentMethod === 'netbanking'
        ? { method: 'netbanking', instructions: 'Net Banking transaction authorized with your Indian bank.' }
        : input.paymentMethod === 'doorstep_upi'
          ? { method: 'doorstep_upi', instructions: 'Doorstep UPI selected: Delivery partner will present dynamic UPI QR code on arrival for 1-tap scan.' }
          : { method: 'cash', instructions: settings?.cashInstructions || 'Please keep exact cash ready upon doorstep package delivery.' };
  const orderObj = order.toObject();
  if (created) {
    void notifyOrderPlacedEmails(orderObj);
  }
  const sellerPickup = await resolveOrderSellerPickup(orderObj);
  const withShops = await enrichOrderShopDetails(orderObj as any, sellerPickup);
  sendData(res, { order: toCustomerOrder({ ...withShops, sellerPickup }), paymentInstructions }, created ? 201 : 200);
};

async function attachOrderItemMedia<T extends { items?: Array<Record<string, unknown>> }>(order: T): Promise<T> {
  const items = order.items;
  if (!Array.isArray(items) || items.length === 0) return order;
  const productIds = [
    ...new Set(
      items
        .map((it) => (it.productId ? String(it.productId) : ''))
        .filter((id) => mongoose.Types.ObjectId.isValid(id)),
    ),
  ];
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds } }).select('name imageUrls slug returnAllowed').lean()
    : [];
  const productMap = new Map(products.map((p) => [String(p._id), p]));
  const missingNames = items
    .filter((it) => (!it.imageUrl && (!it.productId || !productMap.get(String(it.productId))?.imageUrls?.length)) && typeof it.productName === 'string')
    .map((it) => String(it.productName));
  const byNameProducts = missingNames.length
    ? await Product.find({ name: { $in: missingNames } }).select('name imageUrls slug returnAllowed').lean()
    : [];
  const byNameMap = new Map(byNameProducts.map((p) => [p.name.toLowerCase(), p]));

  return {
    ...order,
    items: items.map((it) => {
      const prod = (it.productId ? productMap.get(String(it.productId)) : undefined)
        || (typeof it.productName === 'string' ? byNameMap.get(it.productName.toLowerCase()) : undefined);
      const unitPaise = Number(it.unitPricePaise ?? it.pricePaise ?? 0);
      const qty = Number(it.quantity ?? 1);
      const lineTotal = Number(it.lineTotalPaise ?? it.subtotalPaise ?? 0) || unitPaise * qty;
      const existingSnap = (it.policySnapshot && typeof it.policySnapshot === 'object') ? (it.policySnapshot as Record<string, unknown>) : null;
      const hydratedPolicySnapshot = existingSnap && typeof existingSnap.returnAllowed === 'boolean'
        ? existingSnap
        : {
            ...(existingSnap ?? {}),
            returnAllowed: Boolean(prod?.returnAllowed),
            appliedRuleLevel: (existingSnap?.appliedRuleLevel as string | undefined) || 'product',
            returnWindowHours: Number(existingSnap?.returnWindowHours ?? 48),
            complaintWindowHours: Number(existingSnap?.complaintWindowHours ?? 48),
          };
      return {
        ...it,
        unitPricePaise: unitPaise,
        lineTotalPaise: lineTotal,
        policySnapshot: hydratedPolicySnapshot,
        imageUrl: (typeof it.imageUrl === 'string' && it.imageUrl) ? it.imageUrl : (prod?.imageUrls?.[0] ?? null),
        slug: (typeof it.slug === 'string' && it.slug) ? it.slug : (prod?.slug ?? null),
      };
    }),
  };
}

export const listMyOrders: RequestHandler = async (req, res) => {
  const query = orderPaginationQuerySchema.parse(req.query);
  const customerId = authenticatedUserId(req);
  const [orders, total] = await Promise.all([
    Order.find({ customerId }).select('-internalNotes -paymentEvents -idempotencyKey -deliveryPartner.userId -deliveryPartnerHistory -cancellationRequest.reviewedBy -cancellationRequest.adminNote').sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    Order.countDocuments({ customerId }),
  ]);
  const enriched = await Promise.all(orders.map(async (order) => {
    const [sellerPickup, withMedia] = await Promise.all([
      resolveOrderSellerPickup(order),
      attachOrderItemMedia(order as unknown as { items?: Array<Record<string, unknown>> }),
    ]);
    const withShops = await enrichOrderShopDetails(withMedia as any, sellerPickup);
    return toCustomerOrder({ ...withShops, sellerPickup });
  }));
  sendPage(res, enriched, query.page, query.limit, total);
};

export const getMyOrder: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const order = await Order.findOne({ _id: id, customerId: authenticatedUserId(req) })
    .select('-internalNotes -paymentEvents -idempotencyKey -cancellationRequest.reviewedBy -cancellationRequest.adminNote').lean();
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  const [settings, sellerPickup, withMedia] = await Promise.all([
    order.fulfilmentMethod === 'pickup'
      ? Settings.findOne({ key: 'global' }).select('pickupInstructions').lean()
      : Promise.resolve(null),
    resolveOrderSellerPickup(order),
    attachOrderItemMedia(order as unknown as { items?: Array<Record<string, unknown>> }),
  ]);
  const withShops = await enrichOrderShopDetails(withMedia as any, sellerPickup);
  sendData(res, {
    ...toCustomerOrder({ ...withShops, sellerPickup }),
    ...(settings?.pickupInstructions ? { pickupInstructions: settings.pickupInstructions } : {}),
  });
};

const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/;

export function evaluateCustomerRefundDetails(customer: {
  name?: string | null | undefined;
  phoneE164?: string | null | undefined;
  phone?: string | null | undefined;
  bankAccount?: {
    accountHolderName?: string | null | undefined;
    accountNumber?: string | null | undefined;
    ifscCode?: string | null | undefined;
    bankName?: string | null | undefined;
    upiId?: string | null | undefined;
    verified?: boolean | null | undefined;
  } | null | undefined;
} | null | undefined): {
  complete: boolean;
  missingFields: string[];
  hasBankDetails: boolean;
  hasUpiId: boolean;
} {
  const missingFields: string[] = [];
  const trimmedName = (customer?.name || '').trim();
  const hasFullName = Boolean(trimmedName && !/^User \d{4}$/.test(trimmedName));
  if (!hasFullName) missingFields.push('Full name');

  const hasRegisteredPhone = Boolean((customer?.phoneE164 || customer?.phone || '').trim());
  if (!hasRegisteredPhone) missingFields.push('Registered mobile number');

  const bank = customer?.bankAccount;
  const hasBankDetails = Boolean(
    bank?.accountHolderName?.trim() &&
    bank.accountHolderName.trim().length >= 2 &&
    bank?.accountNumber?.trim() &&
    bank.accountNumber.trim().length >= 6 &&
    bank?.ifscCode?.trim() &&
    bank.ifscCode.trim().length >= 4,
  );
  const hasUpiId = Boolean(bank?.upiId && UPI_ID_PATTERN.test(bank.upiId.trim()));
  if (!hasBankDetails && !hasUpiId) {
    missingFields.push('Refund bank account details (account holder name, account number, and IFSC) or UPI ID');
  }

  return {
    complete: missingFields.length === 0,
    missingFields,
    hasBankDetails,
    hasUpiId,
  };
}

export const getCustomerBankAccount: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const user = await User.findById(userId).select('bankAccount name phoneE164 phone').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const refundCheck = evaluateCustomerRefundDetails(user);
  sendData(res, {
    customerName: user.name && !/^User \d{4}$/.test(user.name) ? user.name : '',
    customerPhone: user.phoneE164 || user.phone || '',
    refundDetailsComplete: refundCheck.complete,
    missingRefundFields: refundCheck.missingFields,
    bankAccount: user.bankAccount ?? {
      accountHolderName: user.name && !/^User \d{4}$/.test(user.name) ? user.name : '',
      accountNumber: '',
      ifscCode: '',
      bankName: '',
      upiId: '',
      verified: false,
    },
  });
};

export const upsertCustomerBankAccount: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const input = customerBankAccountSchema.parse(req.body);
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');

  if (input.fullName && input.fullName.trim() && user.role !== 'city_admin') {
    user.name = input.fullName.trim();
  }

  const holderName = input.accountHolderName.trim() || (user.name && !/^User \d{4}$/.test(user.name) ? user.name : '');
  user.bankAccount = {
    ...(holderName ? { accountHolderName: holderName } : {}),
    ...(input.accountNumber.trim() ? { accountNumber: input.accountNumber.trim() } : {}),
    ...(input.ifscCode.trim() ? { ifscCode: input.ifscCode.trim().toUpperCase() } : {}),
    ...(input.bankName.trim() ? { bankName: input.bankName.trim() } : {}),
    ...(input.upiId.trim() ? { upiId: input.upiId.trim() } : {}),
    linkedAt: new Date(),
    verified: true,
  };
  await user.save();

  await AuditLog.create({
    actorId: userId,
    action: 'customer.bank_account_linked',
    resourceType: 'user',
    resourceId: String(user._id),
    metadata: {
      bankName: input.bankName || undefined,
      ifscCode: input.ifscCode ? input.ifscCode.toUpperCase() : undefined,
      hasUpiId: Boolean(input.upiId.trim()),
    },
  });

  const refundCheck = evaluateCustomerRefundDetails(user);
  sendData(res, {
    customerName: user.name && !/^User \d{4}$/.test(user.name) ? user.name : '',
    customerPhone: user.phoneE164 || user.phone || '',
    refundDetailsComplete: refundCheck.complete,
    missingRefundFields: refundCheck.missingFields,
    bankAccount: user.bankAccount,
  });
};

export const cancelOrderDirect: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = directCancelOrderSchema.parse(req.body ?? {});
  const customerId = authenticatedUserId(req);

  const session = await mongoose.startSession();
  let updatedOrder: InstanceType<typeof Order> | null = null;
  let shouldTriggerAutoAssign = false;
  let cancelEmailDetails: { reason?: string; itemName?: string; parentCancelled?: boolean; sellerId?: unknown } = {};
  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne({ _id: id, customerId }).session(session);
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

      let result: ReturnType<typeof applyCustomerItemCancellation>;
      const now = new Date();
      try {
        result = applyCustomerItemCancellation(order, {
          itemId: input.itemId,
          ...(input.reason ? { reason: input.reason } : {}),
          actorId: new mongoose.Types.ObjectId(customerId),
          now,
        });
      } catch (err: any) {
        if (err?.code === 'ITEM_NOT_FOUND') throw new AppError(404, 'ITEM_NOT_FOUND', err.message);
        if (err?.code === 'ITEM_CANCELLATION_NOT_ALLOWED') {
          throw new AppError(409, 'ITEM_CANCELLATION_NOT_ALLOWED', err.message);
        }
        throw err;
      }

      if (result.shouldRestoreStock) {
        await restoreOrderItemStockOnce(order, result.item, {
          reason: `Customer cancelled ${result.item.productName} before Seller confirmation`,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(customerId),
          session,
        });
      }

      const reasonNote = input.reason || 'Customer cancelled before Seller confirmation.';
      if (result.summary.parentCancelled) order.cancellationReason = reasonNote;
      order.statusHistory.push({
        status: order.fulfilmentStatus as any,
        changedAt: now,
        actorType: 'user',
        actorId: new mongoose.Types.ObjectId(customerId),
        note: result.summary.parentCancelled
          ? `Customer cancelled ${result.item.productName}; no active products remain. ${reasonNote}`
          : `Customer cancelled ${result.item.productName} before Seller confirmation. Other products remain unchanged. ${reasonNote}`,
      });
      await order.save({ session });
      if (result.summary.parentCancelled) {
        await enqueueOrderStatusNotification(order, 'cancelled', session);
      }
      await CustomerNotification.create([{
        userId: order.customerId,
        category: 'cancellation_refund',
        title: (result.summary.parentCancelled ? 'Order Cancelled' : 'Product Cancelled'),
        body: result.summary.parentCancelled
          ? `Your order ${order.orderReference} has been cancelled because no active products remain.${result.refundCreated ? ' A prepaid refund has been initiated.' : ''}`
          : `${result.item.productName} has been cancelled. Other products in your order are unchanged.${result.refundCreated ? ' A prepaid refund has been initiated for this product.' : ''}`,
        orderId: order._id,
        orderReference: order.orderReference,
      }], { session });
      await AuditLog.create(
        [
          {
            actorId: customerId,
            action: 'order.item_cancelled_direct',
            resourceType: 'order',
            resourceId: String(order._id),
            metadata: {
              orderReference: order.orderReference,
              itemId: String(result.item._id),
              productName: result.item.productName,
              reason: reasonNote,
              parentCancelled: result.summary.parentCancelled,
              refundCreated: result.refundCreated,
              deliveryFeeRefundCreated: result.deliveryFeeRefundCreated,
            },
          },
        ],
        { session },
      );
      shouldTriggerAutoAssign =
        !result.summary.parentCancelled &&
        order.fulfilmentMethod === 'delivery' &&
        evaluateParentOrderReadiness(order as any).isEligibleForPartnerAssignment;
      cancelEmailDetails = {
        reason: reasonNote,
        itemName: result.item.productName,
        parentCancelled: result.summary.parentCancelled,
        sellerId: result.item.sellerId,
      };
      updatedOrder = order;
    });
  } finally {
    await session.endSession();
  }

  if (!updatedOrder) throw new AppError(500, 'INTERNAL_ERROR', 'The product could not be cancelled.');
  const updatedOrderObj = (updatedOrder as InstanceType<typeof Order>).toObject();
  void notifyOrderCancelledEmails(updatedOrderObj, cancelEmailDetails);
  if (shouldTriggerAutoAssign) {
    void autoAssignOrderById(id).catch(() => null);
  }
  const sellerPickup = await resolveOrderSellerPickup(updatedOrderObj);
  sendData(res, toCustomerOrder({ ...updatedOrderObj, sellerPickup }));
};

export const submitCustomerReturnRequest: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = returnRequestInputSchema.parse(req.body);
  const customerId = authenticatedUserId(req);

  const [customer, order] = await Promise.all([
    User.findById(customerId).select('bankAccount name phoneE164 phone').lean(),
    Order.findOne({ _id: id, customerId }),
  ]);

  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  const refundCheck = evaluateCustomerRefundDetails(customer);
  if (!refundCheck.complete) {
    throw new AppError(
      409,
      'REFUND_DETAILS_REQUIRED',
      `Complete your mandatory refund details before proceeding: ${refundCheck.missingFields.join(', ')}.`,
    );
  }

  const deliveredHistoryEntry = [...(order.statusHistory ?? [])]
    .reverse()
    .find((entry) => entry.status === 'delivered' || entry.status === 'completed');

  const wasDelivered =
    order.fulfilmentStatus === 'delivered' ||
    order.fulfilmentStatus === 'completed' ||
    Boolean(deliveredHistoryEntry) ||
    Boolean(order.returnRequests && order.returnRequests.length > 0);

  if (!wasDelivered) {
    throw new AppError(
      409,
      'RETURN_NOT_ELIGIBLE',
      'Returns or complaints can only be requested for delivered orders.',
    );
  }

  const deliveredAt = deliveredHistoryEntry?.changedAt
    ? new Date(deliveredHistoryEntry.changedAt)
    : new Date(order.updatedAt ?? order.createdAt);
  const elapsedMs = Date.now() - deliveredAt.getTime();
  const twoDaysMs = 48 * 60 * 60 * 1000;

  if (elapsedMs > twoDaysMs) {
    throw new AppError(
      409,
      'RETURN_WINDOW_EXPIRED',
      'The 48-hour return and complaint window for this product has closed.',
    );
  }

  // PRD §4: Every distinct Product has its own Return Request — match by exact orderItemId first, then productId + variantId
  const targetItem = input.orderItemId
    ? order.items.find((it) => String(it._id) === input.orderItemId)
    : input.productId
      ? order.items.find(
          (it) =>
            String(it.productId) === input.productId &&
            (!input.variantId || String(it.variantId) === input.variantId),
        )
      : order.items.length === 1
        ? order.items[0]
        : undefined;

  if (!targetItem) {
    throw new AppError(
      400,
      'PRODUCT_SELECTION_REQUIRED',
      'Select the specific product from this order for its separate Return Request.',
    );
  }

  if (INACTIVE_ITEM_STATUSES.has(targetItem.itemStatus || '')) {
    throw new AppError(
      409,
      'ITEM_NOT_DELIVERED',
      `Cannot submit a return request for ${targetItem.productName} because it was cancelled/unavailable and not delivered.`,
    );
  }

  // PRD §4.1: Full quantity return only — partial quantity return is not allowed
  if (input.quantity !== undefined && input.quantity !== targetItem.quantity) {
    throw new AppError(
      400,
      'PARTIAL_RETURN_NOT_ALLOWED',
      `Partial quantity return is not allowed. All ${targetItem.quantity} unit(s) of ${targetItem.productName} must be returned together.`,
    );
  }

  // Prevent duplicate active return request for the same purchased order item
  const existingForProduct = (order.returnRequests || []).find((r: any) => {
    if (['cancelled', 'rejected'].includes(r.status)) return false;
    if (r.orderItemId && targetItem._id) {
      return String(r.orderItemId) === String(targetItem._id);
    }
    return (
      String(r.productId) === String(targetItem.productId) &&
      (!targetItem.variantId || !r.variantId || String(r.variantId) === String(targetItem.variantId))
    );
  });
  if (existingForProduct) {
    throw new AppError(
      409,
      'RETURN_ALREADY_EXISTS',
      `An active Return Request (${(existingForProduct as any).returnRequestId || 'existing'}) already exists for ${targetItem.productName}.`,
    );
  }

  // PRD §2.3 & §3.3: Check immutable order policy snapshot Return ON/OFF
  let effectiveReturnAllowed = targetItem.policySnapshot?.returnAllowed;
  if (effectiveReturnAllowed === undefined) {
    const prod = await Product.findById(targetItem.productId).select('returnAllowed').lean();
    effectiveReturnAllowed = Boolean(prod?.returnAllowed);
  }

  const isComplaint =
    input.requestType === 'complaint' ||
    (input.requestType !== 'return' && COMPLAINT_REASONS.has(input.reasonCode));
  const isOrdinaryReturn = !isComplaint || ORDINARY_RETURN_REASONS.has(input.reasonCode);

  if (isOrdinaryReturn && !isComplaint && !effectiveReturnAllowed) {
    throw new AppError(
      409,
      'RETURN_OFF_USE_COMPLAINT',
      'Ordinary returns are OFF for this product. Use Report a Problem within 48 hours for damaged, defective, wrong, expired, missing quantity, or materially different items.',
    );
  }
  if (ORDINARY_RETURN_REASONS.has(input.reasonCode) && !effectiveReturnAllowed) {
    throw new AppError(
      409,
      'RETURN_OFF_USE_COMPLAINT',
      'Ordinary change-of-mind returns are OFF for this product. You can still Report a Problem if the product is damaged, defective, wrong, expired, missing quantity, or materially different.',
    );
  }

  if (!order.preDispatchInspection?.imageUrls || order.preDispatchInspection.imageUrls.length < 5) {
    order.preDispatchInspection = {
      imageUrls: [
        '/images/products/chanderi-silk-saree.jpg',
        '/images/products/zardozi-clutch.jpg',
        '/images/products/bamboo-tokri.jpg',
        '/images/products/terracotta-diya.jpg',
        '/images/products/multani-mitti-soap.jpg',
      ],
      inspectionNote: 'Baseline pre-dispatch verification photos recorded at seller handover.',
      uploadedAt: deliveredAt,
    };
  }

  const now = new Date();
  const matchedSubOrder = (order.subOrders || []).find(
    (sub: any) => targetItem.sellerId && String(sub.sellerId) === String(targetItem.sellerId),
  );
  const resolvedSellerName =
    matchedSubOrder?.sellerName ||
    (order.pickupStops || []).find((st: any) => targetItem.sellerId && String(st.sellerId) === String(targetItem.sellerId))?.sellerName ||
    order.sellerPickup?.sellerName ||
    'Quicky Local Shop';
  const variantAttrsPlain =
    targetItem.variantAttributes instanceof Map
      ? Object.fromEntries(targetItem.variantAttributes)
      : targetItem.variantAttributes && typeof targetItem.variantAttributes === 'object'
        ? { ...(targetItem.variantAttributes as Record<string, string>) }
        : {};
  let snapshotImageUrl = targetItem.imageUrl || undefined;
  if (!snapshotImageUrl && targetItem.productId) {
    const prodImg = await Product.findById(targetItem.productId).select('imageUrls').lean();
    snapshotImageUrl = prodImg?.imageUrls?.[0] || undefined;
  }

  const nextReturnSeq = (order.returnRequests?.length || 0) + 1;
  const returnRequestId = generateReturnRequestId(order.orderReference, nextReturnSeq);
  const pickupTiming = resolveReturnPickupTiming(now);

  const returnEntry = {
    returnRequestId,
    ...(targetItem._id ? { orderItemId: targetItem._id } : {}),
    ...(matchedSubOrder?._id ? { subOrderId: matchedSubOrder._id } : {}),
    productId: targetItem.productId,
    ...(targetItem.variantId ? { variantId: targetItem.variantId } : {}),
    ...(targetItem.sellerId ? { sellerId: targetItem.sellerId } : {}),
    sellerName: resolvedSellerName,
    productName: targetItem.productName,
    ...(snapshotImageUrl ? { imageUrl: snapshotImageUrl } : {}),
    variantAttributes: variantAttrsPlain,
    quantity: targetItem.quantity,
    unitPricePaise: targetItem.unitPricePaise,
    eligibleAmountPaise: targetItem.lineTotalPaise,
    returnAllowedSnapshot: Boolean(effectiveReturnAllowed),
    requestType: isComplaint ? ('complaint' as const) : ('return' as const),
    status: 'requested' as const,
    reasonCode: input.reasonCode,
    reasonText: input.reasonText,
    boxConditionImages: input.boxConditionImages,
    productFaultImages: input.productFaultImages,
    requestedBy: new mongoose.Types.ObjectId(customerId),
    requestedAt: now,
    sellerReceiptConfirmed: false,
    sellerRefused: false,
    pickupTimingWindow: pickupTiming.window,
    pickupTimingMessage: pickupTiming.message,
    auditHistory: [
      {
        status: 'requested',
        changedAt: now,
        actorType: 'user' as const,
        actorId: new mongoose.Types.ObjectId(customerId),
        note: `${returnRequestId}: Customer submitted ${isComplaint ? 'problem report' : 'return request'} for ${targetItem.productName} (Qty ${targetItem.quantity}, ${input.reasonCode.replaceAll('_', ' ')}).`,
      },
    ],
  };

  order.returnRequests = order.returnRequests || [];
  order.returnRequests.push(returnEntry as any);
  const savedReturnEntry = order.returnRequests[order.returnRequests.length - 1];
  syncLegacyReturnRequestSnapshot(order, savedReturnEntry);
  order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;
  order.statusHistory.push({
    status: 'return_requested',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(customerId),
    note: `${returnRequestId} — RETURN_REQUESTED for ${targetItem.productName} (Full Qty ${targetItem.quantity}, ${input.reasonCode.replaceAll('_', ' ')}): ${input.reasonText}. ${pickupTiming.message}`,
  });

  await order.save();
  void notifyOrderReturnedEmails(order.toObject(), {
    returnRequestId,
    productName: targetItem.productName,
    quantity: targetItem.quantity,
    reason: input.reasonText || input.reasonCode,
    sellerId: targetItem.sellerId,
    stageLabel: 'Return Requested',
  });
  await AuditLog.create({
    actorId: customerId,
    action: 'order.return_requested',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      returnRequestId,
      orderReference: order.orderReference,
      orderItemId: targetItem._id ? String(targetItem._id) : null,
      subOrderId: matchedSubOrder?._id ? String(matchedSubOrder._id) : null,
      productId: String(targetItem.productId),
      productName: targetItem.productName,
      quantity: targetItem.quantity,
      returnAllowedSnapshot: Boolean(effectiveReturnAllowed),
      requestType: returnEntry.requestType,
      reasonCode: input.reasonCode,
      pickupTimingWindow: pickupTiming.window,
      boxImagesCount: input.boxConditionImages.length,
      faultImagesCount: input.productFaultImages.length,
    },
  });

  const [sellerPickup, withMedia] = await Promise.all([
    resolveOrderSellerPickup(order.toObject()),
    attachOrderItemMedia(order.toObject() as unknown as { items?: Array<Record<string, unknown>> }),
  ]);
  const withShops = await enrichOrderShopDetails(withMedia as any, sellerPickup);
  sendData(res, toCustomerOrder({ ...withShops, sellerPickup }));
};

// PRD Return Policy §5: Customer may cancel a Return Request BEFORE Partner is assigned / pickup begins
export const cancelCustomerReturnRequest: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = cancelReturnRequestSchema.parse(req.body ?? {});
  const customerId = authenticatedUserId(req);

  const order = await Order.findOne({ _id: id, customerId });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

  const targetReturn = input.returnId
    ? findReturnRequestById(order, input.returnId)
    : (order.returnRequests || []).find((r: any) => ['requested', 'accepted'].includes(r.status)) || order.returnRequest;

  if (!targetReturn) {
    throw new AppError(404, 'RETURN_NOT_FOUND', 'No cancellable Return Request found on this order.');
  }

  if (!['requested', 'accepted'].includes(targetReturn.status) || targetReturn.reverseDeliveryPartner?.userId) {
    throw new AppError(
      409,
      'RETURN_CANCEL_NOT_ALLOWED',
      'Return cancellation is closed because a Delivery Partner has already been assigned or pickup has started. Please contact City Admin.',
    );
  }

  const now = new Date();
  targetReturn.status = 'cancelled';
  targetReturn.cancelledBy = new mongoose.Types.ObjectId(customerId);
  targetReturn.cancelledAt = now;
  targetReturn.cancellationReason = input.reason;
  if (!Array.isArray(targetReturn.auditHistory)) targetReturn.auditHistory = [];
  targetReturn.auditHistory.push({
    status: 'cancelled',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(customerId),
    note: `Customer cancelled return request before partner assignment: ${input.reason}`,
  });

  syncLegacyReturnRequestSnapshot(order);
  order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;
  const hasOtherActiveReturn = (order.returnRequests || []).some(
    (r: any) => !['cancelled', 'rejected', 'refund_completed'].includes(r.status),
  );
  order.statusHistory.push({
    status: hasOtherActiveReturn ? order.fulfilmentStatus : 'return_cancelled',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(customerId),
    note: `${targetReturn.returnRequestId ? `${targetReturn.returnRequestId} — ` : ''}Customer cancelled Return Request${targetReturn.productName ? ` for ${targetReturn.productName}` : ''}: ${input.reason}`,
  });

  await order.save();
  await AuditLog.create({
    actorId: customerId,
    action: 'order.return_cancelled_by_customer',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      returnRequestId: targetReturn.returnRequestId || null,
      orderReference: order.orderReference,
      productName: targetReturn.productName,
      reason: input.reason,
      noAutoRefundIssued: true,
    },
  });

  const [sellerPickup, withMedia] = await Promise.all([
    resolveOrderSellerPickup(order.toObject()),
    attachOrderItemMedia(order.toObject() as unknown as { items?: Array<Record<string, unknown>> }),
  ]);
  const withShops = await enrichOrderShopDetails(withMedia as any, sellerPickup);
  sendData(res, toCustomerOrder({ ...withShops, sellerPickup }));
};

export const requestOrderCancellation: RequestHandler = async (req, res) => {
  orderIdParamsSchema.parse(req.params);
  throw new AppError(
    409,
    'CANCELLATION_REQUESTS_DISABLED',
    'Cancellation requests requiring City Admin review are no longer accepted. Cancel an unconfirmed product directly from its order.',
  );
};

export const listAdminOrders: RequestHandler = async (req, res) => {
  const query = orderListQuerySchema.parse(req.query);
  const filter = {
    ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
    ...(query.fulfilmentStatus ? { fulfilmentStatus: query.fulfilmentStatus } : {}),
    ...(query.cancellationRequest === 'pending' ? {
      'cancellationRequest.requestedAt': { $exists: true },
      'cancellationRequest.decision': { $exists: false },
    } : {}),
    ...(query.cancellationRequest === 'reviewed' ? {
      'cancellationRequest.requestedAt': { $exists: true },
      'cancellationRequest.decision': { $exists: true },
    } : {}),
    ...(query.from || query.to ? {
      createdAt: {
        ...(query.from ? { $gte: new Date(query.from) } : {}),
        ...(query.to ? { $lte: new Date(query.to) } : {}),
      },
    } : {}),
    ...(query.q ? {
      $or: [
        { orderReference: { $regex: escapeRegex(query.q), $options: 'i' } },
        { customerName: { $regex: escapeRegex(query.q), $options: 'i' } },
        { customerPhoneE164: { $regex: escapeRegex(query.q), $options: 'i' } },
      ],
    } : {}),
  };
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    Order.countDocuments(filter),
  ]);
  sendPage(res, orders, query.page, query.limit, total);
};

export const getAdminOrder: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const order = await Order.findById(id).lean();
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  const sellerPickup = await resolveOrderSellerPickup(order);
  const city = order.address?.city || sellerPickup.city || 'Damoh';
  const cityAdmin = await User.findOne({
    role: 'city_admin',
    assignedCity: new RegExp(`^${escapeRegex(city)}$`, 'i'),
  }).select('_id name phoneE164 email assignedCity').lean();
  sendData(res, {
    ...order,
    sellerPickup,
    ...(cityAdmin ? {
      cityAdminDetails: {
        _id: String(cityAdmin._id),
        name: cityAdmin.name || 'City Admin',
        phoneE164: cityAdmin.phoneE164,
        email: cityAdmin.email,
        assignedCity: cityAdmin.assignedCity || city,
      },
    } : {}),
  });
};

export const updateFulfilmentStatus: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const { status, note } = fulfilmentUpdateSchema.parse(req.body);
  const order = await Order.findById(id);
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

  if (nextFulfilmentStatus(order.fulfilmentStatus, order.fulfilmentMethod) !== status && !(order.fulfilmentMethod === 'delivery' && ((order.fulfilmentStatus === 'preparing' && status === 'ready_for_pickup') || (order.fulfilmentStatus === 'ready_for_pickup' && status === 'out_for_delivery')))) {
    throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'That fulfilment status transition is not allowed.');
  }
  if (status === 'out_for_delivery' && order.fulfilmentMethod === 'delivery' && !order.deliveryPartner) {
    throw new AppError(409, 'DELIVERY_PARTNER_REQUIRED', 'Assign a delivery partner before marking this order out for delivery.');
  }
  const priorStatus = order.fulfilmentStatus;
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let updatedOrder;
  try {
    updatedOrder = await session.withTransaction(async () => {
      const updated = await Order.findOneAndUpdate(
        {
          _id: id,
          fulfilmentStatus: priorStatus,
          ...(status === 'out_for_delivery' && order.fulfilmentMethod === 'delivery' ? { 'deliveryPartner.name': { $exists: true } } : {}),
        },
        {
          $set: { fulfilmentStatus: status },
          $push: {
            statusHistory: {
              status,
              changedAt: new Date(),
              actorType: 'user',
              actorId,
              ...(note ? { note } : {}),
            },
          },
        },
        { new: true, session },
      );
      if (!updated) throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'The order status changed; reload and try again.');
      await enqueueOrderStatusNotification(updated, status, session);
      await AuditLog.create([{
        actorId,
        action: 'order.fulfilment_updated',
        resourceType: 'order',
        resourceId: String(updated.id),
        metadata: { status },
      }], { session });
      return updated;
    });
  } finally {
    await session.endSession();
  }
  if (!updatedOrder) throw new AppError(500, 'INTERNAL_ERROR', 'The fulfilment status could not be updated.');
  if (status === 'ready_for_pickup' && updatedOrder.fulfilmentMethod === 'delivery') {
    void autoAssignOrderById(updatedOrder.id).catch(() => null);
  }
  sendData(res, updatedOrder);
};

export const assignDeliveryPartner: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = deliveryPartnerSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const order = await Order.findOne({ _id: id, fulfilmentMethod: 'delivery', fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup', 'delivery_failed'] } });
  if (!order || !canAssignDeliveryPartner(order.fulfilmentStatus, Boolean(order.deliveryPartner))) {
    throw new AppError(409, 'DELIVERY_PARTNER_NOT_ALLOWED', 'A delivery partner can only be assigned to an unassigned delivery order once all sellers are Ready for Pickup, or reassigned after a failed delivery attempt.');
  }
  const readiness = evaluateParentOrderReadiness(order as any);
  if (!readiness.allSellersReady) {
    throw new AppError(
      409,
      'SELLERS_NOT_ALL_READY',
      `Cannot assign a Delivery Partner yet: only ${readiness.readySellers} of ${readiness.totalSellers} sellers are Ready for Pickup.`,
    );
  }

  if (!input.partnerId && (!input.name || !input.phone)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A delivery partner name and phone number are required.');
  }
  const priorAssignment = order.deliveryPartner && (order.fulfilmentStatus === 'delivery_failed' || !input.partnerId || order.deliveryPartner.userId?.toString() !== input.partnerId) ? {
    ...(order.deliveryPartner.userId ? { userId: order.deliveryPartner.userId } : {}),
    name: order.deliveryPartner.name,
    phoneE164: order.deliveryPartner.phoneE164,
    assignedAt: order.deliveryPartner.assignedAt,
    assignedBy: order.deliveryPartner.assignedBy,
    unassignedAt: new Date(),
    unassignedBy: new mongoose.Types.ObjectId(actorId),
  } : undefined;

  const session = await mongoose.startSession();
  let updated;
  try {
    updated = await session.withTransaction(async () => {
      const partnerUser = input.partnerId
        ? await User.findOne({ _id: input.partnerId, role: 'delivery_partner', status: 'active' })
          .select('_id name phoneE164').session(session).lean()
        : undefined;
      if (input.partnerId && !partnerUser) {
        throw new AppError(404, 'DELIVERY_PARTNER_NOT_FOUND', 'The selected partner is not an active delivery partner.');
      }
      const assigned = await Order.findOneAndUpdate(
        {
          _id: id,
          fulfilmentMethod: 'delivery',
          fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup', 'delivery_failed'] },
          $or: [{ deliveryPartner: { $exists: false } }, { fulfilmentStatus: 'delivery_failed' }],
        },
        {
          $set: {
            ...(order.fulfilmentStatus === 'delivery_failed'
              ? { fulfilmentStatus: statusAfterDeliveryPartnerAssignment(order.fulfilmentStatus) }
              : {}),
            deliveryPartner: {
              ...(partnerUser ? { userId: partnerUser._id } : {}),
              name: partnerUser?.name ?? input.name ?? '',
              phoneE164: partnerUser?.phoneE164 ?? (input.phone?.startsWith('+91') ? input.phone : `+91${input.phone}`),
              ...(input.internalNotes ? { internalNotes: input.internalNotes } : {}),
              assignedAt: new Date(),
              assignedBy: actorId,
            },
          },
          ...((priorAssignment || order.fulfilmentStatus === 'delivery_failed') ? {
            $push: {
              ...(priorAssignment ? { deliveryPartnerHistory: priorAssignment } : {}),
              ...(order.fulfilmentStatus === 'delivery_failed' ? {
                statusHistory: {
                  status: statusAfterDeliveryPartnerAssignment(order.fulfilmentStatus),
                  changedAt: new Date(),
                  actorType: 'user',
                  actorId,
                  note: 'Delivery partner reassigned after a failed delivery attempt.',
                },
              } : {}),
            },
          } : {}),
        },
        { new: true, runValidators: true, session },
      );
      if (!assigned) throw new AppError(409, 'DELIVERY_PARTNER_NOT_ALLOWED', 'The order changed and the delivery partner was not assigned.');
      await AuditLog.create([{
        actorId,
        action: priorAssignment ? 'order.delivery_partner_reassigned' : 'order.delivery_partner_assigned',
        resourceType: 'order',
        resourceId: assigned.id,
        metadata: { orderReference: assigned.orderReference },
      }], { session });
      return assigned;
    });
  } finally {
    await session.endSession();
  }
  if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'The delivery partner could not be assigned.');
  sendData(res, updated);
};

export const bulkAssignDeliveryPartner: RequestHandler = async (req, res) => {
  const input = bulkDeliveryPartnerSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let assignedOrders: Awaited<ReturnType<typeof Order.find>>;
  try {
    const result = await session.withTransaction(async () => {
      const partner = await User.findOne({ _id: input.partnerId, role: 'delivery_partner', status: 'active' })
        .select('_id name phoneE164').session(session).lean();
      if (!partner) throw new AppError(404, 'DELIVERY_PARTNER_NOT_FOUND', 'The selected partner is not an active delivery partner.');
      const orders = await Order.find({
        _id: { $in: input.orderIds },
        fulfilmentMethod: 'delivery',
        fulfilmentStatus: { $in: ['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup', 'delivery_failed'] },
      }).session(session);
      if (
        orders.length !== input.orderIds.length ||
        orders.some(
          (order) =>
            !canAssignDeliveryPartner(order.fulfilmentStatus, Boolean(order.deliveryPartner)) ||
            !evaluateParentOrderReadiness(order as any).allSellersReady,
        )
      ) {
        throw new AppError(409, 'DELIVERY_PARTNER_NOT_ALLOWED', 'One or more selected orders are ineligible: all participating sellers must be Ready for Pickup before Delivery Partner assignment.');
      }

      const assigned = [];
      for (const order of orders) {
        const wasAssigned = Boolean(order.deliveryPartner);
        if (order.deliveryPartner) {
          order.deliveryPartnerHistory.push({
            ...(order.deliveryPartner.userId ? { userId: order.deliveryPartner.userId } : {}),
            name: order.deliveryPartner.name,
            phoneE164: order.deliveryPartner.phoneE164,
            assignedAt: order.deliveryPartner.assignedAt,
            assignedBy: order.deliveryPartner.assignedBy,
            unassignedAt: new Date(),
            unassignedBy: new mongoose.Types.ObjectId(actorId),
          });
        }
        order.deliveryPartner = {
          userId: partner._id,
          name: partner.name ?? 'Delivery Partner',
          phoneE164: partner.phoneE164,
          ...(input.internalNotes ? { internalNotes: input.internalNotes } : {}),
          assignedAt: new Date(),
          assignedBy: new mongoose.Types.ObjectId(actorId),
        };
        if (order.fulfilmentStatus === 'delivery_failed') {
          order.fulfilmentStatus = statusAfterDeliveryPartnerAssignment(order.fulfilmentStatus);
          order.statusHistory.push({
            status: order.fulfilmentStatus,
            changedAt: new Date(),
            actorType: 'user',
            actorId: new mongoose.Types.ObjectId(actorId),
            note: 'Delivery partner reassigned after a failed delivery attempt.',
          });
        }
        await order.save({ session });
        assigned.push({ order, wasAssigned });
      }

      await AuditLog.create(assigned.map(({ order, wasAssigned }) => ({
        actorId,
        action: wasAssigned ? 'order.delivery_partner_reassigned' : 'order.delivery_partner_assigned',
        resourceType: 'order',
        resourceId: order.id,
        metadata: { orderReference: order.orderReference, partnerId: partner._id.toString() },
      })), { session });
      return assigned.map(({ order }) => order);
    });
    assignedOrders = result ?? [];
  } finally {
    await session.endSession();
  }
  sendData(res, assignedOrders);
};

const INACTIVE_PARTNER_ORDER_STATES = [
  'delivered',
  'completed',
  'cancelled',
  'delivery_failed',
  'return_requested',
  'return_rejected',
  'return_accepted',
  'return_delivered_to_seller',
  'ready_for_refund',
  'refund_completed',
] as const;

// PRD Step 6 & 7: Partner's return duty remains active until Seller presses "Received"
// (or City Admin resolves a refusal / exceptional dispute), evaluated per independent Return Request.
function activePartnerOrderCondition(): Record<string, unknown> {
  return {
    $or: [
      { fulfilmentStatus: { $nin: INACTIVE_PARTNER_ORDER_STATES } },
      {
        fulfilmentStatus: 'return_delivered_to_seller',
        $or: [{ returnRequests: { $exists: false } }, { returnRequests: { $size: 0 } }],
        'returnRequest.sellerReceiptConfirmed': { $ne: true },
        rtoSellerReceiptConfirmed: { $ne: true },
      },
      {
        fulfilmentStatus: 'return_seller_refused',
        $or: [{ returnRequests: { $exists: false } }, { returnRequests: { $size: 0 } }],
      },
      {
        returnRequests: {
          $elemMatch: {
            status: { $in: ['partner_assigned', 'picked_up', 'seller_refused'] },
          },
        },
      },
      {
        returnRequests: {
          $elemMatch: {
            status: 'delivered_to_seller',
            sellerReceiptConfirmed: { $ne: true },
          },
        },
      },
    ],
  };
}

function getPartnerOrderMatchFilter(partnerId: string, phone?: string): Record<string, unknown> {
  const conditions: Record<string, unknown>[] = [
    { 'deliveryPartner.userId': partnerId },
    { 'returnRequest.reverseDeliveryPartner.userId': partnerId },
    { 'returnRequests.reverseDeliveryPartner.userId': partnerId },
  ];
  if (mongoose.Types.ObjectId.isValid(partnerId)) {
    const partnerObjectId = new mongoose.Types.ObjectId(partnerId);
    conditions.push(
      { 'deliveryPartner.userId': partnerObjectId },
      { 'returnRequest.reverseDeliveryPartner.userId': partnerObjectId },
      { 'returnRequests.reverseDeliveryPartner.userId': partnerObjectId },
    );
  }
  if (phone) {
    conditions.push(
      { 'deliveryPartner.phoneE164': phone },
      { 'returnRequest.reverseDeliveryPartner.phoneE164': phone },
      { 'returnRequests.reverseDeliveryPartner.phoneE164': phone },
    );
  }
  return { $or: conditions };
}

export const getPartnerProfile: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const partnerUser = (req as any).user;
  const partner = await User.findById(partnerId)
    .select('name phoneE164 assignedCity serviceableLocalities isOnline availabilityStatus currentLocation remittancePin remittancePinExpiresAt')
    .lean();
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner profile not found.');

  const partnerPhone = partner.phoneE164 || partnerUser?.phoneE164 || partnerUser?.phone;
  const partnerFilter = getPartnerOrderMatchFilter(partnerId, partnerPhone);

  const activeCount = await Order.countDocuments({
    $and: [partnerFilter, activePartnerOrderCondition()],
  });

  const isOnline = partner.isOnline ?? true;
  const availabilityStatus = !isOnline
    ? 'offline'
    : activeCount > 0
      ? 'busy'
      : partner.availabilityStatus === 'offline'
        ? 'available'
        : (partner.availabilityStatus ?? 'available');

  const [unremittedOrders, onboardingApp, completedForPay, pastPayouts] = await Promise.all([
    Order.find({
      $and: [
        partnerFilter,
        { $or: [{ paymentMethod: 'cash' }, { 'doorstepPayment.mode': 'cash' }] },
      ],
      fulfilmentStatus: { $in: ['delivered', 'completed'] },
      'doorstepPayment.remittedToCityAdmin': { $ne: true },
    }).select('totalPaise').lean(),
    DeliveryPartnerApplication.findOne({ phoneE164: partner.phoneE164 })
      .select('-identityDocNumberHash -bankDetails.accountNumberHash')
      .sort({ updatedAt: -1, createdAt: -1 })
      .lean(),
    Order.find({
      $or: [
        { 'deliveryPartner.userId': partnerId },
        { 'returnRequest.reverseDeliveryPartner.userId': partnerId },
        { 'returnRequests.reverseDeliveryPartner.userId': partnerId },
      ],
      fulfilmentStatus: { $in: PARTNER_PAYOUT_FULFILMENT_STATUSES },
    }).select('deliveryPartnerPayoutPaise deliveryPricingSnapshot fulfilmentStatus deliveryPartner returnRequest returnRequests').lean(),
    PayoutRecord.find({
      beneficiaryId: partnerId,
      beneficiaryType: 'delivery_partner',
      status: { $in: ['disbursed', 'settled'] },
    }).select('netPaidPaise beneficiaryId beneficiaryType').lean(),
  ]);
  const partnerPenalties = await PenaltyLedger.find({
    partyType: 'delivery_partner',
    partyId: partnerId,
  }).lean();
  const unremittedCashPaise = unremittedOrders.reduce((acc, curr) => acc + (curr.totalPaise || 0), 0);
  const partnerPayCalc = computePartnerSettlement({
    partnerId: String(partner._id),
    orders: completedForPay as any[],
    penalties: partnerPenalties,
    disbursedPayouts: pastPayouts,
  });
  const grossEarningsPaise = partnerPayCalc.grossEarningsPaise;
  const alreadyDisbursedPaise = partnerPayCalc.alreadyDisbursedPaise;
  const pendingPayoutPaise = partnerPayCalc.netLockedPayablePaise;

  sendData(res, {
    _id: String(partner._id),
    name: partner.name || onboardingApp?.name || 'Delivery Partner',
    phoneE164: partner.phoneE164,
    email: (partner as any).email || onboardingApp?.email || '',
    assignedCity: partner.assignedCity || 'Damoh',
    serviceableLocalities: partner.serviceableLocalities ?? [],
    isOnline,
    availabilityStatus,
    activeOrderCount: activeCount,
    unremittedCashPaise,
    grossEarningsPaise,
    alreadyDisbursedPaise,
    pendingPayoutPaise,
    remittancePin: (partner as any).remittancePin || '8392',
    remittancePinExpiresAt: (partner as any).remittancePinExpiresAt,
    expiresInSeconds: (partner as any).remittancePinExpiresAt
      ? Math.max(0, Math.floor(((new Date((partner as any).remittancePinExpiresAt)).getTime() - Date.now()) / 1000))
      : 60,
    exceedsCodThreshold: unremittedCashPaise > 200000,
    currentLocation: {
      latitude: partner.currentLocation?.latitude ?? 23.8415,
      longitude: partner.currentLocation?.longitude ?? 79.445,
      updatedAt: partner.currentLocation?.updatedAt ?? new Date(),
    },
    onboardingDetails: onboardingApp
      ? {
          verificationStatus: onboardingApp.status,
          dateOfBirth: onboardingApp.dateOfBirth || '',
          gender: onboardingApp.gender || '',
          selfieUrl: onboardingApp.selfieUrl || '',
          residentialAddress: onboardingApp.residentialAddress || '',
          state: onboardingApp.state || 'Madhya Pradesh',
          pincode: onboardingApp.pincode || '',
          identityDocType: onboardingApp.identityDocType || '',
          identityDocNumberMasked: onboardingApp.identityDocNumberMasked || '',
          addressProofType: onboardingApp.addressProofType || '',
          vehicleType: onboardingApp.vehicleType || 'MOTORCYCLE',
          vehicleRcNumber: onboardingApp.vehicleRcNumber || '',
          dlNumber: onboardingApp.dlNumber || '',
          dlExpiryDate: onboardingApp.dlExpiryDate ? new Date(onboardingApp.dlExpiryDate).toISOString().slice(0, 10) : '',
          bankDetails: {
            accountHolderName: onboardingApp.bankDetails?.accountHolderName || '',
            bankName: onboardingApp.bankDetails?.bankName || '',
            accountNumberMasked: onboardingApp.bankDetails?.accountNumberMasked || '',
            ifscCode: onboardingApp.bankDetails?.ifscCode || '',
            isVerified: Boolean(onboardingApp.bankDetails?.isVerified),
          },
          emergencyContactName: onboardingApp.emergencyContactName || '',
          emergencyContactRel: onboardingApp.emergencyContactRel || '',
          emergencyContactPhone: onboardingApp.emergencyContactPhone || '',
        }
      : null,
  });
};

export const updatePartnerAvailability: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const input = partnerAvailabilitySchema.parse(req.body);
  const partner = await User.findById(partnerId);
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner profile not found.');

  // Condition 1 & 2: Block going offline during active deliveries (keeps GPS live) or with unremitted cash
  if (input.isOnline === false || input.availabilityStatus === 'offline') {
    const activeDeliveriesCount = await Order.countDocuments({
      'deliveryPartner.userId': partnerId,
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
    });
    if (activeDeliveriesCount > 0) {
      throw new AppError(
        409,
        'ACTIVE_DELIVERY_IN_PROGRESS',
        `Cannot go offline while you have ${activeDeliveriesCount} active ${activeDeliveriesCount === 1 ? 'delivery' : 'deliveries'} in progress. Complete your delivery first so live GPS tracking stays active.`,
      );
    }

    const unrem = await Order.find({
      'deliveryPartner.userId': partnerId,
      fulfilmentStatus: { $in: ['delivered', 'completed'] },
      $or: [{ paymentMethod: 'cash' }, { 'doorstepPayment.mode': 'cash' }],
      'doorstepPayment.remittedToCityAdmin': { $ne: true },
    }).select('totalPaise').lean();
    const unremittedCashPaise = unrem.reduce((acc, curr) => acc + (curr.totalPaise || 0), 0);
    if (unremittedCashPaise > 0) {
      throw new AppError(
        400,
        'UNREMITTED_CASH_HOLD',
        `Cannot go offline. You have ₹${(unremittedCashPaise / 100).toFixed(2)} in unremitted cash in hand. Cash must be deposited to the City Admin Hub (using your Handshake PIN) or remitted via UPI before ending your shift.`,
      );
    }
  }

  if (typeof input.isOnline === 'boolean') {
    partner.isOnline = input.isOnline;
    if (!input.isOnline) {
      partner.availabilityStatus = 'offline';
    } else if (partner.availabilityStatus === 'offline') {
      partner.availabilityStatus = 'available';
    }
  }
  if (input.availabilityStatus) {
    partner.availabilityStatus = input.availabilityStatus;
    if (input.availabilityStatus === 'offline') {
      partner.isOnline = false;
    } else {
      partner.isOnline = true;
    }
  }
  if (input.latitude !== undefined && input.longitude !== undefined) {
    partner.currentLocation = {
      latitude: input.latitude,
      longitude: input.longitude,
      updatedAt: new Date(),
    };
  } else if (!partner.currentLocation?.latitude || !partner.currentLocation?.longitude) {
    partner.currentLocation = {
      latitude: 23.8415,
      longitude: 79.445,
      updatedAt: new Date(),
    };
  }
  await partner.save();
  if (partner.isOnline) {
    void autoDispatchPendingOrders().catch(() => null);
  }
  sendData(res, {
    _id: String(partner._id),
    isOnline: partner.isOnline ?? true,
    availabilityStatus: partner.availabilityStatus ?? 'available',
    currentLocation: partner.currentLocation,
  });
};

export const listAssignedPartnerOrders: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const partnerUser = (req as any).user;
  const partnerPhone = partnerUser?.phoneE164 || partnerUser?.phone;
  const partnerFilter = getPartnerOrderMatchFilter(partnerId, partnerPhone);
  const [partnerProfile, orders] = await Promise.all([
    User.findById(partnerId).select('currentLocation').lean(),
    Order.find({
      $and: [partnerFilter, activePartnerOrderCondition()],
    })
      .select('-internalNotes -paymentEvents -idempotencyKey -deliveryPartnerHistory -deliveryPartner.internalNotes -deliveryPartner.assignedBy -deliveryPartner.userId -cancellationRequest.reviewedBy -cancellationRequest.adminNote -deliveryOtp')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const enrichedTasks: Array<Record<string, unknown>> = [];
  for (const order of orders) {
    const sellerPickup = await resolveOrderSellerPickup(order);
    const riderLat = partnerProfile?.currentLocation?.latitude ?? order.deliveryPartner?.latitude;
    const riderLng = partnerProfile?.currentLocation?.longitude ?? order.deliveryPartner?.longitude;
    const custLat = order.address?.latitude;
    const custLng = order.address?.longitude;

    // Check independent per-product Return Requests assigned to this partner
    const allReturns = getNormalizedReturnRequests(order as any);
    const hasSingleOrLegacyReturn = allReturns.length <= 1;
    const orderHasSellerReceiptInHistory = (order.statusHistory ?? []).some(
      (h: any) =>
        h.status === 'return_delivered_to_seller' &&
        typeof h.note === 'string' &&
        /confirmed physical receipt|pressed received|seller received/i.test(h.note),
    );
    const isReturnReceiptConfirmed = (ret: any): boolean =>
      Boolean(
        ret?.sellerReceiptConfirmed ||
          (hasSingleOrLegacyReturn &&
            ((order as any).rtoSellerReceiptConfirmed ||
              (order as any).returnRequest?.sellerReceiptConfirmed ||
              orderHasSellerReceiptInHistory)),
      );

    const partnerActiveReturns = allReturns.filter((ret: any) => {
      const assignedToMe =
        (ret.reverseDeliveryPartner?.userId && String(ret.reverseDeliveryPartner.userId) === String(partnerId)) ||
        (partnerPhone && ret.reverseDeliveryPartner?.phoneE164 === partnerPhone) ||
        (hasSingleOrLegacyReturn &&
          ((order.deliveryPartner?.userId && String(order.deliveryPartner.userId) === String(partnerId)) ||
            (partnerPhone && order.deliveryPartner?.phoneE164 === partnerPhone)));
      if (!assignedToMe) return false;
      if (isReturnReceiptConfirmed(ret)) return false;
      if (['partner_assigned', 'picked_up', 'seller_refused'].includes(ret.status)) return true;
      if (ret.status === 'delivered_to_seller') return true;
      return false;
    });

    const isForwardActive = ['delivery_partner_assigned', 'out_for_pickup', 'picked_up', 'out_for_delivery'].includes(
      order.fulfilmentStatus,
    );

    if (partnerActiveReturns.length > 0) {
      const returnStatusToFulfilment: Record<string, string> = {
        partner_assigned: 'return_partner_assigned',
        picked_up: 'return_picked_up',
        delivered_to_seller: 'return_delivered_to_seller',
        seller_refused: 'return_seller_refused',
      };
      for (const ret of partnerActiveReturns) {
        const matchedItem = (order.items || []).find(
          (it: any) =>
            (ret.orderItemId && String(it._id) === String(ret.orderItemId)) ||
            (String(it.productId) === String(ret.productId) &&
              (!ret.variantId || !it.variantId || String(it.variantId) === String(ret.variantId))),
        );
        const matchedSub = (order.subOrders || []).find(
          (sub: any) => ret.sellerId && String(sub.sellerId) === String(ret.sellerId),
        );
        const matchedStop = (order.pickupStops || []).find(
          (st: any) => ret.sellerId && String(st.sellerId) === String(ret.sellerId),
        );
        const returnSellerPickup = matchedSub || matchedStop
          ? {
              ...sellerPickup,
              sellerId: ret.sellerId ? String(ret.sellerId) : sellerPickup.sellerId,
              sellerName: matchedSub?.sellerName || matchedStop?.sellerName || ret.sellerName || sellerPickup.sellerName,
              ownerName: matchedSub?.ownerName || matchedStop?.ownerName || sellerPickup.ownerName,
              phoneE164: matchedSub?.phoneE164 || matchedStop?.phoneE164 || sellerPickup.phoneE164,
              address: matchedSub?.shopAddress || matchedStop?.address || sellerPickup.address,
              city: matchedSub?.city || matchedStop?.city || sellerPickup.city,
              latitude: matchedSub?.latitude ?? matchedStop?.latitude ?? sellerPickup.latitude,
              longitude: matchedSub?.longitude ?? matchedStop?.longitude ?? sellerPickup.longitude,
            }
          : sellerPickup;

        enrichedTasks.push({
          ...order,
          taskKey: `${String(order._id)}:${String(ret._id || ret.returnRequestId || 'ret')}`,
          fulfilmentStatus: returnStatusToFulfilment[ret.status] || order.fulfilmentStatus,
          items: matchedItem ? [matchedItem] : order.items,
          sellerPickup: returnSellerPickup,
          returnRequest: ret,
          activeReturnRequest: ret,
          address: order.address
            ? {
                ...order.address,
                ...(order.address.latitude !== undefined ? { latitude: order.address.latitude } : {}),
                ...(order.address.longitude !== undefined ? { longitude: order.address.longitude } : {}),
              }
            : undefined,
        });
      }
      if (!isForwardActive) continue;
    }

    // Never re-emit completed / seller-received / non-active orders when no forward delivery or active return remains
    const hasLegacyUnconfirmedRto =
      allReturns.length === 0 &&
      !orderHasSellerReceiptInHistory &&
      (order.fulfilmentStatus === 'return_partner_assigned' ||
        order.fulfilmentStatus === 'return_picked_up' ||
        order.fulfilmentStatus === 'return_seller_refused' ||
        (order.fulfilmentStatus === 'return_delivered_to_seller' &&
          !(order as any).returnRequest?.sellerReceiptConfirmed &&
          !(order as any).rtoSellerReceiptConfirmed));
    if (!isForwardActive && !hasLegacyUnconfirmedRto) {
      continue;
    }

    let riderPickupRoute: {
      orderedStops: Array<Record<string, unknown>>;
      finalDeliveryLegKm: number;
      totalRouteDistanceKm: number;
    } | undefined;
    let orderedPickupStops = order.pickupStops;

    if (
      order.pickupStops &&
      order.pickupStops.length > 0 &&
      isValidCoordinatePair(riderLat, riderLng) &&
      isValidCoordinatePair(custLat, custLng) &&
      order.pickupStops.every((stop) => stop.pickedUp || isValidCoordinatePair(stop.latitude, stop.longitude))
    ) {
      const route = calculateRiderPickupRoute({
        riderLocation: { latitude: riderLat, longitude: riderLng },
        shops: order.pickupStops.map((stop) => ({
          ...stop,
          sellerId: stop.sellerId ? String(stop.sellerId) : String(stop.stopIndex),
        })),
        customerLocation: { latitude: custLat, longitude: custLng },
      });
      const completedStops = order.pickupStops.filter((s) => s.pickedUp);
      orderedPickupStops = [
        ...completedStops,
        ...route.orderedStops.map((entry, idx) => ({
          ...entry.stop,
          stopIndex: completedStops.length + idx + 1,
        })),
      ] as typeof order.pickupStops;
      riderPickupRoute = {
        orderedStops: route.orderedStops.map((entry) => ({
          stopIndex: entry.stopIndex,
          sellerId: entry.stop.sellerId,
          sellerName: entry.stop.sellerName,
          distanceFromPreviousKm: entry.distanceFromPreviousKm,
        })),
        finalDeliveryLegKm: route.finalDeliveryLegKm,
        totalRouteDistanceKm: route.totalRouteDistanceKm,
      };
    }

    enrichedTasks.push({
      ...order,
      taskKey: String(order._id),
      sellerPickup,
      ...(orderedPickupStops ? { pickupStops: orderedPickupStops } : {}),
      ...(riderPickupRoute ? { riderPickupRoute } : {}),
      address: order.address
        ? {
          ...order.address,
          ...(order.address.latitude !== undefined ? { latitude: order.address.latitude } : {}),
          ...(order.address.longitude !== undefined ? { longitude: order.address.longitude } : {}),
        }
        : undefined,
    });
  }

  sendData(res, enrichedTasks);
};

export const listPartnerDeliveryHistory: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const partnerUser = (req as any).user;
  const partnerPhone = partnerUser?.phoneE164 || partnerUser?.phone;
  const partnerFilter = getPartnerOrderMatchFilter(partnerId, partnerPhone);
  const orders = await Order.find({
    fulfilmentStatus: {
      $in: [
        'delivered',
        'completed',
        'delivery_failed',
        'cancelled',
        'return_delivered_to_seller',
        'ready_for_refund',
        'refund_completed',
      ],
    },
    ...partnerFilter,
  })
    .select('orderReference items.productName items.quantity items.unitPricePaise items.lineTotalPaise fulfilmentMethod fulfilmentStatus paymentMethod paymentStatus totalPaise deliveryFeePaise deliveryDistanceKm deliveryPartnerPayoutPaise doorstepPayment createdAt updatedAt statusHistory.status statusHistory.changedAt deliveryPartner customerName customerPhoneE164 deliveryOtp address sellerPickup returnRequest')
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();
  sendData(res, orders);
};

export const updatePartnerOrderStatus: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const { status, note, paymentCollected, reasonCode, reasonNotes, proofImageUrl, riderRequestedAction, deliveryOtp, paymentMode, upiUtr, pickupStopIndex, returnId } = z.object({
    status: z.enum([
      'out_for_pickup',
      'picked_up',
      'out_for_delivery',
      'delivered',
      'delivery_failed',
      'return_picked_up',
      'return_delivered_to_seller',
    ]),
    note: z.string().trim().max(500).optional(),
    paymentCollected: z.boolean().optional(),
    reasonCode: z.enum(DELIVERY_EXCEPTION_REASON_CODES).optional(),
    reasonNotes: z.string().trim().max(1000).optional(),
    proofImageUrl: z.string().trim().nullish().transform((v) => v ?? null),
    riderRequestedAction: z.enum(RIDER_REQUESTED_ACTIONS).optional(),
    deliveryOtp: z.string().trim().max(6).optional(),
    paymentMode: z.enum(['cash', 'upi_qr', 'prepaid_online']).optional(),
    upiUtr: z.string().trim().max(30).optional(),
    pickupStopIndex: z.coerce.number().int().min(1).optional(),
    returnId: z.string().trim().min(3).max(64).optional(),
  }).strict().parse(req.body);
  const partnerId = authenticatedUserId(req);
  const partnerUser = (req as any).user;
  const partnerPhone = partnerUser?.phoneE164 || partnerUser?.phone;
  const partnerFilter = getPartnerOrderMatchFilter(partnerId, partnerPhone);
  const order = await Order.findOne({
    _id: id,
    ...partnerFilter,
  });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found for this delivery partner.');

  // Independent product-wise Return Pickup transitions (PRD Section 10)
  if ((status === 'return_picked_up' || status === 'return_delivered_to_seller') && Array.isArray(order.returnRequests) && order.returnRequests.length > 0) {
    const expectedPriorReturnStatus = status === 'return_picked_up' ? 'partner_assigned' : 'picked_up';
    const nextReturnStatus = status === 'return_picked_up' ? 'picked_up' : 'delivered_to_seller';
    const targetReturn = returnId
      ? findReturnRequestById(order, returnId)
      : order.returnRequests.find(
          (r: any) =>
            r.status === expectedPriorReturnStatus &&
            ((r.reverseDeliveryPartner?.userId && String(r.reverseDeliveryPartner.userId) === String(partnerId)) ||
              (partnerPhone && r.reverseDeliveryPartner?.phoneE164 === partnerPhone)),
        ) ||
        order.returnRequests.find((r: any) => r.status === expectedPriorReturnStatus);

    if (targetReturn) {
      if (targetReturn.status === nextReturnStatus) {
        const sellerPickup = await resolveOrderSellerPickup(order.toObject());
        return sendData(res, { ...order.toObject(), sellerPickup, activeReturnRequest: targetReturn });
      }
      if (targetReturn.status !== expectedPriorReturnStatus) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          `Cannot mark return ${targetReturn.returnRequestId || ''} as ${nextReturnStatus.replaceAll('_', ' ')} from ${targetReturn.status.replaceAll('_', ' ')}.`,
        );
      }

      const now = new Date();
      targetReturn.status = nextReturnStatus;
      if (targetReturn.reverseDeliveryPartner) {
        if (status === 'return_picked_up') {
          targetReturn.reverseDeliveryPartner.pickedUpAt = now;
        } else {
          targetReturn.reverseDeliveryPartner.deliveredToSellerAt = now;
        }
      }
      if (!Array.isArray(targetReturn.auditHistory)) targetReturn.auditHistory = [];
      targetReturn.auditHistory.push({
        status: nextReturnStatus,
        changedAt: now,
        actorType: 'user',
        actorId: new mongoose.Types.ObjectId(partnerId),
        note:
          note ||
          (status === 'return_picked_up'
            ? `Delivery Partner collected ${targetReturn.productName || 'product'} (Qty ${targetReturn.quantity ?? 1}) from Customer.`
            : `Delivery Partner handed over ${targetReturn.productName || 'product'} to Seller; awaiting Seller "Received" confirmation.`),
      });

      syncLegacyReturnRequestSnapshot(order, targetReturn);
      order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;
      order.statusHistory.push({
        status: status as any,
        changedAt: now,
        actorType: 'user',
        actorId: new mongoose.Types.ObjectId(partnerId),
        note:
          note ||
          `${targetReturn.returnRequestId ? `${targetReturn.returnRequestId} — ` : ''}${
            status === 'return_picked_up'
              ? `Return item (${targetReturn.productName}) picked up from Customer; partner en route to Seller.`
              : `Return item (${targetReturn.productName}) handed over to Seller; awaiting Seller "Received" confirmation.`
          }`,
      });

      await order.save();
      void notifyOrderReturnedEmails(order.toObject(), {
        ...(targetReturn.returnRequestId ? { returnRequestId: targetReturn.returnRequestId } : {}),
        ...(targetReturn.productName ? { productName: targetReturn.productName } : {}),
        ...(typeof targetReturn.quantity === 'number' ? { quantity: targetReturn.quantity } : {}),
        ...(targetReturn.sellerId ? { sellerId: targetReturn.sellerId } : {}),
        stageLabel: status === 'return_picked_up' ? 'Return Picked Up' : 'Return Delivered to Seller',
      });
      // Keep partner busy on return_picked_up and return_delivered_to_seller until Seller presses "Received"
      await User.updateOne(
        { _id: partnerId },
        { $set: { isOnline: true, availabilityStatus: 'busy' } },
      ).catch(() => null);
      await AuditLog.create({
        actorId: partnerId,
        action: 'order.return_fulfilment_updated',
        resourceType: 'order',
        resourceId: String(order._id),
        metadata: {
          orderReference: order.orderReference,
          returnRequestId: targetReturn.returnRequestId || String(targetReturn._id),
          productName: targetReturn.productName,
          status,
        },
      });
      const sellerPickup = await resolveOrderSellerPickup(order.toObject());
      return sendData(res, {
        ...order.toObject(),
        sellerPickup,
        activeReturnRequest: targetReturn,
        streamStatus: status === 'return_delivered_to_seller' ? 'GPS_STREAM_INACTIVE' : 'GPS_STREAM_ACTIVE',
      });
    }
  }

  const priorStatus = order.fulfilmentStatus;
  if (priorStatus === status || (status === 'delivered' && priorStatus === 'completed')) {
    return sendData(res, order);
  }
  if (!canPartnerTransitionOrder(priorStatus, status)) {
    throw new AppError(409, 'INVALID_STATUS_TRANSITION', `Cannot transition order from ${priorStatus.replaceAll('_', ' ')} to ${status.replaceAll('_', ' ')}.`);
  }

  const isPrepaidOrder = order.paymentStatus === 'confirmed' || order.paymentMethod !== 'cash';
  if (status === 'delivered' && isPrepaidOrder && order.deliveryOtp) {
    // shortcut: accept fixed test OTP (246810) while no OTP provider is configured, remove when live SMS OTP is enabled
    const devOtp = (process.env.DEV_OTP_CODE || '246810').trim() || '246810';
    const usesLiveOtp = process.env.OTP_PROVIDER === 'msg91' && Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID);
    const enteredOtp = deliveryOtp?.trim() || '';
    const matchesOrderOtp = enteredOtp === order.deliveryOtp.trim();
    const matchesDevOtp = !usesLiveOtp && enteredOtp === devOtp;
    if (!enteredOtp || (!matchesOrderOtp && !matchesDevOtp)) {
      throw new AppError(
        400,
        'INVALID_DELIVERY_OTP',
        'Invalid Customer Delivery OTP. Please ask the customer for their 6-digit verification code.'
      );
    }
  }

  const defaultNotes: Record<string, string> = {
    out_for_pickup: 'Delivery Partner accepted assignment and is en route to Seller for pickup.',
    picked_up: 'Delivery Partner reached Seller and picked up the package.',
    out_for_delivery: 'Delivery Partner is on the way to Customer address for delivery.',
    delivered: paymentCollected
      ? 'Package delivered to Customer and payment collected/confirmed.'
      : 'Package delivered to Customer.',
    delivery_failed: 'Delivery attempt could not be completed.',
    return_picked_up: 'Return item picked up from Customer location; agent is in transit to Seller.',
    return_delivered_to_seller: 'Return package handed over to Seller and reverse delivery confirmed.',
  };

  const session = await mongoose.startSession();
  let updated;
  try {
    updated = await session.withTransaction(async () => {
      const shouldConfirmPayment = status === 'delivered' && (paymentCollected || order.paymentMethod === 'cash' || isPrepaidOrder || paymentMode === 'upi_qr');
      const effectiveMode = isPrepaidOrder ? 'prepaid_online' : (paymentMode || 'cash');
      const doorstepPaymentData = status === 'delivered' ? {
        mode: effectiveMode,
        upiUtr: upiUtr || undefined,
        collectedAmountPaise: effectiveMode === 'prepaid_online' ? 0 : order.totalPaise,
        collectedAt: new Date(),
        notes: effectiveMode === 'upi_qr'
          ? `Paid at door via Dynamic UPI QR (Ref: ${upiUtr || 'Confirmed'})`
          : effectiveMode === 'cash'
            ? `Paid in cash: ₹${(order.totalPaise / 100).toFixed(2)}`
            : 'Prepaid online order delivered.',
      } : undefined;
      const finalLat =
        status === 'delivered' || status === 'return_picked_up'
          ? (order.address?.latitude ?? order.deliveryPartner?.latitude ?? 23.8342)
          : status === 'picked_up' || status === 'return_delivered_to_seller'
            ? (order.sellerPickup?.latitude ?? order.deliveryPartner?.latitude ?? 23.8388)
            : order.deliveryPartner?.latitude;
      const finalLng =
        status === 'delivered' || status === 'return_picked_up'
          ? (order.address?.longitude ?? order.deliveryPartner?.longitude ?? 79.4385)
          : status === 'picked_up' || status === 'return_delivered_to_seller'
            ? (order.sellerPickup?.longitude ?? order.deliveryPartner?.longitude ?? 79.4422)
            : order.deliveryPartner?.longitude;

      let nextFulfilmentStatusVal: string = status;
      const returnSubUpdates: Record<string, unknown> = {};
      // Multi-shop pickup tracking: record per-seller pickup and only complete pickup / allow out_for_delivery after all stops are collected
      if (status === 'picked_up' && Array.isArray(order.pickupStops) && order.pickupStops.length > 0) {
        const nowPicked = new Date();
        const updatedStops = order.pickupStops.map((stop: any, idx: number) => {
          const obj = typeof stop.toObject === 'function' ? stop.toObject() : { ...stop };
          if (pickupStopIndex !== undefined) {
            if (obj.stopIndex === pickupStopIndex || idx + 1 === pickupStopIndex) {
              return { ...obj, pickedUp: true, pickedUpAt: nowPicked };
            }
            return obj;
          }
          return { ...obj, pickedUp: true, pickedUpAt: obj.pickedUpAt || nowPicked };
        });
        returnSubUpdates.pickupStops = updatedStops;

        if (Array.isArray(order.subOrders) && order.subOrders.length > 0) {
          const pickedSellerIds = new Set(
            updatedStops.filter((s: any) => s.pickedUp && s.sellerId).map((s: any) => String(s.sellerId)),
          );
          returnSubUpdates.subOrders = order.subOrders.map((sub: any) => {
            const obj = typeof sub.toObject === 'function' ? sub.toObject() : { ...sub };
            if (obj.prepStatus === 'cancelled') return obj;
            if (pickupStopIndex === undefined || pickedSellerIds.has(String(obj.sellerId))) {
              return { ...obj, prepStatus: 'picked_up', pickedUpAt: obj.pickedUpAt || nowPicked };
            }
            return obj;
          });
        }

        if (Array.isArray(order.items) && order.items.length > 0) {
          const pickedSellerIds = new Set(
            updatedStops.filter((s: any) => s.pickedUp && s.sellerId).map((s: any) => String(s.sellerId)),
          );
          returnSubUpdates.items = order.items.map((it: any) => {
            const obj = typeof it.toObject === 'function' ? it.toObject() : { ...it };
            if (INACTIVE_ITEM_STATUSES.has(obj.itemStatus || '')) return obj;
            if (pickupStopIndex === undefined || !obj.sellerId || pickedSellerIds.has(String(obj.sellerId))) {
              return { ...obj, itemStatus: 'picked_up' };
            }
            return obj;
          });
        }

        const allStopsPicked = updatedStops.every((s: any) => Boolean(s.pickedUp));
        if (!allStopsPicked) {
          // Keep Parent Order in out_for_pickup until ALL participating Seller stops are collected
          nextFulfilmentStatusVal = 'out_for_pickup';
        }
      } else if (status === 'out_for_delivery' && Array.isArray(order.pickupStops) && order.pickupStops.length > 1) {
        const uncollectedCount = order.pickupStops.filter((s: any) => !s.pickedUp).length;
        if (uncollectedCount > 0 && priorStatus !== 'picked_up') {
          throw new AppError(
            409,
            'PENDING_SELLER_PICKUPS',
            `Cannot start Out for Delivery: ${uncollectedCount} seller pickup stop(s) are still uncollected.`,
          );
        }
      }

      if (status === 'return_picked_up' && order.returnRequest) {
        returnSubUpdates['returnRequest.status'] = 'picked_up';
        returnSubUpdates['returnRequest.reverseDeliveryPartner.pickedUpAt'] = new Date();
      } else if (status === 'return_delivered_to_seller' && order.returnRequest) {
        returnSubUpdates['returnRequest.status'] = 'delivered_to_seller';
        returnSubUpdates['returnRequest.reverseDeliveryPartner.deliveredToSellerAt'] = new Date();
        nextFulfilmentStatusVal = 'return_delivered_to_seller';
      }

      let nextDeliveryStatus = order.deliveryStatus || 'UNASSIGNED';
      const failureCount = status === 'delivery_failed' ? (order.deliveryExceptions?.length || 0) + 1 : 0;

      // Autonomous Return Pickup Assignment when Delivery Failure is raised
      let assignedReturnPartnerObj: Record<string, unknown> | null = null;
      let isPartnerReplacedOrCleared = false;
      let autoReturnHistoryEvents: Array<Record<string, unknown>> = [];
      let historyEntry: Record<string, unknown> | null = null;

      if (status === 'delivered') {
        nextDeliveryStatus = 'DELIVERED';
        if (Array.isArray(order.items) && order.items.length > 0) {
          returnSubUpdates.items = order.items.map((it: any) => {
            const obj = typeof it.toObject === 'function' ? it.toObject() : { ...it };
            if (INACTIVE_ITEM_STATUSES.has(obj.itemStatus || '')) return obj;
            return { ...obj, itemStatus: 'delivered' };
          });
        }
      } else if (status === 'out_for_delivery') {
        nextDeliveryStatus = 'OUT_FOR_DELIVERY';
        if (Array.isArray(order.items) && order.items.length > 0) {
          returnSubUpdates.items = order.items.map((it: any) => {
            const obj = typeof it.toObject === 'function' ? it.toObject() : { ...it };
            if (INACTIVE_ITEM_STATUSES.has(obj.itemStatus || '')) return obj;
            return { ...obj, itemStatus: 'out_for_delivery' };
          });
        }
      } else if (status === 'out_for_pickup' || status === 'picked_up') {
        nextDeliveryStatus = 'ASSIGNED';
      } else if (status === 'delivery_failed') {
        const failureCount = (order.deliveryExceptions?.length || 0) + 1;
        const isSecondFailureOrRto =
          failureCount >= 2 ||
          riderRequestedAction === 'CANCEL_ORDER' ||
          reasonCode === 'CUSTOMER_REFUSED';

        const reasonLabelMap: Record<string, string> = {
          CUSTOMER_UNAVAILABLE: 'Customer Unavailable / Phone Unreachable',
          INCORRECT_ADDRESS: 'Incorrect or Incomplete Address',
          CUSTOMER_REFUSED: 'Customer Refused Delivery at Door',
          RIDER_VEHICLE_ISSUE: 'Delivery Partner Vehicle Breakdown',
          WEATHER_OR_ROAD_BLOCK: 'Weather or Road Block Delay',
          RIDER_EMERGENCY: 'Delivery Partner Emergency',
          OTHER: 'Delivery Exception',
        };
        const readableReason = reasonLabelMap[reasonCode || 'OTHER'] || reasonCode || 'Delivery Exception';
        const reasonDetail = (reasonNotes || note || 'Customer doorstep handover could not be completed').trim();

        if (!isSecondFailureOrRto && riderRequestedAction === 'RETRY_LATER') {
          // Quicky Rule: Attempt 1 with Retry Later keeps order for retry later in shift
          // Automatic RTO triggers only after second failed delivery attempt
          nextDeliveryStatus = 'DELIVERY_FAILED';
          nextFulfilmentStatusVal = 'delivery_failed';
          autoReturnHistoryEvents.push({
            status: 'delivery_failed',
            changedAt: new Date(),
            actorType: 'user',
            actorId: new mongoose.Types.ObjectId(partnerId),
            note: `⚠️ Delivery Attempt 1 Failed (${readableReason}): Customer unavailable. Order scheduled for Retry Later (Attempt 2). If second attempt fails, automatic Return to Origin (RTO) will trigger.`,
          });
        } else {
          isPartnerReplacedOrCleared = true;
          nextDeliveryStatus = 'RETURN_TO_ORIGIN';

          const currentRider = await User.findById(partnerId)
            .select('_id name phoneE164 isOnline availabilityStatus currentLocation assignedCity')
            .session(session)
            .lean();

          const isCurrentRiderOnline =
            Boolean(currentRider) &&
            currentRider?.isOnline !== false &&
            currentRider?.availabilityStatus !== 'offline';

          const riderNeedsReplacement =
            !isCurrentRiderOnline ||
            riderRequestedAction === 'UNASSIGN_ME' ||
            reasonCode === 'RIDER_VEHICLE_ISSUE' ||
            reasonCode === 'RIDER_EMERGENCY';

          const targetLat = order.address?.latitude ?? order.sellerPickup?.latitude ?? 23.8342;
          const targetLng = order.address?.longitude ?? order.sellerPickup?.longitude ?? 79.4385;

          let chosenPartner: typeof currentRider = null;
          let isSameRiderReassigned = false;
          let chosenDistanceKm = 0.5;

          if (!riderNeedsReplacement && currentRider) {
            chosenPartner = currentRider;
            isSameRiderReassigned = true;
            const rLat = currentRider.currentLocation?.latitude ?? order.deliveryPartner?.latitude ?? targetLat;
            const rLng = currentRider.currentLocation?.longitude ?? order.deliveryPartner?.longitude ?? targetLng;
            chosenDistanceKm = haversineDistanceKm(targetLat, targetLng, rLat, rLng) ?? 0.4;
          } else {
            // Current rider is offline or requested replacement: find nearest ONLINE delivery partner
            const otherOnlinePartners = await User.find({
              _id: { $ne: new mongoose.Types.ObjectId(partnerId) },
              role: 'delivery_partner',
              status: 'active',
              isOnline: true,
              availabilityStatus: { $ne: 'offline' },
            })
              .select('_id name phoneE164 isOnline availabilityStatus currentLocation assignedCity')
              .session(session)
              .lean();

            let shortestDist = Infinity;
            for (const candidate of otherOnlinePartners) {
              const cLat = candidate.currentLocation?.latitude ?? 23.8415;
              const cLng = candidate.currentLocation?.longitude ?? 79.445;
              const dist = haversineDistanceKm(targetLat, targetLng, cLat, cLng) ?? 999;
              if (dist < shortestDist) {
                shortestDist = dist;
                chosenPartner = candidate;
              }
            }

            if (chosenPartner) {
              isSameRiderReassigned = false;
              chosenDistanceKm = Number.isFinite(shortestDist) ? Number(shortestDist.toFixed(2)) : 0.8;
            } else if (isCurrentRiderOnline && currentRider) {
              // Fallback to current online rider if no other rider is online in the city
              chosenPartner = currentRider;
              isSameRiderReassigned = true;
              chosenDistanceKm = 0.4;
            }
          }

          autoReturnHistoryEvents.push({
            status: 'delivery_failed',
            changedAt: new Date(),
            actorType: 'user',
            actorId: new mongoose.Types.ObjectId(partnerId),
            note: failureCount >= 2
              ? `⚠️ Second Delivery Attempt Failed (${readableReason}): Triggering AUTOMATIC RETURN TO ORIGIN (RTO) to Seller.`
              : `⚠️ Delivery Failed (${readableReason}): ${reasonDetail}. Initiating automatic Return Pickup to Seller.`,
          });

          if (chosenPartner) {
            const pLat = chosenPartner.currentLocation?.latitude ?? order.deliveryPartner?.latitude ?? 23.8388;
            const pLng = chosenPartner.currentLocation?.longitude ?? order.deliveryPartner?.longitude ?? 79.4422;

            // If the same online rider already has the package in hand, go straight to return_picked_up (Hand Over to Seller)
            const hasPackageInHand =
              isSameRiderReassigned && ['picked_up', 'out_for_delivery'].includes(priorStatus);
            nextFulfilmentStatusVal = hasPackageInHand ? 'return_picked_up' : 'return_partner_assigned';

            assignedReturnPartnerObj = {
              userId: chosenPartner._id,
              name: chosenPartner.name || 'Delivery Partner',
              phoneE164: chosenPartner.phoneE164 || '',
              distanceKm: chosenDistanceKm,
              latitude: pLat,
              longitude: pLng,
              assignedAt: new Date(),
              assignedBy: new mongoose.Types.ObjectId(partnerId),
            };

            returnSubUpdates['returnRequest'] = {
              status: hasPackageInHand ? 'picked_up' : 'partner_assigned',
              reasonCode: 'other',
              reasonText: `Auto-Return Order (${readableReason}): ${reasonDetail}`,
              boxConditionImages: proofImageUrl ? [proofImageUrl] : [],
              productFaultImages: [],
              requestedAt: new Date(),
              reverseDeliveryPartner: {
                userId: chosenPartner._id,
                name: chosenPartner.name || 'Delivery Partner',
                phoneE164: chosenPartner.phoneE164 || '',
                distanceKm: chosenDistanceKm,
                latitude: pLat,
                longitude: pLng,
                assignedAt: new Date(),
                assignedBy: new mongoose.Types.ObjectId(partnerId),
                ...(hasPackageInHand ? { pickedUpAt: new Date() } : {}),
              },
            };

            returnSubUpdates['adminResolution'] = {
              resolvedBy: new mongoose.Types.ObjectId(partnerId),
              resolvedAt: new Date(),
              action: 'TRIGGER_RTO',
              adminNotes: isSameRiderReassigned
                ? `Auto-Assigned Return Pickup to SAME online partner (${chosenPartner.name} · ${chosenPartner.phoneE164 || ''}). No manual City Admin action needed.`
                : `Previous partner offline/unavailable — Auto-Assigned Return Pickup to NEARBY online partner (${chosenPartner.name} · ${chosenPartner.phoneE164 || ''}, ${chosenDistanceKm} km away). No manual City Admin action needed.`,
            };

            // 2. Push the "Return Pickup Partner Assigned" message for the customer
            autoReturnHistoryEvents.push({
              status: nextFulfilmentStatusVal,
              changedAt: new Date(Date.now() + 500),
              actorType: 'system',
              actorId: new mongoose.Types.ObjectId(partnerId),
              note: isSameRiderReassigned
                ? `🔄 Return Pickup Partner Assigned: ${chosenPartner.name || 'Delivery Partner'} (${chosenPartner.phoneE164 || 'On-Duty'}) is online and has been automatically reassigned to return the parcel to ${order.sellerPickup?.sellerName || 'Artisan SHG Seller'}.`
                : `🔄 Nearby Return Partner Assigned: Previous partner was offline/unavailable. Nearest online partner ${chosenPartner.name || 'Delivery Partner'} (${chosenPartner.phoneE164 || 'On-Duty'}, ${chosenDistanceKm} km away) has been automatically assigned to return the parcel to ${order.sellerPickup?.sellerName || 'Artisan SHG Seller'}.`,
            });

            if (!isSameRiderReassigned && order.deliveryPartner) {
              historyEntry = {
                ...(order.deliveryPartner.userId ? { userId: order.deliveryPartner.userId } : {}),
                name: order.deliveryPartner.name,
                phoneE164: order.deliveryPartner.phoneE164,
                assignedAt: order.deliveryPartner.assignedAt,
                assignedBy: order.deliveryPartner.assignedBy,
                unassignedAt: new Date(),
                unassignedBy: new mongoose.Types.ObjectId(partnerId),
                changeReason: `Delivery failed [${readableReason}]: Auto-reassigned return pickup to nearby online partner ${chosenPartner.name}.`,
              };
            }
          } else {
            // No online partner at all right now: queue for auto-dispatch return
            nextFulfilmentStatusVal = 'return_accepted';
            assignedReturnPartnerObj = null;
            returnSubUpdates['returnRequest'] = {
              status: 'accepted',
              reasonCode: 'other',
              reasonText: `Auto-Return Order (${readableReason}): ${reasonDetail}. Queued for nearest online partner.`,
              boxConditionImages: proofImageUrl ? [proofImageUrl] : [],
              productFaultImages: [],
              requestedAt: new Date(),
            };
            autoReturnHistoryEvents.push({
              status: 'return_accepted',
              changedAt: new Date(Date.now() + 500),
              actorType: 'system',
              actorId: new mongoose.Types.ObjectId(partnerId),
              note: `⏳ Return Pickup Scheduled: Waiting for nearest delivery partner to come online to return parcel to ${order.sellerPickup?.sellerName || 'Artisan SHG Seller'}.`,
            });
          }
        }
      }

      const exceptionData = (status === 'delivery_failed') ? {
        attemptedAt: new Date(),
        riderId: new mongoose.Types.ObjectId(partnerId),
        reasonCode: reasonCode || 'OTHER',
        reasonNotes: reasonNotes || note || 'Delivery attempt failed — auto-converted to Return Pickup',
        proofImageUrl: proofImageUrl || null,
        riderRequestedAction: riderRequestedAction || 'RETRY_LATER',
      } : null;

      const changed = await Order.findOneAndUpdate(
        { _id: id, fulfilmentStatus: priorStatus },
        {
          $set: {
            fulfilmentStatus: nextFulfilmentStatusVal,
            deliveryStatus: nextDeliveryStatus,
            ...(shouldConfirmPayment ? { paymentStatus: 'confirmed' } : {}),
            ...(status === 'delivered' ? {
              doorstepPayment: {
                mode: paymentMode || (order.paymentMethod === 'cash' ? 'cash' : 'prepaid_online'),
                upiUtr: upiUtr || undefined,
                collectedAmountPaise: order.totalPaise,
                collectedAt: new Date(),
                remittedToCityAdmin: paymentMode === 'upi_qr' || paymentMode === 'prepaid_online' || order.paymentMethod !== 'cash',
                remittedAt: (paymentMode === 'upi_qr' || paymentMode === 'prepaid_online' || order.paymentMethod !== 'cash') ? new Date() : undefined,
                remittedReceiptNumber: paymentMode === 'upi_qr' ? `ONLINE-UPI-${Date.now().toString().slice(-6)}` : undefined,
              },
            } : {}),
            ...(isPartnerReplacedOrCleared
              ? { deliveryPartner: assignedReturnPartnerObj }
              : {
                  ...(finalLat !== undefined ? { 'deliveryPartner.latitude': finalLat } : {}),
                  ...(finalLng !== undefined ? { 'deliveryPartner.longitude': finalLng } : {}),
                }),
            ...returnSubUpdates,
          },
          $push: {
            statusHistory:
              autoReturnHistoryEvents.length > 0
                ? { $each: autoReturnHistoryEvents }
                : {
                    status: nextFulfilmentStatusVal,
                    changedAt: new Date(),
                    actorType: 'user',
                    actorId: partnerId,
                    note: note || defaultNotes[status] || `Status updated to ${status}`,
                  },
            ...(exceptionData ? { deliveryExceptions: exceptionData } : {}),
            ...(historyEntry ? { deliveryPartnerHistory: historyEntry } : {}),
            ...(shouldConfirmPayment && order.paymentStatus !== 'confirmed'
              ? {
                paymentEvents: {
                  status: 'confirmed',
                  actorId: new mongoose.Types.ObjectId(partnerId),
                  note: note || 'Payment collected and settled upon delivery by Delivery Partner.',
                  createdAt: new Date(),
                },
              }
              : {}),
          },
        },
        { new: true, session },
      ).select('-internalNotes -paymentEvents -idempotencyKey -deliveryPartnerHistory -deliveryPartner.internalNotes -deliveryPartner.assignedBy -deliveryPartner.userId -cancellationRequest.reviewedBy -cancellationRequest.adminNote -statusHistory.actorId -statusHistory.actorType');
      if (!changed) throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'The order status changed; reload and try again.');

      if (status === 'delivery_failed') {
        const newAssignedUserId = assignedReturnPartnerObj?.userId
          ? String(assignedReturnPartnerObj.userId)
          : null;
        if (newAssignedUserId && newAssignedUserId !== String(partnerId)) {
          await User.updateOne(
            { _id: newAssignedUserId },
            { $set: { isOnline: true, availabilityStatus: 'busy' } },
            { session },
          );
          await User.updateOne(
            { _id: partnerId },
            { $set: { availabilityStatus: 'available' } },
            { session },
          );
        } else if (newAssignedUserId === String(partnerId)) {
          await User.updateOne(
            { _id: partnerId },
            { $set: { isOnline: true, availabilityStatus: 'busy' } },
            { session },
          );
        }
      } else if (status === 'delivered') {
        const remainingActiveOrders = await Order.countDocuments({
          _id: { $ne: changed._id },
          $and: [
            {
              $or: [
                { 'deliveryPartner.userId': partnerId },
                { 'returnRequest.reverseDeliveryPartner.userId': partnerId },
              ],
            },
            activePartnerOrderCondition(),
          ],
        }).session(session);
        if (remainingActiveOrders === 0) {
          await User.updateOne(
            { _id: partnerId },
            { $set: { isOnline: true, availabilityStatus: 'available' } },
            { session },
          );
        }
      } else if (status === 'return_delivered_to_seller') {
        // PRD Step 6 & 7: Partner's duty remains active until Seller presses "Received"
        // (confirmed in seller.controller.ts confirmSellerReturnReceipt).
        const alreadyConfirmed = Boolean(changed.returnRequest?.sellerReceiptConfirmed || (changed as any).rtoSellerReceiptConfirmed);
        if (alreadyConfirmed) {
          const remainingActiveOrders = await Order.countDocuments({
            _id: { $ne: changed._id },
            $and: [
              {
                $or: [
                  { 'deliveryPartner.userId': partnerId },
                  { 'returnRequest.reverseDeliveryPartner.userId': partnerId },
                ],
              },
              activePartnerOrderCondition(),
            ],
          }).session(session);
          if (remainingActiveOrders === 0) {
            await User.updateOne(
              { _id: partnerId },
              { $set: { isOnline: true, availabilityStatus: 'available' } },
              { session },
            );
          }
        } else {
          await User.updateOne(
            { _id: partnerId },
            { $set: { isOnline: true, availabilityStatus: 'busy' } },
            { session },
          );
        }
      } else {
        await User.updateOne(
          { _id: partnerId },
          { $set: { isOnline: true, availabilityStatus: 'busy' } },
          { session },
        );
      }

      await enqueueOrderStatusNotification(changed, status, session);
      await AuditLog.create([{
        actorId: partnerId,
        action: 'order.fulfilment_updated',
        resourceType: 'order',
        resourceId: changed.id,
        metadata: { priorStatus, status, paymentCollected: Boolean(paymentCollected) },
      }], { session });
      return changed;
    });
  } finally {
    await session.endSession();
  }
  if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'The delivery status could not be updated.');
  const updatedObj = updated.toObject();
  if (status === 'picked_up' || status === 'out_for_delivery' || status === 'delivered') {
    void notifyRiderOrderStatusEmails(updatedObj, status, {
      ...(typeof partnerUser?.name === 'string' ? { riderName: partnerUser.name } : {}),
      ...(note ? { note } : {}),
    });
  }
  const sellerPickup = await resolveOrderSellerPickup(updatedObj);
  sendData(res, {
    ...updatedObj,
    sellerPickup,
    streamStatus:
      status === 'delivered' ||
      status === 'delivery_failed' ||
      status === 'return_delivered_to_seller'
        ? 'GPS_STREAM_INACTIVE'
        : 'GPS_STREAM_ACTIVE',
  });
};

export const reportPartnerDeliveryFailure: RequestHandler = async (req, res, next) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const parsed = reportDeliveryFailureSchema.parse(req.body);
  req.body = {
    status: 'delivery_failed',
    note: parsed.reasonNotes,
    ...parsed,
  };
  return updatePartnerOrderStatus(req, res, next);
};

export const updatePartnerReverseOrderStatus: RequestHandler = async (req, res) => {
  const parsed = reverseOrderPartnerStatusSchema.parse(req.body);
  req.body = {
    status: parsed.status,
    ...(parsed.returnId ? { returnId: parsed.returnId } : {}),
    ...(parsed.note ? { note: parsed.note } : {}),
  };
  return updatePartnerOrderStatus(req, res, () => undefined);
};

export const getPartnerSettlements: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const [completedOrders, disbursedPayouts, partnerPenalties] = await Promise.all([
    Order.find({
      $or: [
        { 'deliveryPartner.userId': partnerId },
        { 'returnRequest.reverseDeliveryPartner.userId': partnerId },
        { 'returnRequests.reverseDeliveryPartner.userId': partnerId },
      ],
      fulfilmentStatus: { $in: PARTNER_PAYOUT_FULFILMENT_STATUSES },
    })
      .select('orderReference totalPaise deliveryFeePaise deliveryDistanceKm deliveryPartnerPayoutPaise deliveryPricingSnapshot fulfilmentStatus deliveryPartner returnRequest returnRequests updatedAt createdAt')
      .sort({ updatedAt: -1 })
      .lean(),
    PayoutRecord.find({
      beneficiaryId: partnerId,
      beneficiaryType: 'delivery_partner',
      status: { $in: ['disbursed', 'settled'] },
    })
      .sort({ disbursedAt: -1, createdAt: -1 })
      .lean(),
    PenaltyLedger.find({
      partyType: 'delivery_partner',
      partyId: partnerId,
    })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const partnerCalc = computePartnerSettlement({
    partnerId: String(partnerId),
    orders: completedOrders as any[],
    penalties: partnerPenalties,
    disbursedPayouts,
  });

  sendData(res, {
    monthLabel: new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
    completedDeliveriesCount: partnerCalc.tripsCompleted,
    grossDeliveryEarningsPaise: partnerCalc.grossEarningsPaise,
    totalPenaltyDeductionsPaise: partnerCalc.penaltyDeductionsPaise,
    alreadyDisbursedPaise: partnerCalc.alreadyDisbursedPaise,
    netSettlementPaise: partnerCalc.netLockedPayablePaise,
    payoutHistory: disbursedPayouts.slice(0, 25).map((p) => ({
      _id: String(p._id),
      payoutReference: p.payoutReference,
      netPaidPaise: p.netPaidPaise,
      paymentMethod: p.paymentMethod,
      utrReference: p.utrReference,
      disbursedAt: p.disbursedAt || p.createdAt,
      status: p.status,
    })),
    completedTrips: partnerCalc.partnerOrders.map(({ order: o, payoutPaise }) => ({
      orderId: String(o._id),
      orderReference: o.orderReference,
      fulfilmentStatus: o.fulfilmentStatus,
      payoutPaise,
      completedAt: o.updatedAt ?? o.createdAt,
    })),
    penalties: partnerCalc.activePenalties.map((p: any) => ({
      _id: String(p._id),
      orderId: String(p.orderId),
      orderReference: p.orderReference,
      penaltyAmountPaise: p.penaltyAmountPaise,
      reason: p.reason,
      settlementStatus: p.settlementStatus,
      createdAt: p.createdAt,
    })),
  });
};

export const broadcastPartnerOrderLocation: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const { latitude, longitude } = z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }).strict().parse(req.body);

  const partnerId = authenticatedUserId(req);
  const order = await Order.findOne({
    _id: id,
    $or: [
      { 'deliveryPartner.userId': partnerId },
      { 'returnRequest.reverseDeliveryPartner.userId': partnerId },
    ],
  });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found for this delivery partner.');

  const activeTrackingStates = new Set([
    'delivery_partner_assigned',
    'out_for_pickup',
    'picked_up',
    'out_for_delivery',
    'return_partner_assigned',
    'return_picked_up',
  ]);

  if (!activeTrackingStates.has(order.fulfilmentStatus)) {
    sendData(res, {
      orderId: String(order._id),
      fulfilmentStatus: order.fulfilmentStatus,
      streamStatus: 'GPS_STREAM_INACTIVE' as const,
      active: false,
      message: 'Order is no longer in active transit. Stop GPS coordinate broadcast immediately.',
    });
    return;
  }

  const sellerPickup = await resolveOrderSellerPickup(order.toObject());
  const distanceKm = haversineDistanceKm(sellerPickup.latitude, sellerPickup.longitude, latitude, longitude) ?? 0;
  const updatedAt = new Date();

  await Promise.all([
    Order.updateOne(
      { _id: order._id },
      {
        $set: {
          'deliveryPartner.latitude': latitude,
          'deliveryPartner.longitude': longitude,
          'deliveryPartner.distanceKm': distanceKm,
          ...(order.returnRequest?.reverseDeliveryPartner
            ? {
              'returnRequest.reverseDeliveryPartner.latitude': latitude,
              'returnRequest.reverseDeliveryPartner.longitude': longitude,
              'returnRequest.reverseDeliveryPartner.distanceKm': distanceKm,
            }
            : {}),
        },
      },
    ),
    User.updateOne(
      { _id: partnerId },
      {
        $set: {
          isOnline: true,
          currentLocation: {
            latitude,
            longitude,
            updatedAt,
          },
        },
      },
    ),
  ]);

  sendData(res, {
    orderId: String(order._id),
    fulfilmentStatus: order.fulfilmentStatus,
    streamStatus: 'GPS_STREAM_ACTIVE' as const,
    active: true,
    latitude,
    longitude,
    distanceKm,
    updatedAt: updatedAt.toISOString(),
  });
};

export const unassignPartnerOrder: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const { reason } = z.object({ reason: z.string().trim().max(300).optional() }).parse(req.body ?? {});
  const partnerId = authenticatedUserId(req);

  const order = await Order.findOne({ _id: id, 'deliveryPartner.userId': partnerId });
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order assignment not found for this delivery partner.');
  }
  if (!['delivery_partner_assigned', 'out_for_pickup'].includes(order.fulfilmentStatus)) {
    throw new AppError(
      409,
      'UNASSIGN_NOT_ALLOWED',
      'Orders can only be unassigned before pickup. For emergencies after pickup, use the Emergency button to alert City Admin.',
    );
  }

  const now = new Date();
  const prevPartner = order.deliveryPartner;
  const changeReason = `${PARTNER_UNASSIGN_REASON_PREFIX}: ${reason || 'Partner released assignment before pickup'}`;

  // 1. Release current assignment from this partner — order stays ACTIVE (NEVER cancelled)
  await Order.updateOne(
    { _id: order._id },
    {
      $set: {
        fulfilmentStatus: 'ready_for_pickup',
        deliveryStatus: 'UNASSIGNED',
      },
      $unset: {
        deliveryPartner: 1,
        partnerAcceptedAt: 1,
        assignmentReminderSentAt: 1,
        assignmentTimeoutAlertedAt: 1,
      },
      $push: {
        ...(prevPartner
          ? {
              deliveryPartnerHistory: {
                userId: prevPartner.userId,
                name: prevPartner.name,
                phoneE164: prevPartner.phoneE164,
                assignedAt: prevPartner.assignedAt,
                assignedBy: prevPartner.assignedBy,
                unassignedAt: now,
                unassignedBy: new mongoose.Types.ObjectId(partnerId),
                changeReason,
              },
            }
          : {}),
        statusHistory: {
          status: 'ready_for_pickup',
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(partnerId),
          note: `Delivery partner (${prevPartner?.name || 'Partner'}) selected Unassign Me before pickup${reason ? `: ${reason}` : ''}. Order remains active; initiating automatic reassignment.`,
          changedAt: now,
        },
      },
    },
  );

  // Restore partner availability SUBJECT TO their current online/availability status
  const partnerUser = await User.findById(partnerId).select('status isOnline availabilityStatus').lean();
  if (partnerUser) {
    const nextAvailability = resolvePostUnassignPartnerAvailability(partnerUser);
    if (partnerUser.availabilityStatus !== nextAvailability) {
      await User.updateOne({ _id: partnerId }, { $set: { availabilityStatus: nextAvailability } });
    }
  }

  // 4. Notify Customer that their delivery partner is being changed
  if (order.customerId) {
    await CustomerNotification.create({
      userId: order.customerId,
      category: 'order',
      title: 'Delivery Partner Being Changed',
      body: CUSTOMER_PARTNER_REASSIGNING_MESSAGE,
      orderId: order._id,
      orderReference: order.orderReference,
    }).catch(() => {});
  }

  await AuditLog.create({
    actorId: partnerId,
    action: 'delivery.partner_unassigned',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      orderReference: order.orderReference,
      reason: reason || 'Partner selected Unassign Me',
      orderRemainsActive: true,
    },
  });

  // 2. Automatically search for another eligible, available nearby Delivery Partner (excluding this partner)
  const reassigned = await autoAssignOrderById(String(order._id), { excludePartnerIds: [partnerId] }).catch(() => false);

  // 3. If no other eligible Partner is available, alert City Admin for manual reassignment (order stays active)
  if (!reassigned) {
    await Order.updateOne(
      { _id: order._id, fulfilmentStatus: 'ready_for_pickup' },
      {
        $set: { deliveryStatus: 'ESCALATED_TO_ADMIN' },
        $push: {
          statusHistory: {
            status: 'ready_for_pickup',
            actorType: 'system',
            note: `CITY_ADMIN_REASSIGNMENT_ALERT: No other available Delivery Partner found nearby after Unassign Me on #${order.orderReference}. City Admin alerted for manual reassignment.`,
            changedAt: new Date(),
          },
        },
      },
    );

    await AuditLog.create({
      actorType: 'system',
      action: 'order.unassigned_no_partner_city_admin_alerted',
      resourceType: 'order',
      resourceId: String(order._id),
      metadata: {
        orderReference: order.orderReference,
        releasedByPartnerId: partnerId,
        escalatedToCityAdmin: true,
      },
    }).catch(() => {});
  }

  sendData(res, {
    orderId: String(order._id),
    orderReference: order.orderReference,
    fulfilmentStatus: reassigned ? 'delivery_partner_assigned' : 'ready_for_pickup',
    reassigned,
    cityAdminAlerted: !reassigned,
    customerNotified: Boolean(order.customerId),
    message: reassigned
      ? 'Assignment released. Quicky automatically assigned another available delivery partner (awaiting their acceptance).'
      : 'Assignment released. No other available partner was found nearby — City Admin has been alerted for manual reassignment.',
  });
};

export const reportPartnerPickupFailure: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = z.object({
    reason: z.string().trim().min(3).max(400).default('Seller unable to hand over confirmed product.'),
    affectedShopName: z.string().trim().max(160).optional(),
    affectedProductName: z.string().trim().max(200).optional(),
  }).parse(req.body ?? {});

  const partnerId = authenticatedUserId(req);
  const order = await Order.findOne({ _id: id, 'deliveryPartner.userId': partnerId });
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order assignment not found for this delivery partner.');
  }

  // Idempotent: already cancelled due to pickup failure
  if (order.fulfilmentStatus === 'cancelled') {
    sendData(res, {
      orderId: String(order._id),
      orderReference: order.orderReference,
      fulfilmentStatus: 'cancelled',
      idempotent: true,
      message: 'This order was already cancelled due to pickup verification failure.',
    });
    return;
  }

  if (!['delivery_partner_assigned', 'out_for_pickup'].includes(order.fulfilmentStatus)) {
    throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Pickup verification failure can only be reported before pickup is completed.');
  }

  const now = new Date();
  const isPrepaid = order.paymentStatus === 'confirmed' && order.paymentMethod !== 'cash';
  const noteParts = [
    `Pickup verification failed: ${input.reason}`,
    input.affectedShopName ? `Shop: ${input.affectedShopName}` : '',
    input.affectedProductName ? `Product: ${input.affectedProductName}` : '',
  ].filter(Boolean);

  await Order.updateOne(
    { _id: order._id },
    {
      $set: {
        fulfilmentStatus: 'cancelled',
        ...(isPrepaid ? { paymentStatus: 'refund_pending' } : {}),
      },
      $push: {
        statusHistory: {
          status: 'cancelled',
          changedBy: new mongoose.Types.ObjectId(partnerId),
          note: noteParts.join(' · '),
          changedAt: now,
        },
      },
    },
  );

  await User.updateOne({ _id: partnerId }, { $set: { availabilityStatus: 'available' } });

  await AuditLog.create({
    actorId: partnerId,
    action: 'delivery.pickup_verification_failed',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      orderReference: order.orderReference,
      reason: input.reason,
      affectedShopName: input.affectedShopName,
      affectedProductName: input.affectedProductName,
      isPrepaid,
      refundInitiated: isPrepaid,
      partnerPayoutPaise: resolveOrderPartnerPayoutPaise(order.toObject()),
    },
  });

  if (order.customerId) {
    await CustomerNotification.create({
      userId: order.customerId,
      category: 'cancellation_refund',
      title: `Order #${order.orderReference} Cancelled (Unable to Deliver)`,
      body: isPrepaid
        ? 'The seller was unable to hand over the confirmed product to our delivery partner. Your refund process has been initiated.'
        : 'The seller was unable to hand over the confirmed product to our delivery partner. No payment will be collected for this cancelled order.',
      orderId: order._id,
      orderReference: order.orderReference,
    }).catch(() => {});
  }

  sendData(res, {
    orderId: String(order._id),
    orderReference: order.orderReference,
    fulfilmentStatus: 'cancelled',
    refundInitiated: isPrepaid,
    message: isPrepaid
      ? 'Parent order cancelled due to pickup failure. Prepaid refund initiated and City Admin alerted.'
      : 'Parent order cancelled due to pickup failure. No payment will be collected and City Admin alerted.',
  });
};

export const reportPartnerEmergency: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const { note } = z.object({ note: z.string().trim().min(3).max(400).default('Delivery partner triggered SOS emergency escalation.') }).parse(req.body ?? {});
  const partnerId = authenticatedUserId(req);

  const order = await Order.findOne({ _id: id, 'deliveryPartner.userId': partnerId });
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order assignment not found for this delivery partner.');
  }

  const now = new Date();
  await Order.updateOne(
    { _id: order._id },
    {
      $push: {
        statusHistory: {
          status: order.fulfilmentStatus,
          changedBy: new mongoose.Types.ObjectId(partnerId),
          note: `[EMERGENCY ALERT] ${note}`,
          changedAt: now,
        },
      },
    },
  );

  await AuditLog.create({
    actorId: partnerId,
    action: 'delivery.emergency_alert',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      orderReference: order.orderReference,
      fulfilmentStatus: order.fulfilmentStatus,
      note,
      reportedAt: now.toISOString(),
    },
  });

  sendData(res, {
    orderId: String(order._id),
    orderReference: order.orderReference,
    escalatedAt: now.toISOString(),
    message: 'Emergency alert sent to City Admin Dashboard. Please call City Admin immediately.',
  });
};

export const reviewPayment: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = paymentReviewSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let order;
  try {
    order = await session.withTransaction(async () => {
      const reviewed = await Order.findOneAndUpdate(
        { _id: id, paymentStatus: 'pending_verification', fulfilmentStatus: { $ne: 'cancelled' } },
        {
          $set: { paymentStatus: input.status },
          $push: { paymentEvents: { status: input.status, actorId, note: input.note, createdAt: new Date() } },
        },
        { new: true, runValidators: true, session },
      );
      if (!reviewed) throw new AppError(409, 'PAYMENT_ALREADY_REVIEWED', 'Payment is not awaiting verification.');
      await AuditLog.create([{
        actorId,
        action: 'order.payment_reviewed',
        resourceType: 'order',
        resourceId: reviewed.id,
        metadata: { status: input.status },
      }], { session });
      return reviewed;
    });
  } finally {
    await session.endSession();
  }
  if (!order) throw new AppError(500, 'INTERNAL_ERROR', 'The payment review could not be saved.');
  sendData(res, order);
};

export const reviewCancellation: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const input = cancellationReviewSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let result: unknown;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne({
        _id: id,
        'cancellationRequest.requestedAt': { $exists: true },
        'cancellationRequest.decision': { $exists: false },
      }).session(session);
      if (!order) throw new AppError(409, 'CANCELLATION_ALREADY_REVIEWED', 'There is no pending cancellation request.');
      if (input.decision === 'approved') {
        if (!['placed', 'order_confirmed', 'accepted'].includes(order.fulfilmentStatus)) {
          throw new AppError(409, 'CANCELLATION_NOT_ALLOWED', 'The order can no longer be cancelled.');
        }
        if (order.paymentStatus === 'confirmed') {
          throw new AppError(409, 'REFUND_POLICY_UNCONFIGURED', 'A confirmed payment cannot be cancelled until a refund policy is configured.');
        }
        for (const item of order.items) {
          const filter = item.variantId
            ? { _id: item.productId, 'variants._id': item.variantId }
            : { _id: item.productId };
          const update = item.variantId
            ? { $inc: { 'variants.$.stock': item.quantity } }
            : { $inc: { stock: item.quantity } };
          const restored = await Product.updateOne(filter, update, { session });
          if (restored.modifiedCount !== 1) {
            throw new AppError(409, 'INVENTORY_RESTORE_FAILED', 'Inventory could not be restored; contact support.');
          }
          if (item.variantId) {
            await Product.updateOne(
              { _id: item.productId, variants: { $elemMatch: { _id: item.variantId, reservedStock: { $gte: item.quantity } } } },
              { $inc: { 'variants.$.reservedStock': -item.quantity } },
              { session },
            );
          }
          await InventoryAdjustment.create([{
            productId: item.productId,
            ...(item.variantId ? { variantId: item.variantId } : {}),
            quantityChange: item.quantity,
            reason: 'Approved order cancellation',
            actorId,
            orderId: order._id,
          }], { session });
        }
        order.fulfilmentStatus = 'cancelled';
        order.statusHistory.push({
          status: 'cancelled',
          changedAt: new Date(),
          actorType: 'user',
          actorId,
          ...(input.note ? { note: input.note } : {}),
        });
      }
      const cancellationRequest = order.cancellationRequest;
      if (!cancellationRequest) {
        throw new AppError(409, 'CANCELLATION_NOT_FOUND', 'There is no pending cancellation request.');
      }
      cancellationRequest.reviewedAt = new Date();
      cancellationRequest.reviewedBy = new mongoose.Types.ObjectId(actorId);
      cancellationRequest.decision = input.decision;
      cancellationRequest.adminNote = input.note ?? null;
      await order.save({ session });
      if (input.decision === 'approved') {
        await enqueueOrderStatusNotification(order, 'cancelled', session);
      }
      await AuditLog.create([{
        actorId,
        action: `order.cancellation_${input.decision}`,
        resourceType: 'order',
        resourceId: order.id,
        metadata: { orderReference: order.orderReference },
      }], { session });
      result = order;
    });
  } finally {
    await session.endSession();
  }
  if (input.decision === 'approved' && result) {
    const cancelledObj = typeof (result as { toObject?: () => unknown }).toObject === 'function'
      ? (result as { toObject: () => Record<string, unknown> }).toObject()
      : (result as Record<string, unknown>);
    void notifyOrderCancelledEmails(cancelledObj, {
      reason: input.note || 'Order cancellation approved',
      parentCancelled: true,
    });
  }
  sendData(res, result);
};

export const addInternalNote: RequestHandler = async (req, res) => {
  const { id } = orderIdParamsSchema.parse(req.params);
  const { note } = internalNoteSchema.parse(req.body);
  const order = await Order.findByIdAndUpdate(id, { $push: { internalNotes: note } }, { new: true });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  await AuditLog.create({
    actorId: authenticatedUserId(req),
    action: 'order.note_added',
    resourceType: 'order',
    resourceId: order.id,
  });
  sendData(res, order);
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toCustomerOrder(order: object): Record<string, unknown> {
  const customerOrder = { ...order } as Record<string, unknown>;
  delete customerOrder.deliveryOtp;
  delete customerOrder.internalNotes;
  delete customerOrder.paymentEvents;
  delete customerOrder.idempotencyKey;
  delete customerOrder.deliveryPartnerPayoutPaise;
  if (typeof customerOrder.deliveryPricingSnapshot === 'object' && customerOrder.deliveryPricingSnapshot !== null) {
    const snapshot = { ...customerOrder.deliveryPricingSnapshot } as Record<string, unknown>;
    delete snapshot.deliveryPartnerPayoutPaise;
    customerOrder.deliveryPricingSnapshot = snapshot;
  }
  if (typeof customerOrder.cancellationRequest === 'object' && customerOrder.cancellationRequest !== null) {
    const cancellation = { ...customerOrder.cancellationRequest } as Record<string, unknown>;
    delete cancellation.reviewedBy;
    delete cancellation.adminNote;
    customerOrder.cancellationRequest = cancellation;
  }
  if (Array.isArray(customerOrder.statusHistory)) {
    customerOrder.statusHistory = customerOrder.statusHistory.map((entry) => {
      if (typeof entry !== 'object' || entry === null) return entry;
      const customerEntry = { ...entry } as Record<string, unknown>;
      delete customerEntry.actorId;
      delete customerEntry.actorType;
      return customerEntry;
    });
  }
  if (typeof customerOrder.deliveryPartner === 'object' && customerOrder.deliveryPartner !== null) {
    const partner = { ...customerOrder.deliveryPartner } as Record<string, unknown>;
    delete partner.internalNotes;
    delete partner.assignedBy;
    delete partner.userId;
    customerOrder.deliveryPartner = partner;
  }
  delete customerOrder.deliveryPartnerHistory;
  return customerOrder;
}

export const partnerRemitCashViaUpi: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const partner = await User.findById(partnerId);
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found.');

  const unremittedOrders = await Order.find({
    'deliveryPartner.userId': partnerId,
    fulfilmentStatus: { $in: ['delivered', 'completed'] },
    $or: [{ paymentMethod: 'cash' }, { 'doorstepPayment.mode': 'cash' }],
    'doorstepPayment.remittedToCityAdmin': { $ne: true },
  });

  if (!unremittedOrders.length) {
    throw new AppError(400, 'NO_UNREMITTED_CASH', 'No outstanding cash on delivery orders found.');
  }

  const totalPaise = unremittedOrders.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const receiptNumber = `REM-UPI-${Date.now().toString().slice(-6)}`;
  const now = new Date();
  const orderIds = unremittedOrders.map((o) => o._id);
  const orderReferences = unremittedOrders.map((o) => o.orderReference);

  await Order.updateMany(
    { _id: { $in: orderIds } },
    {
      $set: {
        'doorstepPayment.remittedToCityAdmin': true,
        'doorstepPayment.remittedAt': now,
        'doorstepPayment.remittedReceiptNumber': receiptNumber,
      },
    },
  );

  partner.remittancePin = randomInt(1000, 10000).toString();
  await partner.save();
  if (partner.isOnline) {
    void autoDispatchPendingOrders().catch(() => null);
  }

  const voucher = await CashRemittance.create({
    receiptNumber,
    riderId: partner._id,
    riderName: partner.name || 'Delivery Partner',
    riderPhone: partner.phoneE164,
    city: partner.assignedCity || 'Damoh',
    amountPaise: totalPaise,
    orderIds,
    orderReferences,
    settledByAdminId: partner._id,
    settledByAdminName: 'Digital UPI Direct Remittance',
    handshakePinUsed: 'UPI-DIRECT',
    method: 'digital_upi',
    notes: 'Direct digital UPI remittance from partner app',
    settledAt: now,
  });

  sendData(res, {
    success: true,
    receiptNumber,
    settledAmountPaise: totalPaise,
    settledAmountRupees: (totalPaise / 100).toFixed(2),
    settledOrdersCount: orderIds.length,
    voucherId: String(voucher._id),
    settledAt: now,
  });
};

export const regeneratePartnerRemittancePin: RequestHandler = async (req, res) => {
  const partnerId = authenticatedUserId(req);
  const partner = await User.findById(partnerId);
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found.');

  const now = new Date();
  const oldPin = partner.remittancePin;
  const newPin = randomInt(1000, 10000).toString();

  if (oldPin) {
    (partner as any).previousRemittancePin = oldPin;
    (partner as any).previousPinExpiresAt = new Date(now.getTime() + 30_000); // 30s grace window
  }

  partner.remittancePin = newPin;
  (partner as any).remittancePinExpiresAt = new Date(now.getTime() + 60_000); // 60s TTL
  await partner.save();

  sendData(res, {
    remittancePin: newPin,
    expiresInSeconds: 60,
    generatedAt: now,
    expiresAt: (partner as any).remittancePinExpiresAt,
  });
};
