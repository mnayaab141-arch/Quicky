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
