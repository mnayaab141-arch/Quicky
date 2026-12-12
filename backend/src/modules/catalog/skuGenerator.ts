/**
 * Standardized SKU & EAN-13 Barcode Generator for Quicky Marketplace
 * Format:
 * - Master SKU: QKY-<CAT_CODE>-<BRAND_CODE>-<ITEM_CODE>-<HASH>
 * - Variant SKU: <MASTER_SKU>-<VARIANT_CODE>
 * - Barcode: GS1 India 890 prefix + 9 digits + Luhn/EAN-13 check digit
 */

const CATEGORY_SKU_PREFIX: Record<string, string> = {
  'womens-apparel-accessories': 'WAP',
  'mens-apparel-accessories': 'MAP',
  'fashion_apparel': 'FSH',
  'food-items': 'FD',
  'packaged_fmcg_snacks': 'FMCG',
  'home-and-living': 'HOM',
  'home_kitchen_stationery': 'HKS',
  'personal-care': 'PRC',
  'personal_care_cosmetics': 'PCC',
  'electronics_mobile_accessories': 'ELC',
  'electronics-mobile-accessories': 'ELC',
  'footwear': 'FTW',
  'books-stationery': 'BKS',
  'sports-fitness': 'SPT',
  'hardware-tools': 'HWT',
  'kids-toys-accessories': 'KID',
  'art-crafts': 'ART',
};

function cleanAlphaNum(input: string, maxLen: number, fallback: string): string {
  const cleaned = (input || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function deterministicShortHash(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = Math.abs(hash) % 900 + 100; // 100..999
  return String(positive);
}

export function generateMasterSku(params: {
  categoryId?: string | undefined;
  brandOrShg?: string | undefined;
  productName: string;
  sellerId?: string | undefined;
}): string {
  const catKey = (params.categoryId || '').trim().toLowerCase();
  const catCode =
    CATEGORY_SKU_PREFIX[catKey] ||
    cleanAlphaNum(catKey, 3, 'GEN');

  const brandCode = cleanAlphaNum(params.brandOrShg || 'QKY', 3, 'QKY');

  // Extract meaningful consonant/word prefix from product name
  const words = (params.productName || 'ITEM')
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, '').toUpperCase())
    .filter(Boolean);

  let itemCode = '';
  if (words.length >= 2) {
    itemCode = (words[0]!.slice(0, 3) + words[1]!.slice(0, 3)).slice(0, 6);
  } else if (words.length === 1) {
    itemCode = words[0]!.slice(0, 6);
  } else {
    itemCode = 'ITEM';
  }

  const hashSeed = `${catCode}-${brandCode}-${params.productName}-${params.sellerId || ''}`;
  const numSuffix = deterministicShortHash(hashSeed);

  return `QKY-${catCode}-${brandCode}-${itemCode}-${numSuffix}`;
}

export function generateVariantSku(
  masterSku: string,
  variantLabel: string | Record<string, string> | Map<string, string> | undefined,
  index = 0,
): string {
  const base = (masterSku || 'QKY-ITEM').trim().toUpperCase();
  let values: string[] = [];

  if (typeof variantLabel === 'string') {
    values = [variantLabel];
  } else if (variantLabel instanceof Map) {
    values = Array.from(variantLabel.entries())
      .filter(([k, v]) => !['sellingprice', 'mrp'].includes(k.toLowerCase()) && Boolean(v?.trim()))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
  } else if (variantLabel && typeof variantLabel === 'object') {
    values = Object.entries(variantLabel)
      .filter(([k, v]) => !['sellingprice', 'mrp'].includes(k.toLowerCase()) && Boolean(v?.trim()))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
  }

  if (!values.length) {
    return `${base}-V${index + 1}`;
  }

  const parts = values.slice(0, 4).map((raw, idx) => {
    const upper = raw.trim().toUpperCase();
    if (upper.includes('FREE')) return 'FREE';
    if (/^PACK OF (\d+)/i.test(upper)) {
      const m = upper.match(/^PACK OF (\d+)/i);
      return `PK${m?.[1] || idx + 1}`;
    }
    if (/^SINGLE/i.test(upper)) return '1PC';
    if (/^(\d+)\.(\d+)/.test(upper)) {
      const m = upper.match(/^(\d+)\.(\d+)/);
      return `B${m?.[1]}${m?.[2]}`;
    }
    return cleanAlphaNum(upper, 6, `V${index + 1}`);
  });

  return `${base}-${parts.join('-')}`.slice(0, 80);
}

export function generateIndianBarcode(seed: string): string {
  // GS1 India prefix: 890 + 9 deterministic digits + 1 EAN-13 check digit
  let digits = '890';
  let acc = 5381;
  for (let i = 0; i < seed.length; i++) {
    acc = (acc * 33) ^ seed.charCodeAt(i);
  }
  const nineDigits = String(Math.abs(acc) % 1_000_000_000).padStart(9, '0');
  digits += nineDigits;

  // Compute EAN-13 check digit
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(digits[i]) || 0;
    sum += i % 2 === 0 ? d : d * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${digits}${checkDigit}`;
}
