import type { RequestHandler } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { User } from '../auth/user.model.js';
import { Order } from '../orders/order.model.js';
import { PARTNER_PAYOUT_FULFILMENT_STATUSES } from '../orders/order.service.js';
import { PenaltyLedger } from '../orders/penaltyLedger.model.js';
import { PayoutRecord } from './payoutRecord.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { Seller } from '../../models/Seller.js';
import { DeliveryPartner } from '../../models/DeliveryPartner.js';
import { DeliveryPartnerApplication } from '../cityAdmin/deliveryPartnerApplication.model.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { decryptBankAccountNumber } from '../../utils/bankCrypto.js';
import {
  POST_DELIVERY_FULFILMENT_STATUSES,
  computePartnerSettlement,
  computeSellerReturnAdjustmentForOrder,
  computeSellerSettlement,
  type SettlementOrderLike,
} from './settlementCalculator.js';

export { computeSellerReturnAdjustmentForOrder };

function generatePayoutReference(): string {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = randomBytes(3).toString('hex').toUpperCase();
  return `PAY-${dateStr}-${rand}`;
}

export const CITY_ADMIN_DAILY_RATE_PAISE = 10_000; // PRD confirmed: ₹100 per eligible calendar day

export function getCityAdminIncentivePercent(ratingStars?: number | null): number {
  if (!ratingStars || ratingStars <= 2) return 0;
  if (ratingStars === 3) return 2;
  if (ratingStars === 4) return 4;
  return 5;
}

export function computeCityAdminRemuneration(params: {
  joiningDate?: Date | string | null | undefined;
  eligibleDays?: number | null | undefined;
  ratingStars?: number | null | undefined;
  ratingLocked?: boolean | null | undefined;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const joiningDate = params.joiningDate ? new Date(params.joiningDate) : now;
  const joinDay = Math.min(joiningDate.getUTCDate(), 28);

  let cycleStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), joinDay));
  if (cycleStart > now) {
    cycleStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, joinDay));
  }
  const cycleEnd = new Date(Date.UTC(cycleStart.getUTCFullYear(), cycleStart.getUTCMonth() + 1, cycleStart.getUTCDate()));
  const elapsedDays = Math.max(1, Math.min(31, Math.floor((now.getTime() - cycleStart.getTime()) / (24 * 60 * 60 * 1000)) + 1));

  const eligibleDays =
    typeof params.eligibleDays === 'number' && Number.isFinite(params.eligibleDays)
      ? Math.max(0, Math.min(31, Math.round(params.eligibleDays)))
      : elapsedDays;

  const ratingStars =
    typeof params.ratingStars === 'number' && params.ratingStars >= 1 && params.ratingStars <= 5
      ? Math.round(params.ratingStars)
      : null;
  const incentivePercent = getCityAdminIncentivePercent(ratingStars);
  const baseRemunerationPaise = eligibleDays * CITY_ADMIN_DAILY_RATE_PAISE;
  const incentivePaise = Math.round((baseRemunerationPaise * incentivePercent) / 100);
  const totalRemunerationPaise = baseRemunerationPaise + incentivePaise;

  return {
    joiningDate,
    cycleStart,
    cycleEnd,
    dailyRatePaise: CITY_ADMIN_DAILY_RATE_PAISE,
    eligibleDays,
    baseRemunerationPaise,
    ratingStars,
    ratingLocked: Boolean(params.ratingLocked),
    incentivePercent,
    incentivePaise,
    totalRemunerationPaise,
  };
}

export interface SuperAdminBankAccountDetails {
  accountHolderName: string;
  accountNumber: string | null;
  accountNumberMasked: string;
  ifscCode: string;
  bankName: string;
  upiId?: string;
  isPending: boolean;
}

interface RawBankSource {
  accountHolderName?: string | null | undefined;
  accountNumber?: string | null | undefined;
  accountNumberEncrypted?: string | null | undefined;
  accountNumberMasked?: string | null | undefined;
  ifscCode?: string | null | undefined;
  bankName?: string | null | undefined;
  upiId?: string | null | undefined;
  upiVpa?: string | null | undefined;
}

function cleanRawAccountNumber(val?: string | null): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed || /[*•xX]/.test(trimmed)) return null;
  return trimmed;
}

function maskAccountNumber(raw: string): string {
  return raw.length > 4 ? `${'*'.repeat(Math.max(4, raw.length - 4))}${raw.slice(-4)}` : raw;
}

/**
 * Resolves full payable bank/UPI details for Super Admin execution across User, Seller, DeliveryPartner,
 * and application records without ever substituting placeholder account numbers.
 */
export function resolveSuperAdminBankAccount(
  sources: Array<RawBankSource | null | undefined>,
  fallbackHolderName: string,
): SuperAdminBankAccountDetails {
  let accountHolderName = '';
  let accountNumber: string | null = null;
  let fallbackMasked = '';
  let ifscCode = '';
  let bankName = '';
  let upiId = '';

  for (const src of sources) {
    if (!src) continue;
    if (!accountHolderName && src.accountHolderName?.trim()) accountHolderName = src.accountHolderName.trim();
    if (!accountNumber) {
      const decrypted = src.accountNumberEncrypted ? decryptBankAccountNumber(src.accountNumberEncrypted) : null;
      accountNumber = cleanRawAccountNumber(src.accountNumber) ?? cleanRawAccountNumber(decrypted);
    }
    if (!fallbackMasked && src.accountNumberMasked?.trim()) fallbackMasked = src.accountNumberMasked.trim();
    if (!ifscCode && src.ifscCode?.trim()) ifscCode = src.ifscCode.trim().toUpperCase();
    if (!bankName && src.bankName?.trim()) bankName = src.bankName.trim();
    if (!upiId) {
      const candidateUpi = src.upiId?.trim() || src.upiVpa?.trim();
      if (candidateUpi) upiId = candidateUpi;
    }
  }

  const hasBank = Boolean(accountNumber && ifscCode);
  const hasMaskedBank = Boolean(fallbackMasked && ifscCode);
  const hasUpi = Boolean(upiId);
  const isPending = !hasBank && !hasUpi && !hasMaskedBank;

  return {
    accountHolderName: accountHolderName || fallbackHolderName,
    accountNumber,
    accountNumberMasked: accountNumber
      ? maskAccountNumber(accountNumber)
      : fallbackMasked || (hasUpi ? 'UPI_ONLY' : 'PENDING_REGISTRATION'),
    ifscCode: ifscCode || (hasUpi ? 'UPI_ONLY' : 'PENDING'),
    bankName: bankName || (hasUpi ? 'UPI Linked' : 'Bank Details Pending'),
    ...(upiId ? { upiId } : {}),
    isPending,
  };
}

const COMPLETED_FULFILMENT_STATUSES = POST_DELIVERY_FULFILMENT_STATUSES;

type CompletedOrderLean = SettlementOrderLike & {
  _id: mongoose.Types.ObjectId;
  orderReference: string;
  createdAt: Date;
};

export const getSuperAdminCityAdminSettlements: RequestHandler = async (_req, res) => {
  const cityAdmins = await User.find({ role: 'city_admin' })
    .select('_id name phoneE164 email assignedCity bankAccount remuneration status createdAt')
    .lean();

  const allCompletedOrders = await Order.find({
    fulfilmentStatus: { $in: COMPLETED_FULFILMENT_STATUSES },
    paymentStatus: 'confirmed',
  })
    .sort({ createdAt: -1 })
    .lean<CompletedOrderLean[]>();

  const allDisbursedPayouts = await PayoutRecord.find({
    beneficiaryType: 'city_admin',
    status: { $in: ['disbursed', 'settled'] },
  }).lean();

  const results = cityAdmins.map((admin) => {
    const city = admin.assignedCity || 'Damoh';
    const cityRegex = new RegExp(`^${city.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

    const adminOrders = allCompletedOrders.filter((o) =>
      o.address?.city && cityRegex.test(o.address.city.trim()),
    );

    const grossSalesPaise = adminOrders.reduce((sum, o) => sum + (o.subtotalPaise || 0), 0);
    const rem = computeCityAdminRemuneration({
      joiningDate: admin.createdAt,
      eligibleDays: admin.remuneration?.eligibleDays,
      ratingStars: admin.remuneration?.ratingStars,
      ratingLocked: admin.remuneration?.ratingLocked,
    });

    const penaltyDeductionsPaise = 0;

    const disbursedPayouts = allDisbursedPayouts.filter(
      (p) => String(p.beneficiaryId) === String(admin._id),
    );
    const alreadyDisbursedPaise = disbursedPayouts.reduce((sum, p) => sum + (p.netPaidPaise || 0), 0);
    const netLockedPayablePaise = Math.max(0, rem.totalRemunerationPaise - penaltyDeductionsPaise - alreadyDisbursedPaise);

    const bankAccount = resolveSuperAdminBankAccount(
      [admin.bankAccount],
      admin.name || 'City Admin',
    );

    return {
      cityAdminId: String(admin._id),
      cityAdminName: admin.name || 'City Administrator',
      phoneE164: admin.phoneE164,
      email: admin.email || null,
      city,
      ordersHandledCount: adminOrders.length,
      grossCitySalesPaise: grossSalesPaise,
      // PRD Remuneration Breakdown (₹100/eligible day + 1–5★ incentive on base)
      dailyRatePaise: rem.dailyRatePaise,
      eligibleDays: rem.eligibleDays,
      baseRemunerationPaise: rem.baseRemunerationPaise,
      ratingStars: rem.ratingStars,
      ratingLocked: rem.ratingLocked,
      incentivePercent: rem.incentivePercent,
      incentivePaise: rem.incentivePaise,
      totalRemunerationPaise: rem.totalRemunerationPaise,
      cycleStart: rem.cycleStart,
      cycleEnd: rem.cycleEnd,
      commissionPaise: rem.totalRemunerationPaise,
      penaltyDeductionsPaise,
      alreadyDisbursedPaise,
      netLockedPayablePaise, // non-editable
      bankAccount,
      recentDisbursements: disbursedPayouts.slice(0, 3).map((p) => ({
        payoutReference: p.payoutReference,
        netPaidPaise: p.netPaidPaise,
        utrReference: p.utrReference,
        disbursedAt: p.disbursedAt,
      })),
      recentOrders: adminOrders.slice(0, 5).map((o) => ({
        orderReference: o.orderReference,
        subtotalPaise: o.subtotalPaise || 0,
        cityAdminCommissionPaise: 0,
        createdAt: o.createdAt,
      })),
    };
  });

  sendData(res, results);
};

const updateCityAdminRemunerationSchema = z.object({
  eligibleDays: z.number().int().min(0).max(31).optional(),
  ratingStars: z.number().int().min(1).max(5).optional(),
  lockRating: z.boolean().optional(),
}).strict();

export const updateSuperAdminCityAdminRemuneration: RequestHandler = async (req, res) => {
  const { userId } = z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(req.params);
  const input = updateCityAdminRemunerationSchema.parse(req.body ?? {});
  const actorId = authenticatedUserId(req);

  const admin = await User.findOne({ _id: userId, role: 'city_admin' });
  if (!admin) throw new AppError(404, 'NOT_FOUND', 'City Admin not found.');

  if (admin.remuneration?.ratingLocked && input.ratingStars !== undefined && input.ratingStars !== admin.remuneration.ratingStars) {
    throw new AppError(
      409,
      'RATING_LOCKED',
      'This City Admin performance rating is finalized and locked. Per Quicky policy, a locked rating cannot be overridden.',
    );
  }

  const nextEligibleDays = input.eligibleDays ?? admin.remuneration?.eligibleDays;
  const nextRatingStars = input.ratingStars ?? admin.remuneration?.ratingStars;
  const nextFinalizedBy =
    input.lockRating && !admin.remuneration?.ratingLocked
      ? new mongoose.Types.ObjectId(actorId)
      : admin.remuneration?.ratingFinalizedBy;
  const nextFinalizedAt =
    input.lockRating && !admin.remuneration?.ratingLocked
      ? new Date()
      : admin.remuneration?.ratingFinalizedAt;
  const nextCycleStart = admin.remuneration?.cycleStart;

  const nextRemuneration = {
    ...(nextEligibleDays !== undefined ? { eligibleDays: nextEligibleDays } : {}),
    ...(nextRatingStars !== undefined ? { ratingStars: nextRatingStars } : {}),
    ratingLocked: Boolean(admin.remuneration?.ratingLocked || input.lockRating),
    ...(nextFinalizedBy !== undefined ? { ratingFinalizedBy: nextFinalizedBy } : {}),
    ...(nextFinalizedAt !== undefined ? { ratingFinalizedAt: nextFinalizedAt } : {}),
    ...(nextCycleStart !== undefined ? { cycleStart: nextCycleStart } : {}),
  };

  admin.remuneration = nextRemuneration;
  await admin.save();

  const computed = computeCityAdminRemuneration({
    joiningDate: admin.createdAt,
    eligibleDays: nextRemuneration.eligibleDays,
    ratingStars: nextRemuneration.ratingStars,
    ratingLocked: nextRemuneration.ratingLocked,
  });

  await AuditLog.create({
    actorId,
    action: 'super_admin.city_admin_remuneration_updated',
    resourceType: 'user',
    resourceId: String(admin._id),
    metadata: {
      city: admin.assignedCity,
      eligibleDays: computed.eligibleDays,
      ratingStars: computed.ratingStars,
      ratingLocked: computed.ratingLocked,
      totalRemunerationPaise: computed.totalRemunerationPaise,
    },
  });

  sendData(res, {
    cityAdminId: String(admin._id),
    ...computed,
  });
};

export const getSuperAdminSellerSettlements: RequestHandler = async (_req, res) => {
  const sellers = await User.find({ role: 'seller' })
    .select('_id name phoneE164 email assignedCity bankAccount')
    .lean();

  const [sellerApps, sellerProfiles] = await Promise.all([
    SellerApplication.find({
      $or: [
        { sellerId: { $in: sellers.map((s) => s._id) } },
        { phoneE164: { $in: sellers.map((s) => s.phoneE164) } },
      ],
    }).lean(),
    Seller.find({ userId: { $in: sellers.map((s) => s._id) } })
      .select('+bankDetails.accountNumber +bankDetails.accountNumberEncrypted')
      .lean(),
  ]);

  const sellerProfileByUserId = new Map(sellerProfiles.map((sp) => [String(sp.userId), sp]));

  const [allCompletedOrders, allDisbursedPayouts, penalties] = await Promise.all([
    Order.find({
      fulfilmentStatus: { $in: COMPLETED_FULFILMENT_STATUSES },
      paymentStatus: { $in: ['confirmed', 'refunded'] },
    })
      .sort({ createdAt: -1 })
      .lean<CompletedOrderLean[]>(),
    PayoutRecord.find({
      beneficiaryType: 'seller',
      status: { $in: ['disbursed', 'settled'] },
    })
      .sort({ disbursedAt: -1, createdAt: -1 })
      .lean(),
    PenaltyLedger.find({ partyType: 'seller' }).lean(),
  ]);

  const results = sellers.map((seller) => {
    const sId = String(seller._id);
    const app = sellerApps.find((a) => String(a.sellerId) === sId || a.phoneE164 === seller.phoneE164);
    const profile = sellerProfileByUserId.get(sId);

    const calc = computeSellerSettlement({
      sellerId: sId,
      sellerPhoneE164: seller.phoneE164,
      orders: allCompletedOrders,
      penalties,
      disbursedPayouts: allDisbursedPayouts,
      taxDetails: profile?.taxDetails,
    });

    const disbursedPayouts = allDisbursedPayouts.filter((p) => String(p.beneficiaryId) === sId);

    const bankAccount = resolveSuperAdminBankAccount(
      [seller.bankAccount, profile?.bankDetails],
      app?.representative || seller.name || 'Seller',
    );

    return {
      sellerId: sId,
      sellerName: profile?.supplierDetails?.storeDisplayName || profile?.supplierDetails?.shgName || app?.shgName || seller.name || 'Quicky Seller',
      representative: profile?.supplierDetails?.shgLeaderName || app?.representative || seller.name || 'Seller Owner',
      shgCode: profile?.supplierDetails?.shgCode || '',
      fssaiNumber: profile?.supplierDetails?.fssaiNumber || app?.fssaiRegistrationNumber || null,
      phoneE164: seller.phoneE164,
      city: profile?.pickupAddress?.city || app?.city || seller.assignedCity || 'Damoh',
      unitsSold: calc.unitsSold,
      grossSalesPaise: calc.grossSalesPaise,
      returnedGrossPaise: calc.returnedGrossPaise,
      heldReturnGrossPaise: calc.heldReturnGrossPaise,
      netSalesPaise: calc.netSalesPaise,
      commissionDeductionsPaise: calc.commissionDeductionsPaise, // PRD category-wise commission on kept items only
      returnAdjustmentsPaise: calc.returnAdjustmentsPaise, // PRD §16 negative return adjustments
      negativeCarryForwardPaise: calc.negativeCarryForwardPaise,
      tcsDeductionPaise: calc.tcsDeductionPaise,
      tdsDeductionPaise: calc.tdsDeductionPaise,
      statutoryTax: calc.statutoryTax,
      grossArtisanSharePaise: calc.grossArtisanSharePaise,
      penaltyDeductionsPaise: calc.penaltyDeductionsPaise,
      alreadyDisbursedPaise: calc.alreadyDisbursedPaise,
      netLockedPayablePaise: calc.netLockedPayablePaise, // non-editable exact net payable
      bankAccount,
      recentDisbursements: disbursedPayouts.slice(0, 3).map((p) => ({
        payoutReference: p.payoutReference,
        netPaidPaise: p.netPaidPaise,
        utrReference: p.utrReference,
        disbursedAt: p.disbursedAt,
      })),
      recentOrders: calc.recentOrders.slice(0, 5),
    };
  });

  sendData(res, results);
};

export const getSuperAdminPartnerSettlements: RequestHandler = async (_req, res) => {
  const partners = await User.find({ role: 'delivery_partner' })
    .select('_id name phoneE164 email assignedCity bankAccount isOnline availabilityStatus')
    .lean();

  const [partnerApps, partnerProfiles, allCompletedDeliveries, allDisbursedPayouts, partnerPenalties] = await Promise.all([
    DeliveryPartnerApplication.find({
      phoneE164: { $in: partners.map((p) => p.phoneE164) },
    })
      .select('+bankDetails.accountNumberEncrypted')
      .lean(),
    DeliveryPartner.find({
      userId: { $in: partners.map((p) => p._id) },
    }).lean(),
    Order.find({
      fulfilmentStatus: { $in: PARTNER_PAYOUT_FULFILMENT_STATUSES },
      $or: [
        { 'deliveryPartner.userId': { $exists: true } },
        { 'returnRequest.reverseDeliveryPartner.userId': { $exists: true } },
        { 'returnRequests.reverseDeliveryPartner.userId': { $exists: true } },
      ],
    })
      .sort({ createdAt: -1 })
      .lean<CompletedOrderLean[]>(),
    PayoutRecord.find({
      beneficiaryType: 'delivery_partner',
      status: { $in: ['disbursed', 'settled'] },
    })
      .sort({ disbursedAt: -1, createdAt: -1 })
      .lean(),
    PenaltyLedger.find({ partyType: 'delivery_partner' }).lean(),
  ]);

  const dpByUserId = new Map(partnerProfiles.map((dp) => [String(dp.userId), dp]));

  const results = partners.map((partner) => {
    const pId = String(partner._id);
    const app = partnerApps.find((a) => a.phoneE164 === partner.phoneE164);
    const dp = dpByUserId.get(pId);

    const calc = computePartnerSettlement({
      partnerId: pId,
      orders: allCompletedDeliveries,
      penalties: partnerPenalties,
      disbursedPayouts: allDisbursedPayouts,
    });

    const disbursedPayouts = allDisbursedPayouts.filter((p) => String(p.beneficiaryId) === pId);

    const bankAccount = resolveSuperAdminBankAccount(
      [partner.bankAccount, dp?.bankDetails, app?.bankDetails],
      partner.name || app?.name || 'Delivery Partner',
    );

    return {
      partnerId: pId,
      partnerName: partner.name || app?.name || 'Delivery Partner',
      phoneE164: partner.phoneE164,
      city: partner.assignedCity || dp?.operatingCity || 'Damoh',
      tripsCompleted: calc.tripsCompleted,
      grossEarningsPaise: calc.grossEarningsPaise,
      penaltyDeductionsPaise: calc.penaltyDeductionsPaise,
      alreadyDisbursedPaise: calc.alreadyDisbursedPaise,
      netLockedPayablePaise: calc.netLockedPayablePaise, // non-editable exact net payable
      bankAccount,
      recentDisbursements: disbursedPayouts.slice(0, 3).map((p) => ({
        payoutReference: p.payoutReference,
        netPaidPaise: p.netPaidPaise,
        utrReference: p.utrReference,
        disbursedAt: p.disbursedAt,
      })),
      recentDeliveries: calc.partnerOrders.slice(0, 5).map(({ order, payoutPaise }) => ({
        orderReference: order.orderReference || '',
        deliveryFeePaise: payoutPaise,
        createdAt: order.createdAt,
      })),
    };
  });

  sendData(res, results);
};

function generateDirectPaidReference(): string {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = randomBytes(4).toString('hex').toUpperCase();
  return `PAID-${dateStr}-${rand}`;
}

const recordDisbursementSchema = z.object({
  beneficiaryType: z.enum(['city_admin', 'seller', 'delivery_partner']),
  beneficiaryId: z.string().regex(/^[a-f\d]{24}$/i),
  paymentMethod: z.enum(['upi_intent', 'bank_transfer', 'razorpay_manual']).default('bank_transfer'),
  utrReference: z
    .string()
    .trim()
    .max(64)
    .optional()
    .or(z.literal(''))
    .superRefine((val, ctx) => {
      if (!val) return;
      if (val.length < 6) {
        ctx.addIssue({ code: 'custom', message: 'Bank UTR or transaction reference must be at least 6 characters.' });
      } else if (val.includes('@')) {
        ctx.addIssue({ code: 'custom', message: 'Please enter the real bank UTR / transaction reference number, not a UPI ID address.' });
      } else if (!/^[A-Za-z0-9_-]{6,64}$/.test(val)) {
        ctx.addIssue({ code: 'custom', message: 'Invalid UTR format. Bank UTR must contain only letters, numbers, hyphens, or underscores.' });
      }
    }),
  markPaidDirect: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional(),
}).strict();

export const recordSuperAdminDisbursement: RequestHandler = async (req, res) => {
  const superAdminId = authenticatedUserId(req);
  const input = recordDisbursementSchema.parse(req.body);
  const effectiveUtrReference = input.utrReference?.trim() || generateDirectPaidReference();

  // Security Audit: Prevent duplicate UTR usage across all settlements
  const existingUtr = await PayoutRecord.findOne({ utrReference: effectiveUtrReference });
  if (existingUtr) {
    throw new AppError(
      409,
      'DUPLICATE_UTR',
      `This Bank UTR (${effectiveUtrReference}) was already settled on ${existingUtr.disbursedAt.toLocaleDateString('en-IN')}. Re-using previous bank transaction receipts is strictly forbidden for financial safety.`,
    );
  }

  const superAdmin = await User.findById(superAdminId).select('name').lean();
  const beneficiary = await User.findById(input.beneficiaryId)
    .select('name phoneE164 assignedCity bankAccount remuneration createdAt')
    .lean();
  if (!beneficiary) throw new AppError(404, 'BENEFICIARY_NOT_FOUND', 'The target beneficiary user was not found.');

  // Recalculate exact net payable using centralized settlement calculator to guarantee ZERO manipulation or divergence
  const pastPayouts = await PayoutRecord.find({
    beneficiaryId: beneficiary._id as mongoose.Types.ObjectId,
    beneficiaryType: input.beneficiaryType,
    status: { $in: ['disbursed', 'settled'] },
  }).lean();
  const alreadyDisbursedPaise = pastPayouts.reduce((sum, p) => sum + (p.netPaidPaise || 0), 0);

  let grossPaise = 0;
  let commissionPaise = 0;
  let penaltyDeductionsPaise = 0;
  let netPayablePaise = 0;
  let resolvedBank: SuperAdminBankAccountDetails = resolveSuperAdminBankAccount(
    [beneficiary.bankAccount],
    beneficiary.name || 'Beneficiary',
  );

  if (input.beneficiaryType === 'city_admin') {
    const rem = computeCityAdminRemuneration({
      joiningDate: beneficiary.createdAt,
      eligibleDays: beneficiary.remuneration?.eligibleDays,
      ratingStars: beneficiary.remuneration?.ratingStars,
      ratingLocked: beneficiary.remuneration?.ratingLocked,
    });
    grossPaise = rem.baseRemunerationPaise;
    commissionPaise = rem.totalRemunerationPaise;
    penaltyDeductionsPaise = 0;
    netPayablePaise = Math.max(0, rem.totalRemunerationPaise - alreadyDisbursedPaise);
  } else if (input.beneficiaryType === 'seller') {
    const [sellerOrders, sellerProfile, sellerPenalties] = await Promise.all([
      Order.find({
        fulfilmentStatus: { $in: COMPLETED_FULFILMENT_STATUSES },
        paymentStatus: { $in: ['confirmed', 'refunded'] },
        $or: [
          { 'items.sellerId': beneficiary._id },
          { 'sellerPickup.sellerId': beneficiary._id },
          ...(beneficiary.phoneE164 ? [{ 'sellerPickup.phoneE164': beneficiary.phoneE164 }] : []),
        ],
      }).lean<CompletedOrderLean[]>(),
      Seller.findOne({ userId: beneficiary._id })
        .select('+bankDetails.accountNumber +bankDetails.accountNumberEncrypted')
        .lean(),
      PenaltyLedger.find({
        partyType: 'seller',
        partyId: beneficiary._id as mongoose.Types.ObjectId,
      }).lean(),
    ]);

    resolvedBank = resolveSuperAdminBankAccount(
      [beneficiary.bankAccount, sellerProfile?.bankDetails],
      beneficiary.name || 'Seller',
    );

    const calc = computeSellerSettlement({
      sellerId: String(beneficiary._id),
      sellerPhoneE164: beneficiary.phoneE164,
      orders: sellerOrders,
      penalties: sellerPenalties,
      disbursedPayouts: pastPayouts,
      taxDetails: sellerProfile?.taxDetails,
    });
    grossPaise = calc.netSalesPaise;
    commissionPaise = calc.commissionDeductionsPaise;
    penaltyDeductionsPaise = calc.penaltyDeductionsPaise;
    netPayablePaise = calc.netLockedPayablePaise;
  } else {
    const [partnerOrders, partnerProfile, partnerApp, partnerPenalties] = await Promise.all([
      Order.find({
        fulfilmentStatus: { $in: PARTNER_PAYOUT_FULFILMENT_STATUSES },
        $or: [
          { 'deliveryPartner.userId': beneficiary._id },
          { 'returnRequest.reverseDeliveryPartner.userId': beneficiary._id },
          { 'returnRequests.reverseDeliveryPartner.userId': beneficiary._id },
        ],
      }).lean<CompletedOrderLean[]>(),
      DeliveryPartner.findOne({ userId: beneficiary._id }).lean(),
      DeliveryPartnerApplication.findOne({ phoneE164: beneficiary.phoneE164 })
        .select('+bankDetails.accountNumberEncrypted')
        .lean(),
      PenaltyLedger.find({
        partyType: 'delivery_partner',
        partyId: beneficiary._id as mongoose.Types.ObjectId,
      }).lean(),
    ]);

    resolvedBank = resolveSuperAdminBankAccount(
      [beneficiary.bankAccount, partnerProfile?.bankDetails, partnerApp?.bankDetails],
      beneficiary.name || 'Delivery Partner',
    );

    const calc = computePartnerSettlement({
      partnerId: String(beneficiary._id),
      orders: partnerOrders,
      penalties: partnerPenalties,
      disbursedPayouts: pastPayouts,
    });
    grossPaise = calc.grossEarningsPaise;
    penaltyDeductionsPaise = calc.penaltyDeductionsPaise;
    netPayablePaise = calc.netLockedPayablePaise;
  }

  if (resolvedBank.isPending && !input.markPaidDirect) {
    throw new AppError(409, 'BANK_DETAILS_PENDING', 'Beneficiary bank account or UPI ID is missing. Add verified bank details or use Mark Paid (Direct) to confirm settlement.');
  }

  if (netPayablePaise <= 0) {
    throw new AppError(400, 'NO_PENDING_BALANCE', 'This beneficiary has no remaining pending payable balance.');
  }

  const payoutReference = generatePayoutReference();

  const payout = await PayoutRecord.create({
    payoutReference,
    beneficiaryType: input.beneficiaryType,
    beneficiaryId: beneficiary._id as mongoose.Types.ObjectId,
    beneficiaryName: beneficiary.name || 'Beneficiary',
    beneficiaryPhone: beneficiary.phoneE164,
    city: beneficiary.assignedCity || 'Damoh',
    grossAmountPaise: grossPaise,
    commissionPaise,
    penaltyDeductionsPaise,
    netPaidPaise: netPayablePaise, // strictly enforced locked sum
    bankAccountSnapshot: {
      accountHolderName: resolvedBank.accountHolderName,
      accountNumberMasked: resolvedBank.isPending ? 'DIRECT_PAYOUT' : resolvedBank.accountNumberMasked,
      ifscCode: resolvedBank.isPending ? 'DIRECT' : resolvedBank.ifscCode,
      bankName: resolvedBank.isPending ? 'Direct / Manual Payout' : resolvedBank.bankName,
      ...(resolvedBank.upiId ? { upiId: resolvedBank.upiId } : {}),
    },
    paymentMethod: input.paymentMethod,
    utrReference: effectiveUtrReference,
    status: 'settled',
    disbursedBy: new mongoose.Types.ObjectId(superAdminId),
    disbursedByName: superAdmin?.name || 'Super Admin',
    disbursedAt: new Date(),
    ...(input.notes ? { notes: input.notes } : input.markPaidDirect ? { notes: 'Marked Paid directly by Super Admin' } : {}),
  });

  await AuditLog.create([{
    actorId: superAdminId,
    action: 'super_admin.payout_disbursed',
    resourceType: 'payout_record',
    resourceId: String(payout._id),
    metadata: {
      payoutReference,
      beneficiaryType: input.beneficiaryType,
      beneficiaryName: beneficiary.name,
      netPaidPaise: netPayablePaise,
      utrReference: effectiveUtrReference,
      markPaidDirect: input.markPaidDirect,
    },
  }]);

  sendData(res, payout.toObject(), 201);
};
