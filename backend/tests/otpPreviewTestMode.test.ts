import { describe, expect, it } from 'vitest';
import { isPreviewOtpTestAllowed } from '../src/modules/auth/otpPreviewTestMode.js';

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
});
