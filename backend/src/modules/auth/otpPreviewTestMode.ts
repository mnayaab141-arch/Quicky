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

export function isFixedLoginCodeAllowed(params: {
  nodeEnv: 'development' | 'test' | 'production';
  vercelEnv: string | undefined;
  previewTestEnabled: boolean;
  phoneAllowlist: readonly string[];
  phoneE164: string;
}): boolean {
  return params.nodeEnv !== 'production' || isPreviewOtpTestAllowed({
    vercelEnv: params.vercelEnv,
    enabled: params.previewTestEnabled,
    phoneAllowlist: params.phoneAllowlist,
    phoneE164: params.phoneE164,
  });
}
