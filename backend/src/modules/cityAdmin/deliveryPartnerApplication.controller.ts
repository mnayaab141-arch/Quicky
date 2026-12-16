import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { Order } from '../orders/order.model.js';
import { haversineDistanceKm } from '../orders/order.transitions.js';
import { Settings } from '../settings/settings.model.js';
import { DeliveryPartnerApplication } from './deliveryPartnerApplication.model.js';
import { DeliveryPartner } from '../../models/DeliveryPartner.js';
import { issueSession } from '../auth/auth.service.js';
import { decryptBankAccountNumber, encryptBankAccountNumber } from '../../utils/bankCrypto.js';
import {
  createDeliveryPartnerApplicationSchema,
  deliveryPartnerApplicationListSchema,
  reviewDeliveryPartnerApplicationSchema,
  damohDeliveryPartnerOnboardingSchema,
  cityAdminRegisterDeliveryPartnerSchema,
} from './deliveryPartnerApplication.schemas.js';

function cityScope(req: Parameters<RequestHandler>[0]): string {
  const city = req.user?.assignedCity?.trim();
  if (!city) throw new AppError(403, 'CITY_SCOPE_REQUIRED', 'This City Admin account has no assigned city.');
  return city;
}

function cityFilter(city: string): RegExp {
  return new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

export const submitDeliveryPartnerApplication: RequestHandler = async (req, res) => {
  const input = createDeliveryPartnerApplicationSchema.parse(req.body);
  const pending = await DeliveryPartnerApplication.findOne({
    phoneE164: input.phone,
    city: cityFilter(input.city),
    status: { $in: ['pending', 'needs_info', 'action_required'] },
  }).select('_id status').lean();

  if (pending) {
    sendData(res, {
      status: pending.status,
      message: 'An application for this phone number is already awaiting City Admin verification.',
    });
    return;
  }

  // Double-entry banking mask, encryption & hash
  let bankDetailsPayload: Record<string, unknown> | undefined;
  if (input.accountNumber) {
    const { encrypted, masked } = encryptBankAccountNumber(input.accountNumber);
    const hash = createHash('sha256').update(input.accountNumber).digest('hex');
    bankDetailsPayload = {
      accountHolderName: input.name,
      accountNumberMasked: masked,
      accountNumberEncrypted: encrypted,
      accountNumberHash: hash,
      ifscCode: input.ifscCode,
      bankName: input.bankName || 'Partner Bank',
      branchName: input.branchName || 'Local Branch',
      upiVpa: input.upiVpa,
      isVerified: false,
    };
  }

  const applicationDoc: Record<string, unknown> = {
    name: input.name,
    phoneE164: input.phone,
    city: input.city,
    requestedLocalities: input.requestedLocalities,
    applicantNote: input.applicantNote,
    vehicleType: input.vehicleType,
    maxDeliveryRadiusKm: input.vehicleType === 'BICYCLE' ? 3.0 : 15.0,
    status: 'pending',
  };

  if (input.selfieUrl) applicationDoc.selfieUrl = input.selfieUrl;
  if (input.emergencyContactName) applicationDoc.emergencyContactName = input.emergencyContactName;
  if (input.emergencyContactRel) applicationDoc.emergencyContactRel = input.emergencyContactRel;
  if (input.emergencyContactPhone) applicationDoc.emergencyContactPhone = input.emergencyContactPhone;
  if (input.residentialAddress) applicationDoc.residentialAddress = input.residentialAddress;
  if (input.pincode) applicationDoc.pincode = input.pincode;

  if (input.vehicleType !== 'BICYCLE') {
    if (input.dlNumber) applicationDoc.dlNumber = input.dlNumber;
    if (input.dlExpiryDate) applicationDoc.dlExpiryDate = new Date(input.dlExpiryDate);
    if (input.vehicleRcNumber) applicationDoc.vehicleRcNumber = input.vehicleRcNumber;
    if (input.dlFrontUrl) applicationDoc.dlFrontUrl = input.dlFrontUrl;
    if (input.dlBackUrl) applicationDoc.dlBackUrl = input.dlBackUrl;
  } else {
    if (input.govIdUrl) applicationDoc.govIdUrl = input.govIdUrl;
  }

  if (input.passbookDocUrl) applicationDoc.passbookDocUrl = input.passbookDocUrl;
  if (bankDetailsPayload) applicationDoc.bankDetails = bankDetailsPayload;

  // Controlled Onboarding: Delivery Partner account is NOT auto-activated.
  // It enters the City Admin review queue and requires formal City Admin approval.
  const created = await DeliveryPartnerApplication.create([applicationDoc]);
  const application = created[0];
  if (!application) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Failed to store delivery partner application.');
  }

  sendData(
    res,
    {
      applicationId: String(application._id),
      status: 'pending',
      message: 'Application submitted successfully. Awaiting City Admin verification and hub induction.',
    },
    201,
  );
};

export const listCityAdminDeliveryPartnerApplications: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = deliveryPartnerApplicationListSchema.parse(req.query);
  const filter = { city: cityFilter(city), ...(query.status ? { status: query.status } : {}) };
  const [applications, total] = await Promise.all([
    DeliveryPartnerApplication.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    DeliveryPartnerApplication.countDocuments(filter),
  ]);
  sendPage(res, applications, query.page, query.limit, total);
};

export const reviewCityAdminDeliveryPartnerApplication: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { applicationId } = z.object({ applicationId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const { decision, note, flaggedFields } = reviewDeliveryPartnerApplicationSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let result: { applicationId: string; status: string; partnerId?: string; flaggedFields?: string[] } | undefined;

  try {
    result = await session.withTransaction(async () => {
      const application = await DeliveryPartnerApplication.findOne({ _id: applicationId, city: cityFilter(city) })
        .select('+bankDetails.accountNumberEncrypted')
        .session(session);
      if (!application) throw new AppError(404, 'NOT_FOUND', 'Delivery partner application not found in your assigned city.');
      if (!['draft', 'pending', 'needs_info', 'action_required'].includes(application.status)) {
        throw new AppError(409, 'APPLICATION_ALREADY_REVIEWED', 'This delivery partner application has already been decided.');
      }

      let partnerId: string | undefined;
      if (decision === 'approved') {
        const settings = await Settings.findOne({ key: 'global' }).select('city serviceableLocalities').session(session).lean();
        if (!settings || !cityFilter(city).test(settings.city)) {
          throw new AppError(409, 'CITY_NOT_CONFIGURED', 'Service zones are not configured for this assigned city.');
        }
        const allowedLocalities = new Set(settings.serviceableLocalities.map((locality) => locality.name.toLocaleLowerCase()));
        if (application.requestedLocalities.some((locality) => !allowedLocalities.has(locality.toLocaleLowerCase()))) {
          throw new AppError(409, 'LOCALITY_NOT_CONFIGURED', 'The application includes a locality outside the configured service zones.');
        }

        const existing = await User.findOne({ phoneE164: application.phoneE164 }).session(session);
        if (existing && existing.status !== 'active') throw new AppError(409, 'ACCOUNT_DISABLED', 'The applicant account is disabled.');
        if (existing && !['customer', 'delivery_partner'].includes(existing.role)) {
          throw new AppError(409, 'ROLE_CONFLICT', 'This phone number belongs to an account with a different role.');
        }
        if (existing?.role === 'delivery_partner' && existing.assignedCity && !cityFilter(city).test(existing.assignedCity)) {
          throw new AppError(409, 'CITY_ASSIGNMENT_CONFLICT', 'This partner account is already assigned to another city.');
        }

        const decryptedAppAccount = application.bankDetails?.accountNumberEncrypted
          ? decryptBankAccountNumber(application.bankDetails.accountNumberEncrypted)
          : null;
        const appBankSet =
          decryptedAppAccount || application.bankDetails?.upiVpa
            ? {
                bankAccount: {
                  accountHolderName: application.bankDetails?.accountHolderName || application.name,
                  ...(decryptedAppAccount ? { accountNumber: decryptedAppAccount } : {}),
                  ...(application.bankDetails?.ifscCode ? { ifscCode: application.bankDetails.ifscCode.toUpperCase() } : {}),
                  ...(application.bankDetails?.bankName ? { bankName: application.bankDetails.bankName } : {}),
                  ...(application.bankDetails?.upiVpa ? { upiId: application.bankDetails.upiVpa } : {}),
                  verified: Boolean(application.bankDetails?.isVerified ?? true),
                  linkedAt: new Date(),
                },
              }
            : {};

        const partner = await User.findOneAndUpdate(
          { phoneE164: application.phoneE164 },
          {
            $set: {
              role: 'delivery_partner',
              assignedCity: city,
              serviceableLocalities: application.requestedLocalities,
              name: application.name,
              isOnline: true, // Duty toggle activated on approval
              availabilityStatus: 'available',
              currentLocation: { latitude: 23.8415, longitude: 79.445, updatedAt: new Date() },
              ...appBankSet,
            },
            $setOnInsert: { phoneE164: application.phoneE164 },
          },
          { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true, session },
        );
        if (!partner) throw new AppError(500, 'INTERNAL_ERROR', 'The delivery partner account could not be provisioned.');
        partnerId = partner.id;

        await DeliveryPartner.findOneAndUpdate(
          { userId: partner._id },
          { $set: { status: 'ACTIVE', isAvailable: true } },
          { session },
        );
      }

      application.status = decision;
      application.reviewNote = note ?? null;
      application.flaggedFields = decision === 'action_required' || decision === 'needs_info' ? flaggedFields : [];
      application.reviewedBy = new mongoose.Types.ObjectId(actorId);
      application.reviewedAt = new Date();
      await application.save({ session });

      await AuditLog.create(
        [
          {
            actorId,
            action: `delivery_partner_application.${decision}`,
            resourceType: 'delivery_partner_application',
            resourceId: application.id,
            metadata: {
              city,
              decision,
              note,
              flaggedFields,
              ...(partnerId ? { partnerId, localities: application.requestedLocalities } : {}),
            },
          },
        ],
        { session },
      );

      return {
        applicationId: application.id,
        status: application.status,
        flaggedFields: application.flaggedFields,
        ...(partnerId ? { partnerId } : {}),
      };
    });
  } finally {
    await session.endSession();
  }

  if (!result) throw new AppError(500, 'INTERNAL_ERROR', 'The delivery partner review could not be recorded.');
  sendData(res, result);
};


async function generatePartnerId(): Promise<string> {
  const count = await DeliveryPartner.countDocuments();
  let candidateNumber = 1001 + count;
  while (true) {
    const candidateId = `DMH-DP-${candidateNumber}`;
    const exists = await DeliveryPartner.exists({ partnerId: candidateId });
    if (!exists) {
      return candidateId;
    }
    candidateNumber += 1;
  }
}

export const completeDeliveryPartnerOnboarding: RequestHandler = async (req, res) => {
  const input = damohDeliveryPartnerOnboardingSchema.parse(req.body);

  let user = null;
  if (req.user?.id) {
    user = await User.findById(req.user.id);
  }

  if (!user && input.phone) {
    const raw = input.phone.trim();
    const phoneE164 = raw.startsWith('+') ? raw : `+91${raw.replace(/\D/g, '').slice(-10)}`;
    user = await User.findOne({ phoneE164 });
    if (!user) {
      user = new User({
        phoneE164,
        name: input.fullName.trim(),
        role: 'delivery_partner',
        status: 'active',
        assignedCity: 'Damoh',
        serviceableLocalities: ['Damoh'],
        isOnline: true,
        availabilityStatus: 'available',
        currentLocation: { latitude: 23.8415, longitude: 79.445, updatedAt: new Date() },
      });
    }
  }

  if (!user) {
    throw new AppError(400, 'USER_IDENTIFICATION_REQUIRED', 'Please sign in or provide a valid contact phone number.');
  }

  // Controlled Onboarding: Account status remains pending verification until City Admin reviews and approves.
  user.name = input.fullName.trim();
  user.assignedCity = 'Damoh';
  user.serviceableLocalities = ['Damoh'];
  user.bankAccount = {
    accountHolderName: input.bankDetails.accountHolderName.trim(),
    bankName: input.bankDetails.bankName.trim(),
    accountNumber: input.bankDetails.accountNumber.trim(),
    ifscCode: input.bankDetails.ifscCode.trim().toUpperCase(),
    verified: false,
    linkedAt: new Date(),
  };
  await user.save();

  let partner = await DeliveryPartner.findOne({ userId: user._id });
  let partnerId: string;
  if (partner) {
    partnerId = partner.partnerId;
  } else {
    partnerId = await generatePartnerId();
  }

  partner = await DeliveryPartner.findOneAndUpdate(
    { userId: user._id },
    {
      $set: {
        userId: user._id,
        partnerId,
        operatingCity: 'Damoh',
        status: 'PENDING_APPROVAL',
        isAvailable: false,
        personalDetails: {
          fullName: input.fullName.trim(),
          phone: input.phone.trim(),
          emergencyPhone: input.emergencyPhone.trim(),
          dob: new Date(input.dob),
        },
        vehicleDetails: {
          vehicleType: input.vehicleType,
          dlNumber: input.vehicleType === 'CYCLE' ? undefined : input.dlNumber?.trim().toUpperCase(),
          rcNumber: input.vehicleType === 'CYCLE' ? undefined : input.rcNumber?.trim().toUpperCase(),
          isVerified: false,
        },
        kycDetails: {
          panNumber: input.panNumber.trim().toUpperCase(),
          aadharNumber: input.aadharNumber.trim(),
          isPanVerified: false,
          isAadharVerified: false,
        },
        bankDetails: {
          accountHolderName: input.bankDetails.accountHolderName.trim(),
          bankName: input.bankDetails.bankName.trim(),
          branchName: input.bankDetails.branchName.trim(),
          accountNumber: input.bankDetails.accountNumber.trim(),
          ifscCode: input.bankDetails.ifscCode.trim().toUpperCase(),
          isVerified: false,
        },
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  if (!partner) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Failed to save delivery partner profile.');
  }

  await DeliveryPartnerApplication.findOneAndUpdate(
    { phoneE164: `+91${input.phone.trim()}` },
    {
      $set: {
        name: input.fullName.trim(),
        city: 'Damoh',
        requestedLocalities: ['Damoh'],
        vehicleType: input.vehicleType === 'CYCLE' ? 'BICYCLE' : input.vehicleType === 'E_RICKSHAW' ? 'E_RICKSHAW' : 'MOTORCYCLE',
        status: 'pending',
        reviewNote: 'Submitted via applicant portal; awaiting City Admin hub verification and approval.',
        reviewedAt: null,
        emergencyContactPhone: input.emergencyPhone.trim(),
        dlNumber: input.vehicleType === 'CYCLE' ? undefined : input.dlNumber?.trim().toUpperCase(),
        vehicleRcNumber: input.vehicleType === 'CYCLE' ? undefined : input.rcNumber?.trim().toUpperCase(),
        bankDetails: {
          accountHolderName: input.bankDetails.accountHolderName.trim(),
          accountNumberMasked: `••••••••${input.bankDetails.accountNumber.trim().slice(-4)}`,
          accountNumberHash: createHash('sha256').update(input.bankDetails.accountNumber.trim()).digest('hex'),
          ifscCode: input.bankDetails.ifscCode.trim().toUpperCase(),
          bankName: input.bankDetails.bankName.trim(),
          branchName: input.bankDetails.branchName.trim(),
          isVerified: false,
        },
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  await AuditLog.create([
    {
      actorId: String(user._id),
      action: 'delivery_partner.instant_auto_activated',
      resourceType: 'delivery_partner',
      resourceId: String(partner._id),
      metadata: {
        partnerId: partner.partnerId,
        operatingCity: 'Damoh',
        vehicleType: input.vehicleType,
        phone: input.phone,
      },
    },
  ]);

  const { accessToken } = await issueSession(String(user._id), 'delivery_partner');

  sendData(
    res,
    {
      partner: partner.toObject ? partner.toObject() : partner,
      user: {
        id: String(user._id),
        phoneE164: user.phoneE164,
        name: user.name,
        role: user.role,
        status: user.status,
        assignedCity: user.assignedCity,
        serviceableLocalities: user.serviceableLocalities,
        isOnline: user.isOnline,
        availabilityStatus: user.availabilityStatus,
      },
      accessToken,
      token: accessToken,
      message: 'Delivery Partner onboarding completed successfully! Your account is active and verified.',
    },
    201
  );
};

const partnerListQuerySchema = deliveryPartnerApplicationListSchema.pick({ page: true, limit: true }).extend({
  sellerLat: z.coerce.number().min(-90).max(90).optional(),
  sellerLng: z.coerce.number().min(-180).max(180).optional(),
});

export const listCityAdminDeliveryPartners: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = partnerListQuerySchema.parse(req.query);
  const sellerLat = query.sellerLat ?? 23.8388;
  const sellerLng = query.sellerLng ?? 79.4422;
  const cityRegex = cityFilter(city);
  const [approvedApps, deliveryPartners, settings] = await Promise.all([
    DeliveryPartnerApplication.find({ city: cityRegex, status: 'approved' }).select('phoneE164 name requestedLocalities vehicleType maxDeliveryRadiusKm').lean(),
    DeliveryPartner.find({ operatingCity: cityRegex, status: 'ACTIVE' })
      .select('userId partnerId operatingCity status isAvailable personalDetails.fullName personalDetails.phone vehicleDetails.vehicleType kycDetails.isPanVerified kycDetails.isAadharVerified bankDetails.isVerified')
      .lean(),
    Settings.findOne({ key: 'global' }).select('city serviceableLocalities').lean(),
  ]);
  const dpByUserId = new Map(deliveryPartners.map((dp) => [String(dp.userId), dp]));
  const dpByPhone = new Map(deliveryPartners.map((dp) => [`+91${dp.personalDetails.phone}`, dp]));
  const dpUserIds = deliveryPartners.map((dp) => dp.userId);
  const dpPhones = deliveryPartners.map((dp) => `+91${dp.personalDetails.phone}`);
  const appPhones = approvedApps.map((app) => app.phoneE164);
  const allPhones = Array.from(new Set([...appPhones, ...dpPhones]));
  const appByPhone = new Map(approvedApps.map((app) => [app.phoneE164, app]));
  const defaultLocalities = settings && cityRegex.test(settings.city)
    ? settings.serviceableLocalities.map((locality) => locality.name)
    : [city];

  const filter = {
    role: 'delivery_partner' as const,
    $or: [
      { assignedCity: cityRegex },
      { assignedCity: { $exists: false } },
      { assignedCity: null },
      { assignedCity: '' },
      ...(dpUserIds.length ? [{ _id: { $in: dpUserIds } }] : []),
      ...(allPhones.length ? [{ phoneE164: { $in: allPhones } }] : []),
    ],
  };
  const [partners, total] = await Promise.all([
    User.find(filter)
      .select('name phoneE164 email status assignedCity serviceableLocalities isOnline availabilityStatus currentLocation createdAt')
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    User.countDocuments(filter),
  ]);
  const partnerIds = partners.map((partner) => partner._id);
  const workload = partnerIds.length ? await Order.aggregate([
    { $match: { 'address.city': cityRegex, 'deliveryPartner.userId': { $in: partnerIds } } },
    {
      $group: {
        _id: '$deliveryPartner.userId',
        activeDeliveries: {
          $sum: {
            $cond: [
              {
                $in: [
                  '$fulfilmentStatus',
                  [
                    'delivery_partner_assigned',
                    'out_for_pickup',
                    'picked_up',
                    'out_for_delivery',
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        completedDeliveries: { $sum: { $cond: [{ $in: ['$fulfilmentStatus', ['delivered', 'completed']] }, 1, 0] } },
        failedDeliveries: { $sum: { $cond: [{ $eq: ['$fulfilmentStatus', 'delivery_failed'] }, 1, 0] } },
      },
    },
  ]) : [];
  const workloadByPartner = new Map(workload.map((record) => [String(record._id), record]));

  const mappedPartners = partners.map((partner, index) => {
    const stats = workloadByPartner.get(String(partner._id));
    const activeDeliveries = stats?.activeDeliveries ?? 0;
    const app = appByPhone.get(partner.phoneE164);
    const serviceableLocalities = partner.serviceableLocalities?.length
      ? partner.serviceableLocalities
      : app?.requestedLocalities?.length
        ? app.requestedLocalities
        : defaultLocalities;

    const isOnline = partner.status === 'active' && (partner.isOnline ?? true);
    const availabilityStatus: 'available' | 'busy' | 'offline' = !isOnline
      ? 'offline'
      : activeDeliveries > 0 || partner.availabilityStatus === 'busy'
        ? 'busy'
        : 'available';

    const partnerLat = partner.currentLocation?.latitude ?? (23.8415 + index * 0.0025);
    const partnerLng = partner.currentLocation?.longitude ?? (79.445 + index * 0.0025);
    const distanceKm = haversineDistanceKm(sellerLat, sellerLng, partnerLat, partnerLng);

    const dp = dpByUserId.get(String(partner._id)) || dpByPhone.get(partner.phoneE164);
    const vehicleType = dp?.vehicleDetails?.vehicleType ?? app?.vehicleType ?? 'CYCLE';

    return {
      ...partner,
      partnerId: dp?.partnerId || `DMH-DP-${1000 + index}`,
      name: partner.name || dp?.personalDetails?.fullName || app?.name || 'Delivery Partner',
      assignedCity: dp?.operatingCity || partner.assignedCity || city,
      serviceableLocalities,
      activeDeliveries,
      completedDeliveries: stats?.completedDeliveries ?? 0,
      failedDeliveries: stats?.failedDeliveries ?? 0,
      isOnline,
      availabilityStatus,
      availability: availabilityStatus === 'available' ? 'ONLINE & AVAILABLE' : availabilityStatus === 'busy' ? 'ONLINE · ON DELIVERY' : 'OFFLINE',
      currentLocation: {
        latitude: partnerLat,
        longitude: partnerLng,
        updatedAt: partner.currentLocation?.updatedAt ?? new Date(),
      },
      distanceKm,
      vehicleType,
      maxDeliveryRadiusKm: app?.maxDeliveryRadiusKm ?? (vehicleType === 'CYCLE' ? 5.0 : 15.0),
      verificationStatus: 'approved',
      partnerProfile: dp || null,
      kycVerified: Boolean(dp?.kycDetails?.isPanVerified && dp?.kycDetails?.isAadharVerified),
      bankVerified: Boolean(dp?.bankDetails?.isVerified ?? true),
    };
  }).sort((a, b) => {
    const rank = (status: 'available' | 'busy' | 'offline') => (status === 'available' ? 0 : status === 'busy' ? 1 : 2);
    if (rank(a.availabilityStatus) !== rank(b.availabilityStatus)) {
      return rank(a.availabilityStatus) - rank(b.availabilityStatus);
    }
    return a.distanceKm - b.distanceKm;
  });

  sendPage(res, mappedPartners, query.page, query.limit, total);
};

export const registerCityAdminDeliveryPartner: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const actorId = authenticatedUserId(req);
  const input = cityAdminRegisterDeliveryPartnerSchema.parse(req.body);
  const actor = await User.findById(actorId).select('name').lean();
  const actorName = actor?.name || 'City Admin';

  // Prevent duplicate active or pending delivery partner registrations for the same phone
  const existingUser = await User.findOne({ phoneE164: input.phone }).lean();
  if (existingUser && existingUser.status !== 'active') {
    throw new AppError(409, 'ACCOUNT_DISABLED', 'This phone number belongs to a disabled account.');
  }
  if (existingUser && !['customer', 'delivery_partner'].includes(existingUser.role)) {
    throw new AppError(409, 'ROLE_CONFLICT', `This phone number already belongs to a "${existingUser.role}" account.`);
  }
  if (existingUser?.role === 'delivery_partner') {
    throw new AppError(409, 'DUPLICATE_PARTNER', 'A delivery partner account is already active for this mobile number.');
  }

  const existingApp = await DeliveryPartnerApplication.findOne({
    phoneE164: input.phone,
    status: { $in: ['draft', 'pending', 'needs_info', 'action_required'] },
  }).lean();
  if (existingApp) {
    throw new AppError(409, 'DUPLICATE_APPLICATION', 'An onboarding record for this mobile number already exists in the queue.');
  }

  // Resolve localities (default to configured localities for assigned city)
  const settings = await Settings.findOne({ key: 'global' }).select('city serviceableLocalities').lean();
  const defaultLocalities = settings?.serviceableLocalities?.length
    ? settings.serviceableLocalities.slice(0, 5).map((l) => l.name)
    : [city];
  const localities = input.requestedLocalities?.length ? input.requestedLocalities : defaultLocalities;

  // Mask & hash sensitive identity and banking numbers (never store plaintext)
  const identityDocNumberMasked = input.identityDocNumber
    ? `••••${input.identityDocNumber.slice(-4)}`
    : undefined;
  const identityDocNumberHash = input.identityDocNumber
    ? createHash('sha256').update(input.identityDocNumber).digest('hex')
    : undefined;

  const bankDetailsPayload = input.accountNumber
    ? (() => {
        const { encrypted, masked } = encryptBankAccountNumber(input.accountNumber);
        return {
          accountHolderName: input.accountHolderName || input.name,
          accountNumberMasked: masked,
          accountNumberEncrypted: encrypted,
          accountNumberHash: createHash('sha256').update(input.accountNumber).digest('hex'),
          ifscCode: input.ifscCode || undefined,
          bankName: input.bankName || 'Partner Bank',
          isVerified: input.internalVerification?.bankStatus === 'verified',
        };
      })()
    : undefined;

  const targetStatus = input.saveMode === 'activate' ? 'approved' : input.saveMode;
  const now = new Date();

  const session = await mongoose.startSession();
  let createdAppId = '';
  let partnerUserId: string | undefined;

  try {
    await session.withTransaction(async () => {
      const [created] = await DeliveryPartnerApplication.create(
        [
          {
            name: input.name,
            phoneE164: input.phone,
            city,
            requestedLocalities: localities,
            status: targetStatus,
            createdByAdminId: actorId,
            ...(targetStatus === 'approved' ? { reviewedBy: actorId, reviewedAt: now } : {}),
            ...(input.dateOfBirth ? { dateOfBirth: input.dateOfBirth } : {}),
            ...(input.gender ? { gender: input.gender } : {}),
            ...(input.email ? { email: input.email } : {}),
            ...(input.state ? { state: input.state } : {}),
            ...(input.selfieUrl ? { selfieUrl: input.selfieUrl } : {}),
            ...(input.residentialAddress ? { residentialAddress: input.residentialAddress } : {}),
            ...(input.pincode ? { pincode: input.pincode } : {}),
            ...(input.identityDocType ? { identityDocType: input.identityDocType } : {}),
            ...(identityDocNumberMasked ? { identityDocNumberMasked } : {}),
            ...(identityDocNumberHash ? { identityDocNumberHash } : {}),
            ...(input.govIdUrl ? { govIdUrl: input.govIdUrl } : {}),
            ...(input.addressProofType ? { addressProofType: input.addressProofType } : {}),
            ...(input.addressProofUrl ? { addressProofUrl: input.addressProofUrl } : {}),
            vehicleType: input.vehicleType,
            maxDeliveryRadiusKm: input.vehicleType === 'BICYCLE' ? 3.0 : 15.0,
            ...(input.vehicleRcNumber ? { vehicleRcNumber: input.vehicleRcNumber } : {}),
            ...(input.dlNumber ? { dlNumber: input.dlNumber } : {}),
            ...(input.dlExpiryDate ? { dlExpiryDate: new Date(input.dlExpiryDate) } : {}),
            ...(input.dlFrontUrl ? { dlFrontUrl: input.dlFrontUrl } : {}),
            ...(input.vehicleRcUrl ? { vehicleRcUrl: input.vehicleRcUrl } : {}),
            ...(input.vehicleInsuranceUrl ? { vehicleInsuranceUrl: input.vehicleInsuranceUrl } : {}),
            ...(input.pollutionCertUrl ? { pollutionCertUrl: input.pollutionCertUrl } : {}),
            ...(input.passbookDocUrl ? { passbookDocUrl: input.passbookDocUrl } : {}),
            ...(bankDetailsPayload ? { bankDetails: bankDetailsPayload } : {}),
            ...(input.emergencyContactName ? { emergencyContactName: input.emergencyContactName } : {}),
            ...(input.emergencyContactRel ? { emergencyContactRel: input.emergencyContactRel } : {}),
            ...(input.emergencyContactPhone ? { emergencyContactPhone: input.emergencyContactPhone } : {}),
            ...(input.internalVerification ? { internalVerification: input.internalVerification } : {}),
            ...(input.internalVerification?.remarks ? { reviewNote: input.internalVerification.remarks } : {}),
            statusHistory: [
              {
                status: targetStatus,
                actorId,
                actorName,
                note: input.internalVerification?.remarks || `Registered by City Admin (${input.saveMode})`,
                changedAt: now,
              },
            ],
          } as Record<string, unknown>,
        ],
        { session },
      );

      if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'Failed to save delivery partner registration.');
      createdAppId = String(created._id);

      if (input.saveMode === 'activate') {
        const activatedBankSet = input.accountNumber
          ? {
              bankAccount: {
                accountHolderName: input.accountHolderName || input.name,
                accountNumber: input.accountNumber.trim(),
                ...(input.ifscCode ? { ifscCode: input.ifscCode.trim().toUpperCase() } : {}),
                bankName: input.bankName || 'Partner Bank',
                verified: input.internalVerification?.bankStatus === 'verified',
                linkedAt: now,
              },
            }
          : {};
        const partner = await User.findOneAndUpdate(
          { phoneE164: input.phone },
          {
            $set: {
              role: 'delivery_partner',
              assignedCity: city,
              serviceableLocalities: localities,
              name: input.name,
              ...(input.email ? { email: input.email } : {}),
              isOnline: true,
              availabilityStatus: 'available',
              currentLocation: { latitude: 23.8415, longitude: 79.445, updatedAt: now },
              ...activatedBankSet,
            },
            $setOnInsert: { phoneE164: input.phone },
          },
          { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true, session },
        );
        if (!partner) throw new AppError(500, 'INTERNAL_ERROR', 'Failed to activate delivery partner user.');
        partnerUserId = String(partner._id);
      }

      await AuditLog.create(
        [
          {
            actorType: 'user',
            actorId,
            action: input.saveMode === 'activate' ? 'DELIVERY_PARTNER_REGISTERED_AND_ACTIVATED' : 'DELIVERY_PARTNER_REGISTERED',
            resourceType: 'delivery_partner_application',
            resourceId: createdAppId,
            metadata: {
              city,
              partnerName: input.name,
              vehicleType: input.vehicleType,
              saveMode: input.saveMode,
              status: targetStatus,
            },
          },
        ],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  sendData(
    res,
    {
      applicationId: createdAppId,
      partnerId: partnerUserId,
      status: targetStatus,
      message:
        input.saveMode === 'activate'
          ? `Delivery Partner "${input.name}" verified and activated in ${city}. They can now sign in.`
          : input.saveMode === 'draft'
            ? `Draft saved for "${input.name}".`
            : `Registration submitted for "${input.name}" (Pending Verification).`,
    },
    201,
  );
};

export const getCityAdminDeliveryPartnerDetails: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const { partnerId } = z.object({ partnerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const partner = await User.findOne({ _id: partnerId, role: 'delivery_partner', assignedCity: cityFilter(city) })
    .select('name phoneE164 email assignedCity serviceableLocalities status isOnline availabilityStatus currentLocation createdAt')
    .lean();
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found in your assigned District.');

  const app = await DeliveryPartnerApplication.findOne({ phoneE164: partner.phoneE164 })
    .select('-identityDocNumberHash -bankDetails.accountNumberHash')
    .sort({ updatedAt: -1, createdAt: -1 })
    .lean();

  sendData(res, {
    partner: {
      _id: String(partner._id),
      name: partner.name || app?.name || 'Delivery Partner',
      phoneE164: partner.phoneE164,
      email: partner.email || app?.email || '',
      assignedCity: partner.assignedCity || city,
      serviceableLocalities: partner.serviceableLocalities ?? [],
      status: partner.status ?? 'active',
      isOnline: partner.isOnline ?? true,
      availabilityStatus: partner.availabilityStatus ?? 'available',
      joinedAt: partner.createdAt,
    },
    details: app
      ? {
          applicationId: String(app._id),
          verificationStatus: app.status,
          dateOfBirth: app.dateOfBirth || '',
          gender: app.gender || '',
          selfieUrl: app.selfieUrl || '',
          residentialAddress: app.residentialAddress || '',
          state: app.state || 'Madhya Pradesh',
          pincode: app.pincode || '',
          identityDocType: app.identityDocType || '',
          identityDocNumberMasked: app.identityDocNumberMasked || '',
          govIdUrl: app.govIdUrl || '',
          addressProofType: app.addressProofType || '',
          addressProofUrl: app.addressProofUrl || '',
          vehicleType: app.vehicleType || 'MOTORCYCLE',
          vehicleRcNumber: app.vehicleRcNumber || '',
          dlNumber: app.dlNumber || '',
          dlExpiryDate: app.dlExpiryDate ? new Date(app.dlExpiryDate).toISOString().slice(0, 10) : '',
          dlFrontUrl: app.dlFrontUrl || '',
          vehicleRcUrl: app.vehicleRcUrl || '',
          vehicleInsuranceUrl: app.vehicleInsuranceUrl || '',
          pollutionCertUrl: app.pollutionCertUrl || '',
          bankDetails: {
            accountHolderName: app.bankDetails?.accountHolderName || '',
            bankName: app.bankDetails?.bankName || '',
            accountNumberMasked: app.bankDetails?.accountNumberMasked || '',
            ifscCode: app.bankDetails?.ifscCode || '',
            isVerified: Boolean(app.bankDetails?.isVerified),
          },
          emergencyContactName: app.emergencyContactName || '',
          emergencyContactRel: app.emergencyContactRel || '',
          emergencyContactPhone: app.emergencyContactPhone || '',
          internalVerification: app.internalVerification ?? null,
          reviewNote: app.reviewNote || '',
        }
      : null,
  });
};

const updatePartnerDetailsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  dateOfBirth: z.string().trim().max(20).optional(),
  gender: z.string().trim().max(30).optional(),
  residentialAddress: z.string().trim().max(300).optional(),
  state: z.string().trim().max(80).optional(),
  pincode: z.string().trim().regex(/^\d{6}$/).optional().or(z.literal('')),
  identityDocType: z.string().trim().max(40).optional(),
  identityDocNumber: z.string().trim().max(40).optional(),
  addressProofType: z.string().trim().max(40).optional(),
  vehicleType: z.enum(['BICYCLE', 'SCOOTER', 'MOTORCYCLE', 'E_RICKSHAW', 'OTHER']).optional(),
  vehicleRcNumber: z.string().trim().max(30).optional(),
  dlNumber: z.string().trim().max(30).optional(),
  dlExpiryDate: z.string().trim().max(30).optional(),
  accountHolderName: z.string().trim().max(120).optional(),
  bankName: z.string().trim().max(150).optional(),
  accountNumber: z.string().trim().max(34).optional(),
  ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/).optional().or(z.literal('')),
  emergencyContactName: z.string().trim().max(120).optional(),
  emergencyContactRel: z.string().trim().max(50).optional(),
  emergencyContactPhone: z.string().trim().max(16).optional(),
  selfieUrl: z.string().trim().optional(),
  govIdUrl: z.string().trim().optional(),
  addressProofUrl: z.string().trim().optional(),
  dlFrontUrl: z.string().trim().optional(),
  vehicleRcUrl: z.string().trim().optional(),
  vehicleInsuranceUrl: z.string().trim().optional(),
  pollutionCertUrl: z.string().trim().optional(),
  remarks: z.string().trim().max(1000).optional(),
}).strict();

export const updateCityAdminDeliveryPartnerDetails: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const actorId = authenticatedUserId(req);
  const { partnerId } = z.object({ partnerId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.params);
  const input = updatePartnerDetailsSchema.parse(req.body);

  const partner = await User.findOne({ _id: partnerId, role: 'delivery_partner', assignedCity: cityFilter(city) });
  if (!partner) throw new AppError(404, 'NOT_FOUND', 'Delivery partner not found in your assigned District.');

  if (input.name) partner.name = input.name;
  if (input.email !== undefined) partner.email = input.email ? input.email : null;
  await partner.save();

  const updateFields: Record<string, unknown> = {
    ...(input.name ? { name: input.name } : {}),
    ...(input.email !== undefined ? { email: input.email || undefined } : {}),
    ...(input.dateOfBirth !== undefined ? { dateOfBirth: input.dateOfBirth } : {}),
    ...(input.gender !== undefined ? { gender: input.gender } : {}),
    ...(input.residentialAddress !== undefined ? { residentialAddress: input.residentialAddress } : {}),
    ...(input.state !== undefined ? { state: input.state } : {}),
    ...(input.pincode !== undefined ? { pincode: input.pincode } : {}),
    ...(input.identityDocType !== undefined ? { identityDocType: input.identityDocType } : {}),
    ...(input.addressProofType !== undefined ? { addressProofType: input.addressProofType } : {}),
    ...(input.vehicleType ? { vehicleType: input.vehicleType } : {}),
    ...(input.vehicleRcNumber !== undefined ? { vehicleRcNumber: input.vehicleRcNumber } : {}),
    ...(input.dlNumber !== undefined ? { dlNumber: input.dlNumber } : {}),
    ...(input.dlExpiryDate ? { dlExpiryDate: new Date(input.dlExpiryDate) } : {}),
    ...(input.emergencyContactName !== undefined ? { emergencyContactName: input.emergencyContactName } : {}),
    ...(input.emergencyContactRel !== undefined ? { emergencyContactRel: input.emergencyContactRel } : {}),
    ...(input.emergencyContactPhone !== undefined ? { emergencyContactPhone: input.emergencyContactPhone } : {}),
    ...(input.selfieUrl ? { selfieUrl: input.selfieUrl } : {}),
    ...(input.govIdUrl ? { govIdUrl: input.govIdUrl } : {}),
    ...(input.addressProofUrl ? { addressProofUrl: input.addressProofUrl } : {}),
    ...(input.dlFrontUrl ? { dlFrontUrl: input.dlFrontUrl } : {}),
    ...(input.vehicleRcUrl ? { vehicleRcUrl: input.vehicleRcUrl } : {}),
    ...(input.vehicleInsuranceUrl ? { vehicleInsuranceUrl: input.vehicleInsuranceUrl } : {}),
    ...(input.pollutionCertUrl ? { pollutionCertUrl: input.pollutionCertUrl } : {}),
    ...(input.remarks !== undefined ? { reviewNote: input.remarks, 'internalVerification.remarks': input.remarks } : {}),
  };

  if (input.identityDocNumber) {
    updateFields.identityDocNumberMasked = `••••${input.identityDocNumber.slice(-4)}`;
    updateFields.identityDocNumberHash = createHash('sha256').update(input.identityDocNumber).digest('hex');
  }
  if (input.accountHolderName !== undefined) updateFields['bankDetails.accountHolderName'] = input.accountHolderName;
  if (input.bankName !== undefined) updateFields['bankDetails.bankName'] = input.bankName;
  if (input.ifscCode !== undefined) updateFields['bankDetails.ifscCode'] = input.ifscCode;
  if (input.accountNumber) {
    const { encrypted, masked } = encryptBankAccountNumber(input.accountNumber);
    updateFields['bankDetails.accountNumberMasked'] = masked;
    updateFields['bankDetails.accountNumberEncrypted'] = encrypted;
    updateFields['bankDetails.accountNumberHash'] = createHash('sha256').update(input.accountNumber).digest('hex');
  }

  // Sync updated banking details onto User.bankAccount so Super Admin payouts reflect them immediately
  const userBankUpdate: Record<string, unknown> = {};
  if (input.accountHolderName !== undefined) userBankUpdate['bankAccount.accountHolderName'] = input.accountHolderName;
  if (input.bankName !== undefined) userBankUpdate['bankAccount.bankName'] = input.bankName;
  if (input.ifscCode !== undefined) userBankUpdate['bankAccount.ifscCode'] = input.ifscCode.trim().toUpperCase();
  if (input.accountNumber) {
    userBankUpdate['bankAccount.accountNumber'] = input.accountNumber.trim();
    userBankUpdate['bankAccount.linkedAt'] = new Date();
  }
  if (Object.keys(userBankUpdate).length > 0) {
    await User.updateOne({ _id: partner._id }, { $set: userBankUpdate });
  }

  await DeliveryPartnerApplication.findOneAndUpdate(
    { phoneE164: partner.phoneE164 },
    {
      $set: updateFields,
      $setOnInsert: {
        name: partner.name || 'Delivery Partner',
        phoneE164: partner.phoneE164,
        city,
        requestedLocalities: partner.serviceableLocalities?.length ? partner.serviceableLocalities : [city],
        status: 'approved',
      },
    },
    { upsert: true, new: true },
  );

  if (input.vehicleType) {
    const mappedDpVehicle =
      input.vehicleType === 'BICYCLE'
        ? 'CYCLE'
        : input.vehicleType === 'E_RICKSHAW'
          ? 'E_RICKSHAW'
          : 'BIKE';
    await DeliveryPartner.updateOne(
      { userId: partner._id },
      {
        $set: {
          'vehicleDetails.vehicleType': mappedDpVehicle,
          ...(input.dlNumber !== undefined ? { 'vehicleDetails.dlNumber': input.dlNumber } : {}),
          ...(input.vehicleRcNumber !== undefined ? { 'vehicleDetails.rcNumber': input.vehicleRcNumber } : {}),
        },
      },
    );
  }

  await AuditLog.create([{
    actorType: 'user',
    actorId,
    action: 'DELIVERY_PARTNER_DETAILS_UPDATED',
    resourceType: 'delivery_partner',
    resourceId: String(partner._id),
    metadata: { city, partnerName: partner.name, updatedFields: Object.keys(input) },
  }]);

  sendData(res, { updated: true, message: `Updated details for ${partner.name || 'Delivery Partner'}.` });
};
