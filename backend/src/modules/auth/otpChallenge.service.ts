import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { isMailerConfigured, sendMailStrict } from '../../utils/mailer.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { isFixedLoginCodeAllowed } from './otpPreviewTestMode.js';
import { OtpChallenge } from './otpChallenge.model.js';
import { otpProvider, sendFast2SmsOtp } from './otpProvider.js';
import { User } from './user.model.js';

export type OtpChannel = 'phone' | 'email';
export type OtpPurpose = 'auth' | 'signup' | 'link_email' | 'change_phone' | 'cod_verification';

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
const OTP_MAX_FAILED_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

// Per-process lockout store (complements MongoDB OtpChallenge attempt count)
const otpLockoutStore = new Map<string, { failedAttempts: number; lockedUntil: number }>();

function hashOtpCode(code: string, salt = randomBytes(16).toString('hex')): string {
  const digest = createHash('sha256').update(`${salt}:${code}`).digest('hex');
  return `${salt}:${digest}`;
}

function verifyOtpHash(code: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const candidateHex = createHash('sha256').update(`${salt}:${code}`).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const candidateBuf = Buffer.from(candidateHex, 'hex');
  if (expectedBuf.length !== candidateBuf.length) return false;
  return timingSafeEqual(expectedBuf, candidateBuf);
}

export function otpLockKey(channel: OtpChannel, identifier: string): string {
  return `${channel}:${identifier}`;
}

export function getOtpLockRemainingSeconds(channel: OtpChannel, identifier: string): number {
  const key = otpLockKey(channel, identifier);
  const entry = otpLockoutStore.get(key);
  if (!entry) return 0;
  const remainingMs = entry.lockedUntil - Date.now();
  if (remainingMs <= 0) {
    if (entry.lockedUntil > 0) otpLockoutStore.delete(key);
    return 0;
  }
  return Math.ceil(remainingMs / 1000);
}

export function lockedMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many incorrect OTP attempts. Verification is temporarily locked for ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

async function recordSuspiciousOtpLockout(channel: OtpChannel, identifier: string): Promise<void> {
  try {
    const query = channel === 'email' ? { email: identifier } : { phoneE164: identifier };
    const matchedUser = await User.findOne(query).select('_id').lean();
    if (matchedUser?._id) {
      await AuditLog.create({
        actorId: matchedUser._id,
        action: 'auth.otp_lockout_alert',
        resourceType: 'user',
        resourceId: matchedUser._id.toString(),
        metadata: {
          channel,
          reason: 'repeated_incorrect_otp_attempts',
          lockoutMinutes: Math.ceil(OTP_LOCKOUT_MS / 60_000),
        },
      });
    }
  } catch {
    // Non-blocking security audit
  }
  logger.warn('Suspicious OTP lockout triggered', { channel });
}

function recordOtpFailure(channel: OtpChannel, identifier: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const key = otpLockKey(channel, identifier);
  const current = otpLockoutStore.get(key) ?? { failedAttempts: 0, lockedUntil: 0 };
  const nextAttempts = current.failedAttempts + 1;
  if (nextAttempts >= OTP_MAX_FAILED_ATTEMPTS) {
    const lockedUntil = Date.now() + OTP_LOCKOUT_MS;
    otpLockoutStore.set(key, { failedAttempts: nextAttempts, lockedUntil });
    void recordSuspiciousOtpLockout(channel, identifier);
    return { locked: true, remainingAttempts: 0, retryAfterSeconds: Math.ceil(OTP_LOCKOUT_MS / 1000) };
  }
  otpLockoutStore.set(key, { failedAttempts: nextAttempts, lockedUntil: 0 });
  return { locked: false, remainingAttempts: OTP_MAX_FAILED_ATTEMPTS - nextAttempts, retryAfterSeconds: 0 };
}

export function clearOtpFailures(channel: OtpChannel, identifier: string): void {
  otpLockoutStore.delete(otpLockKey(channel, identifier));
}

export function resetOtpLockoutsForTests(): void {
  otpLockoutStore.clear();
}

const COD_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function signCodVerificationToken(email: string): string {
  const normalized = email.trim().toLowerCase();
  const expiresAt = Date.now() + COD_TOKEN_TTL_MS;
  const payload = `${normalized}|${expiresAt}`;
  const sig = createHmac('sha256', env.JWT_ACCESS_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}|${sig}`, 'utf8').toString('base64url');
}

export function verifyCodVerificationToken(token: string, expectedEmail?: string): { valid: boolean; email?: string } {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split('|');
    if (parts.length !== 3) return { valid: false };
    const [email, expiresStr, sigHex] = parts;
    if (!email || !expiresStr || !sigHex) return { valid: false };
    const expiresAt = Number(expiresStr);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return { valid: false };
    if (expectedEmail && email !== expectedEmail.trim().toLowerCase()) return { valid: false };
    const expectedSig = createHmac('sha256', env.JWT_ACCESS_SECRET).update(`${email}|${expiresStr}`).digest('hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    const actualBuf = Buffer.from(sigHex, 'hex');
    if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
      return { valid: false };
    }
    return { valid: true, email };
  } catch {
    return { valid: false };
  }
}

function isEmailProviderConfigured(): boolean {
  return isMailerConfigured();
}

async function sendEmailOtpViaProvider(email: string, code: string, purpose: OtpPurpose): Promise<void> {
  if (!isMailerConfigured()) {
    if (env.NODE_ENV === 'production') {
      throw new AppError(
        503,
        'EMAIL_PROVIDER_NOT_CONFIGURED',
        'Email OTP delivery service is not configured on the server. Please set PLATFORM_EMAIL and PLATFORM_APP_PASS in .env.',
      );
    }
    return;
  }

  const subjectMap: Record<OtpPurpose, string> = {
    auth: 'Your Quicky Login Verification Code',
    signup: 'Verify Your Email for Quicky Signup',
    link_email: 'Verify Your Email Address on Quicky',
    change_phone: 'Your Quicky Verification Code',
    cod_verification: 'Quicky Cash on Delivery (COD) Verification Code',
  };

  const contextMap: Record<OtpPurpose, string> = {
    auth: 'sign in to your Quicky account',
    signup: 'complete your Quicky account signup',
    link_email: 'verify and link your email address on Quicky',
    change_phone: 'verify your Quicky account request',
    cod_verification: 'confirm your Cash on Delivery (COD) order on Quicky',
  };

  const subject = subjectMap[purpose];
  const actionText = contextMap[purpose];
  const text = `Your Quicky one-time verification code is ${code}.\n\nUse this 6-digit code to ${actionText}. It expires in 5 minutes and can only be used once.\n\nIf you did not request this code, please ignore this email.`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${subject}</title></head>
<body style="margin:0;padding:24px;background:#f9fafb;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:480px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
    <h2 style="margin:0 0 12px;font-size:20px;color:#111827;">Quicky Verification Code</h2>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.5;">Use the 6-digit code below to ${actionText}:</p>
    <div style="font-size:32px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px;margin:16px 0;background:#f3f4f6;border-radius:8px;color:#111827;">${code}</div>
    <p style="margin:0 0 12px;color:#6b7280;font-size:12px;line-height:1.5;">This code expires in <strong>5 minutes</strong> and can only be used once. Do not share it with anyone.</p>
    <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0;" />
    <p style="margin:0;color:#9ca3af;font-size:11px;">Quicky Shop · Automated Account Security Notification</p>
  </div>
</body>
</html>`;

  try {
    await sendMailStrict({ to: email, subject, text, html, category: 'otp' });
  } catch (error) {
    logger.warn('Email SMTP OTP delivery failed', {
      purpose,
      error: error instanceof Error ? error.message : String(error),
    });
    throw new AppError(503, 'EMAIL_PROVIDER_UNAVAILABLE', 'Unable to send email verification code right now.');
  }
}

export interface IssueOtpResult {
  channel: OtpChannel;
  destination: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  deliveryMode: 'msg91' | 'fast2sms' | 'gmail' | 'development';
}

export async function issueOtpChallenge(params: {
  channel: OtpChannel;
  identifier: string;
  purpose: OtpPurpose;
  bypassCooldown?: boolean;
}): Promise<IssueOtpResult> {
  const { channel, identifier, purpose, bypassCooldown = false } = params;

  const lockSeconds = getOtpLockRemainingSeconds(channel, identifier);
  if (lockSeconds > 0) {
    throw new AppError(429, 'OTP_LOCKED', lockedMessage(lockSeconds));
  }

  const fixedLoginCodeAllowed = channel === 'phone' && isFixedLoginCodeAllowed({
    nodeEnv: env.NODE_ENV,
    vercelEnv: env.VERCEL_ENV,
    previewTestEnabled: env.OTP_TEST_MODE,
    phoneAllowlist: env.OTP_TEST_PHONE_ALLOWLIST,
    phoneE164: identifier,
  });

  if (
    channel === 'phone'
    && env.NODE_ENV === 'production'
    && fixedLoginCodeAllowed
    && (!env.FIXED_LOGIN_CODE || !/^\d{6}$/.test(env.FIXED_LOGIN_CODE))
  ) {
    logger.warn('Allowlisted phone OTP requested without a 6-digit FIXED_LOGIN_CODE configured');
    throw new AppError(
      503,
      'PHONE_AUTH_NOT_CONFIGURED',
      'Allowlisted phone sign-in is enabled, but the server login code is not configured yet.',
    );
  }

  if (
    channel === 'phone'
    && env.NODE_ENV === 'production'
    && env.OTP_PROVIDER !== 'msg91'
    && env.OTP_PROVIDER !== 'fast2sms'
    && !fixedLoginCodeAllowed
  ) {
    const allowlistActive = env.OTP_TEST_MODE && env.OTP_TEST_PHONE_ALLOWLIST.length > 0;
    throw new AppError(
      503,
      'PHONE_AUTH_NOT_CONFIGURED',
      allowlistActive
        ? 'Phone OTP sign-in is currently restricted to allowlisted test numbers until SMS delivery is configured.'
        : 'Phone OTP sign-in is not configured for this deployment yet.',
    );
  }
  if (channel === 'email' && env.NODE_ENV === 'production' && !isEmailProviderConfigured()) {
    throw new AppError(
      503,
      'EMAIL_PROVIDER_NOT_CONFIGURED',
      'Email OTP delivery service is not configured on the server.',
    );
  }

  const now = new Date();
  const existing = await OtpChallenge.findOne({ channel, identifier }).lean();
  if (existing && !bypassCooldown && env.NODE_ENV !== 'test') {
    const elapsedMs = now.getTime() - new Date(existing.lastRequestedAt).getTime();
    if (elapsedMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      throw new AppError(
        429,
        'OTP_RESEND_COOLDOWN',
        `Please wait ${waitSec} second${waitSec === 1 ? '' : 's'} before requesting another verification code.`,
      );
    }
  }

  let providerRequestId: string | undefined;
  let codeHash: string | undefined;
  let deliveryMode: IssueOtpResult['deliveryMode'] = 'development';

  if (channel === 'phone' && env.OTP_PROVIDER === 'msg91' && !fixedLoginCodeAllowed) {
    providerRequestId = await otpProvider.request(identifier);
    deliveryMode = 'msg91';
  } else if (channel === 'phone' && env.OTP_PROVIDER === 'fast2sms' && !fixedLoginCodeAllowed) {
    const generatedCode = randomInt(100000, 1000000).toString();
    codeHash = hashOtpCode(generatedCode);
    providerRequestId = await sendFast2SmsOtp(identifier, generatedCode);
    deliveryMode = 'fast2sms';
  } else {
    const emailWillSendLive = channel === 'email' && isEmailProviderConfigured();
    const configuredCodeAllowed = channel === 'phone'
      ? fixedLoginCodeAllowed
      : env.NODE_ENV !== 'production' && !emailWillSendLive;
    const configuredDevCode = channel === 'phone' ? env.FIXED_LOGIN_CODE : env.DEV_OTP_CODE;
    const generatedCode =
      configuredCodeAllowed && configuredDevCode && /^\d{6}$/.test(configuredDevCode)
        ? configuredDevCode
        : randomInt(100000, 1000000).toString();

    codeHash = hashOtpCode(generatedCode);

    if (emailWillSendLive) {
      await sendEmailOtpViaProvider(identifier, generatedCode, purpose);
      deliveryMode = 'gmail';
    } else if (env.NODE_ENV === 'development') {
      logger.info('Development OTP challenge issued', { channel, purpose });
    }
  }

  await OtpChallenge.findOneAndUpdate(
    { channel, identifier },
    {
      $set: {
        channel,
        identifier,
        ...(channel === 'phone' ? { phoneE164: identifier } : {}),
        purpose,
        ...(codeHash ? { codeHash } : {}),
        ...(providerRequestId ? { providerRequestId } : {}),
        lastRequestedAt: now,
        expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        attempts: 0,
      },
      $unset: {
        verificationStartedAt: 1,
        ...(!codeHash ? { codeHash: 1 } : {}),
        ...(!providerRequestId ? { providerRequestId: 1 } : {}),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  return {
    channel,
    destination: identifier,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendAfterSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
    deliveryMode,
  };
}

export async function verifyOtpChallenge(params: {
  channel: OtpChannel;
  identifier: string;
  code: string;
  purpose?: OtpPurpose;
}): Promise<void> {
  const { channel, identifier, code, purpose } = params;

  const lockSeconds = getOtpLockRemainingSeconds(channel, identifier);
  if (lockSeconds > 0) {
    throw new AppError(429, 'OTP_LOCKED', lockedMessage(lockSeconds));
  }

  if (!/^\d{6}$/.test(code)) {
    const failure = recordOtpFailure(channel, identifier);
    if (failure.locked) {
      throw new AppError(429, 'OTP_LOCKED', lockedMessage(failure.retryAfterSeconds));
    }
    throw new AppError(
      400,
      'INVALID_OTP',
      `Invalid verification code. ${failure.remainingAttempts} attempt${failure.remainingAttempts === 1 ? '' : 's'} remaining.`,
    );
  }

  const verificationStartedAt = new Date();
  const challenge = await OtpChallenge.findOneAndUpdate(
    {
      channel,
      identifier,
      ...(purpose ? { purpose } : {}),
      expiresAt: { $gt: verificationStartedAt },
      attempts: { $lt: OTP_MAX_FAILED_ATTEMPTS },
      verificationStartedAt: { $exists: false },
    },
    {
      $inc: { attempts: 1 },
      $set: { verificationStartedAt },
    },
    { new: true },
  );

  if (!challenge) {
    const failure = recordOtpFailure(channel, identifier);
    if (failure.locked) {
      throw new AppError(429, 'OTP_LOCKED', lockedMessage(failure.retryAfterSeconds));
    }
    throw new AppError(400, 'OTP_INVALID', 'The verification code is invalid, already used, or expired. Please request a new code.');
  }

  let verified = false;
  try {
    if (channel === 'phone' && env.OTP_PROVIDER === 'msg91' && !challenge.codeHash) {
      verified = await otpProvider.verify(identifier, challenge.providerRequestId ?? undefined, code);
    } else if (challenge.codeHash) {
      verified = verifyOtpHash(code, challenge.codeHash);
    }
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
    const failure = recordOtpFailure(channel, identifier);
    if (failure.locked) {
      throw new AppError(429, 'OTP_LOCKED', lockedMessage(failure.retryAfterSeconds));
    }
    throw new AppError(
      400,
      'INVALID_OTP',
      `Invalid verification code. ${failure.remainingAttempts} attempt${failure.remainingAttempts === 1 ? '' : 's'} remaining.`,
    );
  }

  // Single-use atomic consumption prevents replay and concurrent verification races
  const consumed = await OtpChallenge.deleteOne({ _id: challenge._id, verificationStartedAt });
  if (consumed.deletedCount !== 1) {
    throw new AppError(400, 'OTP_INVALID', 'This verification code has already been used.');
  }

  clearOtpFailures(channel, identifier);
}
