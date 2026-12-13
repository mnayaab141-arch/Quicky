export function isPreviewOtpTestAllowed(params: {
  vercelEnv: string | undefined;
  enabled: boolean;
  phoneAllowlist: readonly string[];
  phoneE164: string;
}): boolean {
  return params.vercelEnv === 'preview'
    && params.enabled
    && params.phoneAllowlist.includes(params.phoneE164);
}

/**
 * Explicit opt-in (OTP_FIXED_CODE_MODE=true) that lets phone sign-in use the fixed DEV_OTP_CODE
 * in production while real SMS (MSG91) is not configured. It is never active once MSG91 is on.
 */
export function isFixedOtpCodeAllowed(params: {
  enabled: boolean;
  provider: 'development' | 'msg91';
  channel: 'phone' | 'email';
}): boolean {
  return params.enabled && params.provider !== 'msg91' && params.channel === 'phone';
}
