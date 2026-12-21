import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { parseOtpPhoneAllowlist } from '../modules/auth/otpPreviewTestMode.js';

const backendEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
dotenv.config({ path: backendEnvPath });
dotenv.config();

function cleanEnvString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim().replace(/^["']+|["']+$/g, '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const sanitizedEnv: Record<string, string | undefined> = {
  ...process.env,
  NODE_ENV: cleanEnvString(process.env.NODE_ENV),
  MONGODB_URI: cleanEnvString(process.env.MONGODB_URI),
  MONGODB_DB_NAME: cleanEnvString(process.env.MONGODB_DB_NAME),
  CLIENT_ORIGINS: cleanEnvString(process.env.CLIENT_ORIGINS),
  GEOCODER_BASE_URL: cleanEnvString(process.env.GEOCODER_BASE_URL),
  JWT_ACCESS_SECRET: cleanEnvString(process.env.JWT_ACCESS_SECRET),
  JWT_REFRESH_SECRET: cleanEnvString(process.env.JWT_REFRESH_SECRET),
  OTP_PROVIDER: cleanEnvString(process.env.OTP_PROVIDER),
  FIXED_LOGIN_CODE: cleanEnvString(process.env.FIXED_LOGIN_CODE),
  DEV_OTP_CODE: cleanEnvString(process.env.DEV_OTP_CODE),
  OTP_TEST_MODE: cleanEnvString(process.env.OTP_TEST_MODE)?.toLowerCase(),
  OTP_TEST_PHONE_ALLOWLIST: cleanEnvString(process.env.OTP_TEST_PHONE_ALLOWLIST),
  VERCEL_ENV: cleanEnvString(process.env.VERCEL_ENV)?.toLowerCase(),
  MSG91_AUTH_KEY: cleanEnvString(process.env.MSG91_AUTH_KEY),
  MSG91_OTP_TEMPLATE_ID: cleanEnvString(process.env.MSG91_OTP_TEMPLATE_ID),
  FAST2SMS_API_KEY: cleanEnvString(process.env.FAST2SMS_API_KEY),
  FAST2SMS_ROUTE: cleanEnvString(process.env.FAST2SMS_ROUTE)?.toLowerCase(),
  FAST2SMS_SENDER_ID: cleanEnvString(process.env.FAST2SMS_SENDER_ID),
  FAST2SMS_DLT_MESSAGE_ID: cleanEnvString(process.env.FAST2SMS_DLT_MESSAGE_ID),
  PLATFORM_EMAIL: cleanEnvString(process.env.PLATFORM_EMAIL),
  PLATFORM_APP_PASS: cleanEnvString(process.env.PLATFORM_APP_PASS),
  SMTP_HOST: cleanEnvString(process.env.SMTP_HOST),
  SMTP_PORT: cleanEnvString(process.env.SMTP_PORT),
  SMTP_FROM_NOREPLY: cleanEnvString(process.env.SMTP_FROM_NOREPLY),
  SMTP_FROM_ORDERS: cleanEnvString(process.env.SMTP_FROM_ORDERS),
  SMTP_FROM_SUPPORT: cleanEnvString(process.env.SMTP_FROM_SUPPORT),
  SMTP_FROM_PARTNERS: cleanEnvString(process.env.SMTP_FROM_PARTNERS),
  SMTP_FROM_ADMIN: cleanEnvString(process.env.SMTP_FROM_ADMIN),
  SMTP_PASS_NOREPLY: cleanEnvString(process.env.SMTP_PASS_NOREPLY),
  SMTP_PASS_ORDERS: cleanEnvString(process.env.SMTP_PASS_ORDERS),
  SMTP_PASS_SUPPORT: cleanEnvString(process.env.SMTP_PASS_SUPPORT),
  SMTP_PASS_PARTNERS: cleanEnvString(process.env.SMTP_PASS_PARTNERS),
  SMTP_PASS_ADMIN: cleanEnvString(process.env.SMTP_PASS_ADMIN),
  QUICKY_SUPPORT_EMAIL: cleanEnvString(process.env.QUICKY_SUPPORT_EMAIL),
  CLOUDINARY_CLOUD_NAME: cleanEnvString(process.env.CLOUDINARY_CLOUD_NAME),
  CLOUDINARY_API_KEY: cleanEnvString(process.env.CLOUDINARY_API_KEY),
  CLOUDINARY_API_SECRET: cleanEnvString(process.env.CLOUDINARY_API_SECRET),
  CLOUDINARY_URL: cleanEnvString(process.env.CLOUDINARY_URL),
  CLOUDINARY_FOLDER: cleanEnvString(process.env.CLOUDINARY_FOLDER),
  LOG_LEVEL: cleanEnvString(process.env.LOG_LEVEL),
};

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).catch('development').default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).catch(5000).default(5000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).catch(1).default(1),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//, 'Set MONGODB_URI in backend/.env.'),
  MONGODB_DB_NAME: z.string().min(1).max(64).optional(),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  GEOCODER_BASE_URL: z.string().url().catch('https://photon.komoot.io').default('https://photon.komoot.io'),
  JWT_ACCESS_SECRET: z.string().regex(/^[a-fA-F0-9]{128}$/, 'Use 64 random bytes encoded as 128 hex characters.'),
  JWT_REFRESH_SECRET: z.string().regex(/^[a-fA-F0-9]{128}$/, 'Use a different 64 random bytes encoded as 128 hex characters.'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(30).catch(7).default(7),
  OTP_PROVIDER: z.string().optional(),
  FIXED_LOGIN_CODE: z.string().regex(/^\d{6}$/, 'Use a 6-digit numeric login code.').optional(),
  DEV_OTP_CODE: z.string().regex(/^\d{6}$/).catch('246810').default('246810'),
  OTP_TEST_MODE: z.enum(['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'])
    .catch('false')
    .default('false')
    .transform((value) => value === 'true' || value === '1' || value === 'yes' || value === 'on'),
  OTP_TEST_PHONE_ALLOWLIST: z.string().default(''),
  VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional().catch(undefined),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  FAST2SMS_API_KEY: z.string().min(1).optional(),
  FAST2SMS_ROUTE: z.enum(['otp', 'q', 'dlt']).catch('otp').default('otp'),
  FAST2SMS_SENDER_ID: z.string().min(1).optional(),
  FAST2SMS_DLT_MESSAGE_ID: z.string().min(1).optional(),
  PLATFORM_EMAIL: z.string().email('PLATFORM_EMAIL must be a valid email address.').optional(),
  PLATFORM_APP_PASS: z.string().min(1).optional(),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  SMTP_FROM_NOREPLY: z.string().email().optional(),
  SMTP_FROM_ORDERS: z.string().email().optional(),
  SMTP_FROM_SUPPORT: z.string().email().optional(),
  SMTP_FROM_PARTNERS: z.string().email().optional(),
  SMTP_FROM_ADMIN: z.string().email().optional(),
  SMTP_PASS_NOREPLY: z.string().min(1).optional(),
  SMTP_PASS_ORDERS: z.string().min(1).optional(),
  SMTP_PASS_SUPPORT: z.string().min(1).optional(),
  SMTP_PASS_PARTNERS: z.string().min(1).optional(),
  SMTP_PASS_ADMIN: z.string().min(1).optional(),
  QUICKY_SUPPORT_EMAIL: z.string().email().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  CLOUDINARY_URL: z.string().min(1).optional(),
  CLOUDINARY_FOLDER: z.string().min(1).optional(),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']).catch('info').default('info'),
});

const parsed = envSchema.safeParse(sanitizedEnv);

if (!parsed.success) {
  const issues = parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
  throw new Error(`Invalid backend environment configuration:\n${issues.join('\n')}`);
}

const config = parsed.data;
const otpProvider: 'development' | 'msg91' | 'fast2sms' =
  config.OTP_PROVIDER === 'msg91' && config.MSG91_AUTH_KEY && config.MSG91_OTP_TEMPLATE_ID
    ? 'msg91'
    : (config.OTP_PROVIDER === 'fast2sms' || !config.OTP_PROVIDER) && config.FAST2SMS_API_KEY
      ? 'fast2sms'
      : 'development';

const allowlistResult = parseOtpPhoneAllowlist(config.OTP_TEST_PHONE_ALLOWLIST);
if (allowlistResult.invalidEntries.length > 0) {
  console.warn(
    `WARNING: Ignoring ${allowlistResult.invalidEntries.length} invalid OTP_TEST_PHONE_ALLOWLIST entr${allowlistResult.invalidEntries.length === 1 ? 'y' : 'ies'}. Use Indian mobile numbers such as +919876543210.`,
  );
}

const explicitFixedLoginCode = config.FIXED_LOGIN_CODE ?? (
  sanitizedEnv.DEV_OTP_CODE && /^\d{6}$/.test(sanitizedEnv.DEV_OTP_CODE)
    ? sanitizedEnv.DEV_OTP_CODE
    : undefined
);

const configuredCorsOrigins = config.CLIENT_ORIGINS
  .split(',')
  .map((origin) => origin.trim().replace(/^["']+|["']+$/g, '').trim())
  .filter((origin) => Boolean(origin) && origin !== '*');

const corsOrigins: string[] = [];
for (const origin of configuredCorsOrigins) {
  try {
    const parsedOrigin = new URL(origin);
    if (config.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:') continue;
    corsOrigins.push(parsedOrigin.origin);
  } catch {
    // Ignore malformed origin entry rather than crashing serverless startup
  }
}
if (corsOrigins.length === 0 && config.NODE_ENV !== 'production') {
  corsOrigins.push('http://localhost:5173');
}

if (config.NODE_ENV === 'production' && otpProvider === 'development') {
  if (config.OTP_TEST_MODE && allowlistResult.phones.length > 0 && explicitFixedLoginCode) {
    console.warn(
      `WARNING: Allowlisted fixed-code phone sign-in is active for ${allowlistResult.phones.length} phone number(s). Disable OTP_TEST_MODE or clear OTP_TEST_PHONE_ALLOWLIST once SMS OTP (Fast2SMS or MSG91) is configured.`,
    );
  } else if (config.OTP_TEST_MODE && allowlistResult.phones.length > 0 && !explicitFixedLoginCode) {
    console.warn(
      'WARNING: OTP_TEST_MODE is enabled with OTP_TEST_PHONE_ALLOWLIST, but FIXED_LOGIN_CODE is missing. Set a 6-digit FIXED_LOGIN_CODE to enable allowlisted phone sign-in.',
    );
  } else if (config.OTP_TEST_MODE && allowlistResult.phones.length === 0) {
    console.warn('WARNING: OTP_TEST_MODE is enabled, but OTP_TEST_PHONE_ALLOWLIST has no valid Indian mobile numbers.');
  } else {
    console.warn('WARNING: Phone OTP sign-in is disabled in production until MSG91 or allowlisted OTP_TEST_MODE is configured.');
  }
}

export const env = {
  ...config,
  OTP_TEST_PHONE_ALLOWLIST: allowlistResult.phones,
  FIXED_LOGIN_CODE: explicitFixedLoginCode ?? (config.NODE_ENV === 'production' ? undefined : '246810'),
  OTP_PROVIDER: otpProvider,
  corsOrigins,
};
