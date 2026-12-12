import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { OtpChallenge } from './otpChallenge.model.js';
import { User } from './user.model.js';
import { canAccountSignIn } from './roles.js';
import { otpProvider } from './otpProvider.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

export async function requestOtp(phoneE164: string): Promise<void> {
  const now = new Date();
  let challenge;
  try {
    challenge = await OtpChallenge.findOneAndUpdate(
      {
        phoneE164,
        $or: [
          { lastRequestedAt: { $lte: new Date(now.getTime() - 60_000) } },
          { lastRequestedAt: { $exists: false } },
        ],
      },
      {
        $set: {
          lastRequestedAt: now,
          expiresAt: new Date(now.getTime() + OTP_TTL_MS),
          attempts: 0,
        },
        $unset: { providerRequestId: 1, verificationStartedAt: 1 },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Request a new verification code after one minute.');
    }
    throw error;
  }
  if (!challenge) {
    throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'Unable to start verification right now.');
  }

  const providerRequestId = await otpProvider.request(phoneE164);
  const providerUpdate = providerRequestId
    ? { $set: { providerRequestId } }
    : { $unset: { providerRequestId: 1 } };
  await OtpChallenge.updateOne({ _id: challenge._id, lastRequestedAt: now }, providerUpdate);
}

export async function verifyOtp(phoneE164: string, code: string): Promise<{ userId: string; role: string }> {
  const verificationStartedAt = new Date();
  const challenge = await OtpChallenge.findOneAndUpdate(
    {
      phoneE164,
      expiresAt: { $gt: new Date() },
      attempts: { $lt: MAX_OTP_ATTEMPTS },
      verificationStartedAt: { $exists: false },
    },
    { $inc: { attempts: 1 }, $set: { verificationStartedAt } },
    { new: true },
  );
  if (!challenge) {
    throw new AppError(400, 'OTP_INVALID', 'The verification code is invalid or expired.');
  }

  let verified: boolean;
  try {
    verified = await otpProvider.verify(phoneE164, challenge.providerRequestId ?? undefined, code);
  } catch (error) {
    await OtpChallenge.updateOne(
      { _id: challenge._id, verificationStartedAt },
      { $unset: { verificationStartedAt: 1 } },
    );
    throw error;
  }
  if (!verified) {
    await OtpChallenge.updateOne(
      { _id: challenge._id, verificationStartedAt },
      { $unset: { verificationStartedAt: 1 } },
    );
    throw new AppError(400, 'OTP_INVALID', 'The verification code is invalid or expired.');
  }

  const consumed = await OtpChallenge.deleteOne({
    _id: challenge._id,
    verificationStartedAt,
  });
  if (consumed.deletedCount !== 1) {
    throw new AppError(400, 'OTP_INVALID', 'The verification code is invalid or expired.');
  }
  const user = await User.findOneAndUpdate(
    { phoneE164 },
    { $setOnInsert: { phoneE164, role: 'customer', status: 'active' } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  if (!canAccountSignIn(user)) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is unavailable.');
  }

  return { userId: user!.id, role: user!.role };
}

const ALLOWED_JWT_ISSUERS: [string, ...string[]] = ['quicky-api', 'esakhi-api'];
const ALLOWED_JWT_AUDIENCES: [string, ...string[]] = ['quicky-client', 'esakhi-client'];

async function buildSession(userId: string, role: string): Promise<{ accessToken: string; refreshToken: string }> {
  const accessToken = jwt.sign({ role }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    expiresIn: 12 * 60 * 60,
    issuer: 'quicky-api',
    audience: 'quicky-client',
  });
  const refreshToken = jwt.sign({ type: 'refresh', jti: randomUUID() }, env.JWT_REFRESH_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    expiresIn: `${env.JWT_REFRESH_TTL_DAYS}d`,
    issuer: 'quicky-api',
    audience: 'quicky-client',
  });
  return { accessToken, refreshToken };
}

export async function issueSession(userId: string, role: string): Promise<{ accessToken: string; refreshToken: string }> {
  const session = await buildSession(userId, role);
  const refreshTokenHash = await bcrypt.hash(session.refreshToken, 12);
  const updated = await User.updateOne(
    { _id: userId, $or: [{ status: 'active' }, { role: 'delivery_partner', status: 'disabled' }] },
    { $set: { refreshTokenHash } },
  );
  if (updated.matchedCount !== 1) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is unavailable.');
  }
  return session;
}

export async function rotateSession(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
  let payload: jwt.JwtPayload;
  try {
    const decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: ALLOWED_JWT_ISSUERS,
      audience: ALLOWED_JWT_AUDIENCES,
    });
    if (typeof decoded === 'string' || decoded.type !== 'refresh' || !decoded.sub) {
      throw new Error('Invalid refresh token payload');
    }
    payload = decoded;
  } catch {
    throw new AppError(401, 'REFRESH_TOKEN_INVALID', 'The refresh session is invalid or expired.');
  }

  const user = await User.findById(payload.sub).select('+refreshTokenHash');
  if (!user || !canAccountSignIn(user) || !user.refreshTokenHash ||
      !(await bcrypt.compare(refreshToken, user.refreshTokenHash))) {
    throw new AppError(401, 'REFRESH_TOKEN_INVALID', 'The refresh session is invalid or expired.');
  }

  const session = await buildSession(user.id, user.role);
  const newHash = await bcrypt.hash(session.refreshToken, 12);
  const result = await User.updateOne(
    { _id: user._id, refreshTokenHash: user.refreshTokenHash },
    { $set: { refreshTokenHash: newHash } },
  );
  if (result.modifiedCount !== 1) {
    throw new AppError(401, 'REFRESH_TOKEN_INVALID', 'The refresh session has already been rotated.');
  }
  return session;
}

export async function revokeSession(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;
  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: ALLOWED_JWT_ISSUERS,
      audience: ALLOWED_JWT_AUDIENCES,
    });
  } catch {
    return;
  }
  if (typeof payload !== 'string' && payload.sub) {
    await User.updateOne({ _id: payload.sub }, { $unset: { refreshTokenHash: 1 } });
  }
}

export async function registerWithEmailPassword(input: {
  name: string;
  phone: string;
  email: string;
  password: string;
}): Promise<{ userId: string; role: string }> {
  const existingEmail = await User.findOne({ email: input.email }).select('_id').lean();
  if (existingEmail) {
    throw new AppError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists.');
  }
  const existingPhone = await User.findOne({ phoneE164: input.phone }).select('_id passwordHash status role').lean();
  const passwordHash = await bcrypt.hash(input.password, 12);

  if (existingPhone) {
    if (!canAccountSignIn(existingPhone)) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is unavailable.');
    }
    if (existingPhone.passwordHash) {
      throw new AppError(409, 'PHONE_ALREADY_REGISTERED', 'An account with this mobile number already exists.');
    }
    // Upgrade an OTP-only customer account to also support email/password login
    await User.updateOne(
      { _id: existingPhone._id },
      { $set: { name: input.name, email: input.email, passwordHash } },
    );
    return { userId: String(existingPhone._id), role: existingPhone.role || 'customer' };
  }

  const created = await User.create({
    phoneE164: input.phone,
    phone: input.phone,
    name: input.name,
    email: input.email,
    passwordHash,
    role: 'customer',
    status: 'active',
  });
  return { userId: created.id, role: created.role };
}

export async function loginWithEmailPassword(email: string, password: string): Promise<{ userId: string; role: string }> {
  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user || !user.passwordHash) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (!canAccountSignIn(user)) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is unavailable.');
  }
  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  return { userId: user.id, role: user.role };
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}
