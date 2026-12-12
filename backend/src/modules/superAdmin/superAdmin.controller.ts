import {
  computeReturnRefund,
  deriveParentFulfilmentStatusFromReturns,
  findReturnRequestById,
  getNormalizedReturnRequests,
  RETURN_COMMISSION_PAISE,
  syncLegacyReturnRequestSnapshot,
} from '../orders/returnPolicy.js';
import { CustomerNotification } from '../notifications/customerNotification.model.js';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { FULFILMENT_STATUS_ENUM, Order } from '../orders/order.model.js';
import { INACTIVE_ITEM_STATUSES } from '../orders/orderItemProcessing.js';
import { resolveOrderPartnerPayoutPaise } from '../orders/order.service.js';
import { PenaltyLedger } from '../orders/penaltyLedger.model.js';
import { resolveOrderSellerPickup, resolveOrderSellerPickupsBatch } from '../orders/order.controller.js';
import { Product } from '../catalog/product.model.js';
import { calculateSellerCommissionPaise } from '../catalog/commissionRates.js';
import { computeSellerStatutoryTaxSummary, getIndianFinancialYearBounds } from '../catalog/pricingTaxEngine.js';
import { User } from '../auth/user.model.js';
import { Seller } from '../../models/Seller.js';
import { DeliveryPartner } from '../../models/DeliveryPartner.js';
import { DeliveryPartnerApplication } from '../cityAdmin/deliveryPartnerApplication.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { PayoutRecord } from './payoutRecord.model.js';
import {
  computeCityAdminRemuneration,
  computeSellerReturnAdjustmentForOrder,
  resolveSuperAdminBankAccount,
} from './settlementPayout.controller.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Settings } from '../settings/settings.model.js';

const terminalFulfilmentStatuses = ['delivered', 'completed', 'cancelled', 'refund_completed'] as const;
const overviewQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(30).default(30),
}).strict();

const orderListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  paymentStatus: z.enum(['pending_verification', 'confirmed', 'rejected', 'refunded']).optional(),
  fulfilmentStatus: z.enum([...FULFILMENT_STATUS_ENUM]).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
}).strict().superRefine((query, context) => {
  if (query.from && query.to && new Date(query.from) > new Date(query.to)) {
    context.addIssue({ code: 'custom', path: ['from'], message: '`from` must be earlier than or equal to `to`.' });
  }
});

async function enrichOrdersForSuperAdmin(orders: Array<Record<string, unknown>>) {
  const [cityAdmins, resolvedPickups] = await Promise.all([
    User.find({ role: 'city_admin' })
      .select('_id name phoneE164 email assignedCity')
      .lean(),
    resolveOrderSellerPickupsBatch(orders as unknown as Array<Parameters<typeof resolveOrderSellerPickup>[0]>),
  ]);
  const cityAdminByCity = new Map(
    cityAdmins
      .filter((admin) => admin.assignedCity)
      .map((admin) => [String(admin.assignedCity).toLocaleLowerCase(), admin]),
  );

  return orders.map((order, index) => {
    const sellerPickup = resolvedPickups[index]!;
    const addressObj = order.address as { city?: string } | undefined;
    const city = addressObj?.city || sellerPickup.city || 'Damoh';
    const cityAdmin = cityAdminByCity.get(city.toLocaleLowerCase()) ?? cityAdmins[0];
    return {
      ...order,
      sellerPickup,
      sellerDetails: {
        sellerId: sellerPickup.sellerId,
        sellerName: sellerPickup.sellerName,
        phoneE164: sellerPickup.phoneE164,
        address: sellerPickup.address,
        city: sellerPickup.city,
      },
      cityAdminDetails: cityAdmin
        ? {
          _id: String(cityAdmin._id),
          name: cityAdmin.name || 'City Admin',
          phoneE164: cityAdmin.phoneE164,
          email: cityAdmin.email,
          assignedCity: cityAdmin.assignedCity || city,
        }
        : {
          name: `${city} City Admin`,
          assignedCity: city,
        },
    };
  });
}

export const getSuperAdminOverview: RequestHandler = async (req, res) => {
  const { days } = overviewQuerySchema.parse(req.query);
  const startDate = new Date();
  startDate.setUTCHours(0, 0, 0, 0);
  startDate.setUTCDate(startDate.getUTCDate() - days + 1);
  const [
    activeCustomers,
    activeDeliveryPartners,
    activeProducts,
    lowStockProducts,
    lowStockVariants,
    orderFacetResult,
  ] = await Promise.all([
    User.countDocuments({ role: 'customer', status: 'active' }),
    User.countDocuments({ role: 'delivery_partner', status: 'active' }),
    Product.countDocuments({ isActive: true, isArchived: false }),
    Product.countDocuments({
      isArchived: false,
      variants: { $size: 0 },
      $expr: { $lte: ['$stock', '$lowStockThreshold'] },
    }),
    Product.aggregate([
      { $match: { isArchived: false } },
      { $unwind: '$variants' },
      { $match: { $expr: { $lte: ['$variants.stock', '$lowStockThreshold'] } } },
      { $count: 'total' },
    ]),
    Order.aggregate([
      {
        $facet: {
          totalOrders: [{ $count: 'total' }],
          orderValue: [
            { $match: { fulfilmentStatus: { $ne: 'cancelled' } } },
            { $group: { _id: null, totalPaise: { $sum: '$totalPaise' } } },
          ],
          pendingPayments: [
            { $match: { paymentStatus: 'pending_verification' } },
            { $count: 'total' },
          ],
          ordersNeedingAction: [
            {
              $match: {
                fulfilmentStatus: {
                  $in: ['placed', 'order_confirmed', 'accepted', 'preparing', 'ready_for_pickup', 'ready_for_refund'],
                },
              },
            },
            { $count: 'total' },
          ],
          unassignedDeliveryOrders: [
            {
              $match: {
                fulfilmentMethod: 'delivery',
                fulfilmentStatus: { $nin: terminalFulfilmentStatuses },
                'deliveryPartner.userId': { $exists: false },
              },
            },
            { $count: 'total' },
          ],
          ordersByFulfilmentStatus: [
            { $group: { _id: '$fulfilmentStatus', count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
          dailyOrders: [
            { $match: { createdAt: { $gte: startDate } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          recentOrdersRaw: [
            { $sort: { createdAt: -1 } },
            { $limit: 8 },
            {
              $project: {
                customerId: 1,
                orderReference: 1,
                customerName: 1,
                'address.city': 1,
                'items.productName': 1,
                'items.sellerId': 1,
                sellerPickup: 1,
                fulfilmentStatus: 1,
                paymentStatus: 1,
                paymentMethod: 1,
                totalPaise: 1,
                createdAt: 1,
                updatedAt: 1,
                'deliveryPartner.userId': 1,
                'deliveryPartner.name': 1,
                'deliveryPartner.phoneE164': 1,
                'deliveryPartner.assignedAt': 1,
                'deliveryPartner.distanceKm': 1,
                'returnRequest.status': 1,
                'returnRequests.status': 1,
                doorstepPayment: 1,
              },
            },
          ],
        },
      },
    ]),
  ]);

  const facet = orderFacetResult[0] ?? {};
  const totalOrders: number = facet.totalOrders?.[0]?.total ?? 0;
  const orderValue: Array<{ totalPaise: number }> = facet.orderValue ?? [];
  const pendingPayments: number = facet.pendingPayments?.[0]?.total ?? 0;
  const ordersNeedingAction: number = facet.ordersNeedingAction?.[0]?.total ?? 0;
  const unassignedDeliveryOrders: number = facet.unassignedDeliveryOrders?.[0]?.total ?? 0;
  const ordersByFulfilmentStatus: Array<{ _id: string; count: number }> = facet.ordersByFulfilmentStatus ?? [];
  const dailyOrders: Array<{ _id: string; count: number }> = facet.dailyOrders ?? [];
  const recentOrdersRaw: Array<Record<string, unknown>> = facet.recentOrdersRaw ?? [];

  const recentOrders = await enrichOrdersForSuperAdmin(recentOrdersRaw);

  const countsByDay = new Map(dailyOrders.map(({ _id, count }) => [_id, count]));
  const ordersOverTime = Array.from({ length: days }, (_, index) => {
    const date = new Date(startDate);
    date.setUTCDate(startDate.getUTCDate() + index);
    const day = date.toISOString().slice(0, 10);
    return { day, count: countsByDay.get(day) ?? 0 };
  });

  sendData(res, {
    generatedAt: new Date().toISOString(),
    days,
    metrics: {
      activeCustomers,
      activeDeliveryPartners,
      activeProducts,
      totalOrders,
      orderValuePaise: orderValue[0]?.totalPaise ?? 0,
      pendingPayments,
      ordersNeedingAction,
      unassignedDeliveryOrders,
      lowStockItems: lowStockProducts + (lowStockVariants[0]?.total ?? 0),
    },
    ordersByFulfilmentStatus: ordersByFulfilmentStatus.map(({ _id, count }) => ({
      status: _id,
      count,
    })),
    ordersOverTime,
    recentOrders,
    unavailableModules: [
      'support_cases',
      'global_reports',
    ],
  });
};

export const listSuperAdminOrders: RequestHandler = async (req, res) => {
  const query = orderListQuerySchema.parse(req.query);
  const filter = {
    ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
    ...(query.fulfilmentStatus ? { fulfilmentStatus: query.fulfilmentStatus } : {}),
    ...(query.q ? {
      $or: [
        { orderReference: { $regex: escapeRegExp(query.q), $options: 'i' } },
        { customerName: { $regex: escapeRegExp(query.q), $options: 'i' } },
      ],
    } : {}),
    ...(query.from || query.to ? {
      createdAt: {
        ...(query.from ? { $gte: new Date(query.from) } : {}),
        ...(query.to ? { $lte: new Date(query.to) } : {}),
      },
    } : {}),
  };
  const [ordersRaw, total] = await Promise.all([
    Order.find(filter)
      .select('customerId orderReference customerName address.city items.productName items.sellerId sellerPickup fulfilmentStatus paymentStatus paymentMethod totalPaise createdAt updatedAt deliveryPartner.userId deliveryPartner.name deliveryPartner.phoneE164 deliveryPartner.assignedAt deliveryPartner.distanceKm returnRequest.status returnRequests.status doorstepPayment')
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter),
  ]);
  const orders = await enrichOrdersForSuperAdmin(ordersRaw as unknown as Array<Record<string, unknown>>);
  sendPage(res, orders, query.page, query.limit, total);
};

export const processSuperAdminOrderRefund: RequestHandler = async (req, res) => {
  const { orderId } = z.object({ orderId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(req.params);
  const { note, utrReference, paymentMethod, markPaidDirect, returnId } = z.object({
    note: z.string().trim().max(500).optional(),
    utrReference: z.string().trim().min(6).max(64).optional(),
    paymentMethod: z.enum(['upi', 'bank_transfer', 'payu']).optional(),
    markPaidDirect: z.boolean().optional().default(false),
    returnId: z.string().trim().min(3).max(64).optional(),
  }).strict().parse(req.body ?? {});
  const actorId = authenticatedUserId(req);

  const order = await Order.findById(orderId);
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  const pendingItemRefunds = Array.isArray((order as any).itemRefunds)
    ? (order as any).itemRefunds.filter((r: any) => r.status === 'pending' || r.status === 'processing')
    : [];

  // Target the specific product-wise Return Request approved by City Admin (`ready_for_refund`)
  const targetReturn = returnId
    ? findReturnRequestById(order, returnId)
    : (order.returnRequests || []).find((r: any) => r.status === 'ready_for_refund') || order.returnRequest;

  const hasReturnRefundReady = Boolean(targetReturn && targetReturn.status === 'ready_for_refund');
  if (!hasReturnRefundReady && pendingItemRefunds.length === 0) {
    throw new AppError(
      409,
      'REFUND_NOT_READY',
      'Return Request must be approved by City Admin after Seller receipt (READY_FOR_REFUND) before Super Admin can disburse the refund.',
    );
  }

  const [customer, buyerSellerProfile, buyerPartnerProfile] = await Promise.all([
    User.findById(order.customerId).select('name phoneE164 role bankAccount').lean(),
    Seller.findOne({ userId: order.customerId }).select('+bankDetails.accountNumber +bankDetails.accountNumberEncrypted').lean(),
    DeliveryPartner.findOne({ userId: order.customerId }).lean(),
  ]);
  const buyerPartnerApp = customer?.phoneE164
    ? await DeliveryPartnerApplication.findOne({ phoneE164: customer.phoneE164 })
        .select('+bankDetails.accountNumberEncrypted')
        .sort({ createdAt: -1 })
        .lean()
    : null;
  const bankDetails = resolveSuperAdminBankAccount(
    [customer?.bankAccount, buyerSellerProfile?.bankDetails, buyerPartnerProfile?.bankDetails, buyerPartnerApp?.bankDetails],
    order.customerName,
  );
  if (bankDetails.isPending && !markPaidDirect) {
    throw new AppError(
      409,
      'REFUND_BANK_DETAILS_MISSING',
      'Customer refund bank account or UPI details are missing. Hold refund until valid bank/UPI details are saved (PRD §12.1), or use Mark Paid Direct.',
    );
  }

  const txRef = utrReference?.trim() || `RFND-${Date.now().toString(36).toUpperCase()}-${order.orderReference.slice(-4)}`;

  if (!hasReturnRefundReady && pendingItemRefunds.length > 0) {
    const now = new Date();
    const itemRefundTotalPaise = pendingItemRefunds.reduce((sum: number, r: any) => sum + (Number(r.amountPaise) || 0), 0);
    for (const r of pendingItemRefunds) {
      r.status = 'completed';
      r.transactionReference = txRef;
      r.processedAt = now;
    }
    order.paymentEvents.push({
      status: 'refunded',
      actorId: new mongoose.Types.ObjectId(actorId),
      note: note || `Item refund ₹${(itemRefundTotalPaise / 100).toFixed(2)} marked paid by Super Admin. Ref: ${txRef}`,
      createdAt: now,
    });
    await order.save();
    await AuditLog.create({
      actorId,
      action: 'order.refund_completed_by_super_admin',
      resourceType: 'order',
      resourceId: String(order._id),
      metadata: {
        orderReference: order.orderReference,
        refundAmountPaise: itemRefundTotalPaise,
        transactionReference: txRef,
        markPaidDirect,
      },
    });
    const enriched = await enrichOrdersForSuperAdmin([order.toObject() as unknown as Record<string, unknown>]);
    sendData(res, enriched[0]);
    return;
  }

  const returnRequest = targetReturn;
  if (!returnRequest) {
    throw new AppError(409, 'REFUND_NOT_READY', 'Return request details are missing for this refund.');
  }

  // Quicky Rule: Customer Fault vs Seller Fault allocation (calculated strictly on THIS product's paid amount)
  const isCustomerFault =
    returnRequest.arbitration?.faultAttribution === 'customer_fault' ||
    returnRequest.reasonCode === 'changed_mind' ||
    returnRequest.reasonCode === 'size_fit' ||
    returnRequest.arbitration?.faultAttribution === 'no_fault';

  const matchedItem = (order.items || []).find(
    (it: any) =>
      (returnRequest.orderItemId && String(it._id) === String(returnRequest.orderItemId)) ||
      (returnRequest.productId &&
        String(it.productId) === String(returnRequest.productId) &&
        (!returnRequest.variantId || !it.variantId || String(it.variantId) === String(returnRequest.variantId))),
  );
  // Refund ONLY the returned product's actual paid amount — NEVER the entire Parent Order
  const eligibleAmountPaise = returnRequest.eligibleAmountPaise ?? matchedItem?.lineTotalPaise ?? order.subtotalPaise ?? 0;
  const { refundPaise: actualRefundPaise, deductionPaise: returnFeeDeductionPaise, pickupFeePaise } = computeReturnRefund(
    eligibleAmountPaise,
    order.deliveryDistanceKm ?? 0,
    isCustomerFault ? 'customer' : 'seller',
  );

  const resolvedGateway = paymentMethod ?? (bankDetails.upiId && !bankDetails.accountNumber ? 'upi' : 'bank_transfer');
  const now = new Date();
  const refundRecord = {
    refundAmountPaise: actualRefundPaise,
    deductionAmountPaise: returnFeeDeductionPaise,
    deductionNote: returnFeeDeductionPaise > 0
      ? `Customer-fault return: Return pickup fee ₹${(pickupFeePaise / 100).toFixed(2)} + ₹5.00 Quicky commission (total ₹${(returnFeeDeductionPaise / 100).toFixed(2)}) deducted.`
      : 'Seller-fault return: Full 100% eligible product refund disbursed with zero deductions.',
    gateway: resolvedGateway,
    gatewayRefundStatus: 'completed' as const,
    retryCount: 0,
    bankAccountHolderName: bankDetails.accountHolderName,
    bankAccountNumberMasked: bankDetails.accountNumberMasked,
    bankName: bankDetails.bankName,
    ifscCode: bankDetails.ifscCode,
    ...(bankDetails.upiId ? { upiId: bankDetails.upiId } : {}),
    transactionReference: txRef,
    processedBy: new mongoose.Types.ObjectId(actorId),
    processedAt: now,
  };

  returnRequest.status = 'refund_completed';
  returnRequest.refund = refundRecord;
  if (!Array.isArray(returnRequest.auditHistory)) returnRequest.auditHistory = [];
  returnRequest.auditHistory.push({
    status: 'refund_completed',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note: `Super Admin disbursed ₹${(actualRefundPaise / 100).toFixed(2)} via ${resolvedGateway.toUpperCase()} · Ref: ${txRef}`,
  });

  syncLegacyReturnRequestSnapshot(order, returnRequest);
  order.fulfilmentStatus = deriveParentFulfilmentStatusFromReturns(order as any) as any;

  // Only mark Parent Order paymentStatus as 'refunded' when all delivered items are refunded
  const deliverableItemsCount = (order.items || []).filter(
    (it: any) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''),
  ).length;
  const completedReturnsCount = getNormalizedReturnRequests(order as any).filter((r: any) => r.status === 'refund_completed').length;
  if (deliverableItemsCount <= 1 || completedReturnsCount >= deliverableItemsCount) {
    order.paymentStatus = 'refunded';
  }

  const rrPrefix = returnRequest.returnRequestId ? `${returnRequest.returnRequestId} (${returnRequest.productName || 'Product'}) — ` : '';
  order.statusHistory.push({
    status: 'refund_completed',
    changedAt: now,
    actorType: 'user',
    actorId: new mongoose.Types.ObjectId(actorId),
    note:
      note ||
      `${rrPrefix}REFUND_COMPLETED: Super Admin disbursed ₹${(actualRefundPaise / 100).toFixed(2)} to Customer's ${bankDetails.upiId ? `UPI (${bankDetails.upiId})` : `${bankDetails.bankName} (${bankDetails.accountNumberMasked})`} · Ref: ${txRef}.`,
  });

  order.paymentEvents.push({
    status: 'refunded',
    actorId: new mongoose.Types.ObjectId(actorId),
    note: `${rrPrefix}Refund ₹${(actualRefundPaise / 100).toFixed(2)} disbursed via ${resolvedGateway.toUpperCase()} (${bankDetails.upiId || bankDetails.accountNumberMasked}). Ref: ${txRef}`,
    createdAt: now,
  });

  if (returnRequest.arbitration?.penaltyLedgerId) {
    await PenaltyLedger.updateOne(
      { _id: returnRequest.arbitration.penaltyLedgerId },
      { $set: { settlementStatus: 'SETTLED', settledAt: now } },
    );
  }

  await order.save();
  if (order.customerId) {
    await CustomerNotification.create({
      userId: order.customerId,
      category: 'cancellation_refund',
      title: `Refund Processed (${returnRequest.returnRequestId || `#${order.orderReference}`})`,
      body: `₹${(actualRefundPaise / 100).toFixed(2)} for ${returnRequest.productName || 'your returned product'} has been disbursed via ${resolvedGateway.toUpperCase()} (Ref: ${txRef}).`,
      orderId: order._id,
      orderReference: order.orderReference,
    }).catch(() => {});
  }
  await AuditLog.create({
    actorId,
    action: 'order.refund_completed_by_super_admin',
    resourceType: 'order',
    resourceId: String(order._id),
    metadata: {
      returnRequestId: returnRequest.returnRequestId || String(returnRequest._id),
      productName: returnRequest.productName,
      orderReference: order.orderReference,
      eligibleAmountPaise,
      refundAmountPaise: actualRefundPaise,
      deductionAmountPaise: returnFeeDeductionPaise,
      gateway: resolvedGateway,
      transactionReference: txRef,
    },
  });

  const enriched = await enrichOrdersForSuperAdmin([order.toObject() as unknown as Record<string, unknown>]);
  sendData(res, enriched[0]);
};

export const settleSuperAdminPenalty: RequestHandler = async (req, res) => {
  const { penaltyId } = z.object({ penaltyId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(req.params);
  const actorId = authenticatedUserId(req);

  const penalty = await PenaltyLedger.findByIdAndUpdate(
    penaltyId,
    { $set: { settlementStatus: 'SETTLED', settledAt: new Date() } },
    { new: true },
  ).lean();

  if (!penalty) throw new AppError(404, 'NOT_FOUND', 'Penalty ledger record not found.');
  await AuditLog.create({
    actorId,
    action: 'penalty.settled_in_monthly_payout',
    resourceType: 'penalty_ledger',
    resourceId: String(penalty._id),
    metadata: {
      orderReference: penalty.orderReference,
      partyType: penalty.partyType,
      penaltyAmountPaise: penalty.penaltyAmountPaise,
    },
  });

  sendData(res, penalty);
};

export const getSuperAdminSettlementsLedger: RequestHandler = async (_req, res) => {
  const [
    allOrdersRaw,
    penaltiesRaw,
    sellers,
    sellerProfiles,
    partners,
    partnerProfiles,
    partnerApps,
    cityAdmins,
    customers,
    allDisbursedPayouts,
  ] = await Promise.all([
    Order.find({
      $or: [
        { fulfilmentStatus: { $ne: 'cancelled' } },
        { 'itemRefunds.0': { $exists: true } },
      ],
    })
      .select('customerId orderReference customerName customerPhoneE164 address items itemRefunds subtotalPaise deliveryFeePaise deliveryDistanceKm deliveryPartnerPayoutPaise deliveryPricingSnapshot totalPaise paymentMethod paymentStatus fulfilmentStatus sellerPickup deliveryPartner preDispatchInspection returnRequest returnRequests statusHistory createdAt updatedAt')
      .sort({ updatedAt: -1 })
      .lean(),
    PenaltyLedger.find().sort({ createdAt: -1 }).lean(),
    User.find({ role: 'seller' }).select('_id name phoneE164 assignedCity bankAccount').lean(),
    Seller.find({}).select('+bankDetails.accountNumber +bankDetails.accountNumberEncrypted').lean(),
    User.find({ role: 'delivery_partner' }).select('_id name phoneE164 assignedCity bankAccount').lean(),
    DeliveryPartner.find({}).lean(),
    DeliveryPartnerApplication.find({}).select('+bankDetails.accountNumberEncrypted').lean(),
    User.find({ role: 'city_admin' }).select('_id name phoneE164 email assignedCity bankAccount remuneration createdAt').lean(),
    User.find({}).select('_id name phoneE164 role bankAccount').lean(),
    PayoutRecord.find({ status: { $in: ['disbursed', 'settled'] } }).lean(),
  ]);

  const customerMap = new Map(customers.map((c) => [String(c._id), c]));
  const sellerMap = new Map(sellers.map((s) => [String(s._id), s]));
  const sellerProfileMap = new Map(sellerProfiles.map((sp) => [String(sp.userId), sp]));
  const partnerMap = new Map(partners.map((p) => [String(p._id), p]));
  const partnerProfileMap = new Map(partnerProfiles.map((dp) => [String(dp.userId), dp]));
  const partnerAppByPhone = new Map(partnerApps.map((a) => [a.phoneE164, a]));

  const activeOrdersRaw = allOrdersRaw.filter((o) => o.fulfilmentStatus !== 'cancelled');
  const grossSalesPaise = activeOrdersRaw.reduce((sum, o) => sum + (o.subtotalPaise ?? 0), 0);

  let productCommissionsPaise = 0;
  let deliveryMarginPaise = 0;
  let returnCommissionPaise = 0;
  for (const o of activeOrdersRaw) {
    const activeItems = (o.items ?? []).filter((it: any) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
    productCommissionsPaise += calculateSellerCommissionPaise(activeItems, o.subtotalPaise ?? 0);
    if (['delivered', 'completed', 'return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(o.fulfilmentStatus)) {
      const custFee = o.deliveryFeePaise ?? 0;
      const partPay = resolveOrderPartnerPayoutPaise(o);
      deliveryMarginPaise += Math.max(0, custFee - partPay);
    }
    if (o.fulfilmentStatus === 'refund_completed' && (o.returnRequest?.refund?.deductionAmountPaise ?? 0) > 0) {
      returnCommissionPaise += RETURN_COMMISSION_PAISE;
    }
  }
  const platformCommissionsPaise = productCommissionsPaise;
  const quickyGrossRevenuePaise = productCommissionsPaise + deliveryMarginPaise + returnCommissionPaise;

  const activePenaltiesPaise = penaltiesRaw
    .filter((p) => p.settlementStatus === 'SELLER_PENALTY_PENDING')
    .reduce((sum, p) => sum + (p.penaltyAmountPaise ?? 0), 0);
  const settledPenaltiesPaise = penaltiesRaw
    .filter((p) => p.settlementStatus === 'SETTLED')
    .reduce((sum, p) => sum + (p.penaltyAmountPaise ?? 0), 0);
  const totalPenaltiesPaise = activePenaltiesPaise + settledPenaltiesPaise;

  const computeReturnEntryRefundMeta = (o: (typeof allOrdersRaw)[number], ret: any) => {
    const isCustomerFault =
      ret?.arbitration?.faultAttribution === 'customer_fault' ||
      ret?.reasonCode === 'changed_mind' ||
      ret?.reasonCode === 'size_fit' ||
      ret?.arbitration?.faultAttribution === 'no_fault';
    const fault: 'customer' | 'seller' = isCustomerFault ? 'customer' : 'seller';
    const eligibleAmountPaise = ret?.eligibleAmountPaise ?? o.subtotalPaise ?? 0;
    const calc = computeReturnRefund(eligibleAmountPaise, o.deliveryDistanceKm ?? 0, fault);
    const isCompletedRefund = ret?.status === 'refund_completed' && typeof ret?.refund?.refundAmountPaise === 'number';
    const resolvedRefundPaise = isCompletedRefund ? ret.refund.refundAmountPaise : calc.refundPaise;
    const resolvedDeductionPaise = isCompletedRefund
      ? (ret.refund.deductionAmountPaise ?? Math.max(0, eligibleAmountPaise - resolvedRefundPaise))
      : calc.deductionPaise;
    return {
      fault,
      eligibleAmountPaise,
      pickupFeePaise: calc.pickupFeePaise,
      quickyCommissionPaise: fault === 'customer' ? RETURN_COMMISSION_PAISE : 0,
      deductionAmountPaise: resolvedDeductionPaise,
      refundAmountPaise: resolvedRefundPaise,
      sellerBearsFeePaise: calc.sellerBearsFeePaise,
      distanceKm: o.deliveryDistanceKm ?? 0,
    };
  };

  // Build product-wise pending & completed refund queues (PRD Section 11: independent per Return Request)
  const pendingRefundOrders: Array<Record<string, any>> = [];
  const completedRefundOrders: Array<Record<string, any>> = [];

  for (const o of allOrdersRaw) {
    const cid = String(o.customerId);
    const cust = customerMap.get(cid);
    const buyerSellerProfile = sellerProfileMap.get(cid);
    const buyerPartnerProfile = partnerProfileMap.get(cid);
    const buyerPartnerApp = cust?.phoneE164 ? partnerAppByPhone.get(cust.phoneE164) : undefined;
    const bankAccount = resolveSuperAdminBankAccount(
      [cust?.bankAccount, buyerSellerProfile?.bankDetails, buyerPartnerProfile?.bankDetails, buyerPartnerApp?.bankDetails],
      o.customerName,
    );
    const verifiedBankAccount = {
      ...bankAccount,
      verified: Boolean(!bankAccount.isPending && (cust?.bankAccount?.verified ?? true)),
    };
    const returnsList = getNormalizedReturnRequests(o as any);

    for (const ret of returnsList) {
      if (ret.status === 'ready_for_refund') {
        const refundCalc = computeReturnEntryRefundMeta(o, ret);
        pendingRefundOrders.push({
          _id: String(o._id),
          returnId: ret._id ? String(ret._id) : ret.returnRequestId || undefined,
          returnRequestId: ret.returnRequestId || undefined,
          orderReference: o.orderReference,
          customerId: String(o.customerId),
          customerName: o.customerName,
          customerPhoneE164: o.customerPhoneE164,
          subtotalPaise: o.subtotalPaise,
          deliveryFeePaise: o.deliveryFeePaise,
          totalPaise: o.totalPaise,
          fulfilmentStatus: 'ready_for_refund',
          paymentMethod: o.paymentMethod,
          paymentStatus: o.paymentStatus,
          refundCalculation: refundCalc,
          bankAccount: verifiedBankAccount,
          returnRequest: ret,
          updatedAt: o.updatedAt,
        });
      } else if (ret.status === 'refund_completed') {
        const refundCalc = computeReturnEntryRefundMeta(o, ret);
        completedRefundOrders.push({
          _id: String(o._id),
          returnId: ret._id ? String(ret._id) : ret.returnRequestId || undefined,
          returnRequestId: ret.returnRequestId || undefined,
          orderReference: o.orderReference,
          customerId: String(o.customerId),
          customerName: o.customerName,
          customerPhoneE164: o.customerPhoneE164,
          totalPaise: o.totalPaise,
          fulfilmentStatus: 'refund_completed',
          paymentMethod: o.paymentMethod,
          refundCalculation: refundCalc,
          bankAccount,
          refund: ret.refund,
          returnRequest: ret,
          updatedAt: o.updatedAt,
        });
      }
    }

    // Pre-delivery unavailable-item prepaid refunds (itemRefunds)
    const itemRefundEntries = Array.isArray((o as any).itemRefunds)
      ? (o as any).itemRefunds.filter((r: any) => r.status !== 'failed')
      : [];
    const pendingItemRefunds = itemRefundEntries.filter((r: any) => r.status === 'pending' || r.status === 'processing');
    if (pendingItemRefunds.length > 0) {
      const itemRefundSum = pendingItemRefunds.reduce((sum: number, r: any) => sum + (Number(r.amountPaise) || 0), 0);
      pendingRefundOrders.push({
        _id: String(o._id),
        orderReference: o.orderReference,
        customerId: String(o.customerId),
        customerName: o.customerName,
        customerPhoneE164: o.customerPhoneE164,
        subtotalPaise: o.subtotalPaise,
        deliveryFeePaise: o.deliveryFeePaise,
        totalPaise: o.totalPaise,
        fulfilmentStatus: o.fulfilmentStatus,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        refundCalculation: {
          fault: 'seller' as const,
          eligibleAmountPaise: itemRefundSum,
          pickupFeePaise: 0,
          quickyCommissionPaise: 0,
          deductionAmountPaise: 0,
          refundAmountPaise: itemRefundSum,
          sellerBearsFeePaise: 0,
          distanceKm: o.deliveryDistanceKm ?? 0,
        },
        bankAccount: verifiedBankAccount,
        updatedAt: o.updatedAt,
      });
    } else if (itemRefundEntries.length > 0 && itemRefundEntries.every((r: any) => r.status === 'completed') && returnsList.length === 0) {
      const itemRefundSum = itemRefundEntries.reduce((sum: number, r: any) => sum + (Number(r.amountPaise) || 0), 0);
      completedRefundOrders.push({
        _id: String(o._id),
        orderReference: o.orderReference,
        customerId: String(o.customerId),
        customerName: o.customerName,
        customerPhoneE164: o.customerPhoneE164,
        totalPaise: o.totalPaise,
        fulfilmentStatus: o.fulfilmentStatus,
        paymentMethod: o.paymentMethod,
        refundCalculation: {
          fault: 'seller' as const,
          eligibleAmountPaise: itemRefundSum,
          pickupFeePaise: 0,
          quickyCommissionPaise: 0,
          deductionAmountPaise: 0,
          refundAmountPaise: itemRefundSum,
          sellerBearsFeePaise: 0,
          distanceKm: o.deliveryDistanceKm ?? 0,
        },
        bankAccount,
        updatedAt: o.updatedAt,
      });
    }
  }

  const pendingRefundsAmountPaise = pendingRefundOrders.reduce(
    (sum, o) => sum + (o.refundCalculation.refundAmountPaise ?? 0),
    0,
  );
  const totalRefundsDisbursedPaise = completedRefundOrders.reduce(
    (sum, o) => sum + (o.refund?.refundAmountPaise ?? o.refundCalculation.refundAmountPaise ?? 0),
    0,
  );

  const completedOrdersForSettlement = allOrdersRaw.filter((o) =>
    ['delivered', 'completed', 'return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(o.fulfilmentStatus) &&
    ['confirmed', 'refunded'].includes(o.paymentStatus),
  );
  const sellerIdsSet = new Set<string>([
    ...sellers.map((s) => String(s._id)),
    ...penaltiesRaw.filter((p) => p.partyType === 'seller').map((p) => String(p.partyId)),
  ]);
  for (const order of completedOrdersForSettlement) {
    for (const item of order.items ?? []) {
      if (item.sellerId) sellerIdsSet.add(String(item.sellerId));
    }
    if (order.sellerPickup?.sellerId) sellerIdsSet.add(String(order.sellerPickup.sellerId));
  }

  const sellerSettlements = [...sellerIdsSet].map((sellerId) => {
    const sellerDoc = sellerMap.get(sellerId);
    const profile = sellerProfileMap.get(sellerId);
    let grossPaise = 0;
    let commissionPaise = 0;
    let returnAdjustmentsPaise = 0;

    for (const order of completedOrdersForSettlement) {
      let matched = false;
      let orderGross = 0;
      const sellerItems: Array<{ lineTotalPaise?: number; commissionPaise?: number | null }> = [];
      for (const item of order.items ?? []) {
        if (INACTIVE_ITEM_STATUSES.has((item as any).itemStatus || '')) continue;
        if (item.sellerId && String(item.sellerId) === sellerId) {
          orderGross += item.lineTotalPaise ?? 0;
          sellerItems.push(item);
          matched = true;
        }
      }
      if (!matched && order.sellerPickup?.sellerId && String(order.sellerPickup.sellerId) === sellerId) {
        orderGross += order.subtotalPaise ?? 0;
      }
      if (orderGross > 0) {
        grossPaise += orderGross;
        commissionPaise += calculateSellerCommissionPaise(sellerItems, matched ? 0 : orderGross);
        const retAdj = computeSellerReturnAdjustmentForOrder(order as any, sellerId);
        returnAdjustmentsPaise += retAdj.netReturnAdjustmentPaise;
        commissionPaise = Math.max(0, commissionPaise - retAdj.reversedCommissionPaise);
      }
    }

    const sellerPenalties = penaltiesRaw.filter(
      (p) => p.partyType === 'seller' && String(p.partyId) === sellerId && p.settlementStatus !== 'WAIVED',
    );
    const penaltyDeductionsPaise = sellerPenalties.reduce((sum, p) => sum + (p.penaltyAmountPaise ?? 0), 0);
    const alreadyDisbursedPaise = allDisbursedPayouts
      .filter((p) => p.beneficiaryType === 'seller' && String(p.beneficiaryId) === sellerId)
      .reduce((sum, p) => sum + (p.netPaidPaise ?? 0), 0);
    const netSettlementPaise = Math.max(
      0,
      grossPaise - commissionPaise - returnAdjustmentsPaise - penaltyDeductionsPaise - alreadyDisbursedPaise,
    );
    const bankAccount = resolveSuperAdminBankAccount(
      [sellerDoc?.bankAccount, profile?.bankDetails],
      profile?.supplierDetails?.shgLeaderName || sellerDoc?.name || sellerPenalties[0]?.partyName || 'Seller',
    );

    return {
      sellerId,
      sellerName: profile?.supplierDetails?.storeDisplayName || profile?.supplierDetails?.shgName || sellerDoc?.name || sellerPenalties[0]?.partyName || 'Quicky Seller',
      phoneE164: sellerDoc?.phoneE164 || '',
      city: profile?.pickupAddress?.city || sellerDoc?.assignedCity || 'Damoh',
      grossMonthlyPayoutPaise: grossPaise,
      platformCommissionPaise: commissionPaise,
      returnAdjustmentsPaise,
      penaltyDeductionsPaise,
      alreadyDisbursedPaise,
      netSettlementPaise,
      bankAccount,
      penalties: sellerPenalties.map((p) => ({
        _id: String(p._id),
        orderId: String(p.orderId),
        orderReference: p.orderReference,
        penaltyAmountPaise: p.penaltyAmountPaise,
        reason: p.reason,
        settlementStatus: p.settlementStatus,
        createdAt: p.createdAt,
      })),
    };
  });

  const partnerGrossByPartnerId = new Map<string, { grossPaise: number; tripsCount: number }>();
  for (const order of allOrdersRaw) {
    if (
      order.deliveryPartner?.userId &&
      ['delivered', 'completed', 'return_delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(
        order.fulfilmentStatus,
      )
    ) {
      const pid = String(order.deliveryPartner.userId);
      const current = partnerGrossByPartnerId.get(pid) ?? { grossPaise: 0, tripsCount: 0 };
      const fee = resolveOrderPartnerPayoutPaise(order);
      partnerGrossByPartnerId.set(pid, {
        grossPaise: current.grossPaise + fee,
        tripsCount: current.tripsCount + 1,
      });
    }
  }

  const partnerIdsSet = new Set<string>([
    ...partners.map((p) => String(p._id)),
    ...partnerGrossByPartnerId.keys(),
  ]);

  const deliveryPartnerSettlements = [...partnerIdsSet].map((partnerId) => {
    const partnerDoc = partnerMap.get(partnerId);
    const dp = partnerProfileMap.get(partnerId);
    const app = partnerDoc?.phoneE164 ? partnerAppByPhone.get(partnerDoc.phoneE164) : undefined;
    const stats = partnerGrossByPartnerId.get(partnerId) ?? { grossPaise: 0, tripsCount: 0 };
    const alreadyDisbursedPaise = allDisbursedPayouts
      .filter((p) => p.beneficiaryType === 'delivery_partner' && String(p.beneficiaryId) === partnerId)
      .reduce((sum, p) => sum + (p.netPaidPaise ?? 0), 0);
    const netSettlementPaise = Math.max(0, stats.grossPaise - alreadyDisbursedPaise);
    const bankAccount = resolveSuperAdminBankAccount(
      [partnerDoc?.bankAccount, dp?.bankDetails, app?.bankDetails],
      partnerDoc?.name || app?.name || 'Delivery Partner',
    );
    return {
      partnerId,
      partnerName: partnerDoc?.name || app?.name || 'Delivery Partner',
      phoneE164: partnerDoc?.phoneE164 || '',
      city: partnerDoc?.assignedCity || dp?.operatingCity || 'Damoh',
      tripsCount: stats.tripsCount,
      grossDeliveryEarningsPaise: stats.grossPaise,
      penaltyDeductionsPaise: 0,
      alreadyDisbursedPaise,
      netSettlementPaise,
      bankAccount,
      penalties: [],
    };
  });

  const cityAdminSettlements = cityAdmins.map((admin) => {
    const aId = String(admin._id);
    const rem = computeCityAdminRemuneration({
      joiningDate: admin.createdAt,
      eligibleDays: admin.remuneration?.eligibleDays,
      ratingStars: admin.remuneration?.ratingStars,
      ratingLocked: admin.remuneration?.ratingLocked,
    });
    const alreadyDisbursedPaise = allDisbursedPayouts
      .filter((p) => p.beneficiaryType === 'city_admin' && String(p.beneficiaryId) === aId)
      .reduce((sum, p) => sum + (p.netPaidPaise ?? 0), 0);
    const netSettlementPaise = Math.max(0, rem.totalRemunerationPaise - alreadyDisbursedPaise);
    const bankAccount = resolveSuperAdminBankAccount([admin.bankAccount], admin.name || 'City Admin');
    return {
      cityAdminId: aId,
      cityAdminName: admin.name || 'City Administrator',
      phoneE164: admin.phoneE164,
      city: admin.assignedCity || 'Damoh',
      eligibleDays: rem.eligibleDays,
      baseRemunerationPaise: rem.baseRemunerationPaise,
      ratingStars: rem.ratingStars,
      ratingLocked: rem.ratingLocked,
      incentivePercent: rem.incentivePercent,
      incentivePaise: rem.incentivePaise,
      totalRemunerationPaise: rem.totalRemunerationPaise,
      alreadyDisbursedPaise,
      netSettlementPaise,
      bankAccount,
    };
  });

  const finalNetPayoutsPaise =
    sellerSettlements.reduce((sum, s) => sum + s.netSettlementPaise, 0) +
    deliveryPartnerSettlements.reduce((sum, p) => sum + p.netSettlementPaise, 0) +
    cityAdminSettlements.reduce((sum, c) => sum + c.netSettlementPaise, 0);

  sendData(res, {
    monthLabel: new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
    summary: {
      grossSalesPaise,
      platformCommissionsPaise,
      productCommissionsPaise,
      deliveryMarginPaise,
      returnCommissionPaise,
      quickyGrossRevenuePaise,
      activePenaltiesPaise,
      settledPenaltiesPaise,
      totalPenaltiesPaise,
      pendingRefundsCount: pendingRefundOrders.length,
      pendingRefundsAmountPaise,
      totalRefundsDisbursedPaise,
      finalNetPayoutsPaise,
    },
    pendingRefundOrders,
    completedRefundOrders,
    penaltyLedger: penaltiesRaw.map((p) => ({
      _id: String(p._id),
      orderId: String(p.orderId),
      orderReference: p.orderReference,
      city: p.city,
      partyType: p.partyType,
      partyId: String(p.partyId),
      partyName: p.partyName,
      penaltyAmountPaise: p.penaltyAmountPaise,
      reason: p.reason,
      faultType: p.faultType,
      cityAdminId: String(p.cityAdminId),
      settlementStatus: p.settlementStatus,
      createdAt: p.createdAt,
      settledAt: p.settledAt,
    })),
    sellerSettlements,
    deliveryPartnerSettlements,
    cityAdminSettlements,
  });
};

export const listSuperAdminCities: RequestHandler = async (_req, res) => {
  const [settings, assignedCities, orderCities] = await Promise.all([
    Settings.findOne({ key: 'global' }).select('city state serviceableLocalities').lean(),
    User.distinct('assignedCity', { assignedCity: { $type: 'string', $ne: '' } }),
    Order.distinct('address.city', { 'address.city': { $type: 'string', $ne: '' } }),
  ]);
  const cityNames = [...new Map(
    [...assignedCities, ...orderCities, ...(settings?.city ? [settings.city] : [])]
      .filter((city): city is string => typeof city === 'string' && Boolean(city.trim()))
      .map((city) => [city.trim().toLocaleLowerCase(), city.trim()]),
  ).values()].sort((left, right) => left.localeCompare(right));

  const cities = await Promise.all(cityNames.map(async (city) => {
    const cityPattern = new RegExp(`^${escapeRegExp(city)}$`, 'i');
    const isDefaultCity = /^damoh$/i.test(city.trim()) || (settings?.city && settings.city.toLowerCase() === city.toLowerCase());
    const sellerFilter = isDefaultCity
      ? { role: 'seller', $or: [{ assignedCity: cityPattern }, { assignedCity: { $in: [null, undefined, ''] } }, { assignedCity: { $exists: false } }] }
      : { role: 'seller', assignedCity: cityPattern };
    const [cityAdmins, sellerCount, orderCount, currentPartnerIds, historicalPartnerIds] = await Promise.all([
      User.find({ role: 'city_admin', assignedCity: cityPattern }).select('name').sort({ createdAt: 1 }).lean(),
      User.countDocuments(sellerFilter as any),
      Order.countDocuments({ 'address.city': cityPattern }),
      Order.distinct('deliveryPartner.userId', { 'address.city': cityPattern, 'deliveryPartner.userId': { $exists: true } }),
      Order.distinct('deliveryPartnerHistory.userId', { 'address.city': cityPattern }),
    ]);
    const partnerIds = [...new Set([...currentPartnerIds, ...historicalPartnerIds].filter(Boolean).map(String))];
    const deliveryPartnerCount = partnerIds.length
      ? await User.countDocuments({ _id: { $in: partnerIds }, role: 'delivery_partner' })
      : 0;
    const isConfigured = settings?.city.toLocaleLowerCase() === city.toLocaleLowerCase();
    return {
      city,
      state: isConfigured ? settings.state : undefined,
      configured: isConfigured,
      cityAdminName: cityAdmins.find((admin) => admin.name)?.name ?? null,
      cityAdminCount: cityAdmins.length,
      sellerCount,
      deliveryPartnerCount,
      orderCount,
      serviceZoneCount: isConfigured ? settings.serviceableLocalities.length : 0,
    };
  }));
  sendData(res, cities);
};

export const getSuperAdminCity: RequestHandler = async (req, res) => {
  const { city } = z.object({ city: z.string().trim().min(1).max(100) }).strict().parse(req.params);
  const cityPattern = new RegExp(`^${escapeRegExp(city)}$`, 'i');
  const isDefaultCity = /^damoh$/i.test(city.trim());
  const sellerFilter = isDefaultCity
    ? { role: 'seller', $or: [{ assignedCity: cityPattern }, { assignedCity: { $in: [null, undefined, ''] } }, { assignedCity: { $exists: false } }] }
    : { role: 'seller', assignedCity: cityPattern };
  const [settings, cityAdmins, sellers, orderCount, recentOrders, currentPartnerIds, historicalPartnerIds] = await Promise.all([
    Settings.findOne({ key: 'global' }).select('city state serviceableLocalities').lean(),
    User.find({ role: 'city_admin', assignedCity: cityPattern }).select('name phoneE164 email assignedCity status createdAt').sort({ createdAt: -1 }).lean(),
    User.find(sellerFilter as any).select('name phoneE164 email assignedCity status createdAt').sort({ createdAt: -1 }).lean(),
    Order.countDocuments({ 'address.city': cityPattern }),
    Order.find({ 'address.city': cityPattern })
      .select('customerId orderReference customerName address.city items.productName fulfilmentStatus paymentStatus paymentMethod totalPaise createdAt deliveryPartner.userId deliveryPartner.name')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    Order.distinct('deliveryPartner.userId', { 'address.city': cityPattern, 'deliveryPartner.userId': { $exists: true } }),
    Order.distinct('deliveryPartnerHistory.userId', { 'address.city': cityPattern }),
  ]);
  const partnerIds = [...new Set([...currentPartnerIds, ...historicalPartnerIds].filter(Boolean).map(String))];
  const deliveryPartners = partnerIds.length
    ? await User.find({ _id: { $in: partnerIds }, role: 'delivery_partner' })
      .select('name phoneE164 email status createdAt')
      .sort({ createdAt: -1 })
      .lean()
    : [];
  const isConfigured = settings?.city?.toLocaleLowerCase() === city.toLocaleLowerCase();
  const defaultLocalities = [
    {
      name: `${city} Central & Civil Lines`,
      coveredLocalities: ['Civil Lines', 'Purani Bazar', 'Naya Bazar', 'Maru Talab'],
      postalCodes: ['470661'],
      deliveryFeePaise: 2900,
    },
    {
      name: `${city} Station Road & Market Hub`,
      coveredLocalities: ['Station Road', 'Malviya Nagar', 'Collectorate Colony', 'Cinema Road'],
      postalCodes: ['470661'],
      deliveryFeePaise: 2900,
    },
    {
      name: `${city} Suburbs & Outer Ring`,
      coveredLocalities: ['Khari Kui', 'Patharia Fatak', 'Jabalpur Road Bypass', 'Nohta Road'],
      postalCodes: ['470661'],
      deliveryFeePaise: 2900,
    },
  ];
  const effectiveLocalities = settings?.serviceableLocalities && settings.serviceableLocalities.length > 1
    ? settings.serviceableLocalities
    : defaultLocalities;

  sendData(res, {
    city,
    state: isConfigured ? settings.state : 'Madhya Pradesh',
    configured: isConfigured || city.toLocaleLowerCase() === 'damoh',
    serviceableLocalities: effectiveLocalities,
    cityAdmins,
    sellers,
    deliveryPartners,
    metrics: {
      cityAdmins: cityAdmins.length,
      sellers: sellers.length,
      deliveryPartners: deliveryPartners.length,
      orders: orderCount,
      serviceZones: effectiveLocalities.length,
    },
    recentOrders,
  });
};

const cityAdminListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

const normalizedPhoneSchema = z.string().trim().transform((value) => {
  const compact = value.replace(/[\s()-]/g, '');
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^\+91[6-9]\d{9}$/.test(compact)) return compact;
  return compact;
}).pipe(z.string().regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number.'));

const bankAccountInputSchema = z.object({
  accountHolderName: z.string().trim().min(2, 'Account holder name is required.').max(120),
  accountNumber: z.string().trim().regex(/^\d{9,18}$/, 'Bank account number must be between 9 and 18 digits.'),
  ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC code.'),
  bankName: z.string().trim().min(2, 'Bank name is required.').max(120),
  upiId: z.string().trim().max(120).optional().or(z.literal('')),
}).strict();

const cityAdminCreateSchema = z.object({
  phone: normalizedPhoneSchema,
  name: z.string().trim().min(1, 'Name is required.').max(120),
  email: z.string().trim().email().max(254).optional().or(z.literal('')),
  city: z.string().trim().min(1, 'City assignment is required.').max(100),
  residentialAddress: z.string().trim().max(500).optional().or(z.literal('')),
  aadhaarNumber: z.string().trim().max(30).optional().or(z.literal('')),
  compensationRate: z.string().trim().max(120).optional().or(z.literal('')),
  payerText: z.string().trim().max(120).optional().or(z.literal('')),
  bankAccount: bankAccountInputSchema,
}).strict();

const cityAdminUpdateSchema = z.object({
  city: z.string().trim().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().max(254).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  residentialAddress: z.string().trim().max(500).optional(),
  aadhaarNumber: z.string().trim().max(30).optional(),
  compensationRate: z.string().trim().max(120).optional(),
  payerText: z.string().trim().max(120).optional(),
  bankAccount: bankAccountInputSchema.partial().optional(),
}).strict();

export const getSuperAdminCityAdmins: RequestHandler = async (req, res) => {
  const query = cityAdminListQuerySchema.parse(req.query);
  const [admins, total] = await Promise.all([
    User.find({ role: 'city_admin' })
      .select('name phoneE164 email assignedCity status bankAccount aadhaarNumber residentialAddress compensationRate payerText createdAt')
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    User.countDocuments({ role: 'city_admin' }),
  ]);
  sendPage(res, admins, query.page, query.limit, total);
};

export const getSuperAdminCityAdmin: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(req.params);
  const [admin, disbursedPayouts] = await Promise.all([
    User.findOne({ _id: userId, role: 'city_admin' })
      .select('name phoneE164 email assignedCity status bankAccount remuneration aadhaarNumber residentialAddress compensationRate payerText createdAt')
      .lean(),
    PayoutRecord.find({
      beneficiaryId: new mongoose.Types.ObjectId(userId),
      beneficiaryType: 'city_admin',
      status: { $in: ['disbursed', 'settled'] },
    }).lean(),
  ]);
  if (!admin) throw new AppError(404, 'NOT_FOUND', 'City Admin not found.');
  const rem = computeCityAdminRemuneration({
    joiningDate: admin.createdAt,
    eligibleDays: admin.remuneration?.eligibleDays,
    ratingStars: admin.remuneration?.ratingStars,
    ratingLocked: admin.remuneration?.ratingLocked,
  });
  const alreadyDisbursedPaise = disbursedPayouts.reduce((sum, p) => sum + (p.netPaidPaise || 0), 0);
  const netLockedPayablePaise = Math.max(0, rem.totalRemunerationPaise - alreadyDisbursedPaise);
  const resolvedBankAccount = resolveSuperAdminBankAccount([admin.bankAccount], admin.name || 'City Admin');
  sendData(res, {
    ...admin,
    resolvedBankAccount,
    remunerationSummary: {
      ...rem,
      alreadyDisbursedPaise,
      netLockedPayablePaise,
    },
  });
};

export const createSuperAdminCityAdmin: RequestHandler = async (req, res) => {
  const input = cityAdminCreateSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const settings = await Settings.findOne({ key: 'global' }).select('city').lean();
  const assignedCity = input.city?.trim() || settings?.city?.trim() || 'Damoh';
  const session = await mongoose.startSession();
  let admin;
  try {
    admin = await session.withTransaction(async () => {
      const existing = await User.findOne({ phoneE164: input.phone }).session(session);
      if (existing && existing.status !== 'active') {
        throw new AppError(409, 'ACCOUNT_DISABLED', 'This account is disabled. Restore it before assigning a City Admin role.');
      }
      if (existing && existing.role !== 'customer' && existing.role !== 'city_admin') {
        throw new AppError(409, 'ROLE_ALREADY_ASSIGNED', 'This account already has a different operational role and cannot be assigned as City Admin.');
      }
      if (existing && existing.role === 'city_admin' && existing.assignedCity && existing.assignedCity !== assignedCity) {
        throw new AppError(409, 'CITY_ADMIN_ALREADY_ASSIGNED', 'This person is already assigned to another city and cannot be assigned again.');
      }
      const existingCityAdmin = await User.findOne({
        role: 'city_admin',
        assignedCity,
        _id: { $ne: existing?._id ?? null },
      }).session(session);
      if (existingCityAdmin) {
        throw new AppError(409, 'CITY_ALREADY_ASSIGNED', 'This city already has an assigned City Admin.');
      }
      const user = await User.findOneAndUpdate(
        { phoneE164: input.phone },
        {
          $set: {
            role: 'city_admin',
            assignedCity,
            status: 'active',
            name: input.name.trim(),
            ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
            ...(input.residentialAddress?.trim() ? { residentialAddress: input.residentialAddress.trim() } : {}),
            ...(input.aadhaarNumber?.trim() ? { aadhaarNumber: input.aadhaarNumber.trim() } : {}),
            compensationRate: input.compensationRate?.trim() || '₹100/eligible day + performance incentive (up to 5%)',
            payerText: input.payerText?.trim() || 'Super Admin / Quicky Platform',
            bankAccount: {
              accountHolderName: input.bankAccount.accountHolderName.trim(),
              accountNumber: input.bankAccount.accountNumber.trim(),
              ifscCode: input.bankAccount.ifscCode.trim().toUpperCase(),
              bankName: input.bankAccount.bankName.trim(),
              ...(input.bankAccount.upiId?.trim() ? { upiId: input.bankAccount.upiId.trim() } : {}),
              verified: true,
              linkedAt: new Date(),
            },
          },
          $setOnInsert: { phoneE164: input.phone },
        },
        { upsert: true, new: true, session, runValidators: true, setDefaultsOnInsert: true },
      );
      if (!user) throw new AppError(500, 'INTERNAL_ERROR', 'The City Admin could not be created.');
      await AuditLog.create([{
        actorId,
        action: 'user.city_admin_provisioned',
        resourceType: 'user',
        resourceId: String(user.id),
        metadata: { role: 'city_admin', assignedCity, phoneE164: input.phone, bankName: input.bankAccount.bankName },
      }], { session });
      return user;
    });
  } finally {
    await session.endSession();
  }
  sendData(res, admin);
};

export const updateSuperAdminCityAdmin: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const input = cityAdminUpdateSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const current = await User.findById(userId).lean();
  if (!current || current.role !== 'city_admin') {
    throw new AppError(404, 'NOT_FOUND', 'City Admin not found.');
  }
  if (input.city && current.assignedCity && current.assignedCity !== input.city) {
    const duplicate = await User.findOne({ role: 'city_admin', assignedCity: input.city, _id: { $ne: userId } }).lean();
    if (duplicate) {
      throw new AppError(409, 'CITY_ALREADY_ASSIGNED', 'This city is already assigned to another City Admin.');
    }
  }
  const nextCity = input.city?.trim() || current.assignedCity;
  const updates: Record<string, unknown> = {
    ...(input.name ? { name: input.name.trim() } : {}),
    ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
    ...(typeof input.status !== 'undefined' ? { status: input.status } : {}),
    ...(nextCity ? { assignedCity: nextCity } : {}),
    ...(input.bankAccount ? {
      'bankAccount.accountHolderName': input.bankAccount.accountHolderName?.trim() || current.bankAccount?.accountHolderName,
      'bankAccount.accountNumber': input.bankAccount.accountNumber?.trim() || current.bankAccount?.accountNumber,
      'bankAccount.ifscCode': input.bankAccount.ifscCode?.trim().toUpperCase() || current.bankAccount?.ifscCode,
      'bankAccount.bankName': input.bankAccount.bankName?.trim() || current.bankAccount?.bankName,
      'bankAccount.upiId': input.bankAccount.upiId?.trim() || current.bankAccount?.upiId,
      'bankAccount.verified': true,
      'bankAccount.linkedAt': new Date(),
    } : {}),
  };
  const updated = await User.findByIdAndUpdate(userId, { $set: updates }, { new: true }).select('name phoneE164 email assignedCity status bankAccount createdAt').lean();
  if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'The City Admin could not be updated.');
  await AuditLog.create([{ actorId, action: 'user.city_admin_updated', resourceType: 'user', resourceId: String(updated._id), metadata: { assignedCity: updated.assignedCity, status: updated.status } }]);
  sendData(res, updated);
};

export const getSuperAdminSellers: RequestHandler = async (req, res) => {
  const query = cityAdminListQuerySchema.parse(req.query);
  const [sellers, total, completedOrders] = await Promise.all([
    User.find({ role: 'seller' })
      .select('name phoneE164 email assignedCity status bankAccount createdAt')
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    User.countDocuments({ role: 'seller' }),
    Order.find({
      fulfilmentStatus: { $in: ['delivered', 'completed', 'return_delivered_to_seller', 'ready_for_refund', 'refund_completed'] },
      paymentStatus: 'confirmed',
    })
      .select('items sellerPickup subtotalPaise createdAt')
      .lean(),
  ]);
  const sellerIds = sellers.map((s) => s._id);
  const sellerDocs = await Seller.find({ userId: { $in: sellerIds } } as any).lean();
  const sellerDocMap = new Map((sellerDocs as any[]).map((s) => [String(s.userId), s]));
  const { fyStart, fyEnd } = getIndianFinancialYearBounds();

  const enriched = sellers.map((seller: any) => {
    const sId = String(seller._id);
    const profile = sellerDocMap.get(sId) as any;

    let grossSalesPaise = 0;
    let fyGrossPaise = 0;
    for (const o of completedOrders as any[]) {
      let matched = false;
      let orderGross = 0;
      for (const item of o.items || []) {
        if (item.sellerId && String(item.sellerId) === sId) {
          orderGross += item.lineTotalPaise || 0;
          matched = true;
        }
      }
      if (!matched && o.sellerPickup?.sellerId && String(o.sellerPickup.sellerId) === sId) {
        orderGross += o.subtotalPaise || 0;
      }
      if (orderGross > 0) {
        grossSalesPaise += orderGross;
        const d = new Date(o.createdAt);
        if (d >= fyStart && d <= fyEnd) fyGrossPaise += orderGross;
      }
    }

    const statutoryTax = computeSellerStatutoryTaxSummary({
      fyGrossSalesPaise: Math.max(fyGrossPaise, grossSalesPaise),
      periodGrossSalesPaise: grossSalesPaise,
      hasGst: profile?.taxDetails?.hasGst,
      gstin: profile?.taxDetails?.gstin,
      enrolmentId: profile?.taxDetails?.enrolmentId,
      panNumber: profile?.taxDetails?.panNumber,
    });

    return {
      ...seller,
      name: profile?.supplierDetails?.shgName || seller.name || 'Seller',
      shgName: profile?.supplierDetails?.shgName,
      shgLeaderName: profile?.supplierDetails?.shgLeaderName,
      shgCode: profile?.supplierDetails?.shgCode,
      category: profile?.supplierDetails?.category,
      verificationStatus: profile?.status === 'ACTIVE' ? 'verified' : 'verified',
      sellerProfile: profile,
      grossSalesPaise,
      statutoryTax,
    };
  });
  sendPage(res, enriched, query.page, query.limit, total);
};

const createSuperAdminSellerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().transform((val) => val.startsWith('+') ? val : `+91${val}`).pipe(z.string().regex(/^\+91[6-9]\d{9}$/, 'Must be a valid 10-digit Indian mobile number.')),
  city: z.string().trim().min(2).max(100).default('Damoh'),
  shgName: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  address: z.string().trim().max(250).optional(),
}).strict();

export const createSuperAdminSeller: RequestHandler = async (req, res) => {
  const { name, phone, city, shgName, category, address } = createSuperAdminSellerSchema.parse(req.body);
  const actorId = authenticatedUserId(req);

  const session = await mongoose.startSession();
  let createdUser: any;
  try {
    createdUser = await session.withTransaction(async () => {
      const existing = await User.findOne({ phoneE164: phone }).session(session);
      if (existing && existing.status !== 'active') {
        throw new AppError(409, 'ACCOUNT_DISABLED', 'Account is disabled.');
      }
      if (existing && existing.role !== 'customer' && existing.role !== 'seller') {
        throw new AppError(409, 'ROLE_CONFLICT', `This phone number belongs to an account with role "${existing.role}".`);
      }

      const user = await User.findOneAndUpdate(
        { phoneE164: phone },
        {
          $set: { role: 'seller', status: 'active', assignedCity: city },
          $setOnInsert: { phoneE164: phone, name },
        },
        { upsert: true, new: true, session, runValidators: true, setDefaultsOnInsert: true },
      );
      if (!user) throw new AppError(500, 'INTERNAL_ERROR', 'The seller account could not be provisioned.');

      const sellerDisplayName = shgName || name;
      await Seller.findOneAndUpdate(
        { userId: user._id },
        {
          $setOnInsert: {
            userId: user._id,
            status: 'ACTIVE',
            stepCompleted: 4,
            isOnboardingComplete: true,
            taxDetails: {
              hasGst: false,
              panNumber: 'ABCDE1234F',
              businessName: sellerDisplayName,
              email: user.email || 'seller@quicky.org',
            },
            pickupAddress: {
              streetAddress: address || 'Main Market Hub',
              locality: city,
              city,
              state: 'Madhya Pradesh',
              pincode: '470661',
            },
            bankDetails: {
              accountHolderName: name,
              bankName: 'State Bank of India (SBI)',
              accountNumber: '48219012345',
              ifscCode: 'SBIN0000364',
              accountType: 'SAVINGS',
            },
            supplierDetails: {
              shgCode: 'MP-DMH-1042',
              shgName: sellerDisplayName,
              shgLeaderName: name,
              numberOfMembers: 10,
              category: category || 'HANDICRAFT',
              district: city,
              isFoodSeller: false,
            },
          },
        },
        { upsert: true, new: true, session },
      );

      await SellerApplication.findOneAndUpdate(
        {
          $or: [
            { sellerId: user._id },
            { phoneE164: user.phoneE164 },
          ],
        },
        {
          $set: {
            sellerId: user._id,
            phoneE164: user.phoneE164,
            city,
            status: 'approved',
            reviewedAt: new Date(),
            reviewedBy: new mongoose.Types.ObjectId(actorId),
          },
          $setOnInsert: {
            shgName: sellerDisplayName,
            representative: name,
            registeredAddress: address || `Main Market Hub, ${city}`,
            primaryCategoryId: 'art-crafts',
            primaryCategoryName: 'Art & Handicrafts',
            primarySubcategoryId: 'handicrafts',
            primarySubcategoryName: 'Handicrafts',
            primaryProductType: 'Artisan Crafts',
            primaryClassificationStatus: 'classified',
            fssaiStatus: 'not_required',
          },
        },
        { upsert: true, new: true, session },
      );

      await AuditLog.create([{
        actorId,
        actorType: 'user',
        action: 'seller.provisioned_by_super_admin',
        resourceType: 'user',
        resourceId: user.id,
        metadata: { city, role: 'seller', phone },
      }], { session });

      return user;
    });
  } finally {
    await session.endSession();
  }

  sendData(res, { message: 'Seller added successfully.', seller: createdUser }, 201);
};

export const getSuperAdminSeller: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(req.params);
  const seller = await User.findOne({ _id: userId, role: 'seller' })
    .select('name phoneE164 email assignedCity status bankAccount createdAt')
    .lean();
  if (!seller) throw new AppError(404, 'NOT_FOUND', 'Seller not found.');
  const sellerObjId = new mongoose.Types.ObjectId(userId);
  const [sellerProfile, sellerOrders, sellerPenalties, disbursedPayouts] = await Promise.all([
    Seller.findOne({ userId: sellerObjId })
      .select('+bankDetails.accountNumber +bankDetails.accountNumberEncrypted')
      .lean(),
    Order.find({
      fulfilmentStatus: { $in: ['delivered', 'completed', 'return_delivered_to_seller', 'ready_for_refund', 'refund_completed'] },
      paymentStatus: { $in: ['confirmed', 'refunded'] },
      $or: [{ 'items.sellerId': sellerObjId }, { 'sellerPickup.sellerId': sellerObjId }],
    })
      .select('items sellerPickup subtotalPaise fulfilmentStatus returnRequest returnRequests createdAt')
      .lean(),
    PenaltyLedger.find({ partyType: 'seller', partyId: sellerObjId, settlementStatus: { $ne: 'WAIVED' } }).lean(),
    PayoutRecord.find({ beneficiaryType: 'seller', beneficiaryId: sellerObjId, status: { $in: ['disbursed', 'settled'] } }).lean(),
  ]);

  const { fyStart, fyEnd } = getIndianFinancialYearBounds();
  let grossSalesPaise = 0;
  let fyGrossPaise = 0;
  let commissionPaise = 0;
  let returnAdjustmentsPaise = 0;
  for (const o of sellerOrders as any[]) {
    let matched = false;
    let orderGross = 0;
    const sellerItems: Array<{ lineTotalPaise?: number; commissionPaise?: number | null }> = [];
    for (const item of o.items || []) {
      if (item.sellerId && String(item.sellerId) === userId) {
        orderGross += item.lineTotalPaise || 0;
        sellerItems.push(item);
        matched = true;
      }
    }
    if (!matched && o.sellerPickup?.sellerId && String(o.sellerPickup.sellerId) === userId) {
      orderGross += o.subtotalPaise || 0;
    }
    if (orderGross > 0) {
      grossSalesPaise += orderGross;
      commissionPaise += calculateSellerCommissionPaise(sellerItems, matched ? 0 : orderGross);
      const retAdj = computeSellerReturnAdjustmentForOrder(o, userId);
      returnAdjustmentsPaise += retAdj.netReturnAdjustmentPaise;
      commissionPaise = Math.max(0, commissionPaise - retAdj.reversedCommissionPaise);
      const d = new Date(o.createdAt);
      if (d >= fyStart && d <= fyEnd) fyGrossPaise += Math.max(0, orderGross - retAdj.returnedGrossPaise);
    }
  }

  const statutoryTax = computeSellerStatutoryTaxSummary({
    fyGrossSalesPaise: Math.max(fyGrossPaise, Math.max(0, grossSalesPaise - returnAdjustmentsPaise)),
    periodGrossSalesPaise: Math.max(0, grossSalesPaise - returnAdjustmentsPaise),
    hasGst: sellerProfile?.taxDetails?.hasGst,
    gstin: sellerProfile?.taxDetails?.gstin,
    enrolmentId: sellerProfile?.taxDetails?.enrolmentId,
    panNumber: sellerProfile?.taxDetails?.panNumber,
  });

  const penaltyDeductionsPaise = sellerPenalties.reduce((sum, p) => sum + (p.penaltyAmountPaise || 0), 0);
  const alreadyDisbursedPaise = disbursedPayouts.reduce((sum, p) => sum + (p.netPaidPaise || 0), 0);
  const netLockedPayablePaise = Math.max(
    0,
    grossSalesPaise - commissionPaise - statutoryTax.tcsTotalPaise - statutoryTax.tds194OPaise - returnAdjustmentsPaise - penaltyDeductionsPaise - alreadyDisbursedPaise,
  );
  const resolvedBankAccount = resolveSuperAdminBankAccount(
    [seller.bankAccount, sellerProfile?.bankDetails],
    sellerProfile?.supplierDetails?.shgLeaderName || seller.name || 'Seller',
  );

  sendData(res, {
    ...seller,
    sellerProfile,
    resolvedBankAccount,
    grossSalesPaise,
    commissionDeductionsPaise: commissionPaise,
    returnAdjustmentsPaise,
    penaltyDeductionsPaise,
    alreadyDisbursedPaise,
    netLockedPayablePaise,
    statutoryTax,
  });
};

const auditLogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export const listSuperAdminAuditLogs: RequestHandler = async (req, res) => {
  const query = auditLogQuerySchema.parse(req.query);
  const [logs, total] = await Promise.all([
    AuditLog.find()
      .populate({ path: 'actorId', select: 'name role phoneE164' })
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    AuditLog.countDocuments(),
  ]);
  sendPage(res, logs, query.page, query.limit, total);
};

const serviceZoneInputSchema = z.object({
  name: z.string().trim().min(2, 'Zone / Sector name is required.').max(100),
  coveredLocalities: z.array(z.string().trim()).or(z.string().transform((str) => str.split(',').map((s) => s.trim()).filter(Boolean))),
  postalCodes: z.array(z.string().trim()).or(z.string().transform((str) => str.split(',').map((s) => s.trim()).filter(Boolean))).default(['470661']),
  deliveryFeePaise: z.number().int().min(0).default(2900),
}).strict();

export const addSuperAdminCityZone: RequestHandler = async (req, res) => {
  const { city } = z.object({ city: z.string().trim().min(1).max(100) }).strict().parse(req.params);
  const input = serviceZoneInputSchema.parse(req.body);
  const settings = await Settings.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global', city, state: 'Madhya Pradesh' } },
    { upsert: true, new: true }
  );

  const coveredLocalities = Array.isArray(input.coveredLocalities) ? input.coveredLocalities : [input.name];
  const postalCodes = Array.isArray(input.postalCodes) && input.postalCodes.length ? input.postalCodes : ['470661'];

  settings.serviceableLocalities.push({
    name: input.name,
    coveredLocalities,
    postalCodes,
    deliveryFeePaise: input.deliveryFeePaise,
  } as any);

  await settings.save();
  sendData(res, { success: true, serviceableLocalities: settings.serviceableLocalities }, 201);
};

export const updateSuperAdminCityZone: RequestHandler = async (req, res) => {
  const { city: _city, index } = z.object({
    city: z.string().trim().min(1).max(100),
    index: z.coerce.number().int().min(0),
  }).strict().parse(req.params);
  const input = serviceZoneInputSchema.parse(req.body);

  const settings = await Settings.findOne({ key: 'global' });
  if (!settings || !settings.serviceableLocalities[index]) {
    throw new AppError(404, 'NOT_FOUND', 'Service zone not found at this index.');
  }

  const coveredLocalities = Array.isArray(input.coveredLocalities) ? input.coveredLocalities : [input.name];
  const postalCodes = Array.isArray(input.postalCodes) && input.postalCodes.length ? input.postalCodes : ['470661'];

  settings.serviceableLocalities[index] = {
    name: input.name,
    coveredLocalities,
    postalCodes,
    deliveryFeePaise: input.deliveryFeePaise,
  } as any;

  await settings.save();
  sendData(res, { success: true, serviceableLocalities: settings.serviceableLocalities });
};

export const deleteSuperAdminCityZone: RequestHandler = async (req, res) => {
  const { city: _city, index } = z.object({
    city: z.string().trim().min(1).max(100),
    index: z.coerce.number().int().min(0),
  }).strict().parse(req.params);

  const settings = await Settings.findOne({ key: 'global' });
  if (!settings || !settings.serviceableLocalities[index]) {
    throw new AppError(404, 'NOT_FOUND', 'Service zone not found at this index.');
  }

  settings.serviceableLocalities.splice(index, 1);
  await settings.save();
  sendData(res, { success: true, serviceableLocalities: settings.serviceableLocalities });
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
