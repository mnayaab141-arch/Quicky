import 'dotenv/config';
import { z } from 'zod';

function cleanEnvString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim().replace(/^["']+|["']+$/g, '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const sanitizedEnv: Record<string, string | undefined> = {
  ...process.env,
  NODE_ENV: cleanEnvString(process.env.NODE_ENV),
  MONGODB_URI: cleanEnvString(process.env.MONGODB_URI),
  CLIENT_ORIGINS: cleanEnvString(process.env.CLIENT_ORIGINS),
  GEOCODER_BASE_URL: cleanEnvString(process.env.GEOCODER_BASE_URL),
  JWT_ACCESS_SECRET: cleanEnvString(process.env.JWT_ACCESS_SECRET),
  JWT_REFRESH_SECRET: cleanEnvString(process.env.JWT_REFRESH_SECRET),
  OTP_PROVIDER: cleanEnvString(process.env.OTP_PROVIDER),
  DEV_OTP_CODE: cleanEnvString(process.env.DEV_OTP_CODE),
  OTP_TEST_MODE: cleanEnvString(process.env.OTP_TEST_MODE),
  OTP_FIXED_CODE_MODE: cleanEnvString(process.env.OTP_FIXED_CODE_MODE),
  OTP_TEST_PHONE_ALLOWLIST: cleanEnvString(process.env.OTP_TEST_PHONE_ALLOWLIST),
  VERCEL_ENV: cleanEnvString(process.env.VERCEL_ENV),
  MSG91_AUTH_KEY: cleanEnvString(process.env.MSG91_AUTH_KEY),
  MSG91_OTP_TEMPLATE_ID: cleanEnvString(process.env.MSG91_OTP_TEMPLATE_ID),
  LOG_LEVEL: cleanEnvString(process.env.LOG_LEVEL),
};

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).catch('development').default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).catch(5000).default(5000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).catch(1).default(1),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//, 'Set MONGODB_URI in backend/.env.'),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  GEOCODER_BASE_URL: z.string().url().catch('https://photon.komoot.io').default('https://photon.komoot.io'),
  JWT_ACCESS_SECRET: z.string().regex(/^[a-fA-F0-9]{128}$/, 'Use 64 random bytes encoded as 128 hex characters.'),
  JWT_REFRESH_SECRET: z.string().regex(/^[a-fA-F0-9]{128}$/, 'Use a different 64 random bytes encoded as 128 hex characters.'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(30).catch(7).default(7),
  OTP_PROVIDER: z.string().optional(),
  DEV_OTP_CODE: z.string().regex(/^\d{6}$/).catch('246810').default('246810'),
  OTP_TEST_MODE: z.enum(['true', 'false']).catch('false').default('false').transform((value) => value === 'true'),
  // Explicit opt-in: accept DEV_OTP_CODE for phone sign-in in production while MSG91 is not configured.
  OTP_FIXED_CODE_MODE: z.enum(['true', 'false']).catch('false').default('false').transform((value) => value === 'true'),
  OTP_TEST_PHONE_ALLOWLIST: z.string()
    .default('')
    .refine(
      (value) => value.split(',').map((phone) => phone.trim()).filter(Boolean)
        .every((phone) => /^\+91[6-9]\d{9}$/.test(phone)),
      'Use comma-separated Indian E.164 phone numbers, such as +919876543210.',
    )
    .transform((value) => value.split(',').map((phone) => phone.trim()).filter(Boolean)),
  VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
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
const configuredCorsOrigins = config.CLIENT_ORIGINS
  .split(',')
  .map((origin) => origin.trim().replace(/^["']+|["']+$/g, '').trim())
  .filter((origin) => Boolean(origin) && origin !== '*');

const corsOrigins: string[] = [];
for (const origin of configuredCorsOrigins) {
  try {
    const parsedOrigin = new URL(origin);
    corsOrigins.push(parsedOrigin.origin);
  } catch {
    // Ignore malformed origin entry rather than crashing serverless startup
  }
}
if (corsOrigins.length === 0) {
  corsOrigins.push('http://localhost:5173');
}

// Never fail startup on OTP settings: fall back to the development provider unless MSG91 is fully configured.
const otpProvider: 'development' | 'msg91' =
  config.OTP_PROVIDER === 'msg91' && config.MSG91_AUTH_KEY && config.MSG91_OTP_TEMPLATE_ID ? 'msg91' : 'development';
if (config.NODE_ENV === 'production' && otpProvider !== 'msg91' && config.VERCEL_ENV !== 'preview') {
  console.warn('WARNING: using the development OTP provider without MSG91 outside Vercel Preview.');
}
if (config.NODE_ENV === 'production' && otpProvider !== 'msg91' && config.OTP_FIXED_CODE_MODE) {
  console.warn('WARNING: OTP_FIXED_CODE_MODE is ON. Anyone who knows DEV_OTP_CODE can sign in as any phone number. Configure MSG91 and turn this off.');
}

export const env = {
  ...config,
  OTP_PROVIDER: otpProvider,
  corsOrigins,
};
