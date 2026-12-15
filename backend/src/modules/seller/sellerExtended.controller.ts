import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Seller } from '../../models/Seller.js';
import { User } from '../auth/user.model.js';
import { Product } from '../catalog/product.model.js';
import { Order } from '../orders/order.model.js';
import { PenaltyLedger } from '../orders/penaltyLedger.model.js';
import { CustomerNotification, type CustomerNotificationCategory } from '../notifications/customerNotification.model.js';
import { SupportTicket } from '../support/supportTicket.model.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { InventoryAdjustment } from '../inventory/inventoryAdjustment.model.js';
import { SellerApplication } from './sellerApplication.model.js';
import { AppError } from '../../utils/AppError.js';
import { encryptBankAccountNumber } from '../../utils/bankCrypto.js';
import { env } from '../../config/env.js';
import {
  INACTIVE_ITEM_STATUSES,
  recalculateOrderFromItems,
  resolveEffectiveItemStatus,
} from '../orders/orderItemProcessing.js';
import { evaluateParentOrderReadiness } from '../orders/orderReadiness.js';
import { autoAssignOrderById } from '../orders/autoDispatch.worker.js';

export const OFFICIAL_GST_ENROLMENT_URL = 'https://reg.gst.gov.in/registration/generateuid';
const MIN_PRODUCT_SUBTOTAL_PAISE = 3000; // ₹30 minimum selling subtotal
const HANDOVER_PIN_WINDOW_MS = 5 * 60 * 1000; // 5-minute rotating handshake PIN window
const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;

interface PendingOtpEntry {
  codeHash: string;
  targetValue: string;
  expiresAt: number;
  attempts: number;
}

// shortcut: in-memory OTP map for email/mobile/temp-access verification; upgrade to Redis/Mongo TTL collection for multi-instance deployments
const pendingSecurityOtps = new Map<string, PendingOtpEntry>();

function hashCode(code: string): string {
  return createHash('sha256').update(`${env.JWT_ACCESS_SECRET}:${code}`).digest('hex');
}

function generateSixDigitOtp(): string {
  const usesLiveOtp = env.OTP_PROVIDER === 'msg91' && Boolean(env.MSG91_AUTH_KEY && env.MSG91_OTP_TEMPLATE_ID);
  return usesLiveOtp ? String(randomInt(100000, 1000000)) : (env.DEV_OTP_CODE || '246810');
}

function normalizePhoneE164(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) return `+${digits}`;
  throw new AppError(400, 'INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number.');
}

export async function notifyUser(params: {
  userId: mongoose.Types.ObjectId | string;
  category: CustomerNotificationCategory;
  title: string;
  body: string;
  orderId?: mongoose.Types.ObjectId | string | null;
  orderReference?: string;
}): Promise<void> {
  try {
    await CustomerNotification.create({
      userId: params.userId,
      category: params.category,
      title: params.title.slice(0, 160),
      body: params.body.slice(0, 600),
      orderId: params.orderId ?? null,
      ...(params.orderReference ? { orderReference: params.orderReference } : {}),
    });
  } catch {
    // Non-blocking notification persistence
  }
}

async function writeAudit(params: {
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await AuditLog.create({
    actorId: params.actorId,
    actorType: 'user',
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    metadata: params.metadata ?? {},
  } as any).catch(() => null);
}

export function computeRotatingHandoverPin(secret: string, nowMs = Date.now()): {
  pin: string;
  windowIndex: number;
  expiresInSeconds: number;
} {
  const windowIndex = Math.floor(nowMs / HANDOVER_PIN_WINDOW_MS);
  const digest = createHmac('sha256', secret).update(String(windowIndex)).digest();
  const num = digest.readUInt32BE(0) % 1_000_000;
  const pin = String(num).padStart(6, '0');
  const nextWindowMs = (windowIndex + 1) * HANDOVER_PIN_WINDOW_MS;
  return {
    pin,
    windowIndex,
    expiresInSeconds: Math.max(1, Math.ceil((nextWindowMs - nowMs) / 1000)),
  };
}

export function verifyRotatingHandoverPin(secret: string, candidatePin: string, nowMs = Date.now()): boolean {
  const clean = candidatePin.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const current = computeRotatingHandoverPin(secret, nowMs).pin;
  const previous = computeRotatingHandoverPin(secret, nowMs - HANDOVER_PIN_WINDOW_MS).pin;
  return clean === current || clean === previous;
}

function deriveProductStatusLabel(product: {
  approvalStatus?: string;
  isActive?: boolean;
  isArchived?: boolean;
  stock?: number;
}): string {
  if (product.isArchived) return 'Unpublished';
  switch (product.approvalStatus) {
    case 'draft':
      return 'Draft';
    case 'pending':
      return 'Pending Approval';
    case 'correction_required':
      return 'Correction Required';
    case 'rejected':
      return 'Rejected';
    case 'approved':
      if ((product.stock ?? 0) <= 0) return 'Out of Stock';
      return product.isActive ? 'Published' : 'Approved';
    default:
      return 'Pending Approval';
  }
}

async function ensureActiveSeller(userId: string) {
  const seller = await Seller.findOne({ userId });
  if (!seller) {
    throw new AppError(403, 'SELLER_PROFILE_REQUIRED', 'Complete and obtain City Admin approval for your Seller registration first.');
  }
  if (seller.status !== 'ACTIVE') {
    throw new AppError(403, 'SELLER_NOT_ACTIVE', 'Your Seller account is not currently active.');
  }
  return seller;
}

// ---------------------------------------------------------------------------
// 1. REGISTRATION DRAFT, SUBMIT, STATUS, RESUBMIT & CITY ADMIN DIRECT CREATE
// ---------------------------------------------------------------------------

const bankDetailsInputSchema = z.object({
  accountHolderName: z.string().trim().min(2).max(120),
  accountNumber: z.string().trim().regex(/^\d{9,18}$/, 'Bank account number must be 9 to 18 digits.'),
  ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC code.'),
  bankName: z.string().trim().max(120).optional().default(''),
  accountType: z.enum(['SAVINGS', 'CURRENT']).optional().default('SAVINGS'),
  upiId: z.string().trim().max(120).optional(),
});

const registrationDraftSchema = z.object({
  ownerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.string().trim().email().max(160).optional().or(z.literal('')),
  shopName: z.string().trim().max(160).optional(),
  shopDescription: z.string().trim().max(1000).optional(),
  shopCategory: z.string().trim().max(120).optional(),
  houseNumber: z.string().trim().max(80).optional(),
  streetArea: z.string().trim().max(200).optional(),
  locality: z.string().trim().max(120).optional(),
  city: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  pinCode: z.string().trim().max(10).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  shopContactPhone: z.string().trim().max(20).optional(),
  gstType: z.enum(['gstin', 'enrolment', 'exempt']).optional(),
  gstin: z.string().trim().max(15).optional(),
  enrolmentId: z.string().trim().max(30).optional(),
  panNumber: z.string().trim().max(10).optional(),
  fssaiNumber: z.string().trim().max(14).optional(),
  businessDocuments: z.array(z.object({ label: z.string().trim().min(1).max(120), url: z.string().trim().min(1).max(1000) })).max(10).optional(),
  bankDetails: bankDetailsInputSchema.partial().optional(),
  shopImages: z
    .object({
      logoUrl: z.string().trim().max(1000).optional(),
      coverUrl: z.string().trim().max(1000).optional(),
      galleryUrls: z.array(z.string().trim().max(1000)).max(10).optional(),
    })
    .optional(),
});

const registrationSubmitSchema = z.object({
  ownerName: z.string().trim().min(2, 'Owner full name is required.').max(120),
  phone: z.string().trim().min(10, 'Registered mobile number is required.').max(20),
  email: z.string().trim().email('Valid email address is required.').max(160),
  shopName: z.string().trim().min(2, 'Shop name is required.').max(160),
  shopDescription: z.string().trim().min(5, 'Shop description is required.').max(1000),
  shopCategory: z.string().trim().min(2, 'Shop category is required.').max(120),
  houseNumber: z.string().trim().min(1, 'House/shop number is required.').max(80),
  streetArea: z.string().trim().min(2, 'Street and area are required.').max(200),
  locality: z.string().trim().min(2, 'Locality is required.').max(120),
  city: z.string().trim().min(2, 'City is required.').max(100),
  district: z.string().trim().min(2, 'District is required.').max(100),
  state: z.string().trim().min(2, 'State is required.').max(100),
  pinCode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.'),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  shopContactPhone: z.string().trim().max(20).optional(),
  gstType: z.enum(['gstin', 'enrolment', 'exempt']).default('exempt'),
  gstin: z.string().trim().toUpperCase().optional(),
  enrolmentId: z.string().trim().toUpperCase().optional(),
  panNumber: z.string().trim().toUpperCase().optional(),
  fssaiNumber: z.string().trim().optional(),
  businessDocuments: z.array(z.object({ label: z.string().trim().min(1).max(120), url: z.string().trim().min(1).max(1000) })).max(10).default([]),
  bankDetails: bankDetailsInputSchema,
  shopImages: z
    .object({
      logoUrl: z.string().trim().max(1000).optional(),
      coverUrl: z.string().trim().max(1000).optional(),
      galleryUrls: z.array(z.string().trim().max(1000)).max(10).default([]),
    })
    .optional(),
});

async function assertUniqueSellerMobile(phoneE164: string, currentUserId?: string): Promise<void> {
  const existingUser = await User.findOne({ phoneE164 }).lean();
  if (existingUser && (!currentUserId || String(existingUser._id) !== currentUserId)) {
    const existingSeller = await Seller.findOne({ userId: existingUser._id }).lean();
    if (existingSeller || existingUser.role === 'seller') {
      throw new AppError(409, 'DUPLICATE_SELLER_MOBILE', 'This mobile number is already registered with another Seller account and Shop.');
    }
  }
  const existingApp = await SellerApplication.findOne({
    phoneE164,
    status: { $in: ['submitted', 'under_review', 'approved', 'pending'] },
    ...(currentUserId ? { sellerId: { $ne: currentUserId } } : {}),
  } as any).lean();
  if (existingApp) {
    throw new AppError(409, 'DUPLICATE_SELLER_APPLICATION', 'A Seller registration for this mobile number already exists.');
  }
}

function buildRegisteredAddress(data: {
  houseNumber?: string | undefined;
  streetArea?: string | undefined;
  locality?: string | undefined;
  city?: string | undefined;
  district?: string | undefined;
  state?: string | undefined;
  pinCode?: string | undefined;
}): string {
  return [data.houseNumber, data.streetArea, data.locality, data.city, data.district, data.state, data.pinCode]
    .filter(Boolean)
    .join(', ');
}

export const saveSellerRegistrationDraft: RequestHandler = async (req, res, next) => {
  try {
    const parsed = registrationDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_REGISTRATION_DRAFT', parsed.error.issues[0]?.message || 'Invalid draft data.');
    }
    const d = parsed.data;
    let phoneE164 = d.phone ? normalizePhoneE164(d.phone) : '';
    if (!phoneE164 && req.user?.id) {
      const currentUser = await User.findById(req.user.id).select('phoneE164').lean();
      phoneE164 = currentUser?.phoneE164 || '';
    }
    if (!phoneE164) {
      throw new AppError(400, 'PHONE_REQUIRED', 'Registered mobile number is required to save a registration draft.');
    }
    await assertUniqueSellerMobile(phoneE164, req.user?.id);

    const existing: any = await SellerApplication.findOne(
      req.user?.id ? { $or: [{ sellerId: req.user.id }, { phoneE164 }] } : { phoneE164 },
    );
    if (existing && existing.status === 'approved') {
      throw new AppError(409, 'ALREADY_APPROVED', 'Your Seller registration is already approved.');
    }

    const bankUpdate = d.bankDetails?.accountNumber
      ? {
          accountHolderName: d.bankDetails.accountHolderName || '',
          bankName: d.bankDetails.bankName || '',
          accountNumberEncrypted: encryptBankAccountNumber(d.bankDetails.accountNumber),
          accountNumberLast4: d.bankDetails.accountNumber.slice(-4),
          ifscCode: (d.bankDetails.ifscCode || '').toUpperCase(),
          accountType: d.bankDetails.accountType || 'SAVINGS',
          upiId: d.bankDetails.upiId,
        }
      : undefined;

    const updateDoc = {
      shgName: d.shopName || existing?.shgName || 'Draft Shop',
      representative: d.ownerName || existing?.representative || 'Draft Owner',
      phoneE164,
      ownerEmail: d.email || existing?.ownerEmail || undefined,
      city: d.city || existing?.city || 'Damoh',
      registeredAddress: buildRegisteredAddress(d) || existing?.registeredAddress || 'Pending address',
      houseNumber: d.houseNumber ?? existing?.houseNumber,
      streetArea: d.streetArea ?? existing?.streetArea,
      locality: d.locality ?? existing?.locality,
      district: d.district ?? existing?.district,
      state: d.state ?? existing?.state,
      pinCode: d.pinCode ?? existing?.pinCode,
      latitude: d.latitude ?? existing?.latitude,
      longitude: d.longitude ?? existing?.longitude,
      shopContactPhone: d.shopContactPhone ?? existing?.shopContactPhone,
      storeDescription: d.shopDescription ?? existing?.storeDescription ?? '',
      primaryProductType: d.shopCategory || existing?.primaryProductType || 'General',
      gstType: d.gstType ?? existing?.gstType ?? 'exempt',
      gstin: d.gstin ?? existing?.gstin,
      enrolmentId: d.enrolmentId ?? existing?.enrolmentId,
      panNumber: d.panNumber ?? existing?.panNumber,
      fssaiRegistrationNumber: d.fssaiNumber ?? existing?.fssaiRegistrationNumber,
      businessDocuments: d.businessDocuments ?? existing?.businessDocuments ?? [],
      ...(bankUpdate ? { bankDetails: bankUpdate } : {}),
      ...(d.shopImages ? { shopImages: d.shopImages } : {}),
      status: existing?.status === 'correction_required' ? 'correction_required' : 'draft',
      sellerId: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : existing?.sellerId,
    };

    const app = existing
      ? await SellerApplication.findByIdAndUpdate(existing._id, { $set: updateDoc as any }, { new: true })
      : await SellerApplication.create({
          ...updateDoc,
          statusHistory: [{ status: 'draft', note: 'Draft saved by seller', actorId: req.user?.id, at: new Date() }],
        } as any);

    res.status(200).json({
      success: true,
      data: { application: app, officialGstEnrolmentUrl: OFFICIAL_GST_ENROLMENT_URL },
    });
  } catch (err) {
    next(err);
  }
};

export const submitSellerRegistration: RequestHandler = async (req, res, next) => {
  try {
    const parsed = registrationSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_REGISTRATION', parsed.error.issues[0]?.message || 'Please complete all required registration fields.');
    }
    const d = parsed.data;
    const phoneE164 = normalizePhoneE164(d.phone);
    if (d.gstType === 'gstin' && (!d.gstin || !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(d.gstin))) {
      throw new AppError(400, 'INVALID_GSTIN', 'Enter a valid 15-character GSTIN.');
    }
    if (d.gstType === 'enrolment' && (!d.enrolmentId || d.enrolmentId.length < 8)) {
      throw new AppError(400, 'INVALID_ENROLMENT_ID', 'Enter a valid GST Enrolment Number.');
    }
    if (d.fssaiNumber && !/^\d{14}$/.test(d.fssaiNumber)) {
      throw new AppError(400, 'INVALID_FSSAI', 'FSSAI registration number must be 14 digits.');
    }

    await assertUniqueSellerMobile(phoneE164, req.user?.id);

    const existing: any = await SellerApplication.findOne(
      req.user?.id ? { $or: [{ sellerId: req.user.id }, { phoneE164 }] } : { phoneE164 },
    );
    if (existing && existing.status === 'approved') {
      throw new AppError(409, 'ALREADY_APPROVED', 'This Seller account is already approved.');
    }

    const payload = {
      shgName: d.shopName,
      representative: d.ownerName,
      phoneE164,
      ownerEmail: d.email,
      city: d.city,
      registeredAddress: buildRegisteredAddress(d),
      houseNumber: d.houseNumber,
      streetArea: d.streetArea,
      locality: d.locality,
      district: d.district,
      state: d.state,
      pinCode: d.pinCode,
      latitude: d.latitude,
      longitude: d.longitude,
      shopContactPhone: d.shopContactPhone || phoneE164,
      storeDescription: d.shopDescription,
      primaryProductType: d.shopCategory,
      gstType: d.gstType,
      gstin: d.gstin,
      enrolmentId: d.enrolmentId,
      panNumber: d.panNumber,
      fssaiRegistrationNumber: d.fssaiNumber,
      fssaiStatus: d.fssaiNumber ? 'pending' : 'not_required',
      businessDocuments: d.businessDocuments,
      bankDetails: {
        accountHolderName: d.bankDetails.accountHolderName,
        bankName: d.bankDetails.bankName || '',
        accountNumberEncrypted: encryptBankAccountNumber(d.bankDetails.accountNumber),
        accountNumberLast4: d.bankDetails.accountNumber.slice(-4),
        ifscCode: d.bankDetails.ifscCode.toUpperCase(),
        accountType: d.bankDetails.accountType,
        upiId: d.bankDetails.upiId,
      },
      shopImages: d.shopImages || { galleryUrls: [] },
      registrationMethod: 'self',
      status: 'submitted',
      sellerId: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : existing?.sellerId,
    };

    const historyEntry = {
      status: 'submitted',
      note: existing?.status === 'correction_required' ? 'Resubmitted after corrections' : 'Submitted for City Admin review',
      actorId: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
      at: new Date(),
    };

    const application = existing
      ? await SellerApplication.findByIdAndUpdate(
          existing._id,
          { $set: payload as any, $push: { statusHistory: historyEntry } },
          { new: true },
        )
      : await SellerApplication.create({ ...payload, statusHistory: [historyEntry] } as any);

    if (req.user?.id) {
      await notifyUser({
        userId: req.user.id,
        category: 'seller_registration',
        title: 'Seller registration submitted',
        body: `Your application for ${d.shopName} has been submitted for City Admin review.`,
      });
    }

    res.status(201).json({
      success: true,
      message: 'Registration submitted for City Admin review. Your shop will go live after approval.',
      data: { application, officialGstEnrolmentUrl: OFFICIAL_GST_ENROLMENT_URL },
    });
  } catch (err) {
    next(err);
  }
};

export const getSellerRegistrationStatus: RequestHandler = async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const user = await User.findById(userId).lean();
    const application = await SellerApplication.findOne({
      $or: [{ sellerId: userId }, ...(user?.phoneE164 ? [{ phoneE164: user.phoneE164 }] : [])],
    })
      .sort({ updatedAt: -1 })
      .lean();
    const seller = await Seller.findOne({ userId }).lean();

    res.status(200).json({
      success: true,
      data: {
        status: application?.status ?? (seller?.status === 'ACTIVE' ? 'approved' : 'not_started'),
        sellerStatus: seller?.status ?? null,
        isShopLive: seller?.status === 'ACTIVE',
        application: application ?? null,
        officialGstEnrolmentUrl: OFFICIAL_GST_ENROLMENT_URL,
      },
    });
  } catch (err) {
    next(err);
  }
};

const reviewApplicationSchema = z.object({
  status: z.enum(['under_review', 'correction_required', 'approved', 'rejected']),
  reason: z.string().trim().max(1000).optional(),
});

export const cityAdminReviewSellerApplicationV2: RequestHandler = async (req, res, next) => {
  try {
    const parsed = reviewApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_REVIEW_PAYLOAD', parsed.error.issues[0]?.message || 'Invalid review payload.');
    }
    const { status, reason } = parsed.data;
    if ((status === 'correction_required' || status === 'rejected') && (!reason || reason.trim().length < 5)) {
      throw new AppError(400, 'REASON_REQUIRED', 'A clear reason (at least 5 characters) is required when requesting corrections or rejecting.');
    }

    const app: any = await SellerApplication.findById(req.params.applicationId).select('+bankDetails.accountNumberEncrypted');
    if (!app) throw new AppError(404, 'APPLICATION_NOT_FOUND', 'Seller application not found.');

    app.status = status;
    app.reviewNote = reason || '';
    app.reviewedBy = new mongoose.Types.ObjectId(req.user!.id);
    app.reviewedAt = new Date();
    app.statusHistory.push({
      status,
      note: reason || `Status updated to ${status}`,
      actorId: new mongoose.Types.ObjectId(req.user!.id),
      at: new Date(),
    });

    let activatedSeller = null;
    if (status === 'approved') {
      let user = app.sellerId ? await User.findById(app.sellerId) : await User.findOne({ phoneE164: app.phoneE164 });
      if (!user) {
        user = await User.create({
          name: app.representative,
          phoneE164: app.phoneE164,
          phone: app.phoneE164.replace(/^\+91/, ''),
          ...(app.ownerEmail ? { email: app.ownerEmail } : {}),
          role: 'seller',
          assignedCity: app.city,
        } as any);
      } else {
        user.role = 'seller';
        if (app.ownerEmail && !user.email) user.email = app.ownerEmail;
        if (!user.assignedCity) user.assignedCity = app.city;
        await user.save();
      }
      app.sellerId = user._id;

      activatedSeller = await Seller.findOneAndUpdate(
        { userId: user._id },
        {
          $set: {
            status: 'ACTIVE',
            isOnboardingComplete: true,
            stepCompleted: 4,
            taxDetails: {
              hasGst: app.gstType === 'gstin',
              gstin: app.gstin,
              hasEnrolmentId: app.gstType === 'enrolment',
              enrolmentId: app.enrolmentId,
              panNumber: app.panNumber || 'PENDING000',
              businessName: app.shgName,
              email: app.ownerEmail || user.email || '',
            },
            pickupAddress: {
              addressType: 'shop',
              streetAddress: app.registeredAddress,
              locality: app.locality || app.city,
              city: app.city,
              state: app.state || 'Madhya Pradesh',
              pincode: app.pinCode || '470661',
              latitude: app.latitude,
              longitude: app.longitude,
              storefrontPhotoUrl: app.shopImages?.coverUrl || app.shopImages?.logoUrl,
            },
            bankDetails: {
              accountHolderName: app.bankDetails?.accountHolderName || app.representative,
              bankName: app.bankDetails?.bankName || '',
              accountNumberEncrypted: app.bankDetails?.accountNumberEncrypted,
              accountNumberLast4: app.bankDetails?.accountNumberLast4 || '',
              ifscCode: app.bankDetails?.ifscCode || 'SBIN0000000',
              accountType: app.bankDetails?.accountType || 'SAVINGS',
              upiId: app.bankDetails?.upiId,
            },
            supplierDetails: {
              shgName: app.shgName,
              storeDisplayName: app.shgName,
              storeDescription: app.storeDescription || '',
              shgLeaderName: app.representative,
              numberOfMembers: 1,
              category: 'HANDICRAFT',
              isFoodSeller: Boolean(app.fssaiRegistrationNumber),
              fssaiNumber: app.fssaiRegistrationNumber,
              district: app.district || app.city,
            },
            shopImages: app.shopImages || { galleryUrls: [] },
          },
        },
        { upsert: true, new: true },
      );
    }

    await app.save();

    if (app.sellerId) {
      const titles: Record<string, string> = {
        under_review: 'Seller application under review',
        correction_required: 'Action required: Seller application needs corrections',
        approved: 'Seller account approved — Welcome to Quicky!',
        rejected: 'Seller application rejected',
      };
      await notifyUser({
        userId: app.sellerId,
        category: 'seller_registration',
        title: titles[status] || 'Seller application updated',
        body: reason ? `${titles[status] || 'Update'}: ${reason}` : `Your application for ${app.shgName} is now ${status.replace(/_/g, ' ')}.`,
      });
    }

    await writeAudit({
      actorId: req.user!.id,
      action: `seller_application.${status}`,
      resourceType: 'SellerApplication',
      resourceId: String(app._id),
      metadata: { reason, status },
    });

    res.status(200).json({
      success: true,
      data: { application: app, seller: activatedSeller },
    });
  } catch (err) {
    next(err);
  }
};

export const cityAdminDirectRegisterSeller: RequestHandler = async (req, res, next) => {
  try {
    const parsed = registrationSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_SELLER_DATA', parsed.error.issues[0]?.message || 'Invalid seller details.');
    }
    const d = parsed.data;
    const phoneE164 = normalizePhoneE164(d.phone);
    await assertUniqueSellerMobile(phoneE164);

    let user = await User.findOne({ phoneE164 });
    if (!user) {
      user = await User.create({
        name: d.ownerName,
        phoneE164,
        phone: phoneE164.replace(/^\+91/, ''),
        email: d.email,
        role: 'seller',
        assignedCity: d.city,
      });
    } else {
      user.role = 'seller';
      user.name = d.ownerName;
      user.email = d.email;
      user.assignedCity = d.city;
      await user.save();
    }

    const encryptedAcc = encryptBankAccountNumber(d.bankDetails.accountNumber);
    const last4 = d.bankDetails.accountNumber.slice(-4);
    const fullAddress = buildRegisteredAddress(d);

    const application = await SellerApplication.create({
      shgName: d.shopName,
      representative: d.ownerName,
      phoneE164,
      ownerEmail: d.email,
      city: d.city,
      registeredAddress: fullAddress,
      houseNumber: d.houseNumber,
      streetArea: d.streetArea,
      locality: d.locality,
      district: d.district,
      state: d.state,
      pinCode: d.pinCode,
      latitude: d.latitude,
      longitude: d.longitude,
      shopContactPhone: d.shopContactPhone || phoneE164,
      storeDescription: d.shopDescription,
      primaryProductType: d.shopCategory,
      gstType: d.gstType,
      gstin: d.gstin,
      enrolmentId: d.enrolmentId,
      panNumber: d.panNumber,
      fssaiRegistrationNumber: d.fssaiNumber,
      fssaiStatus: d.fssaiNumber ? 'verified' : 'not_required',
      businessDocuments: d.businessDocuments,
      bankDetails: {
        accountHolderName: d.bankDetails.accountHolderName,
        bankName: d.bankDetails.bankName || '',
        accountNumberEncrypted: encryptedAcc,
        accountNumberLast4: last4,
        ifscCode: d.bankDetails.ifscCode.toUpperCase(),
        accountType: d.bankDetails.accountType,
        upiId: d.bankDetails.upiId,
      },
      shopImages: d.shopImages || { galleryUrls: [] },
      registrationMethod: 'city_admin',
      status: 'approved',
      reviewedBy: new mongoose.Types.ObjectId(req.user!.id),
      reviewedAt: new Date(),
      reviewNote: 'Directly registered and activated by City Admin',
      statusHistory: [
        { status: 'approved', note: 'Direct registration by City Admin', actorId: new mongoose.Types.ObjectId(req.user!.id), at: new Date() },
      ],
      sellerId: user._id,
    } as any);

    const seller = await Seller.create({
      userId: user._id,
      status: 'ACTIVE',
      isOnboardingComplete: true,
      stepCompleted: 4,
      taxDetails: {
        hasGst: d.gstType === 'gstin',
        gstin: d.gstin,
        hasEnrolmentId: d.gstType === 'enrolment',
        enrolmentId: d.enrolmentId,
        panNumber: d.panNumber || 'PENDING000',
        businessName: d.shopName,
        email: d.email,
      },
      pickupAddress: {
        addressType: 'shop',
        streetAddress: fullAddress,
        locality: d.locality,
        city: d.city,
        state: d.state,
        pincode: d.pinCode,
        latitude: d.latitude,
        longitude: d.longitude,
        storefrontPhotoUrl: d.shopImages?.coverUrl || d.shopImages?.logoUrl,
      },
      bankDetails: {
        accountHolderName: d.bankDetails.accountHolderName,
        bankName: d.bankDetails.bankName || '',
        accountNumberEncrypted: encryptedAcc,
        accountNumberLast4: last4,
        ifscCode: d.bankDetails.ifscCode.toUpperCase(),
        accountType: d.bankDetails.accountType,
        upiId: d.bankDetails.upiId,
      },
      supplierDetails: {
        shgName: d.shopName,
        storeDisplayName: d.shopName,
        storeDescription: d.shopDescription,
        shgLeaderName: d.ownerName,
        numberOfMembers: 1,
        category: 'HANDICRAFT',
        isFoodSeller: Boolean(d.fssaiNumber),
        fssaiNumber: d.fssaiNumber,
        district: d.district,
      },
      shopImages: d.shopImages || { galleryUrls: [] },
    } as any);

    await notifyUser({
      userId: user._id,
      category: 'seller_registration',
      title: 'Welcome to Quicky — Shop Activated',
      body: `City Admin has registered and activated your shop ${d.shopName}. You can now sign in with your mobile OTP and add products.`,
    });

    res.status(201).json({ success: true, data: { user: { id: user._id, phoneE164: user.phoneE164, role: user.role }, seller, application } });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// 2. SECURITY: EMAIL CHANGE, CITY-ADMIN MOBILE CHANGE, DELETION, TEMP ACCESS
// ---------------------------------------------------------------------------

export const requestSellerEmailChange: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z.object({ newEmail: z.string().trim().email('Enter a valid email address.').max(160) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_EMAIL', parsed.error.issues[0]?.message || 'Invalid email.');

    const otp = generateSixDigitOtp();
    pendingSecurityOtps.set(`email:${req.user!.id}`, {
      codeHash: hashCode(otp),
      targetValue: parsed.data.newEmail.toLowerCase(),
      expiresAt: Date.now() + EMAIL_OTP_TTL_MS,
      attempts: 0,
    });

    res.status(200).json({
      success: true,
      message: 'Verification code sent to the new email address.',
      data: {
        expiresInSeconds: Math.floor(EMAIL_OTP_TTL_MS / 1000),
        ...(env.NODE_ENV !== 'production' ? { devOtpHint: otp } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
};

export const verifySellerEmailChange: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z.object({ otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.') }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_OTP', parsed.error.issues[0]?.message || 'Invalid OTP.');

    const key = `email:${req.user!.id}`;
    const entry = pendingSecurityOtps.get(key);
    if (!entry || Date.now() > entry.expiresAt) {
      pendingSecurityOtps.delete(key);
      throw new AppError(400, 'OTP_EXPIRED', 'Verification code expired. Please request a new one.');
    }
    if (entry.attempts >= 5) {
      pendingSecurityOtps.delete(key);
      throw new AppError(429, 'OTP_LOCKED', 'Too many invalid attempts. Request a new code.');
    }
    if (entry.codeHash !== hashCode(parsed.data.otp)) {
      entry.attempts += 1;
      throw new AppError(400, 'INVALID_OTP', 'Incorrect verification code.');
    }
    pendingSecurityOtps.delete(key);

    const newEmail = entry.targetValue;
    await User.findByIdAndUpdate(req.user!.id, { $set: { email: newEmail } });
    await Seller.findOneAndUpdate({ userId: req.user!.id }, { $set: { 'taxDetails.email': newEmail } });
    await SellerApplication.updateMany({ sellerId: req.user!.id }, { $set: { ownerEmail: newEmail } });

    await notifyUser({
      userId: req.user!.id,
      category: 'security',
      title: 'Registered email updated',
      body: `Your registered Seller email was verified and updated to ${newEmail}.`,
    });

    res.status(200).json({ success: true, data: { email: newEmail } });
  } catch (err) {
    next(err);
  }
};

export const cityAdminInitiateSellerMobileChange: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z.object({ channel: z.enum(['mobile', 'email']).default('mobile') }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_CHANNEL', 'Choose mobile or email verification.');

    const sellerUser = await User.findById(req.params.sellerId).lean();
    if (!sellerUser || sellerUser.role !== 'seller') {
      throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller account not found.');
    }
    if (parsed.data.channel === 'email' && !sellerUser.email) {
      throw new AppError(400, 'NO_REGISTERED_EMAIL', 'Seller does not have a registered email on file.');
    }

    const otp = generateSixDigitOtp();
    pendingSecurityOtps.set(`mobile_change:${sellerUser._id}`, {
      codeHash: hashCode(otp),
      targetValue: parsed.data.channel,
      expiresAt: Date.now() + EMAIL_OTP_TTL_MS,
      attempts: 0,
    });

    await notifyUser({
      userId: sellerUser._id,
      category: 'security',
      title: 'Mobile number change initiated by City Admin',
      body: `City Admin initiated a registered mobile number change via ${parsed.data.channel} verification.`,
    });

    res.status(200).json({
      success: true,
      data: {
        channel: parsed.data.channel,
        expiresInSeconds: Math.floor(EMAIL_OTP_TTL_MS / 1000),
        ...(env.NODE_ENV !== 'production' ? { devOtpHint: otp } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
};

export const cityAdminConfirmSellerMobileChange: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification OTP.'),
        newMobile: z.string().trim().min(10).max(20),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_PAYLOAD', parsed.error.issues[0]?.message || 'Invalid payload.');

    const sellerId = String(req.params.sellerId);
    const key = `mobile_change:${sellerId}`;
    const entry = pendingSecurityOtps.get(key);
    if (!entry || Date.now() > entry.expiresAt) {
      pendingSecurityOtps.delete(key);
      throw new AppError(400, 'OTP_EXPIRED', 'Verification OTP expired.');
    }
    if (entry.codeHash !== hashCode(parsed.data.otp)) {
      entry.attempts += 1;
      throw new AppError(400, 'INVALID_OTP', 'Incorrect verification OTP.');
    }

    const newPhoneE164 = normalizePhoneE164(parsed.data.newMobile);
    await assertUniqueSellerMobile(newPhoneE164, sellerId);
    pendingSecurityOtps.delete(key);

    await User.findByIdAndUpdate(sellerId, {
      $set: { phoneE164: newPhoneE164, phone: newPhoneE164.replace(/^\+91/, '') },
    });
    await SellerApplication.updateMany({ sellerId }, { $set: { phoneE164: newPhoneE164 } });

    await writeAudit({
      actorId: req.user!.id,
      action: 'seller.mobile_changed',
      resourceType: 'User',
      resourceId: sellerId,
      metadata: { newPhoneE164 },
    });
    await notifyUser({
      userId: sellerId,
      category: 'security',
      title: 'Registered mobile number updated',
      body: `Your registered mobile number was updated to ${newPhoneE164} after City Admin verification.`,
    });

    res.status(200).json({ success: true, data: { phoneE164: newPhoneE164 } });
  } catch (err) {
    next(err);
  }
};

export const requestSellerAccountDeletion: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z.object({ reason: z.string().trim().min(5, 'Please provide a reason for your request.').max(1000) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_REASON', parsed.error.issues[0]?.message || 'Reason required.');

    const seller: any = await Seller.findOneAndUpdate(
      { userId: req.user!.id },
      {
        $set: {
          deletionRequest: {
            status: 'pending',
            reason: parsed.data.reason,
            requestedAt: new Date(),
          },
        },
      },
      { new: true },
    );
    if (!seller) throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller profile not found.');

    await writeAudit({
      actorId: req.user!.id,
      action: 'seller.deletion_requested',
      resourceType: 'Seller',
      resourceId: String(seller._id),
      metadata: { reason: parsed.data.reason },
    });
    await notifyUser({
      userId: req.user!.id,
      category: 'security',
      title: 'Account deactivation request submitted',
      body: 'Your account deletion/deactivation request has been sent to City Admin. Existing orders and settlement records are preserved.',
    });

    res.status(200).json({ success: true, data: { deletionRequest: seller.deletionRequest } });
  } catch (err) {
    next(err);
  }
};

export const requestSellerComplianceChange: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        gstin: z.string().trim().toUpperCase().optional(),
        enrolmentId: z.string().trim().toUpperCase().optional(),
        fssaiNumber: z.string().trim().optional(),
        bankDetails: bankDetailsInputSchema.optional(),
      })
      .refine((d) => Boolean(d.gstin || d.enrolmentId || d.fssaiNumber || d.bankDetails), {
        message: 'Provide at least one Bank or GST/FSSAI change to submit for City Admin approval.',
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_COMPLIANCE_CHANGE', parsed.error.issues[0]?.message || 'Invalid request.');

    const d = parsed.data;
    const pendingPayload = {
      status: 'pending' as const,
      requestedAt: new Date(),
      ...(d.gstin ? { gstin: d.gstin } : {}),
      ...(d.enrolmentId ? { enrolmentId: d.enrolmentId } : {}),
      ...(d.fssaiNumber ? { fssaiNumber: d.fssaiNumber } : {}),
      ...(d.bankDetails
        ? {
            bankDetails: {
              accountHolderName: d.bankDetails.accountHolderName,
              bankName: d.bankDetails.bankName || '',
              accountNumberEncrypted: encryptBankAccountNumber(d.bankDetails.accountNumber),
              accountNumberLast4: d.bankDetails.accountNumber.slice(-4),
              ifscCode: d.bankDetails.ifscCode.toUpperCase(),
              accountType: d.bankDetails.accountType,
              upiId: d.bankDetails.upiId,
            },
          }
        : {}),
    };

    const seller: any = await Seller.findOneAndUpdate(
      { userId: req.user!.id },
      { $set: { pendingComplianceChange: pendingPayload } },
      { new: true },
    );
    if (!seller) throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller profile not found.');

    await notifyUser({
      userId: req.user!.id,
      category: 'seller_registration',
      title: 'Bank / GST change submitted for approval',
      body: 'Your bank or GST/FSSAI update has been queued for City Admin verification before activation.',
    });

    res.status(200).json({ success: true, data: { pendingComplianceChange: seller.pendingComplianceChange } });
  } catch (err) {
    next(err);
  }
};

export const cityAdminReviewComplianceChange: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        decision: z.enum(['approved', 'rejected']),
        reason: z.string().trim().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_DECISION', 'Invalid decision.');

    const seller: any = await Seller.findOne({ userId: String(req.params.sellerId) }).select('+pendingComplianceChange.bankDetails.accountNumberEncrypted');
    if (!seller || seller.pendingComplianceChange?.status !== 'pending') {
      throw new AppError(404, 'NO_PENDING_CHANGE', 'No pending bank/GST change request found.');
    }

    const change = seller.pendingComplianceChange;
    if (parsed.data.decision === 'approved') {
      if (change.gstin) {
        seller.taxDetails.hasGst = true;
        seller.taxDetails.gstin = change.gstin;
      }
      if (change.enrolmentId) {
        seller.taxDetails.hasEnrolmentId = true;
        seller.taxDetails.enrolmentId = change.enrolmentId;
      }
      if (change.fssaiNumber) {
        seller.supplierDetails.fssaiNumber = change.fssaiNumber;
      }
      if (change.bankDetails) {
        seller.bankDetails.accountHolderName = change.bankDetails.accountHolderName;
        seller.bankDetails.bankName = change.bankDetails.bankName;
        if (change.bankDetails.accountNumberEncrypted) {
          seller.bankDetails.accountNumberEncrypted = change.bankDetails.accountNumberEncrypted;
        }
        if (change.bankDetails.accountNumberLast4) {
          seller.bankDetails.accountNumberLast4 = change.bankDetails.accountNumberLast4;
        }
        seller.bankDetails.ifscCode = change.bankDetails.ifscCode;
        seller.bankDetails.accountType = change.bankDetails.accountType;
        if (change.bankDetails.upiId !== undefined) seller.bankDetails.upiId = change.bankDetails.upiId;
      }
    }
    change.status = parsed.data.decision;
    change.reviewedAt = new Date();
    change.reviewedBy = new mongoose.Types.ObjectId(req.user!.id);
    change.reviewNote = parsed.data.reason || '';
    await seller.save();

    await notifyUser({
      userId: seller.userId,
      category: 'seller_registration',
      title: `Bank / GST update ${parsed.data.decision}`,
      body: parsed.data.reason || `City Admin ${parsed.data.decision} your Bank / GST change request.`,
    });

    res.status(200).json({ success: true, data: { pendingComplianceChange: seller.pendingComplianceChange } });
  } catch (err) {
    next(err);
  }
};

// Temporary City Admin Access (Phase 12)
export const cityAdminRequestTempAccess: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        scope: z.array(z.enum(['products', 'inventory', 'orders', 'profile'])).min(1).default(['products']),
        durationHours: z.number().min(1).max(24).default(3),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_TEMP_ACCESS_REQUEST', parsed.error.issues[0]?.message || 'Invalid request.');

    const otp = generateSixDigitOtp();
    const seller = await Seller.findOneAndUpdate(
      { userId: String(req.params.sellerId) },
      {
        $set: {
          temporaryAdminAccess: {
            status: 'requested',
            requestedBy: new mongoose.Types.ObjectId(req.user!.id),
            requestedAt: new Date(),
            otpHash: hashCode(otp),
            otpExpiresAt: new Date(Date.now() + EMAIL_OTP_TTL_MS),
            scope: parsed.data.scope,
            durationHours: parsed.data.durationHours,
          },
        },
      },
      { new: true },
    );
    if (!seller) throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller not found.');

    await notifyUser({
      userId: seller.userId,
      category: 'security',
      title: 'City Admin requested temporary account access',
      body: `Scope: ${parsed.data.scope.join(', ')} (${parsed.data.durationHours}h). Authorize with OTP/PIN in Account Settings only if expected.`,
    });

    res.status(200).json({
      success: true,
      data: {
        status: 'requested',
        scope: parsed.data.scope,
        durationHours: parsed.data.durationHours,
        ...(env.NODE_ENV !== 'production' ? { devOtpHint: otp } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
};

export const sellerAuthorizeTempAccess: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authorization OTP/PIN.'),
        durationHours: z.number().min(1).max(24).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_OTP', parsed.error.issues[0]?.message || 'Invalid OTP.');

    const seller: any = await Seller.findOne({ userId: req.user!.id }).select('+temporaryAdminAccess.otpHash');
    const access = seller?.temporaryAdminAccess;
    if (!seller || !access || access.status !== 'requested' || !access.otpHash) {
      throw new AppError(400, 'NO_PENDING_REQUEST', 'No pending City Admin temporary access request.');
    }
    if (access.otpExpiresAt && access.otpExpiresAt.getTime() < Date.now()) {
      access.status = 'expired';
      await seller.save();
      throw new AppError(400, 'OTP_EXPIRED', 'Authorization code expired.');
    }
    if (access.otpHash !== hashCode(parsed.data.otp)) {
      throw new AppError(400, 'INVALID_OTP', 'Incorrect authorization OTP/PIN.');
    }

    const hours = Math.min(24, Math.max(1, parsed.data.durationHours ?? access.durationHours ?? 3));
    const now = new Date();
    access.status = 'active';
    if (access.requestedBy) access.grantedTo = access.requestedBy;
    access.grantedAt = now;
    access.durationHours = hours;
    access.expiresAt = new Date(now.getTime() + hours * 60 * 60 * 1000);
    delete access.otpHash;
    await seller.save();

    await writeAudit({
      actorId: req.user!.id,
      action: 'seller.temp_admin_access_authorized',
      resourceType: 'Seller',
      resourceId: String(seller._id),
      metadata: { grantedTo: String(access.grantedTo), scope: access.scope, durationHours: hours, expiresAt: access.expiresAt },
    });

    res.status(200).json({
      success: true,
      data: {
        status: access.status,
        scope: access.scope,
        durationHours: hours,
        grantedAt: access.grantedAt,
        expiresAt: access.expiresAt,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const revokeTempAccess: RequestHandler = async (req, res, next) => {
  try {
    const targetUserId = req.user!.role === 'seller' ? req.user!.id : String(req.params.sellerId);
    const seller: any = await Seller.findOne({ userId: targetUserId });
    if (!seller) throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller not found.');

    if (seller.temporaryAdminAccess) {
      seller.temporaryAdminAccess.status = 'revoked';
      seller.temporaryAdminAccess.revokedAt = new Date();
      seller.temporaryAdminAccess.expiresAt = new Date();
      await seller.save();
    }

    await writeAudit({
      actorId: req.user!.id,
      action: 'seller.temp_admin_access_revoked',
      resourceType: 'Seller',
      resourceId: String(seller._id),
    });

    res.status(200).json({ success: true, data: { status: 'revoked' } });
  } catch (err) {
    next(err);
  }
};

export const getSellerTempAccessStatus: RequestHandler = async (req, res, next) => {
  try {
    const seller: any = await Seller.findOne({ userId: req.user!.id }).lean();
    const access = seller?.temporaryAdminAccess;
    const isExpired = access?.status === 'active' && access.expiresAt && new Date(access.expiresAt).getTime() <= Date.now();
    res.status(200).json({
      success: true,
      data: {
        temporaryAdminAccess: access
          ? {
              status: isExpired ? 'expired' : access.status,
              scope: access.scope ?? [],
              durationHours: access.durationHours ?? null,
              requestedAt: access.requestedAt ?? null,
              grantedAt: access.grantedAt ?? null,
              expiresAt: access.expiresAt ?? null,
              revokedAt: access.revokedAt ?? null,
            }
          : { status: 'none', scope: [] },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// 3. PRODUCT DETAIL, EDIT, SUBMIT, ARCHIVE, CITY ADMIN REVIEW & INVENTORY
// ---------------------------------------------------------------------------

const sellerProductUpdateSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().min(5).max(5000).optional(),
  brand: z.string().trim().max(120).optional(),
  category: z.string().trim().min(2).max(120).optional(),
  categoryId: z.string().trim().max(120).optional(),
  subcategoryId: z.string().trim().max(120).optional(),
  pricePaise: z.number().int().min(100).optional(),
  minOrderQuantity: z.number().int().min(1).max(100).optional(),
  stock: z.number().int().min(0).optional(),
  lowStockThreshold: z.number().int().min(0).max(500).optional(),
  imageUrls: z.array(z.string().trim().min(1)).max(10).optional(),
  actualPhotoCount: z.number().int().min(0).max(10).optional(),
  specifications: z.record(z.string(), z.string().trim().max(240)).optional(),
  variants: z
    .array(
      z.object({
        _id: z.string().optional(),
        sku: z.string().trim().max(80).optional(),
        attributes: z.record(z.string(), z.string().trim().max(80)).optional(),
        pricePaise: z.number().int().min(100).optional(),
        stock: z.number().int().min(0),
      }),
    )
    .optional(),
  saveAsDraft: z.boolean().optional(),
  submitForApproval: z.boolean().optional(),
});

function validateMinimumSubtotal(pricePaise: number, minOrderQuantity: number, variants?: Array<{ pricePaise?: number | null | undefined }>): void {
  const effectiveQty = Math.max(1, minOrderQuantity);
  if (pricePaise * effectiveQty < MIN_PRODUCT_SUBTOTAL_PAISE) {
    const needed = Math.ceil(MIN_PRODUCT_SUBTOTAL_PAISE / pricePaise);
    throw new AppError(
      400,
      'MIN_SELLING_SUBTOTAL_REQUIRED',
      `Minimum selling subtotal is ₹30. At ₹${(pricePaise / 100).toFixed(2)}, set minimum order quantity to at least ${needed}.`,
    );
  }
  if (variants?.length) {
    for (const v of variants) {
      const vp = v.pricePaise ?? pricePaise;
      if (vp * effectiveQty < MIN_PRODUCT_SUBTOTAL_PAISE) {
        throw new AppError(
          400,
          'MIN_VARIANT_SUBTOTAL_REQUIRED',
          `Every variant must satisfy the ₹30 minimum selling subtotal (variant price ₹${(vp / 100).toFixed(2)} × min qty ${effectiveQty}).`,
        );
      }
    }
  }
}

export const getSellerProductDetail: RequestHandler = async (req, res, next) => {
  try {
    const product = await Product.findOne({ _id: req.params.productId, sellerId: req.user!.id }).lean();
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found for your shop.');
    res.status(200).json({
      success: true,
      data: { product: { ...product, statusLabel: deriveProductStatusLabel(product) } },
    });
  } catch (err) {
    next(err);
  }
};

export const updateSellerProduct: RequestHandler = async (req, res, next) => {
  try {
    await ensureActiveSeller(req.user!.id);
    if ('approvalStatus' in (req.body || {})) {
      throw new AppError(403, 'APPROVAL_STATUS_FORBIDDEN', 'Sellers cannot modify product approval status directly.');
    }

    const parsed = sellerProductUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_PRODUCT_UPDATE', parsed.error.issues[0]?.message || 'Invalid product update.');
    }
    const d = parsed.data;

    const product: any = await Product.findOne({ _id: req.params.productId, sellerId: req.user!.id });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found for your shop.');

    const nextPrice = d.pricePaise ?? product.pricePaise;
    const nextMinQty = d.minOrderQuantity ?? product.minOrderQuantity ?? 1;
    validateMinimumSubtotal(nextPrice, nextMinQty, d.variants ?? (product.variants as Array<{ pricePaise?: number | null }>));

    const nextImages = d.imageUrls ?? product.imageUrls;
    const nextActualPhotos = d.actualPhotoCount ?? Math.min(nextImages.length, product.actualPhotoCount || nextImages.length);

    const majorDetailChanged = Boolean(
      (d.name && d.name !== product.name) ||
        (d.description && d.description !== product.description) ||
        (d.categoryId && d.categoryId !== product.categoryId) ||
        (d.imageUrls && JSON.stringify(d.imageUrls) !== JSON.stringify(product.imageUrls)),
    );

    if (d.name !== undefined) product.name = d.name;
    if (d.description !== undefined) product.description = d.description;
    if (d.brand !== undefined) product.brand = d.brand;
    if (d.category !== undefined) product.category = d.category;
    if (d.categoryId !== undefined) product.categoryId = d.categoryId;
    if (d.subcategoryId !== undefined) product.subcategoryId = d.subcategoryId;
    if (d.pricePaise !== undefined) product.pricePaise = d.pricePaise;
    if (d.minOrderQuantity !== undefined) product.minOrderQuantity = d.minOrderQuantity;
    if (d.lowStockThreshold !== undefined) product.lowStockThreshold = d.lowStockThreshold;
    if (d.imageUrls !== undefined) product.imageUrls = d.imageUrls;
    if (d.actualPhotoCount !== undefined) product.actualPhotoCount = d.actualPhotoCount;
    if (d.specifications !== undefined) product.specifications = d.specifications as unknown as Map<string, string>;
    if (d.variants !== undefined) {
      product.set('variants', d.variants);
      product.stock = d.variants.reduce((sum, v) => sum + v.stock, 0);
    } else if (d.stock !== undefined) {
      product.stock = d.stock;
    }

    if (d.submitForApproval) {
      if (nextImages.length < 3 || nextActualPhotos < 3) {
        throw new AppError(400, 'MIN_3_ACTUAL_PHOTOS_REQUIRED', 'At least 3 actual product photographs are required before submitting for approval.');
      }
      product.approvalStatus = 'pending';
      product.isActive = false;
      product.approvalHistory = product.approvalHistory || [];
      product.approvalHistory.push({
        status: 'pending',
        reason: 'Submitted by seller for City Admin review',
        actorId: new mongoose.Types.ObjectId(req.user!.id),
        at: new Date(),
      });
    } else if (d.saveAsDraft && product.approvalStatus === 'draft') {
      product.approvalStatus = 'draft';
      product.isActive = false;
    } else if (majorDetailChanged && product.approvalStatus === 'approved') {
      product.approvalStatus = 'pending';
      product.isActive = false;
      product.approvalHistory = product.approvalHistory || [];
      product.approvalHistory.push({
        status: 'pending',
        reason: 'Major product details edited; queued for City Admin re-approval',
        actorId: new mongoose.Types.ObjectId(req.user!.id),
        at: new Date(),
      });
    }

    if (product.stock <= 0) {
      product.isActive = false;
    }

    await product.save();

    if (product.stock <= product.lowStockThreshold) {
      await notifyUser({
        userId: req.user!.id,
        category: 'seller_inventory',
        title: product.stock === 0 ? `Out of stock: ${product.name}` : `Low stock alert: ${product.name}`,
        body: product.stock === 0 ? `${product.name} has 0 units left and is now Out of Stock.` : `${product.name} has ${product.stock} unit(s) remaining.`,
      });
    }

    res.status(200).json({
      success: true,
      data: { product: { ...product.toObject(), statusLabel: deriveProductStatusLabel(product) } },
    });
  } catch (err) {
    next(err);
  }
};

export const submitSellerProductForApproval: RequestHandler = async (req, res, next) => {
  try {
    await ensureActiveSeller(req.user!.id);
    const product: any = await Product.findOne({ _id: req.params.productId, sellerId: req.user!.id });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found for your shop.');

    const photoCount = Math.max(product.actualPhotoCount || 0, product.imageUrls.length);
    if (product.imageUrls.length < 3 || photoCount < 3) {
      throw new AppError(400, 'MIN_3_ACTUAL_PHOTOS_REQUIRED', 'At least 3 actual product photographs are required before submitting for approval.');
    }
    validateMinimumSubtotal(product.pricePaise, product.minOrderQuantity ?? 1, product.variants as Array<{ pricePaise?: number | null }>);

    product.approvalStatus = 'pending';
    product.isActive = false;
    product.approvalHistory = product.approvalHistory || [];
    product.approvalHistory.push({
      status: 'pending',
      reason: 'Submitted for City Admin approval',
      actorId: new mongoose.Types.ObjectId(req.user!.id),
      at: new Date(),
    });
    await product.save();

    res.status(200).json({
      success: true,
      data: { product: { ...product.toObject(), statusLabel: deriveProductStatusLabel(product) } },
    });
  } catch (err) {
    next(err);
  }
};

export const deleteSellerProduct: RequestHandler = async (req, res, next) => {
  try {
    const product = await Product.findOneAndUpdate(
      { _id: req.params.productId, sellerId: req.user!.id },
      { $set: { isArchived: true, isActive: false } },
      { new: true },
    );
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found for your shop.');

    await writeAudit({
      actorId: req.user!.id,
      action: 'seller.product_archived',
      resourceType: 'Product',
      resourceId: String(product._id),
    });

    res.status(200).json({ success: true, data: { archived: true, productId: product._id } });
  } catch (err) {
    next(err);
  }
};

export const cityAdminReviewProduct: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        status: z.enum(['approved', 'correction_required', 'rejected']),
        reason: z.string().trim().max(1000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_REVIEW', parsed.error.issues[0]?.message || 'Invalid review payload.');

    const { status, reason } = parsed.data;
    if ((status === 'correction_required' || status === 'rejected') && (!reason || reason.trim().length < 5)) {
      throw new AppError(400, 'REASON_REQUIRED', 'A reason is required when requesting corrections or rejecting a product.');
    }

    const product: any = await Product.findById(req.params.productId);
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

    product.approvalStatus = status;
    product.approvalNote = reason || '';
    product.isActive = status === 'approved' && product.stock > 0 && !product.isArchived;
    product.approvalHistory = product.approvalHistory || [];
    product.approvalHistory.push({
      status,
      reason: reason || `Product ${status}`,
      actorId: new mongoose.Types.ObjectId(req.user!.id),
      at: new Date(),
    });
    await product.save();

    if (product.sellerId) {
      await notifyUser({
        userId: product.sellerId,
        category: 'seller_product',
        title: `Product ${status.replace(/_/g, ' ')}: ${product.name}`,
        body: reason ? `${product.name}: ${reason}` : `Your product "${product.name}" is now ${status.replace(/_/g, ' ')}.`,
      });
    }

    res.status(200).json({
      success: true,
      data: { product: { ...product.toObject(), statusLabel: deriveProductStatusLabel(product) } },
    });
  } catch (err) {
    next(err);
  }
};

export const getSellerInventory: RequestHandler = async (req, res, next) => {
  try {
    const filter = String(req.query.stockFilter || 'all');
    const q = String(req.query.q || '').trim().toLowerCase();

    const products = await Product.find({ sellerId: req.user!.id, isArchived: false })
      .sort({ stock: 1, updatedAt: -1 })
      .lean();

    const filtered = products.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !(p.masterSku || '').toLowerCase().includes(q)) return false;
      if (filter === 'out_of_stock') return p.stock <= 0;
      if (filter === 'low_stock') return p.stock > 0 && p.stock <= p.lowStockThreshold;
      if (filter === 'in_stock') return p.stock > p.lowStockThreshold;
      return true;
    });

    const summary = {
      totalProducts: products.length,
      outOfStock: products.filter((p) => p.stock <= 0).length,
      lowStock: products.filter((p) => p.stock > 0 && p.stock <= p.lowStockThreshold).length,
      healthyStock: products.filter((p) => p.stock > p.lowStockThreshold).length,
    };

    const productIds = products.map((p) => p._id);
    const recentHistory = await InventoryAdjustment.find({ productId: { $in: productIds } })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();

    res.status(200).json({
      success: true,
      data: {
        summary,
        items: filtered.map((p) => ({ ...p, statusLabel: deriveProductStatusLabel(p) })),
        recentHistory,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// 4. ORDER DETAIL, SUB-ORDER WORKFLOW, HANDOVER PIN & FAILURE PENALTY
// ---------------------------------------------------------------------------

function findSellerSubOrder(order: { subOrders?: Array<{ sellerId?: mongoose.Types.ObjectId; [k: string]: unknown }> }, sellerId: string) {
  return (order.subOrders || []).find((s) => String(s.sellerId) === sellerId);
}

export const getSellerOrderDetail: RequestHandler = async (req, res, next) => {
  try {
    const sellerId = req.user!.id;
    const order = (await Order.findById(req.params.orderId).select('+subOrders.handoverSecret').lean()) as any;
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const sellerItems = (order.items || []).filter((i: any) => String(i.sellerId) === sellerId);
    const subOrder = findSellerSubOrder(order, sellerId) as Record<string, unknown> | undefined;
    if (sellerItems.length === 0 && !subOrder) {
      throw new AppError(403, 'FORBIDDEN_ORDER_ACCESS', 'You can only view orders containing your own shop products.');
    }

    const sellerSubtotalPaise = sellerItems.reduce((sum: number, i: any) => sum + i.lineTotalPaise, 0);
    const createdAtMs = new Date(order.createdAt).getTime();
    const confirmDeadlineAt = subOrder?.confirmDeadlineAt || new Date(createdAtMs + 10 * 60 * 1000);
    const readyDeadlineAt = subOrder?.readyDeadlineAt || new Date(createdAtMs + 30 * 60 * 1000);

    // Never expose other shops' items, handoverSecret, or attribute customer deliveryFee to seller revenue
    const sanitizedSubOrder = subOrder ? { ...subOrder, handoverSecret: undefined } : null;

    res.status(200).json({
      success: true,
      data: {
        order: {
          _id: order._id,
          orderReference: order.orderReference,
          createdAt: order.createdAt,
          customerName: order.customerName,
          fulfilmentMethod: order.fulfilmentMethod,
          fulfilmentStatus: order.fulfilmentStatus,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          deliveryStatus: order.deliveryStatus,
          deliveryPartner: order.deliveryPartner
            ? { name: order.deliveryPartner.name, phoneE164: order.deliveryPartner.phoneE164, assignedAt: order.deliveryPartner.assignedAt }
            : null,
          items: sellerItems,
          sellerSubtotalPaise,
          subOrder: sanitizedSubOrder,
          confirmDeadlineAt,
          readyDeadlineAt,
          statusHistory: order.statusHistory,
          returnRequest: order.returnRequest ?? null,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

export const updateSellerSubOrderWorkflow: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        action: z.enum(['confirm', 'preparing', 'ready_for_pickup']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      const rawAction = String(req.body?.action || req.body?.fulfilmentStatus || '');
      if (rawAction === 'delivered') {
        throw new AppError(403, 'DELIVERY_FORBIDDEN', 'Sellers cannot mark customer orders as delivered.');
      }
      throw new AppError(400, 'INVALID_ACTION', 'Valid seller actions are confirm, preparing, or ready_for_pickup.');
    }

    const sellerId = req.user!.id;
    const order = await Order.findById(req.params.orderId);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const sellerItems = order.items.filter((i) => String(i.sellerId) === sellerId);
    if (sellerItems.length === 0) {
      throw new AppError(403, 'FORBIDDEN_ORDER_ACCESS', 'You can only update your own shop sub-orders.');
    }

    let sub = order.subOrders.find((s) => String(s.sellerId) === sellerId);
    if (!sub) {
      const nowMs = new Date(order.createdAt).getTime();
      order.subOrders.push({
        sellerId: new mongoose.Types.ObjectId(sellerId),
        sellerName: order.sellerPickup?.sellerName || 'Quicky Seller',
        subtotalPaise: sellerItems.reduce((sum, i) => sum + i.lineTotalPaise, 0),
        itemCount: sellerItems.reduce((sum, i) => sum + i.quantity, 0),
        prepStatus: 'placed',
        confirmDeadlineAt: new Date(nowMs + 10 * 60 * 1000),
        readyDeadlineAt: new Date(nowMs + 30 * 60 * 1000),
      } as never);
      sub = order.subOrders[order.subOrders.length - 1];
    }

    const now = new Date();
    const { action } = parsed.data;
    if (!sub) throw new AppError(500, 'SUBORDER_INIT_FAILED', 'Could not initialize seller sub-order.');

    const effectiveAction = action === 'confirm' ? 'preparing' : action;
    const isSingleSellerOrder = order.subOrders.length <= 1;
    const myActiveItems = (order.items ?? []).filter((it: any) => {
      const belongs = String(it.sellerId) === sellerId || (!it.sellerId && isSingleSellerOrder);
      return belongs && !INACTIVE_ITEM_STATUSES.has(resolveEffectiveItemStatus(it, order.fulfilmentStatus));
    });

    if (sub.prepStatus === 'cancelled' || myActiveItems.length === 0) {
      throw new AppError(409, 'INVALID_TRANSITION', 'No active items remain for your shop in this order.');
    }

    const postDispatchParentStatuses = new Set([
      'delivery_partner_assigned',
      'out_for_pickup',
      'picked_up',
      'out_for_delivery',
      'delivered',
      'completed',
      'cancelled',
      'delivery_failed',
    ]);
    if (postDispatchParentStatuses.has(order.fulfilmentStatus)) {
      throw new AppError(409, 'INVALID_TRANSITION', `Cannot update preparation status while order is ${order.fulfilmentStatus.replaceAll('_', ' ')}.`);
    }

    let stateChanged = false;
    let shouldTriggerAutoAssign = false;

    if (effectiveAction === 'preparing') {
      if (sub.prepStatus === 'preparing') {
        // Idempotent: repeated confirmation while already preparing does not duplicate history or corrupt state.
        res.status(200).json({
          success: true,
          data: {
            orderId: order._id,
            fulfilmentStatus: order.fulfilmentStatus,
            subOrder: {
              _id: sub._id,
              prepStatus: sub.prepStatus,
              confirmedAt: sub.confirmedAt,
              preparingAt: sub.preparingAt,
              readyAt: sub.readyAt,
            },
          },
        });
        return;
      }
      if (!['placed', 'partially_confirmed', 'confirmed'].includes(sub.prepStatus)) {
        throw new AppError(409, 'INVALID_TRANSITION', `Cannot confirm order from ${sub.prepStatus}.`);
      }

      for (const it of myActiveItems as any[]) {
        const currentItemStatus = resolveEffectiveItemStatus(it, order.fulfilmentStatus);
        if (currentItemStatus !== 'pending_confirmation' && currentItemStatus !== 'confirmed') continue;
        it.itemStatus = 'preparing';
        if (!it.confirmedAt) {
          it.confirmedAt = now;
          it.confirmedBy = new mongoose.Types.ObjectId(sellerId);
        }
        if (!Array.isArray(it.itemStatusHistory)) it.itemStatusHistory = [];
        it.itemStatusHistory.push({
          status: 'preparing',
          changedAt: now,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(sellerId),
          note: 'Seller confirmed order; preparation started automatically.',
        });
      }

      sub.prepStatus = 'preparing';
      if (!sub.confirmedAt) sub.confirmedAt = now;
      if (!sub.preparingAt) sub.preparingAt = now;
      if (!(sub as any).readyDeadlineAt) (sub as any).readyDeadlineAt = new Date(now.getTime() + 20 * 60 * 1000);
      recalculateOrderFromItems(order, now);
      stateChanged = true;
    } else if (effectiveAction === 'ready_for_pickup') {
      if (sub.prepStatus === 'ready_for_pickup') {
        res.status(200).json({
          success: true,
          data: {
            orderId: order._id,
            fulfilmentStatus: order.fulfilmentStatus,
            subOrder: {
              _id: sub._id,
              prepStatus: sub.prepStatus,
              confirmedAt: sub.confirmedAt,
              preparingAt: sub.preparingAt,
              readyAt: sub.readyAt,
            },
          },
        });
        return;
      }
      if (!['confirmed', 'preparing'].includes(sub.prepStatus)) {
        throw new AppError(409, 'INVALID_TRANSITION', 'Confirm and prepare the order before marking Ready for Pickup.');
      }

      for (const it of myActiveItems as any[]) {
        it.itemStatus = 'ready_for_pickup';
        if (!it.confirmedAt) {
          it.confirmedAt = now;
          it.confirmedBy = new mongoose.Types.ObjectId(sellerId);
        }
        if (!Array.isArray(it.itemStatusHistory)) it.itemStatusHistory = [];
        it.itemStatusHistory.push({
          status: 'ready_for_pickup',
          changedAt: now,
          actorType: 'user',
          actorId: new mongoose.Types.ObjectId(sellerId),
          note: 'Seller marked item Ready for Pickup.',
        });
      }

      sub.prepStatus = 'ready_for_pickup';
      if (!sub.confirmedAt) sub.confirmedAt = now;
      if (!sub.preparingAt) sub.preparingAt = now;
      sub.readyAt = now;
      if (!sub.handoverSecret) {
        sub.handoverSecret = randomBytes(24).toString('hex');
      }
      recalculateOrderFromItems(order, now);
      const readiness = evaluateParentOrderReadiness(order as any);
      shouldTriggerAutoAssign =
        order.fulfilmentMethod === 'delivery' && readiness.isEligibleForPartnerAssignment;
      stateChanged = true;
    }

    if (stateChanged) {
      order.statusHistory.push({
        status: order.fulfilmentStatus as any,
        changedAt: now,
        actorType: 'user',
        actorId: new mongoose.Types.ObjectId(sellerId),
        note:
          effectiveAction === 'preparing'
            ? `${sub.sellerName || 'Seller'} confirmed the order — preparation started automatically.`
            : `${sub.sellerName || 'Seller'} marked sub-order Ready for Pickup.`,
      });

      await order.save();

      if (effectiveAction === 'preparing') {
        await notifyUser({
          userId: order.customerId,
          category: 'order',
          title: 'Order Confirmed & Preparing',
          body: `${sub.sellerName || 'Seller'} confirmed your order #${order.orderReference} and has started preparing your items.`,
          orderId: order._id,
          orderReference: order.orderReference,
        });
      }
    }

    if (shouldTriggerAutoAssign) {
      void autoAssignOrderById(order._id).catch(() => null);
    }

    res.status(200).json({
      success: true,
      data: {
        orderId: order._id,
        fulfilmentStatus: order.fulfilmentStatus,
        subOrder: {
          _id: sub._id,
          prepStatus: sub.prepStatus,
          confirmedAt: sub.confirmedAt,
          preparingAt: sub.preparingAt,
          readyAt: sub.readyAt,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getSellerHandoverPin: RequestHandler = async (req, res, next) => {
  try {
    const sellerId = req.user!.id;
    const order = await Order.findById(req.params.orderId).select('+subOrders.handoverSecret');
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const sub = order.subOrders.find((s) => String(s.sellerId) === sellerId);
    if (!sub) throw new AppError(403, 'FORBIDDEN_ORDER_ACCESS', 'Sub-order not found for your shop.');
    if (!['ready_for_pickup', 'picked_up'].includes(sub.prepStatus)) {
      throw new AppError(400, 'NOT_READY_FOR_HANDOVER', 'Mark the order Ready for Pickup before generating a handover PIN.');
    }

    if (!sub.handoverSecret) {
      sub.handoverSecret = randomBytes(24).toString('hex');
      await order.save();
    }

    const { pin, expiresInSeconds } = computeRotatingHandoverPin(sub.handoverSecret);
    res.status(200).json({
      success: true,
      data: {
        orderReference: order.orderReference,
        subOrderId: sub._id,
        handoverPin: pin,
        expiresInSeconds,
        verifiedAt: sub.handoverVerifiedAt ?? null,
        deliveryPartner: order.deliveryPartner
          ? { name: order.deliveryPartner.name, phoneE164: order.deliveryPartner.phoneE164 }
          : null,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const verifySellerHandover: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        pin: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit handover PIN.'),
        deliveryPartnerId: z.string().trim().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_PIN', parsed.error.issues[0]?.message || 'Invalid handover PIN.');

    const sellerId = req.user!.id;
    const order = await Order.findById(req.params.orderId).select('+subOrders.handoverSecret');
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const sub = order.subOrders.find((s) => String(s.sellerId) === sellerId);
    if (!sub) throw new AppError(403, 'FORBIDDEN_ORDER_ACCESS', 'Sub-order not found for your shop.');
    if (sub.handoverVerifiedAt) {
      throw new AppError(409, 'HANDOVER_ALREADY_VERIFIED', 'Handover has already been verified for this sub-order.');
    }
    if (!sub.handoverSecret || !verifyRotatingHandoverPin(sub.handoverSecret, parsed.data.pin)) {
      throw new AppError(400, 'HANDOVER_PIN_MISMATCH', 'Handover PIN is invalid or expired.');
    }

    const now = new Date();
    sub.handoverVerifiedAt = now;
    sub.handoverVerifiedBy = new mongoose.Types.ObjectId(sellerId);
    if (parsed.data.deliveryPartnerId && mongoose.isValidObjectId(parsed.data.deliveryPartnerId)) {
      sub.handoverPartnerId = new mongoose.Types.ObjectId(parsed.data.deliveryPartnerId);
    } else if (order.deliveryPartner?.userId) {
      sub.handoverPartnerId = order.deliveryPartner.userId;
    }
    sub.prepStatus = 'picked_up';
    sub.pickedUpAt = now;
    await order.save();

    await writeAudit({
      actorId: sellerId,
      action: 'seller.handover_verified',
      resourceType: 'Order',
      resourceId: String(order._id),
      metadata: {
        orderReference: order.orderReference,
        subOrderId: String(sub._id),
        partnerId: sub.handoverPartnerId ? String(sub.handoverPartnerId) : null,
      },
    });

    res.status(200).json({
      success: true,
      data: {
        verified: true,
        handoverVerifiedAt: now,
        subOrderId: sub._id,
        prepStatus: sub.prepStatus,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const reportSellerHandoverFailure: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z
      .object({
        reason: z.string().trim().min(5, 'Provide the reason for handover failure.').max(500),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_REASON', parsed.error.issues[0]?.message || 'Reason required.');

    const order = await Order.findById(req.params.orderId);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const targetSellerId = req.user!.role === 'seller' ? req.user!.id : String(req.body.sellerId || '');
    const sub: any = order.subOrders.find((s) => String(s.sellerId) === targetSellerId);
    if (!sub) throw new AppError(404, 'SUBORDER_NOT_FOUND', 'Seller sub-order not found.');
    if (sub.prepStatus === 'handover_failed') {
      throw new AppError(409, 'ALREADY_RECORDED', 'Handover failure was already recorded for this sub-order.');
    }

    const now = new Date();
    sub.prepStatus = 'handover_failed';
    sub.handoverFailedAt = now;
    sub.handoverFailureReason = parsed.data.reason;
    await order.save();

    // Confirmed rule: 50% penalty on confirmed item subtotal + applicable delivery charge borne by Seller + rating decrease
    const fiftyPercentPenaltyPaise = Math.round(sub.subtotalPaise * 0.5);
    const deliveryChargePaise = order.deliveryFeePaise || 0;
    const totalPenaltyPaise = fiftyPercentPenaltyPaise + deliveryChargePaise;

    const penalty = await PenaltyLedger.create({
      orderId: order._id,
      orderReference: order.orderReference,
      city: sub.city || order.address?.city || order.sellerPickup?.city || 'Damoh',
      partyType: 'seller',
      partyId: sub.sellerId,
      partyName: sub.sellerName || order.sellerPickup?.sellerName || 'Quicky Seller',
      penaltyAmountPaise: totalPenaltyPaise,
      reason: `Seller handover failure (50% penalty + delivery charge): ${parsed.data.reason}`,
      faultType: 'seller_fault',
      cityAdminId: new mongoose.Types.ObjectId(req.user!.id),
      settlementStatus: 'SELLER_PENALTY_PENDING',
    });

    const seller: any = await Seller.findOne({ userId: sub.sellerId });
    if (seller) {
      const currentAvg = seller.rating?.average ?? 5;
      seller.rating = {
        average: Math.max(1, Number((currentAvg - 0.2).toFixed(2))),
        totalRatings: seller.rating?.totalRatings ?? 0,
        pickupFailureCount: (seller.rating?.pickupFailureCount ?? 0) + 1,
        count: seller.rating?.count ?? 0,
        penaltyDeductions: (seller.rating?.penaltyDeductions ?? 0) + 1,
      };
      await seller.save();
    }

    await notifyUser({
      userId: order.customerId,
      category: 'order',
      title: `Order update #${order.orderReference}`,
      body: 'Some items in your order are currently unavailable. Our team is updating your order and refund where applicable.',
      orderId: order._id,
      orderReference: order.orderReference,
    });
    await notifyUser({
      userId: sub.sellerId,
      category: 'seller_settlement',
      title: `Handover failure penalty recorded (#${order.orderReference})`,
      body: `Penalty of ₹${(totalPenaltyPaise / 100).toFixed(2)} (50% item penalty + delivery charge) recorded and shop rating adjusted.`,
      orderId: order._id,
      orderReference: order.orderReference,
    });

    res.status(200).json({
      success: true,
      data: {
        subOrderId: sub._id,
        prepStatus: sub.prepStatus,
        penaltyAmountPaise: totalPenaltyPaise,
        deliveryPartnerPayoutPaise: order.deliveryPartnerPayoutPaise ?? deliveryChargePaise,
        penaltyId: penalty._id,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// 5. RETURNS & REFUNDS COORDINATION (PHASE 10)
// ---------------------------------------------------------------------------

const RETURN_STATUSES = [
  'return_requested',
  'return_rejected',
  'return_accepted',
  'return_partner_assigned',
  'return_picked_up',
  'return_delivered_to_seller',
  'ready_for_refund',
  'refund_completed',
] as const;

export const listSellerReturns: RequestHandler = async (req, res, next) => {
  try {
    const sellerId = req.user!.id;
    const orders = (await Order.find({
      'items.sellerId': new mongoose.Types.ObjectId(sellerId),
      $or: [{ fulfilmentStatus: { $in: RETURN_STATUSES } }, { 'returnRequest.requestedAt': { $exists: true } }],
    })
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean()) as any[];

    const items = orders.map((order) => {
      const sellerItems = (order.items || []).filter((i: any) => String(i.sellerId) === sellerId);
      const sub = (order.subOrders || []).find((s: any) => String(s.sellerId) === sellerId);
      return {
        orderId: order._id,
        orderReference: order.orderReference,
        fulfilmentStatus: order.fulfilmentStatus,
        paymentStatus: order.paymentStatus,
        items: sellerItems,
        sellerSubtotalPaise: sellerItems.reduce((s: number, i: any) => s + i.lineTotalPaise, 0),
        returnRequest: order.returnRequest ?? null,
        returnReceivedAt: sub?.returnReceivedAt ?? null,
        returnRefusedAt: sub?.returnRefusedAt ?? null,
        returnRefusalReason: sub?.returnRefusalReason ?? null,
        updatedAt: order.updatedAt,
      };
    });

    res.status(200).json({ success: true, data: { items } });
  } catch (err) {
    next(err);
  }
};

export const confirmSellerReturnReceived: RequestHandler = async (req, res, next) => {
  try {
    const sellerId = req.user!.id;
    const order = await Order.findById(req.params.orderId);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (!order.items.some((i) => String(i.sellerId) === sellerId)) {
      throw new AppError(403, 'FORBIDDEN_ORDER_ACCESS', 'You can only confirm returns for your own shop.');
    }
    if (!['return_picked_up', 'return_delivered_to_seller', 'return_partner_assigned', 'return_accepted'].includes(order.fulfilmentStatus)) {
      throw new AppError(409, 'INVALID_RETURN_STATE', `Return cannot be marked received while status is ${order.fulfilmentStatus}.`);
    }

    const now = new Date();
    let sub = order.subOrders.find((s) => String(s.sellerId) === sellerId);
    if (!sub) {
      const sellerItems = order.items.filter((i) => String(i.sellerId) === sellerId);
      order.subOrders.push({
        sellerId: new mongoose.Types.ObjectId(sellerId),
        sellerName: order.sellerPickup?.sellerName || 'Quicky Seller',
        subtotalPaise: sellerItems.reduce((sum, i) => sum + i.lineTotalPaise, 0),
        itemCount: sellerItems.reduce((sum, i) => sum + i.quantity, 0),
        prepStatus: 'picked_up',
      } as never);
      sub = order.subOrders[order.subOrders.length - 1];
    }
    if (sub) {
      sub.returnReceivedAt = now;
      sub.returnReceivedBy = new mongoose.Types.ObjectId(sellerId);
    }
    if (order.fulfilmentStatus !== 'return_delivered_to_seller') {
      order.fulfilmentStatus = 'return_delivered_to_seller';
    }
    order.statusHistory.push({
      status: 'return_delivered_to_seller',
      actorId: new mongoose.Types.ObjectId(sellerId),
      actorRole: 'seller',
      note: 'Seller confirmed returned item received. Awaiting City Admin final verification and refund approval.',
      timestamp: now,
    } as never);
    await order.save();

    await writeAudit({
      actorId: sellerId,
      action: 'seller.return_received',
      resourceType: 'Order',
      resourceId: String(order._id),
      metadata: { orderReference: order.orderReference },
    });

    res.status(200).json({
      success: true,
      message: 'Return receipt confirmed. City Admin has been notified for final verification and refund approval.',
      data: { orderId: order._id, fulfilmentStatus: order.fulfilmentStatus, returnReceivedAt: now },
    });
  } catch (err) {
    next(err);
  }
};

export const refuseSellerReturnReceipt: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z.object({ reason: z.string().trim().min(5, 'Provide a reason for refusing/flagging the return.').max(500) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_REASON', parsed.error.issues[0]?.message || 'Reason required.');

    const sellerId = req.user!.id;
    const order = await Order.findById(req.params.orderId);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (!order.items.some((i) => String(i.sellerId) === sellerId)) {
      throw new AppError(403, 'FORBIDDEN_ORDER_ACCESS', 'You can only update returns for your own shop.');
    }

    const now = new Date();
    const sub = order.subOrders.find((s) => String(s.sellerId) === sellerId);
    if (sub) {
      sub.returnRefusedAt = now;
      sub.returnRefusalReason = parsed.data.reason;
    }
    order.internalNotes.push(`Seller refused/flagged return receipt: ${parsed.data.reason} (refund held & partner duty unresolved until City Admin review)`);
    await order.save();

    await writeAudit({
      actorId: sellerId,
      action: 'seller.return_refused',
      resourceType: 'Order',
      resourceId: String(order._id),
      metadata: { reason: parsed.data.reason, refundOnHold: true, partnerDutyUnresolved: true },
    });

    res.status(200).json({
      success: true,
      message: 'City Admin has been notified. Refund is on hold and delivery partner duty remains unresolved pending City Admin review.',
      data: { orderId: order._id, returnRefusedAt: now, refundOnHold: true },
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// 6. SELLER NOTIFICATIONS CENTRE (PHASE 13 — 3-DAY RECENT + HISTORY)
// ---------------------------------------------------------------------------

export const listSellerNotifications: RequestHandler = async (req, res, next) => {
  try {
    const scope = String(req.query.scope || 'recent');
    const query: Record<string, unknown> = { userId: req.user!.id };
    if (scope === 'recent') {
      query.createdAt = { $gte: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) };
    }
    const [items, unreadCount] = await Promise.all([
      CustomerNotification.find(query).sort({ createdAt: -1 }).limit(100).lean(),
      CustomerNotification.countDocuments({ userId: req.user!.id, readAt: null }),
    ]);

    res.status(200).json({ success: true, data: { items, unreadCount, scope } });
  } catch (err) {
    next(err);
  }
};

export const markSellerNotificationRead: RequestHandler = async (req, res, next) => {
  try {
    const item = await CustomerNotification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!.id },
      { $set: { readAt: new Date() } },
      { new: true },
    );
    if (!item) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
    res.status(200).json({ success: true, data: { notification: item } });
  } catch (err) {
    next(err);
  }
};

export const markAllSellerNotificationsRead: RequestHandler = async (req, res, next) => {
  try {
    await CustomerNotification.updateMany({ userId: req.user!.id, readAt: null }, { $set: { readAt: new Date() } });
    res.status(200).json({ success: true, data: { readAll: true } });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// 7. SELLER SUPPORT TICKETS (PHASE 14 — CONNECTED TO EXISTING SupportTicket)
// ---------------------------------------------------------------------------

const createSellerTicketSchema = z.object({
  category: z.enum(['seller_dispute', 'delivery_dispute', 'customer_claim', 'payout_query', 'policy_help', 'other']).default('other'),
  priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
  subject: z.string().trim().min(4, 'Subject is required.').max(200),
  description: z.string().trim().min(10, 'Please describe the issue in detail.').max(3000),
  relatedOrderReference: z.string().trim().max(64).optional(),
  attachments: z.array(z.string().trim().max(1000)).max(5).default([]),
});

export const listSellerSupportTickets: RequestHandler = async (req, res, next) => {
  try {
    const tickets = await SupportTicket.find({ sellerId: req.user!.id }).sort({ updatedAt: -1 }).limit(50).lean();
    res.status(200).json({ success: true, data: { tickets } });
  } catch (err) {
    next(err);
  }
};

export const createSellerSupportTicket: RequestHandler = async (req, res, next) => {
  try {
    const parsed = createSellerTicketSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_TICKET', parsed.error.issues[0]?.message || 'Invalid support ticket.');

    const [user, seller] = await Promise.all([
      User.findById(req.user!.id).lean(),
      Seller.findOne({ userId: req.user!.id }).lean(),
    ]);
    const city = seller?.pickupAddress?.city || user?.assignedCity || 'Damoh';
    const sellerName = seller?.supplierDetails?.storeDisplayName || seller?.supplierDetails?.shgName || user?.name || 'Quicky Seller';
    const ticketReference = `TKT-${Date.now().toString(36).toUpperCase()}-${randomInt(100, 999)}`;

    const ticket = await SupportTicket.create({
      ticketReference,
      city,
      requesterRole: 'seller',
      sellerId: new mongoose.Types.ObjectId(req.user!.id),
      sellerName,
      sellerPhone: user?.phoneE164 || '',
      category: parsed.data.category,
      priority: parsed.data.priority,
      status: 'open',
      relatedOrderReference: parsed.data.relatedOrderReference?.toUpperCase(),
      relatedParty: { partyType: 'seller', name: sellerName, phoneE164: user?.phoneE164 },
      subject: parsed.data.subject,
      description: parsed.data.description,
      attachments: parsed.data.attachments,
      timeline: [
        {
          senderRole: 'seller',
          senderName: sellerName,
          message: parsed.data.description,
          timestamp: new Date(),
        },
      ],
    });

    res.status(201).json({ success: true, data: { ticket } });
  } catch (err) {
    next(err);
  }
};

export const getSellerSupportTicketDetail: RequestHandler = async (req, res, next) => {
  try {
    const ticket = await SupportTicket.findOne({ _id: req.params.ticketId, sellerId: req.user!.id }).lean();
    if (!ticket) throw new AppError(404, 'TICKET_NOT_FOUND', 'Support ticket not found.');
    res.status(200).json({ success: true, data: { ticket } });
  } catch (err) {
    next(err);
  }
};

export const replySellerSupportTicket: RequestHandler = async (req, res, next) => {
  try {
    const parsed = z.object({ message: z.string().trim().min(2, 'Reply message cannot be empty.').max(2000) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'INVALID_REPLY', parsed.error.issues[0]?.message || 'Invalid reply.');

    const ticket = await SupportTicket.findOne({ _id: req.params.ticketId, sellerId: req.user!.id });
    if (!ticket) throw new AppError(404, 'TICKET_NOT_FOUND', 'Support ticket not found.');

    ticket.timeline.push({
      senderRole: 'seller',
      senderName: ticket.sellerName || 'Seller',
      message: parsed.data.message,
      timestamp: new Date(),
    });
    await ticket.save();

    res.status(200).json({ success: true, data: { ticket } });
  } catch (err) {
    next(err);
  }
};
