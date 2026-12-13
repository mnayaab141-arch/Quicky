import { describe, expect, it } from 'vitest';
import { isFixedOtpCodeAllowed, isPreviewOtpTestAllowed } from '../src/modules/auth/otpPreviewTestMode.js';

describe('Fixed OTP code opt-in mode', () => {
  it('is off by default, phone-only, and never active when MSG91 is the provider', () => {
    expect(isFixedOtpCodeAllowed({ enabled: false, provider: 'development', channel: 'phone' })).toBe(false);
    expect(isFixedOtpCodeAllowed({ enabled: true, provider: 'development', channel: 'phone' })).toBe(true);
    expect(isFixedOtpCodeAllowed({ enabled: true, provider: 'development', channel: 'email' })).toBe(false);
    expect(isFixedOtpCodeAllowed({ enabled: true, provider: 'msg91', channel: 'phone' })).toBe(false);
  });
});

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
