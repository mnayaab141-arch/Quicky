import { describe, expect, it } from 'vitest';
import { isFixedLoginCodeAllowed, isPreviewOtpTestAllowed } from '../src/modules/auth/otpPreviewTestMode.js';

describe('Vercel Preview OTP test mode', () => {
  const phoneE164 = '+919876543210';

  it('allows an explicitly enabled, allowlisted phone only in Preview', () => {
    expect(isPreviewOtpTestAllowed({
      vercelEnv: 'preview',
      enabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    })).toBe(true);
  });

  it('rejects Production, disabled mode, and phones not on the allowlist', () => {
    const base = {
      enabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    };

    expect(isPreviewOtpTestAllowed({ ...base, vercelEnv: 'production' })).toBe(false);
    expect(isPreviewOtpTestAllowed({ ...base, enabled: false, vercelEnv: 'preview' })).toBe(false);
    expect(isPreviewOtpTestAllowed({
      ...base,
      phoneE164: '+919876543211',
      vercelEnv: 'preview',
    })).toBe(false);
  });

  it('allows the fixed phone code locally, and in production only for allowlisted Preview phones', () => {
    const base = {
      previewTestEnabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    };

    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'development',
      vercelEnv: undefined,
    })).toBe(true);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: 'preview',
    })).toBe(true);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: 'production',
    })).toBe(false);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: 'preview',
      phoneE164: '+919876543211',
    })).toBe(false);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: 'preview',
      previewTestEnabled: false,
    })).toBe(false);
  });
});
