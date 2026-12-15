import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Order } from '../orders/order.model.js';
import { Product } from '../catalog/product.model.js';
import { User } from '../auth/user.model.js';
import { DeliveryPartner } from '../../models/DeliveryPartner.js';
import { DeliveryPartnerApplication } from '../cityAdmin/deliveryPartnerApplication.model.js';
import { Seller } from '../../models/Seller.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { PayoutRecord } from '../superAdmin/payoutRecord.model.js';
import { PenaltyLedger } from '../orders/penaltyLedger.model.js';
import { resolveSuperAdminBankAccount } from '../superAdmin/settlementPayout.controller.js';
import { PARTNER_PAYOUT_FULFILMENT_STATUSES } from '../orders/order.service.js';
import { computePartnerSettlement } from '../superAdmin/settlementCalculator.js';
import { computeReturnRefund } from '../orders/returnPolicy.js';

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export const adminDashboard: RequestHandler = async (_req, res) => {
  const [ordersNeedingAction, pendingPayments, recentOrders, lowStockProducts, lowStockVariants] = await Promise.all([
    Order.countDocuments({ fulfilmentStatus: { $in: ['placed', 'accepted', 'preparing'] } }),
    Order.countDocuments({ paymentStatus: 'pending_verification' }),
    Order.find().sort({ createdAt: -1 }).limit(10).select('orderReference customerName totalPaise paymentStatus fulfilmentStatus createdAt').lean(),
    Product.countDocuments({ isArchived: false, variants: { $size: 0 }, $expr: { $lte: ['$stock', '$lowStockThreshold'] } }),
    Product.aggregate([
      { $match: { isArchived: false } },
      { $unwind: '$variants' },
      { $match: { $expr: { $lte: ['$variants.stock', '$lowStockThreshold'] } } },
      { $count: 'total' },
    ]),
  ]);
  sendData(res, {
    ordersNeedingAction,
    pendingPayments,
    lowStockItems: lowStockProducts + (lowStockVariants[0]?.total ?? 0),
    recentOrders,
  });
};

export const listCustomers: RequestHandler = async (req, res) => {
  const { page, limit } = pageSchema.parse(req.query);
  const filter = { role: 'customer' as const };
  const [customers, total] = await Promise.all([
    User.find(filter).select('phoneE164 name status createdAt').sort({ createdAt: -1 })
      .skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  sendPage(res, customers, page, limit, total);
};

export const listCustomerOrders: RequestHandler = async (req, res) => {
  const { customerId } = z.object({ customerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { page, limit } = pageSchema.parse(req.query);
  const [orders, total] = await Promise.all([
    Order.find({ customerId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Order.countDocuments({ customerId }),
  ]);
  sendPage(res, orders, page, limit, total);
};

export const getCustomer: RequestHandler = async (req, res) => {
  const { customerId } = z.object({ customerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const customer = await User.findOne({ _id: customerId, role: 'customer' })
    .select('phoneE164 name email status bankAccount createdAt').lean();
  if (!customer) throw new AppError(404, 'NOT_FOUND', 'Customer not found.');
  const [orderCount, refundOrders] = await Promise.all([
    Order.countDocuments({ customerId }),
    Order.find({
      customerId,
      fulfilmentStatus: { $in: ['ready_for_refund', 'return_delivered_to_seller', 'refund_completed'] },
    }).select('orderReference subtotalPaise deliveryDistanceKm fulfilmentStatus returnRequest').lean(),
  ]);
  let pendingRefundPaise = 0;
  let completedRefundPaise = 0;
  let pendingRefundCount = 0;
  for (const o of refundOrders) {
    const isCustomerFault =
      o.returnRequest?.arbitration?.faultAttribution === 'customer_fault' ||
      o.returnRequest?.reasonCode === 'changed_mind' ||
      o.returnRequest?.reasonCode === 'size_fit' ||
      o.returnRequest?.arbitration?.faultAttribution === 'no_fault';
    const eligible = o.returnRequest?.eligibleAmountPaise ?? o.subtotalPaise ?? 0;
    const calc = computeReturnRefund(eligible, o.deliveryDistanceKm ?? 0, isCustomerFault ? 'customer' : 'seller');
    const amt = o.returnRequest?.refund?.refundAmountPaise ?? calc.refundPaise;
    if (o.fulfilmentStatus === 'refund_completed') {
      completedRefundPaise += amt;
    } else {
      pendingRefundPaise += amt;
      pendingRefundCount += 1;
    }
  }
  const resolvedBankAccount = resolveSuperAdminBankAccount([customer.bankAccount], customer.name || 'Customer');
  sendData(res, {
    ...customer,
    orderCount,
    resolvedBankAccount,
    refundSummary: { pendingRefundCount, pendingRefundPaise, completedRefundPaise },
  });
};

export const updateCustomerRole: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { role } = z.object({ role: z.enum(['customer', 'staff', 'seller', 'delivery_partner']) }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);
  if (userId === actorId) throw new AppError(400, 'INVALID_REQUEST', 'You cannot change your own role.');
  const session = await mongoose.startSession();
  let user;
  try {
    user = await session.withTransaction(async () => {
      const existing = await User.findById(userId).session(session);
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Customer not found.');

      const assignedCity = existing.assignedCity || 'Damoh';
      const updateData: Record<string, unknown> = { role };
      if (role === 'seller' && !existing.assignedCity) {
        updateData.assignedCity = assignedCity;
      }

      const updated = await User.findOneAndUpdate(
        { _id: userId, role: { $in: ['customer', 'staff', 'seller', 'delivery_partner'] } },
        { $set: updateData },
        { new: true, session },
      ).select('phoneE164 name role status assignedCity email');
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'Customer not found.');

      if (role === 'seller') {
        const sellerName = updated.name || 'Artisan Seller';
        await Seller.findOneAndUpdate(
          { userId: updated._id },
          {
            $setOnInsert: {
              userId: updated._id,
              status: 'ACTIVE',
              stepCompleted: 4,
              isOnboardingComplete: true,
              taxDetails: {
                hasGst: false,
                panNumber: 'ABCDE1234F',
                businessName: sellerName,
                email: updated.email || 'seller@quicky.org',
              },
              pickupAddress: {
                streetAddress: 'Main Market Hub',
                locality: assignedCity,
                city: assignedCity,
                state: 'Madhya Pradesh',
                pincode: '470661',
              },
              bankDetails: {
                accountHolderName: sellerName,
                bankName: 'State Bank of India (SBI)',
                accountNumber: '48219012345',
                ifscCode: 'SBIN0000364',
                accountType: 'SAVINGS',
              },
              supplierDetails: {
                shgCode: 'MP-DMH-1042',
                shgName: sellerName,
                shgLeaderName: sellerName,
                numberOfMembers: 10,
                category: 'HANDICRAFT',
                district: assignedCity,
                isFoodSeller: false,
              },
            },
          },
          { upsert: true, new: true, session },
        );

        await SellerApplication.findOneAndUpdate(
          {
            $or: [
              { sellerId: updated._id },
              { phoneE164: updated.phoneE164 },
            ],
          },
          {
            $set: {
              sellerId: updated._id,
              phoneE164: updated.phoneE164,
              city: assignedCity,
              status: 'approved',
              reviewedAt: new Date(),
            },
            $setOnInsert: {
              shgName: sellerName,
              representative: sellerName,
              registeredAddress: `Main Market Hub, ${assignedCity}`,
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
      }

      await AuditLog.create([{
        actorId,
        action: 'user.role_updated',
        resourceType: 'user',
        resourceId: String(updated.id),
        metadata: { role, assignedCity },
      }], { session });
      return updated;
    });
  } finally {
    await session.endSession();
  }
  if (!user) throw new AppError(500, 'INTERNAL_ERROR', 'The user role could not be updated.');
  sendData(res, user);
};

export const updateCustomerStatus: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);
  if (userId === actorId) throw new AppError(400, 'INVALID_REQUEST', 'You cannot disable your own account.');
  const update = status === 'disabled'
    ? { $set: { status }, $unset: { refreshTokenHash: 1 } }
    : { $set: { status } };
  const session = await mongoose.startSession();
  let user;
  try {
    user = await session.withTransaction(async () => {
      const updated = await User.findByIdAndUpdate(userId, update, { new: true, session })
        .select('phoneE164 name role status');
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'User not found.');
      await AuditLog.create([{
        actorId,
        action: 'user.status_updated',
        resourceType: 'user',
        resourceId: String(updated.id),
        metadata: { status },
      }], { session });
      return updated;
    });
  } finally {
    await session.endSession();
  }
  if (!user) throw new AppError(500, 'INTERNAL_ERROR', 'The user status could not be updated.');
  sendData(res, user);
};

export const listDeliveryPartners: RequestHandler = async (req, res) => {
  const { page, limit } = pageSchema.parse(req.query);
  const [partners, total] = await Promise.all([
    User.find({ role: 'delivery_partner' })
      .select('phoneE164 name email role status assignedCity serviceableLocalities isOnline availabilityStatus createdAt')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments({ role: 'delivery_partner' }),
  ]);
  const partnerIds = partners.map((p) => p._id);
  const [workloads, deliveryPartners] = await Promise.all([
    Order.aggregate([
      { $match: { fulfilmentMethod: 'delivery', fulfilmentStatus: { $nin: ['delivered', 'completed', 'cancelled'] } } },
      { $group: { _id: '$deliveryPartner.userId', assignedCount: { $sum: 1 } } },
    ]),
    DeliveryPartner.find({ userId: { $in: partnerIds } }).lean(),
  ]);
  const workloadByPartner = new Map(workloads.map((workload) => [String(workload._id), workload.assignedCount]));
  const dpByUserId = new Map(deliveryPartners.map((dp) => [String(dp.userId), dp]));
  const workload = partners.map((partner, index) => {
    const dp = dpByUserId.get(String(partner._id));
    return {
      ...partner,
      partnerId: dp?.partnerId || `DMH-DP-${1000 + index}`,
      operatingCity: dp?.operatingCity || partner.assignedCity || 'Damoh',
      vehicleType: dp?.vehicleDetails?.vehicleType || 'CYCLE',
      assignedCount: workloadByPartner.get(String(partner._id)) ?? 0,
      partnerProfile: dp || null,
    };
  });
  sendPage(res, workload, page, limit, total);
};

export const getDeliveryPartner: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { page, limit } = pageSchema.parse(req.query);
  const [partner, partnerProfile] = await Promise.all([
    User.findOne({ _id: userId, role: 'delivery_partner' })
      .select('phoneE164 name email role status assignedCity serviceableLocalities isOnline availabilityStatus bankAccount createdAt')
      .lean(),
    DeliveryPartner.findOne({ userId }).lean(),
  ]);
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found.');
  const filter = {
    $or: [
      { 'deliveryPartner.userId': partner._id },
      { 'returnRequest.reverseDeliveryPartner.userId': partner._id },
      { 'returnRequests.reverseDeliveryPartner.userId': partner._id },
    ],
  };
  const [orders, total, partnerApp, completedOrders, disbursedPayouts, partnerPenalties] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Order.countDocuments(filter),
    DeliveryPartnerApplication.findOne({ phoneE164: partner.phoneE164 })
      .select('+bankDetails.accountNumberEncrypted')
      .lean(),
    Order.find({
      ...filter,
      fulfilmentStatus: { $in: PARTNER_PAYOUT_FULFILMENT_STATUSES },
    })
      .select('deliveryFeePaise deliveryDistanceKm deliveryPartnerPayoutPaise deliveryPricingSnapshot fulfilmentStatus deliveryPartner returnRequest returnRequests')
      .lean(),
    PayoutRecord.find({
      beneficiaryId: partner._id,
      beneficiaryType: 'delivery_partner',
      status: { $in: ['disbursed', 'settled'] },
    }).lean(),
    PenaltyLedger.find({
      partyType: 'delivery_partner',
      partyId: partner._id,
    }).lean(),
  ]);
  const partnerCalc = computePartnerSettlement({
    partnerId: String(partner._id),
    orders: completedOrders as any[],
    penalties: partnerPenalties,
    disbursedPayouts,
  });
  const resolvedBankAccount = resolveSuperAdminBankAccount(
    [partner.bankAccount, partnerProfile?.bankDetails, partnerApp?.bankDetails],
    partner.name || 'Delivery Partner',
  );
  sendData(res, {
    partner: {
      ...partner,
      partnerId: partnerProfile?.partnerId,
      operatingCity: partnerProfile?.operatingCity || partner.assignedCity || 'Damoh',
      vehicleDetails: partnerProfile?.vehicleDetails,
      kycDetails: partnerProfile?.kycDetails,
      bankDetails: partnerProfile?.bankDetails,
      resolvedBankAccount,
      earningsSummary: {
        tripsCompleted: partnerCalc.tripsCompleted,
        grossEarningsPaise: partnerCalc.grossEarningsPaise,
        penaltyDeductionsPaise: partnerCalc.penaltyDeductionsPaise,
        alreadyDisbursedPaise: partnerCalc.alreadyDisbursedPaise,
        netLockedPayablePaise: partnerCalc.netLockedPayablePaise,
      },
      partnerProfile,
    },
    orders: { data: orders, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } },
  });
};

export const updateDeliveryPartnerStatus: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).strict().parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let partner;
  try {
    partner = await session.withTransaction(async () => {
      const updated = await User.findOneAndUpdate(
        { _id: userId, role: 'delivery_partner' },
        { $set: { status } },
        { new: true, session },
      ).select('phoneE164 name role status');
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found.');
      await AuditLog.create([{
        actorId,
        action: 'delivery_partner.status_updated',
        resourceType: 'user',
        resourceId: String(updated.id),
        metadata: { status },
      }], { session });
      return updated;
    });
  } finally {
    await session.endSession();
  }
  sendData(res, partner);
};
