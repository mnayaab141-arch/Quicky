export function normalizeAllowlistPhone(raw: string): string | null {
  const cleaned = raw.trim().replace(/^["'[\]]+|["'[\]]+$/g, '').trim();
  if (!cleaned) return null;
  const compact = cleaned.replace(/[\s().-]/g, '');
  if (/^\+91[6-9]\d{9}$/.test(compact)) return compact;
  if (/^91[6-9]\d{9}$/.test(compact)) return `+${compact}`;
  if (/^0[6-9]\d{9}$/.test(compact)) return `+91${compact.slice(1)}`;
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  return null;
}

export function parseOtpPhoneAllowlist(raw: string | undefined): {
  phones: string[];
  invalidEntries: string[];
} {
  if (!raw) return { phones: [], invalidEntries: [] };
  const entries = raw
    .split(/[,;\r\n]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const phones = new Set<string>();
  const invalidEntries: string[] = [];
  for (const entry of entries) {
    const normalized = normalizeAllowlistPhone(entry);
    if (normalized) {
      phones.add(normalized);
    } else {
      invalidEntries.push(entry);
    }
  }
  return { phones: Array.from(phones), invalidEntries };
}

export function isAllowlistedOtpTestAllowed(params: {
  enabled: boolean;
  phoneAllowlist: readonly string[];
  phoneE164: string;
}): boolean {
  if (!params.enabled) return false;
  const normalizedTarget = normalizeAllowlistPhone(params.phoneE164);
  if (!normalizedTarget) return false;
  return params.phoneAllowlist.some((entry) => normalizeAllowlistPhone(entry) === normalizedTarget);
}

export function isPreviewOtpTestAllowed(params: {
  vercelEnv?: string | undefined;
  enabled: boolean;
  phoneAllowlist: readonly string[];
  phoneE164: string;
}): boolean {
  return isAllowlistedOtpTestAllowed({
    enabled: params.enabled,
    phoneAllowlist: params.phoneAllowlist,
    phoneE164: params.phoneE164,
  });
}

export function isFixedLoginCodeAllowed(params: {
  nodeEnv: 'development' | 'test' | 'production';
  vercelEnv?: string | undefined;
  previewTestEnabled: boolean;
  phoneAllowlist: readonly string[];
  phoneE164: string;
}): boolean {
  return params.nodeEnv !== 'production' || isAllowlistedOtpTestAllowed({
    enabled: params.previewTestEnabled,
    phoneAllowlist: params.phoneAllowlist,
    phoneE164: params.phoneE164,
  });
}
