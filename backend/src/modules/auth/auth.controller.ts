import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { connectDatabase } from '../../config/db.js';
import { sendData } from '../../utils/apiResponse.js';
import {
  addressIdParamsSchema,
  addressReverseQuerySchema,
  addressSearchQuerySchema,
  changePhoneSchema,
  emailLoginSchema,
  emailRegisterSchema,
  notificationPrefsSchema,
  replaceSavedAddressesSchema,
  requestEmailLinkSchema,
  savedAddressSchema,
  savedProductParamsSchema,
  updateProfileSchema,
  verifyEmailLinkSchema,
} from './auth.schemas.js';
import {
  issueSession,
  loginWithEmailPassword,
  registerWithEmailPassword,
  revokeSession,
  rotateSession,
} from './auth.service.js';
import {
  issueOtpChallenge,
  resetOtpLockoutsForTests as resetChallengeLockouts,
  signCodVerificationToken,
  verifyOtpChallenge,
  type OtpPurpose,
} from './otpChallenge.service.js';
import { User } from './user.model.js';
import { canAccountSignIn, isDeliveryPartnerSuspended } from './roles.js';
import { Seller } from '../../models/Seller.js';
import type { SavedAddressRecord } from './user.model.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { AppError } from '../../utils/AppError.js';
import { searchAddress, reverseAddress } from './geocoding.service.js';
import { Product } from '../catalog/product.model.js';

function formattedAddress(address: {
  houseNumber?: string | null | undefined;
  street?: string | null | undefined;
  area?: string | null | undefined;
  landmark?: string | null | undefined;
  villageOrCity?: string | null | undefined;
  district?: string | null | undefined;
  state?: string | null | undefined;
  postalCode?: string | null | undefined;
}): string {
  return [
    address.houseNumber,
    address.street,
    address.area,
    address.landmark ? `Near ${address.landmark}` : undefined,
    address.villageOrCity,
    address.district,
    address.state,
    address.postalCode,
  ].filter(Boolean).join(', ');
}

function addressResponse(address: SavedAddressRecord & { _id: { toString(): string } }) {
  return {
    id: address._id.toString(),
    label: address.label,
    name: address.name,
    phone: address.phoneE164,
    addressLine1: address.addressLine1,
    ...(address.addressLine2 ? { addressLine2: address.addressLine2 } : {}),
    locality: address.locality,
    city: address.city,
    state: address.state,
    postalCode: address.postalCode,
    ...(address.houseNumber ? { houseNumber: address.houseNumber } : {}),
    ...(address.street ? { street: address.street } : {}),
    ...(address.area ? { area: address.area } : {}),
    ...(address.landmark ? { landmark: address.landmark } : {}),
    ...(address.villageOrCity ? { villageOrCity: address.villageOrCity } : {}),
    ...(address.district ? { district: address.district } : {}),
    ...(address.formattedAddress ? { formattedAddress: address.formattedAddress } : {}),
    ...(address.latitude !== undefined && address.latitude !== null ? { latitude: address.latitude } : {}),
    ...(address.longitude !== undefined && address.longitude !== null ? { longitude: address.longitude } : {}),
    ...(address.locationAccuracyMeters !== undefined && address.locationAccuracyMeters !== null ? { locationAccuracyMeters: address.locationAccuracyMeters } : {}),
    ...(address.deliveryInstructions ? { deliveryInstructions: address.deliveryInstructions } : {}),
    isDefault: address.isDefault,
  };
}

const refreshCookieName = 'quicky_refresh';
const legacyRefreshCookieName = 'esakhi_refresh';
const refreshCookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
};

export function resetOtpLockoutsForTests(): void {
  resetChallengeLockouts();
}

const PENDING_EMAIL_PHONE_PREFIX = 'pending-email:';

function publicPhoneValue(raw?: string | null): string {
  const clean = (raw || '').trim();
  if (!clean || clean.startsWith(PENDING_EMAIL_PHONE_PREFIX)) return '';
  return clean;
}

export function isCustomerProfileCompleted(user: {
  name?: string | null | undefined;
  phoneE164?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  savedAddresses?: unknown[] | null | undefined;
}): boolean {
  const trimmedName = (user.name || '').trim();
  const hasRealName = Boolean(trimmedName && !/^User \d{4}$/.test(trimmedName));
  const rawPhone = publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone);
  const hasPhone = Boolean(/^\+91[6-9]\d{9}$/.test(rawPhone) || /^[6-9]\d{9}$/.test(rawPhone.replace(/\D/g, '').slice(-10)));
  const hasEmail = Boolean(user.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email.trim()));
  const hasDeliveryAddress = Array.isArray(user.savedAddresses) && user.savedAddresses.length > 0;
  return Boolean(hasRealName && hasPhone && hasEmail && hasDeliveryAddress);
}

export const requestOtpController: RequestHandler = async (req, res) => {
  try {
    const channel = (req.body?.channel || 'phone').toString().trim().toLowerCase();
    const rawPhone = (req.body?.phone || req.body?.phoneE164 || '').toString().trim();
    const rawEmail = (req.body?.email || '').toString().trim().toLowerCase();
    const rawPurpose = String(req.body?.purpose || '').trim().toLowerCase();
    const purpose: OtpPurpose = rawPurpose === 'link_email'
      ? 'link_email'
      : rawPurpose === 'change_phone'
        ? 'change_phone'
        : rawPurpose === 'cod_verification'
          ? 'cod_verification'
          : rawPurpose === 'signup'
            ? 'signup'
            : 'auth';

    if (env.NODE_ENV !== 'test') {
      await connectDatabase();
    }

    if (channel === 'email' || (!rawPhone && rawEmail)) {
      if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
          error: { code: 'INVALID_EMAIL', message: 'Please provide a valid email address.' },
        });
      }

      const issued = await issueOtpChallenge({
        channel: 'email',
        identifier: rawEmail,
        purpose,
      });

      return res.status(200).json({
        success: true,
        message: `Verification code sent to ${rawEmail}.`,
        data: {
          channel: 'email',
          destination: rawEmail,
          expiresInSeconds: issued.expiresInSeconds,
          resendAfterSeconds: issued.resendAfterSeconds,
          message: `Verification code sent to ${rawEmail}.`,
        },
      });
    }

    const digits = rawPhone.replace(/\D/g, '');
    const last10 = digits.slice(-10);
    if (!/^[6-9]\d{9}$/.test(last10)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid 10-digit Indian mobile number.',
        error: { code: 'INVALID_PHONE', message: 'Please provide a valid 10-digit Indian mobile number.' },
      });
    }

    const formattedPhone = `+91${last10}`;
    const issued = await issueOtpChallenge({
      channel: 'phone',
      identifier: formattedPhone,
      purpose,
    });

    return res.status(200).json({
      success: true,
      message: `Verification code is ready for ${formattedPhone}.`,
      data: {
        channel: 'phone',
        destination: formattedPhone,
        expiresInSeconds: issued.expiresInSeconds,
        resendAfterSeconds: issued.resendAfterSeconds,
        message: `Verification code is ready for ${formattedPhone}.`,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
        error: { code: error.code, message: error.message },
      });
    }
    console.error('[OTP_REQUEST_FAILURE]:', error);
    return res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : 'Failed to request OTP',
      error: { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : 'Failed to request OTP' },
    });
  }
};

export const verifyOtpController: RequestHandler = async (req, res) => {
  try {
    const channel = (req.body?.channel || 'phone').toString().trim().toLowerCase();
    const rawPhone = (req.body?.phone || req.body?.phoneE164 || '').toString().trim();
    const rawEmail = (req.body?.email || '').toString().trim().toLowerCase();
    const rawOtp = (req.body?.otp || req.body?.code || '').toString().trim();
    const rawPurpose = String(req.body?.purpose || '').trim().toLowerCase();
    const requestedPurpose: OtpPurpose | undefined = rawPurpose === 'link_email'
      ? 'link_email'
      : rawPurpose === 'change_phone'
        ? 'change_phone'
        : rawPurpose === 'cod_verification'
          ? 'cod_verification'
          : rawPurpose === 'signup'
            ? 'signup'
            : rawPurpose === 'auth'
              ? 'auth'
              : undefined;
    const isEmailSignIn = Boolean(req.body?.signIn);

    const digits = rawPhone.replace(/\D/g, '');
    const last10 = digits.slice(-10);
    const formattedPhone = /^[6-9]\d{9}$/.test(last10) ? `+91${last10}` : '';
    const isEmailOnly = (channel === 'email' || Boolean(rawEmail)) && (!rawPhone || requestedPurpose === 'signup' || requestedPurpose === 'cod_verification');

    if (env.NODE_ENV !== 'test') {
      await connectDatabase();
    }

    if (isEmailOnly) {
      if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        return res.status(400).json({
          success: false,
          verified: false,
          message: 'Please provide a valid email address.',
          error: { code: 'INVALID_EMAIL', message: 'Please provide a valid email address.' },
        });
      }

      const verifyPurpose: OtpPurpose | undefined = requestedPurpose ?? (isEmailSignIn ? 'auth' : undefined);
      await verifyOtpChallenge({
        channel: 'email',
        identifier: rawEmail,
        code: rawOtp,
        ...(verifyPurpose ? { purpose: verifyPurpose } : {}),
      });

      if (verifyPurpose === 'cod_verification') {
        const codVerificationToken = signCodVerificationToken(rawEmail);
        return res.status(200).json({
          success: true,
          verified: true,
          channel: 'email',
          purpose: 'cod_verification',
          destination: rawEmail,
          codVerificationToken,
          message: 'COD order verified successfully with Email OTP.',
          data: {
            channel: 'email',
            purpose: 'cod_verification',
            destination: rawEmail,
            verified: true,
            codVerificationToken,
          },
        });
      }

      if (!isEmailSignIn) {
        return res.status(200).json({
          success: true,
          verified: true,
          channel: 'email',
          destination: rawEmail,
          message: 'Email address verified successfully with OTP',
          data: { channel: 'email', destination: rawEmail, verified: true },
        });
      }

      let emailUser = await User.findOne({ email: rawEmail }).lean();
      let isNewEmailUser = false;

      if (!emailUser) {
        const fallbackSuffix = last10.slice(-4) || '0000';
        const defaultName = (typeof req.body?.name === 'string' && req.body.name.trim()) || `User ${fallbackSuffix}`;
        if (formattedPhone) {
          const existingByPhone = await User.findOne({ phoneE164: formattedPhone }).lean();
          if (existingByPhone) {
            await User.updateOne(
              { _id: existingByPhone._id },
              { $set: { email: rawEmail, emailVerified: true, emailVerifiedAt: new Date() } },
            );
            emailUser = { ...existingByPhone, email: rawEmail, emailVerified: true };
          } else {
            isNewEmailUser = true;
            const created = await User.create({
              phoneE164: formattedPhone,
              phone: formattedPhone,
              phoneVerified: false,
              email: rawEmail,
              emailVerified: true,
              emailVerifiedAt: new Date(),
              name: defaultName,
              role: 'customer',
              status: 'active',
            });
            emailUser = created.toObject();
          }
        } else {
          isNewEmailUser = true;
          const pendingPhonePlaceholder = `${PENDING_EMAIL_PHONE_PREFIX}${randomUUID()}`;
          try {
            const created = await User.create({
              phoneE164: pendingPhonePlaceholder,
              phone: '',
              email: rawEmail,
              emailVerified: true,
              emailVerifiedAt: new Date(),
              phoneVerified: false,
              name: defaultName,
              role: 'customer',
              status: 'active',
            });
            emailUser = created.toObject();
          } catch {
            emailUser = await User.findOne({ email: rawEmail }).lean();
            isNewEmailUser = false;
          }
        }
      }

      if (!emailUser) {
        return res.status(500).json({
          success: false,
          verified: false,
          message: 'Unable to complete email sign-in right now. Please try again.',
          error: { code: 'EMAIL_SIGNIN_FAILED', message: 'Unable to complete email sign-in right now. Please try again.' },
        });
      }
      if (!canAccountSignIn(emailUser)) {
        return res.status(403).json({
          success: false,
          verified: false,
          message: 'This account is unavailable.',
          error: { code: 'ACCOUNT_DISABLED', message: 'This account is unavailable.' },
        });
      }

      if (!emailUser.emailVerified) {
        void User.updateOne(
          { _id: emailUser._id },
          { $set: { emailVerified: true, emailVerifiedAt: new Date() } },
        ).catch(() => {});
        emailUser.emailVerified = true;
      }

      const userId = emailUser._id.toString();
      const userRole = emailUser.role || 'customer';
      const userPhone = publicPhoneValue(emailUser.phoneE164) || publicPhoneValue(emailUser.phone);
      const session = await issueSession(userId, userRole);

      const userPayload = {
        id: userId,
        _id: userId,
        phone: userPhone,
        phoneE164: userPhone,
        phoneVerified: Boolean(userPhone && (emailUser.phoneVerified ?? false)),
        name: emailUser.name,
        role: userRole,
        status: emailUser.status,
        deliveryPartnerSuspended: isDeliveryPartnerSuspended(emailUser),
        ...(emailUser.adminStatusLock ? { adminStatusLock: emailUser.adminStatusLock } : {}),
        assignedCity: emailUser.assignedCity,
        email: emailUser.email,
        emailVerified: Boolean(emailUser.emailVerified),
        gender: emailUser.gender,
        dateOfBirth: emailUser.dateOfBirth,
        profilePhotoUrl: emailUser.profilePhotoUrl,
        profileCompleted: isCustomerProfileCompleted(emailUser),
        savedAddresses: (emailUser.savedAddresses || []).map(addressResponse),
      };

      try {
        res.cookie(refreshCookieName, session.refreshToken, refreshCookieOptions);
      } catch {
        // ignore cookie errors
      }

      return res.status(200).json({
        success: true,
        verified: true,
        isNewUser: isNewEmailUser,
        channel: 'email',
        destination: rawEmail,
        message: 'Verified successfully',
        token: session.accessToken,
        accessToken: session.accessToken,
        user: userPayload,
        data: {
          token: session.accessToken,
          accessToken: session.accessToken,
          user: userPayload,
          isNewUser: isNewEmailUser,
          verified: true,
        },
      });
    }

    if (!formattedPhone) {
      return res.status(400).json({
        success: false,
        verified: false,
        message: 'Please provide a valid 10-digit Indian mobile number.',
        error: { code: 'INVALID_PHONE', message: 'Please provide a valid 10-digit Indian mobile number.' },
      });
    }

    await verifyOtpChallenge({
      channel: 'phone',
      identifier: formattedPhone,
      code: rawOtp,
      purpose: 'auth',
    });

    const defaultName = req.body?.name || `User ${last10.slice(-4) || '0000'}`;

    // Fast indexed lookup on phoneE164 first, with fallback for legacy records
    let user = await User.findOne({ phoneE164: formattedPhone }).lean();
    if (!user) {
      user = await User.findOne({
        $or: [
          { phone: formattedPhone },
          ...(last10 ? [{ phoneE164: last10 }, { phone: last10 }] : []),
          ...(rawPhone && rawPhone !== formattedPhone ? [{ phoneE164: rawPhone }, { phone: rawPhone }] : []),
        ],
      }).lean();
    }

    let isNewUser = false;
    if (!user) {
      isNewUser = true;
      try {
        user = await User.findOneAndUpdate(
          { phoneE164: formattedPhone },
          {
            $setOnInsert: {
              phoneE164: formattedPhone,
              phone: formattedPhone,
              phoneVerified: true,
              name: defaultName,
              role: 'customer',
              status: 'active',
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        ).lean();
      } catch {
        user = await User.findOne({ phoneE164: formattedPhone }).lean();
        isNewUser = false;
      }
    } else if (!user.phoneVerified) {
      void User.updateOne({ _id: user._id }, { $set: { phoneVerified: true } }).catch(() => {});
      user.phoneVerified = true;
    }

    if (!user || !canAccountSignIn(user)) {
      return res.status(403).json({
        success: false,
        verified: false,
        message: 'This account is unavailable.',
        error: { code: 'ACCOUNT_DISABLED', message: 'This account is unavailable.' },
      });
    }

    const userRole = user.role || 'customer';
    const userPhone = user.phoneE164 || user.phone || formattedPhone;
    const userId = user._id.toString();
    const session = await issueSession(userId, userRole);

    const userPayload = {
      id: userId,
      _id: userId,
      phone: userPhone,
      phoneE164: userPhone,
      phoneVerified: true,
      name: user.name || defaultName,
      role: userRole,
      status: user.status,
      deliveryPartnerSuspended: isDeliveryPartnerSuspended(user),
      ...(user.adminStatusLock ? { adminStatusLock: user.adminStatusLock } : {}),
      assignedCity: user.assignedCity,
      email: user.email || undefined,
      emailVerified: Boolean(user.email),
      gender: user.gender,
      dateOfBirth: user.dateOfBirth,
      profilePhotoUrl: user.profilePhotoUrl,
      profileCompleted: isCustomerProfileCompleted({
        name: user.name || defaultName,
        phoneE164: userPhone,
        email: user.email,
        savedAddresses: user.savedAddresses,
      }),
      savedAddresses: (user.savedAddresses || []).map(addressResponse),
    };

    try {
      res.cookie(refreshCookieName, session.refreshToken, refreshCookieOptions);
    } catch {
      // ignore cookie errors
    }

    return res.status(200).json({
      success: true,
      verified: true,
      isNewUser,
      channel: 'phone',
      destination: formattedPhone,
      message: 'Verified successfully',
      token: session.accessToken,
      accessToken: session.accessToken,
      user: userPayload,
      data: {
        token: session.accessToken,
        accessToken: session.accessToken,
        user: userPayload,
        isNewUser,
        verified: true,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        verified: false,
        message: error.message,
        error: { code: error.code, message: error.message },
      });
    }
    console.error('VERIFY_OTP_CRASH_DETAILS:', error);
    return res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : 'Internal verification error',
      error: {
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : 'Internal verification error',
      },
    });
  }
};

export const refreshController: RequestHandler = async (req, res) => {
  const token: unknown = req.cookies?.[refreshCookieName] ?? req.cookies?.[legacyRefreshCookieName];
  if (typeof token !== 'string') {
    res.clearCookie(refreshCookieName, refreshCookieOptions);
    res.clearCookie(legacyRefreshCookieName, refreshCookieOptions);
    res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'A refresh session is required.' } });
    return;
  }
  const tokens = await rotateSession(token);
  res.cookie(refreshCookieName, tokens.refreshToken, refreshCookieOptions);
  sendData(res, { accessToken: tokens.accessToken });
};

export const logoutController: RequestHandler = async (req, res) => {
  const token: unknown = req.cookies?.[refreshCookieName] ?? req.cookies?.[legacyRefreshCookieName];
  const refreshToken = typeof token === 'string' ? token : undefined;
  await revokeSession(refreshToken);
  if (req.user?.id) {
    await Seller.updateMany(
      { 'editAuthSession.authorizedCityAdminId': req.user.id, 'editAuthSession.active': true },
      { $set: { 'editAuthSession.active': false, 'editAuthSession.endedAt': new Date(), 'editAuthSession.pinHash': '', 'editAuthSession.authorizedCityAdminId': null } },
    ).catch(() => {});
  }
  res.clearCookie(refreshCookieName, refreshCookieOptions);
  res.clearCookie(legacyRefreshCookieName, refreshCookieOptions);
  sendData(res, { message: 'Signed out.' });
};

export const meController: RequestHandler = async (req, res) => {
  const user = await User.findById(req.user?.id)
    .select('phoneE164 phone phoneVerified name email emailVerified gender dateOfBirth profilePhotoUrl role status assignedCity adminStatusLock savedAddresses savedProductIds notificationPrefs createdAt')
    .lean();
  if (!user) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  sendData(res, {
    id: user._id.toString(),
    phone: publicPhoneValue(user.phone) || publicPhoneValue(user.phoneE164),
    phoneE164: publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone),
    phoneVerified: Boolean((publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone)) && (user.phoneVerified ?? true)),
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.email),
    gender: user.gender,
    dateOfBirth: user.dateOfBirth,
    profilePhotoUrl: user.profilePhotoUrl,
    role: user.role,
    status: user.status,
    deliveryPartnerSuspended: isDeliveryPartnerSuspended(user),
    ...(user.adminStatusLock ? { adminStatusLock: user.adminStatusLock } : {}),
    profileCompleted: isCustomerProfileCompleted(user),
    notificationPrefs: {
      orderUpdates: user.notificationPrefs?.orderUpdates ?? true,
      paymentUpdates: user.notificationPrefs?.paymentUpdates ?? true,
      cancellationRefundUpdates: user.notificationPrefs?.cancellationRefundUpdates ?? true,
      offersPromotions: user.notificationPrefs?.offersPromotions ?? true,
    },
    savedProductIds: (user.savedProductIds || []).map((id) => id.toString()),
    ...(user.assignedCity ? { assignedCity: user.assignedCity } : {}),
    savedAddresses: (user.savedAddresses || []).map(addressResponse),
  });
};

export const updateProfileController: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const existing = await User.findById(userId).select('role phoneE164 phone phoneVerified email emailVerified');
  if (!existing) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  if (existing.role === 'city_admin') {
    res.status(403).json({
      success: false,
      error: { code: 'PROFILE_LOCKED', message: 'City Administrator credentials are assigned by the Super Admin and cannot be modified.' },
    });
    return;
  }
  const { name, phone, email, gender, dateOfBirth, profilePhotoUrl } = updateProfileSchema.parse(req.body);
  const updateSet: Record<string, unknown> = { name };
  const updateUnset: Record<string, 1> = {};
  if (phone !== undefined) {
    const prevPhone = publicPhoneValue(existing.phoneE164) || publicPhoneValue(existing.phone);
    if (phone !== prevPhone) {
      const phoneConflict = await User.findOne({ phoneE164: phone, _id: { $ne: userId } }).select('_id').lean();
      if (phoneConflict) {
        throw new AppError(409, 'PHONE_ALREADY_REGISTERED', 'This mobile number is already linked to another Quicky account. Please sign in with that mobile number instead.');
      }
      updateSet.phoneE164 = phone;
      updateSet.phone = phone;
      if (!prevPhone) {
        updateSet.phoneVerified = false;
      }
    }
  }
  if (email !== undefined) {
    const cleanEmail = email.trim().toLowerCase();
    const prevEmail = (existing.email || '').trim().toLowerCase();
    if (cleanEmail) {
      updateSet.email = cleanEmail;
      updateSet.emailVerified = true;
      if (cleanEmail !== prevEmail || !existing.emailVerified) {
        updateSet.emailVerifiedAt = new Date();
      }
    } else {
      updateUnset.email = 1;
      updateSet.emailVerified = false;
      updateUnset.emailVerifiedAt = 1;
    }
  }
  if (gender !== undefined) {
    if (gender) updateSet.gender = gender;
    else updateUnset.gender = 1;
  }
  if (dateOfBirth !== undefined) {
    if (dateOfBirth.trim()) updateSet.dateOfBirth = dateOfBirth.trim();
    else updateUnset.dateOfBirth = 1;
  }
  if (profilePhotoUrl !== undefined) {
    if (profilePhotoUrl.trim()) updateSet.profilePhotoUrl = profilePhotoUrl.trim();
    else updateUnset.profilePhotoUrl = 1;
  }
  let user;
  try {
    user = await User.findByIdAndUpdate(
      userId,
      {
        $set: updateSet,
        ...(Object.keys(updateUnset).length > 0 ? { $unset: updateUnset } : {}),
      },
      { new: true, runValidators: true },
    ).select('phoneE164 phone phoneVerified name email emailVerified gender dateOfBirth profilePhotoUrl role status assignedCity savedAddresses');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      const keyPattern = 'keyPattern' in error && typeof error.keyPattern === 'object' && error.keyPattern !== null
        ? (error.keyPattern as Record<string, unknown>)
        : {};
      if ('phoneE164' in keyPattern) {
        throw new AppError(409, 'PHONE_ALREADY_REGISTERED', 'This mobile number is already linked to another Quicky account.');
      }
      throw new AppError(409, 'EMAIL_LINK_UNAVAILABLE', 'This email address cannot be linked. If you already have an account, please use account recovery or contact support.');
    }
    throw error;
  }
  if (!user) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  sendData(res, {
    id: user.id,
    phone: publicPhoneValue(user.phone) || publicPhoneValue(user.phoneE164),
    phoneE164: publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone),
    phoneVerified: Boolean((publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone)) && (user.phoneVerified ?? true)),
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.email),
    gender: user.gender,
    dateOfBirth: user.dateOfBirth,
    profilePhotoUrl: user.profilePhotoUrl,
    role: user.role,
    status: user.status,
    profileCompleted: isCustomerProfileCompleted(user),
    ...(user.assignedCity ? { assignedCity: user.assignedCity } : {}),
    savedAddresses: (user.savedAddresses || []).map(addressResponse),
  });
};

export const requestEmailLinkOtpController: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const existing = await User.findById(userId).select('role status adminStatusLock').lean();
  if (!existing || !canAccountSignIn(existing)) {
    throw new AppError(404, 'NOT_FOUND', 'User not found.');
  }
  if (existing.role === 'city_admin') {
    throw new AppError(403, 'PROFILE_LOCKED', 'City Administrator credentials cannot be modified here.');
  }
  const { email } = requestEmailLinkSchema.parse(req.body);

  // Check email is not already linked to another account without revealing the other user
  const conflict = await User.findOne({ email, _id: { $ne: userId } }).select('_id').lean();
  if (conflict) {
    throw new AppError(
      409,
      'EMAIL_LINK_UNAVAILABLE',
      'This email address cannot be linked right now. If you already have another Quicky account, please use account recovery or contact support.',
    );
  }

  const issued = await issueOtpChallenge({
    channel: 'email',
    identifier: email,
    purpose: 'link_email',
  });

  sendData(res, {
    channel: 'email',
    destination: email,
    expiresInSeconds: issued.expiresInSeconds,
    resendAfterSeconds: issued.resendAfterSeconds,
    message: `Verification code sent to ${email}.`,
  });
};

export const verifyEmailLinkOtpController: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const existing = await User.findById(userId).select('role status adminStatusLock').lean();
  if (!existing || !canAccountSignIn(existing)) {
    throw new AppError(404, 'NOT_FOUND', 'User not found.');
  }
  if (existing.role === 'city_admin') {
    throw new AppError(403, 'PROFILE_LOCKED', 'City Administrator credentials cannot be modified here.');
  }
  const { email, otp } = verifyEmailLinkSchema.parse(req.body);

  await verifyOtpChallenge({
    channel: 'email',
    identifier: email,
    code: otp,
    purpose: 'link_email',
  });

  const conflict = await User.findOne({ email, _id: { $ne: userId } }).select('_id').lean();
  if (conflict) {
    throw new AppError(
      409,
      'EMAIL_LINK_UNAVAILABLE',
      'This email address cannot be linked right now. If you already have another Quicky account, please use account recovery or contact support.',
    );
  }

  let user;
  try {
    user = await User.findByIdAndUpdate(
      userId,
      { $set: { email, emailVerified: true, emailVerifiedAt: new Date() } },
      { new: true, runValidators: true },
    ).select('phoneE164 phone phoneVerified name email emailVerified gender dateOfBirth profilePhotoUrl role status assignedCity savedAddresses');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'EMAIL_LINK_UNAVAILABLE', 'This email address cannot be linked right now.');
    }
    throw error;
  }

  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User not found.');
  }

  sendData(res, {
    id: user.id,
    phone: publicPhoneValue(user.phone) || publicPhoneValue(user.phoneE164),
    phoneE164: publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone),
    phoneVerified: Boolean((publicPhoneValue(user.phoneE164) || publicPhoneValue(user.phone)) && (user.phoneVerified ?? true)),
    name: user.name,
    email: user.email,
    emailVerified: true,
    gender: user.gender,
    dateOfBirth: user.dateOfBirth,
    profilePhotoUrl: user.profilePhotoUrl,
    role: user.role,
    status: user.status,
    profileCompleted: isCustomerProfileCompleted(user),
    ...(user.assignedCity ? { assignedCity: user.assignedCity } : {}),
    savedAddresses: (user.savedAddresses || []).map(addressResponse),
    message: 'Email address verified and linked to your Quicky account.',
  });
};

export const changePhoneController: RequestHandler = async (req, res) => {
  const userId = authenticatedUserId(req);
  const existing = await User.findById(userId).select('role phoneE164');
  if (!existing) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  if (existing.role === 'city_admin') {
    res.status(403).json({
      success: false,
      error: { code: 'PROFILE_LOCKED', message: 'City Administrator credentials are assigned by the Super Admin and cannot be modified.' },
    });
    return;
  }

  const { phone, otp } = changePhoneSchema.parse(req.body);
  await verifyOtpChallenge({
    channel: 'phone',
    identifier: phone,
    code: otp,
  });

  const conflict = await User.findOne({ phoneE164: phone, _id: { $ne: userId } }).select('_id').lean();
  if (conflict) {
    throw new AppError(409, 'PHONE_ALREADY_REGISTERED', 'This mobile number cannot be linked right now. If you already have another Quicky account, please use account recovery or contact support.');
  }

  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { phoneE164: phone, phone, phoneVerified: true } },
    { new: true, runValidators: true },
  ).select('phoneE164 phone phoneVerified name email emailVerified gender dateOfBirth profilePhotoUrl role status assignedCity savedAddresses');
  if (!user) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  sendData(res, {
    id: user.id,
    phone: user.phone || user.phoneE164,
    phoneE164: user.phoneE164 || user.phone,
    phoneVerified: true,
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.email),
    gender: user.gender,
    dateOfBirth: user.dateOfBirth,
    profilePhotoUrl: user.profilePhotoUrl,
    role: user.role,
    status: user.status,
    profileCompleted: isCustomerProfileCompleted(user),
    ...(user.assignedCity ? { assignedCity: user.assignedCity } : {}),
    savedAddresses: (user.savedAddresses || []).map(addressResponse),
  });
};

export const replaceSavedAddressesController: RequestHandler = async (req, res) => {
  const { addresses } = replaceSavedAddressesSchema.parse(req.body);
  for (const address of addresses) {
    if ((address.latitude === undefined) !== (address.longitude === undefined)
        || (address.locationAccuracyMeters !== undefined && address.latitude === undefined)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'A map pin requires both coordinates, and accuracy requires a confirmed pin.');
    }
  }
  const defaultAddressIndex = addresses.findIndex((address) => address.isDefault);
  const user = await User.findById(authenticatedUserId(req)).select('savedAddresses');
  if (!user) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  const locationFields = [
    'addressLine1', 'addressLine2', 'locality', 'city', 'state', 'postalCode',
    'houseNumber', 'street', 'area', 'landmark', 'villageOrCity', 'district',
  ] as const;
  const nextAddresses = addresses.map(({ id, phone, ...address }, index) => {
    const existing = id ? user.savedAddresses.id(id) : undefined;
    if (id && !existing) throw new AppError(404, 'NOT_FOUND', 'Saved address not found.');
    const locationChanged = existing
      ? locationFields.some((key) => address[key] !== existing.get(key))
      : false;
    const coordinatesMatch = existing
      && address.latitude === existing.latitude
      && address.longitude === existing.longitude;
    const hasConfirmedInputPin = address.latitude !== undefined && address.longitude !== undefined
      && !(locationChanged && coordinatesMatch);
    const reuseExistingPin = Boolean(existing && !locationChanged && address.latitude === undefined
      && existing.latitude !== undefined && existing.longitude !== undefined);
    const keepPin = hasConfirmedInputPin || reuseExistingPin;
    const resolved = {
      ...address,
      addressLine1: address.addressLine1 || [address.houseNumber, address.street, address.area].filter(Boolean).join(', '),
      phoneE164: phone,
      isDefault: defaultAddressIndex < 0 ? index === 0 : index === defaultAddressIndex,
      formattedAddress: formattedAddress(address),
      ...(hasConfirmedInputPin ? {} : reuseExistingPin ? {
        latitude: existing?.latitude,
        longitude: existing?.longitude,
        locationAccuracyMeters: existing?.locationAccuracyMeters,
      } : {}),
      ...(keepPin ? {} : { latitude: undefined, longitude: undefined, locationAccuracyMeters: undefined }),
    };
    if (!resolved.addressLine1) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Enter a house, street, or area for the delivery address.');
    }
    return { ...(id ? { _id: id } : {}), ...resolved };
  });
  user.set('savedAddresses', nextAddresses);
  await user.save();
  sendData(res, user.savedAddresses.map(addressResponse));
};

export const listSavedAddressesController: RequestHandler = async (req, res) => {
  const user = await User.findById(authenticatedUserId(req)).select('savedAddresses');
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  sendData(res, user.savedAddresses.map(addressResponse));
};

export const createSavedAddressController: RequestHandler = async (req, res) => {
  const input = savedAddressSchema.omit({ id: true }).parse(req.body);
  const user = await User.findById(authenticatedUserId(req)).select('savedAddresses');
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  if (user.savedAddresses.length >= 10) {
    throw new AppError(400, 'ADDRESS_LIMIT_REACHED', 'You can save up to 10 addresses.');
  }
  const { phone, ...addressInput } = input;
  const address = {
    ...addressInput,
    phoneE164: phone,
    addressLine1: input.addressLine1 || [input.houseNumber, input.street, input.area].filter(Boolean).join(', '),
    formattedAddress: formattedAddress(input),
    ...(user.savedAddresses.length === 0 || input.isDefault ? { isDefault: true } : {}),
  };
  if ((input.latitude === undefined) !== (input.longitude === undefined)
      || (input.locationAccuracyMeters !== undefined && input.latitude === undefined)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A map pin requires both coordinates, and accuracy requires a confirmed pin.');
  }
  if (!address.addressLine1) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Enter a house, street, or area for the delivery address.');
  }
  if (address.isDefault) user.savedAddresses.forEach((existing) => { existing.isDefault = false; });
  const createdAddress = user.savedAddresses.create(address);
  user.savedAddresses.push(createdAddress);
  await user.save();
  sendData(res, addressResponse(createdAddress), 201);
};

export const updateSavedAddressController: RequestHandler = async (req, res) => {
  const { addressId } = addressIdParamsSchema.parse(req.params);
  const input = savedAddressSchema.omit({ id: true }).partial().parse(req.body);
  const user = await User.findById(authenticatedUserId(req)).select('savedAddresses');
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const address = user.savedAddresses.id(addressId);
  if (!address) throw new AppError(404, 'NOT_FOUND', 'Saved address not found.');

  const locationFields: (keyof typeof input)[] = [
    'addressLine1', 'addressLine2', 'locality', 'city', 'state', 'postalCode',
    'houseNumber', 'street', 'area', 'landmark', 'villageOrCity', 'district',
  ];
  const addressChanged = locationFields.some((key) => input[key] !== undefined && input[key] !== address.get(key));
  const coordinatesChanged = input.latitude !== undefined || input.longitude !== undefined;
  if ((input.latitude === undefined) !== (input.longitude === undefined)
      || (input.locationAccuracyMeters !== undefined && input.latitude === undefined)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A map pin requires both coordinates, and accuracy requires a confirmed pin.');
  }
  const { phone, ...addressUpdates } = input;
  Object.assign(address, addressUpdates);
  if (phone !== undefined) address.phoneE164 = phone;
  if (addressChanged && (!coordinatesChanged || (input.latitude === address.latitude && input.longitude === address.longitude))) {
    address.set({
      latitude: undefined,
      longitude: undefined,
      locationAccuracyMeters: undefined,
      formattedAddress: undefined,
    });
  } else if (coordinatesChanged) {
    address.formattedAddress = formattedAddress(address);
  }
  address.addressLine1 = [address.houseNumber, address.street, address.area].filter(Boolean).join(', ')
    || input.addressLine1
    || address.addressLine1;
  if (!address.addressLine1) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Enter a house, street, or area for the delivery address.');
  }
  if (input.isDefault) user.savedAddresses.forEach((existing) => { existing.isDefault = existing._id.equals(address._id); });
  await user.save();
  sendData(res, addressResponse(address));
};

export const deleteSavedAddressController: RequestHandler = async (req, res) => {
  const { addressId } = addressIdParamsSchema.parse(req.params);
  const user = await User.findById(authenticatedUserId(req)).select('savedAddresses');
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const address = user.savedAddresses.id(addressId);
  if (!address) throw new AppError(404, 'NOT_FOUND', 'Saved address not found.');
  const wasDefault = address.isDefault;
  address.deleteOne();
  if (wasDefault && user.savedAddresses.length > 0) {
    const newDefault = user.savedAddresses[0];
    if (newDefault) newDefault.isDefault = true;
  }
  await user.save();
  sendData(res, { deleted: true });
};

export const setDefaultSavedAddressController: RequestHandler = async (req, res) => {
  const { addressId } = addressIdParamsSchema.parse(req.params);
  const user = await User.findById(authenticatedUserId(req)).select('savedAddresses');
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const address = user.savedAddresses.id(addressId);
  if (!address) throw new AppError(404, 'NOT_FOUND', 'Saved address not found.');
  user.savedAddresses.forEach((existing) => { existing.isDefault = existing._id.equals(address._id); });
  await user.save();
  sendData(res, addressResponse(address));
};

export const searchAddressController: RequestHandler = async (req, res) => {
  const { q } = addressSearchQuerySchema.parse(req.query);
  sendData(res, await searchAddress(q));
};

export const reverseAddressController: RequestHandler = async (req, res) => {
  const coordinates = addressReverseQuerySchema.parse(req.query);
  sendData(res, await reverseAddress(coordinates.latitude, coordinates.longitude));
};

export const emailRegisterController: RequestHandler = async (req, res) => {
  const input = emailRegisterSchema.parse(req.body);
  const { userId, role } = await registerWithEmailPassword(input);
  const tokens = await issueSession(userId, role);
  const user = await User.findById(userId)
    .select('phoneE164 phone name email role status assignedCity savedAddresses notificationPrefs')
    .lean();
  res.cookie(refreshCookieName, tokens.refreshToken, refreshCookieOptions);
  sendData(res, {
    accessToken: tokens.accessToken,
    user: user
      ? {
          id: user._id.toString(),
          phone: user.phone || user.phoneE164,
          phoneE164: user.phoneE164 || user.phone,
          name: user.name,
          email: user.email,
          role: user.role,
          status: user.status,
          savedAddresses: (user.savedAddresses || []).map(addressResponse),
        }
      : { id: userId, role },
  }, 201);
};

export const emailLoginController: RequestHandler = async (req, res) => {
  const input = emailLoginSchema.parse(req.body);
  const { userId, role } = await loginWithEmailPassword(input.email, input.password);
  const tokens = await issueSession(userId, role);
  const user = await User.findById(userId)
    .select('phoneE164 phone name email role status assignedCity adminStatusLock savedAddresses notificationPrefs')
    .lean();
  res.cookie(refreshCookieName, tokens.refreshToken, refreshCookieOptions);
  sendData(res, {
    accessToken: tokens.accessToken,
    user: user
      ? {
          id: user._id.toString(),
          phone: user.phone || user.phoneE164,
          phoneE164: user.phoneE164 || user.phone,
          name: user.name,
          email: user.email,
          role: user.role,
          status: user.status,
          deliveryPartnerSuspended: isDeliveryPartnerSuspended(user),
          ...(user.adminStatusLock ? { adminStatusLock: user.adminStatusLock } : {}),
          ...(user.assignedCity ? { assignedCity: user.assignedCity } : {}),
          savedAddresses: (user.savedAddresses || []).map(addressResponse),
        }
      : { id: userId, role },
  });
};

export const getNotificationPrefsController: RequestHandler = async (req, res) => {
  const user = await User.findById(authenticatedUserId(req)).select('notificationPrefs').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  sendData(res, {
    orderUpdates: user.notificationPrefs?.orderUpdates ?? true,
    paymentUpdates: user.notificationPrefs?.paymentUpdates ?? true,
    cancellationRefundUpdates: user.notificationPrefs?.cancellationRefundUpdates ?? true,
    offersPromotions: user.notificationPrefs?.offersPromotions ?? true,
  });
};

export const updateNotificationPrefsController: RequestHandler = async (req, res) => {
  const prefs = notificationPrefsSchema.parse(req.body);
  const setFields: Record<string, boolean> = {};
  if (prefs.orderUpdates !== undefined) setFields['notificationPrefs.orderUpdates'] = prefs.orderUpdates;
  if (prefs.paymentUpdates !== undefined) setFields['notificationPrefs.paymentUpdates'] = prefs.paymentUpdates;
  if (prefs.cancellationRefundUpdates !== undefined) setFields['notificationPrefs.cancellationRefundUpdates'] = prefs.cancellationRefundUpdates;
  if (prefs.offersPromotions !== undefined) setFields['notificationPrefs.offersPromotions'] = prefs.offersPromotions;

  const user = await User.findByIdAndUpdate(
    authenticatedUserId(req),
    { $set: setFields },
    { new: true },
  ).select('notificationPrefs').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  sendData(res, {
    orderUpdates: user.notificationPrefs?.orderUpdates ?? true,
    paymentUpdates: user.notificationPrefs?.paymentUpdates ?? true,
    cancellationRefundUpdates: user.notificationPrefs?.cancellationRefundUpdates ?? true,
    offersPromotions: user.notificationPrefs?.offersPromotions ?? true,
  });
};

export const listSavedProductsController: RequestHandler = async (req, res) => {
  const user = await User.findById(authenticatedUserId(req)).select('savedProductIds').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const ids = user.savedProductIds || [];
  const products = ids.length
    ? await Product.find({ _id: { $in: ids }, isActive: true, isArchived: false })
        .select('sellerId name slug brand category categoryId categoryName pricePaise printedUnitMrpPaise imageUrls stock variants')
        .lean()
    : [];
  sendData(res, {
    savedProductIds: ids.map((id) => id.toString()),
    products,
  });
};

export const toggleSavedProductController: RequestHandler = async (req, res) => {
  const { productId } = savedProductParamsSchema.parse(req.params);
  const userId = authenticatedUserId(req);
  const exists = await Product.exists({ _id: productId, isArchived: false });
  if (!exists) throw new AppError(404, 'NOT_FOUND', 'Product not found.');

  const user = await User.findById(userId).select('savedProductIds');
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const alreadySaved = user.savedProductIds.some((id) => id.toString() === productId);
  if (alreadySaved) {
    await User.updateOne({ _id: userId }, { $pull: { savedProductIds: productId } });
  } else {
    await User.updateOne({ _id: userId }, { $addToSet: { savedProductIds: productId } });
  }
  sendData(res, { productId, saved: !alreadySaved });
};
