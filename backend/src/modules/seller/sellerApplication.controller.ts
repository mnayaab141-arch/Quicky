import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { Seller } from '../../models/Seller.js';
import { getCategorySelection } from '../catalog/categoryMaster.js';
import { SellerApplication } from './sellerApplication.model.js';
import { createSellerApplicationSchema, sellerApplicationPageQuerySchema, sellerApplicationReviewSchema } from './sellerApplication.schemas.js';

function cityScope(req: Parameters<RequestHandler>[0]): string {
  const city = req.user?.assignedCity?.trim();
  if (!city) throw new AppError(403, 'CITY_SCOPE_REQUIRED', 'This City Admin account has no assigned city.');
  return city;
}

function cityFilter(city: string): RegExp {
  return new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

export const submitSellerApplication: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const input = createSellerApplicationSchema.parse(req.body);
  const category = getCategorySelection(input.categoryId, input.subcategoryId, input.productType);
  if (!category) throw new AppError(400, 'INVALID_CATEGORY_HIERARCHY', 'Choose a category and subcategory from the shared category master.');

  const applicant = await User.findById(userId).select('_id phoneE164 phone name role status assignedCity').lean();
  if (!applicant || applicant.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is unavailable.');
  }
  if (applicant.role !== 'customer' && applicant.role !== 'seller') {
    throw new AppError(409, 'ROLE_CONFLICT', 'This account cannot apply as a seller.');
  }

  const applicantPhone = applicant.phoneE164 || applicant.phone || input.phone;

  // Prevent duplicate pending application for the same user
  const existingPending = await SellerApplication.findOne({
    sellerId: applicant._id,
    status: { $in: ['pending', 'needs_info'] },
  }).lean();
  if (existingPending) {
    throw new AppError(409, 'APPLICATION_ALREADY_PENDING', 'You already have a seller application under review.');
  }

  // Link Seller draft profile to the SAME Quicky user — remains PENDING_VERIFICATION until City Admin approves
  await Seller.findOneAndUpdate(
    { userId: applicant._id },
    {
      $set: {
        userId: applicant._id,
        status: applicant.role === 'seller' ? 'ACTIVE' : 'PENDING_VERIFICATION',
        stepCompleted: 4,
        isOnboardingComplete: false,
        supplierDetails: {
          shgName: input.shgName || 'Local Shop',
          shgLeaderName: input.representative || applicant.name || 'Shop Owner',
          numberOfMembers: 1,
          category: input.categoryId === 'food-items' ? 'FOOD' : 'HANDICRAFT',
          isFoodSeller: input.categoryId === 'food-items',
          district: input.city,
        },
        pickupAddress: {
          streetAddress: input.address || 'Market Hub',
          locality: input.city,
          city: input.city,
          state: 'Madhya Pradesh',
          pincode: '470661',
        },
      },
    },
    { upsert: true, new: true },
  );

  const application = await SellerApplication.create({
    shgName: input.shgName,
    representative: input.representative,
    phoneE164: applicantPhone,
    city: input.city,
    registeredAddress: input.address,
    primaryCategoryId: category.categoryId,
    primaryCategoryName: category.categoryName,
    primarySubcategoryId: category.subcategoryId,
    primarySubcategoryName: category.subcategoryName,
    primaryProductType: category.productType,
    primaryClassificationStatus: 'classified',
    status: 'pending',
    sellerId: applicant._id,
    ...(input.fssaiRegistrationNumber ? {
      fssaiRegistrationNumber: input.fssaiRegistrationNumber,
      fssaiStatus: 'pending',
    } : { fssaiStatus: 'not_required' }),
  });

  sendData(res, {
    status: application.status,
    sellerId: applicant._id.toString(),
    applicationId: application.id,
    message: 'Your Quicky Seller application has been submitted and is pending City Admin approval.',
  }, 201);
};

export const getMySellerApplication: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const user = await User.findById(userId).select('_id phoneE164 role assignedCity').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');

  const application = await SellerApplication.findOne({
    $or: [{ sellerId: user._id }, ...(user.phoneE164 ? [{ phoneE164: user.phoneE164 }] : [])],
  })
    .sort({ createdAt: -1 })
    .lean();

  sendData(res, {
    hasApplication: Boolean(application),
    role: user.role,
    isApprovedSeller: user.role === 'seller',
    application: application
      ? {
          id: application._id.toString(),
          shgName: application.shgName,
          representative: application.representative,
          city: application.city,
          status: application.status,
          reviewNote: application.reviewNote ?? null,
          reviewedAt: application.reviewedAt ?? null,
          createdAt: application.createdAt,
        }
      : null,
  });
};

export const listSellerApplications: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = sellerApplicationPageQuerySchema.parse(req.query);
  const filter = { city: cityFilter(city), ...(query.status ? { status: query.status } : {}) };
  const [applications, total] = await Promise.all([
    SellerApplication.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    SellerApplication.countDocuments(filter),
  ]);
  sendPage(res, applications, query.page, query.limit, total);
};

export const reviewSellerApplication: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { applicationId } = z.object({ applicationId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { decision, note, fssaiDecision } = sellerApplicationReviewSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let result: { applicationId: string; status: string; sellerId?: string } | undefined;

  try {
    result = await session.withTransaction(async () => {
      const application = await SellerApplication.findOne({ _id: applicationId, city: cityFilter(city) }).session(session);
      if (!application) throw new AppError(404, 'NOT_FOUND', 'Seller application not found in your assigned city.');
      if (application.status !== 'pending' && application.status !== 'needs_info') {
        throw new AppError(409, 'APPLICATION_ALREADY_REVIEWED', 'This seller application has already been decided.');
      }
      const isFoodSeller =
        application.primaryCategoryId === 'food-items' ||
        application.primaryCategoryId === 'food' ||
        application.primaryCategoryName?.toUpperCase() === 'FOOD' ||
        application.fssaiStatus === 'pending' ||
        Boolean(application.fssaiRegistrationNumber);
      if (decision === 'approved' && isFoodSeller) {
        if (fssaiDecision !== 'verified') {
          throw new AppError(409, 'FSSAI_VERIFICATION_REQUIRED', 'Verify the seller’s FSSAI details before approving a food seller.');
        }
        const linkedSeller = application.sellerId
          ? await Seller.findOne({ userId: application.sellerId }).select('supplierDetails.fssaiNumber').session(session).lean()
          : null;
        const fssaiNum = (application.fssaiRegistrationNumber || linkedSeller?.supplierDetails?.fssaiNumber || '').trim();
        if (!/^\d{14}$/.test(fssaiNum)) {
          throw new AppError(409, 'FSSAI_VERIFICATION_REQUIRED', 'A valid 14-digit FSSAI license number is required before approving a food seller.');
        }
      }

      let sellerId: string | undefined;
      if (decision === 'approved') {
        const existingUser = application.sellerId
          ? await User.findById(application.sellerId).session(session)
          : await User.findOne({ phoneE164: application.phoneE164 }).session(session);
        if (existingUser && existingUser.status !== 'active') {
          throw new AppError(409, 'ACCOUNT_DISABLED', 'The applicant account is disabled and cannot be approved.');
        }
        if (existingUser && existingUser.role !== 'customer' && existingUser.role !== 'seller') {
          throw new AppError(409, 'ROLE_CONFLICT', 'This account already holds a different role.');
        }
        if (existingUser?.role === 'seller' && existingUser.assignedCity && !cityFilter(city).test(existingUser.assignedCity)) {
          throw new AppError(409, 'CITY_ASSIGNMENT_CONFLICT', 'This seller account is already assigned to another city.');
        }
        const seller = existingUser
          ? await User.findByIdAndUpdate(
              existingUser._id,
              { $set: { role: 'seller', assignedCity: city } },
              { new: true, session, runValidators: true },
            )
          : await User.findOneAndUpdate(
              { phoneE164: application.phoneE164 },
              { $set: { role: 'seller', assignedCity: city }, $setOnInsert: { phoneE164: application.phoneE164, name: application.representative } },
              { upsert: true, new: true, session, runValidators: true, setDefaultsOnInsert: true },
            );
        if (!seller) throw new AppError(500, 'INTERNAL_ERROR', 'The seller account could not be provisioned.');
        sellerId = seller.id;
        application.sellerId = seller._id;

        await Seller.findOneAndUpdate(
          { userId: seller._id },
          {
            $set: {
              userId: seller._id,
              status: 'ACTIVE',
              isOnboardingComplete: true,
            },
          },
          { upsert: true, new: true, session },
        );
      } else if (application.sellerId && decision === 'rejected') {
        await Seller.updateOne(
          { userId: application.sellerId },
          { $set: { status: 'REJECTED' } },
          { session },
        );
      }

      application.status = decision;
      if (isFoodSeller && fssaiDecision) application.fssaiStatus = fssaiDecision;
      application.reviewNote = note ?? null;
      application.reviewedBy = new mongoose.Types.ObjectId(actorId);
      application.reviewedAt = new Date();
      await application.save({ session });
      await AuditLog.create([{
        actorId,
        action: `seller_application.${decision}`,
        resourceType: 'seller_application',
        resourceId: application.id,
        metadata: {
          city,
          ...(sellerId ? { sellerId } : {}),
          ...(isFoodSeller ? { fssaiStatus: application.fssaiStatus } : {}),
        },
      }], { session });
      return { applicationId: application.id, status: application.status, ...(sellerId ? { sellerId } : {}) };
    });
  } finally {
    await session.endSession();
  }

  if (!result) throw new AppError(500, 'INTERNAL_ERROR', 'The seller application review could not be recorded.');
  sendData(res, result);
};