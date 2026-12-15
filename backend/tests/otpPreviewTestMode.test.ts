import { describe, expect, it } from 'vitest';
import {
  isAllowlistedOtpTestAllowed,
  isFixedLoginCodeAllowed,
  isPreviewOtpTestAllowed,
  normalizeAllowlistPhone,
  parseOtpPhoneAllowlist,
} from '../src/modules/auth/otpPreviewTestMode.js';

describe('OTP allowlist test mode', () => {
  const phoneE164 = '+919876543210';

  it('normalizes common Indian phone formats and filters invalid allowlist entries', () => {
    expect(normalizeAllowlistPhone('+919876543210')).toBe('+919876543210');
    expect(normalizeAllowlistPhone('9876543210')).toBe('+919876543210');
    expect(normalizeAllowlistPhone('919876543210')).toBe('+919876543210');
    expect(normalizeAllowlistPhone('09876543210')).toBe('+919876543210');
    expect(normalizeAllowlistPhone('+91 98765-43210')).toBe('+919876543210');
    expect(normalizeAllowlistPhone('"(+91) 98765 43210"')).toBe('+919876543210');
    expect(normalizeAllowlistPhone('+911234567890')).toBeNull();
    expect(normalizeAllowlistPhone('+14155551234')).toBeNull();
    expect(normalizeAllowlistPhone('+91<your-test-phone-number>')).toBeNull();

    const parsed = parseOtpPhoneAllowlist(
      '"+919876543210", 9876543211; +91 98765 43210\n919876543212, invalid-entry',
    );
    expect(parsed.phones).toEqual(['+919876543210', '+919876543211', '+919876543212']);
    expect(parsed.invalidEntries).toEqual(['invalid-entry']);
  });

  it('allows an explicitly enabled, allowlisted phone in both Preview and Production deployments', () => {
    expect(isAllowlistedOtpTestAllowed({
      enabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    })).toBe(true);
    expect(isPreviewOtpTestAllowed({
      vercelEnv: 'preview',
      enabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    })).toBe(true);
    expect(isPreviewOtpTestAllowed({
      vercelEnv: 'production',
      enabled: true,
      phoneAllowlist: ['9876543210'],
      phoneE164,
    })).toBe(true);
    expect(isPreviewOtpTestAllowed({
      vercelEnv: undefined,
      enabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    })).toBe(true);
  });

  it('rejects disabled mode, empty allowlists, and phones not on the allowlist', () => {
    const base = {
      enabled: true,
      phoneAllowlist: [phoneE164],
      phoneE164,
    };

    expect(isAllowlistedOtpTestAllowed({ ...base, enabled: false })).toBe(false);
    expect(isAllowlistedOtpTestAllowed({ ...base, phoneAllowlist: [] })).toBe(false);
    expect(isAllowlistedOtpTestAllowed({
      ...base,
      phoneE164: '+919876543211',
    })).toBe(false);
  });

  it('allows the fixed phone code locally, and in production only for allowlisted phones when enabled', () => {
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
    })).toBe(true);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: undefined,
    })).toBe(true);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: 'production',
      phoneE164: '+919876543211',
    })).toBe(false);
    expect(isFixedLoginCodeAllowed({
      ...base,
      nodeEnv: 'production',
      vercelEnv: 'production',
      previewTestEnabled: false,
    })).toBe(false);
  });
});
