/**
 * Approved Quicky Category-Wise Seller Commission Rates (PRD Confirmed — Damoh Launch).
 * Super Admin can override these rates per category via Settings.categoryCommissionRates.
 */
export interface CategoryCommissionDefinition {
  key: string;
  label: string;
  ratePercent: number;
  aliases: readonly string[];
}

export const CONFIRMED_CATEGORY_COMMISSIONS: readonly CategoryCommissionDefinition[] = [
  {
    key: 'grocery-daily-essentials',
    label: 'Grocery & daily essentials',
    ratePercent: 5,
    aliases: ['groceries', 'daily-grocery-staples', 'grocery & daily essentials'],
  },
  {
    key: 'packaged-food-beverages',
    label: 'Packaged food & beverages',
    ratePercent: 7,
    aliases: [
      'food-items',
      'packaged_fmcg_snacks',
      'chips-namkeen-snacks',
      'chocolates-biscuits-sweets',
      'papad-snacks',
      'pickles-preserves',
      'grains-pulses-spices',
      'beverages-tea-coffee',
      'honey-dairy-products',
      'packaged food & beverages',
    ],
  },
  {
    key: 'clothing-fashion',
    label: 'Clothing & fashion',
    ratePercent: 12,
    aliases: [
      'fashion',
      'fashion_apparel',
      'womens-apparel-accessories',
      'mens-apparel-accessories',
      'sarees-clothing',
      'dupattas-scarves',
      'mens-clothing',
      'bags-accessories',
      'jewellery-accessories',
      'bangles-jewellery',
      'fashion-jewellery',
      'clothing & fashion',
    ],
  },
  {
    key: 'footwear',
    label: 'Footwear',
    ratePercent: 10,
    aliases: ['footwear', 'mens-footwear', 'womens-footwear', 'kids-footwear'],
  },
  {
    key: 'beauty-personal-care',
    label: 'Beauty & personal care',
    ratePercent: 10,
    aliases: [
      'beauty',
      'personal-care',
      'personal_care_cosmetics',
      'handmade-soaps',
      'skin-hair-care',
      'oils-fragrance',
      'personal-hygiene',
      'beauty & personal care',
    ],
  },
  {
    key: 'home-kitchen-products',
    label: 'Home & kitchen products',
    ratePercent: 10,
    aliases: [
      'home-and-living',
      'home_kitchen_stationery',
      'home-textiles',
      'kitchen-dining',
      'household-essentials',
      'bags-storage',
      'hardware-tools',
      'hand-power-tools',
      'electrical-plumbing',
      'home & kitchen',
      'home & kitchen products',
    ],
  },
  {
    key: 'electronics-accessories',
    label: 'Electronics & accessories',
    ratePercent: 5,
    aliases: [
      'electronics',
      'electronics_mobile_accessories',
      'electronics-mobile-accessories',
      'smartphones-tablets',
      'audio-wearables',
      'computers-peripherals',
      'home-appliances',
      'electronics & accessories',
    ],
  },
  {
    key: 'mobile-accessories',
    label: 'Mobile accessories',
    ratePercent: 8,
    aliases: ['mobile-accessories', 'mobile accessories'],
  },
  {
    key: 'stationery-books',
    label: 'Stationery & books',
    ratePercent: 8,
    aliases: ['books-stationery', 'notebooks-stationery', 'books-education', 'office-supplies', 'stationery & books'],
  },
  {
    key: 'toys-games',
    label: 'Toys & games',
    ratePercent: 10,
    aliases: ['kids-toys-accessories', 'toys-gifts', 'wooden-traditional-toys', 'dolls-soft-toys', 'baby-toys-accessories', 'kids-accessories', 'toys & games'],
  },
  {
    key: 'sports-fitness',
    label: 'Sports & fitness',
    ratePercent: 10,
    aliases: ['sports-fitness', 'fitness-equipment', 'sports-gear', 'sports & fitness'],
  },
  {
    key: 'gifts-handicrafts',
    label: 'Gifts & handicrafts',
    ratePercent: 12,
    aliases: ['handicrafts-gifts', 'home-decor-handicrafts', 'gifts & handicrafts'],
  },
] as const;

const LEGACY_CATEGORY_COMMISSION_RATES: Readonly<Record<string, number>> = {
  packaged_fmcg_snacks: 7,
  'food-items': 7,
  personal_care_cosmetics: 10,
  'personal-care': 10,
  electronics_mobile_accessories: 5,
  fashion_apparel: 12,
  'womens-apparel-accessories': 12,
  'mens-apparel-accessories': 12,
  home_kitchen_stationery: 10,
  'home-and-living': 10,
  'kids-toys-accessories': 10,
};

export type CommissionRateMap = Map<string, number> | Record<string, number> | null | undefined;

export interface CommissionRateSettings {
  categoryCommissionRates?: CommissionRateMap;
  categoryCommissionRateVersions?: Array<{
    version: number;
    rates: CommissionRateMap;
    effectiveFrom: Date | string;
  }>;
}

export interface EffectiveCommissionRates {
  rates: Record<string, number>;
  version: number;
  effectiveFrom: Date | null;
}

export function getDefaultCommissionRateMap(): Record<string, number> {
  const map: Record<string, number> = {};
  for (const def of CONFIRMED_CATEGORY_COMMISSIONS) {
    map[def.key] = def.ratePercent;
  }
  return map;
}

export function normalizeCommissionRateMap(rates?: CommissionRateMap): Record<string, number> {
  const normalized = getDefaultCommissionRateMap();
  const entries = rates instanceof Map ? rates.entries() : Object.entries(rates ?? {});
  for (const [key, value] of entries) {
    if (key in normalized && Number.isFinite(value) && value >= 0 && value <= 50) {
      normalized[key] = value;
    }
  }
  return normalized;
}

export function getEffectiveCommissionRates(
  settings: CommissionRateSettings | null | undefined,
  at = new Date(),
): EffectiveCommissionRates {
  const baseRates = normalizeCommissionRateMap(settings?.categoryCommissionRates);
  const versions = [...(settings?.categoryCommissionRateVersions ?? [])]
    .filter((entry) => Number.isInteger(entry.version) && Number.isFinite(new Date(entry.effectiveFrom).getTime()))
    .sort((a, b) => new Date(a.effectiveFrom).getTime() - new Date(b.effectiveFrom).getTime() || a.version - b.version);
  const activeVersion = versions.filter((entry) => new Date(entry.effectiveFrom).getTime() <= at.getTime()).pop();
  if (!activeVersion) return { rates: baseRates, version: 1, effectiveFrom: null };
  return {
    rates: normalizeCommissionRateMap(activeVersion.rates),
    version: activeVersion.version,
    effectiveFrom: new Date(activeVersion.effectiveFrom),
  };
}

export function getLatestCommissionRates(settings: CommissionRateSettings | null | undefined): Record<string, number> {
  const versions = [...(settings?.categoryCommissionRateVersions ?? [])]
    .filter((entry) => Number.isInteger(entry.version))
    .sort((a, b) => a.version - b.version);
  return normalizeCommissionRateMap(versions.at(-1)?.rates ?? settings?.categoryCommissionRates);
}

export function getCategoryCommissionDefinition(
  categoryOrId: string | null | undefined,
  subcategoryOrId?: string | null | undefined,
): CategoryCommissionDefinition | undefined {
  const candidates = [subcategoryOrId, categoryOrId]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim().toLowerCase());
  for (const candidate of candidates) {
    const definition = CONFIRMED_CATEGORY_COMMISSIONS.find(
      (entry) => entry.key === candidate || entry.aliases.includes(candidate),
    );
    if (definition) return definition;
  }
  return undefined;
}

/**
 * Resolves the commission percentage for a product given its categoryId, subcategoryId, or category label.
 * Returns undefined for categories without an explicit configured slab.
 */
export function resolveCategoryCommissionRate(
  categoryOrId: string | null | undefined,
  subcategoryOrId?: string | null | undefined,
  customRates?: CommissionRateMap,
): number | undefined {
  if (!subcategoryOrId) {
    const normalizedCategory = categoryOrId?.trim().toLowerCase();
    const legacyRate = normalizedCategory ? LEGACY_CATEGORY_COMMISSION_RATES[normalizedCategory] : undefined;
    if (legacyRate !== undefined) return legacyRate;
  }
  const definition = getCategoryCommissionDefinition(categoryOrId, subcategoryOrId);
  if (!definition) return undefined;
  return normalizeCommissionRateMap(customRates)[definition.key];
}

export function calculateSellerCommissionPaise(
  items: ReadonlyArray<{ lineTotalPaise?: number | undefined; commissionPaise?: number | null | undefined }>,
  legacyGrossPaise = 0,
): number {
  if (items.length === 0) return Math.round(legacyGrossPaise * 0.10);
  return items.reduce(
    (total, item) => total + (item.commissionPaise ?? Math.round((item.lineTotalPaise ?? 0) * 0.10)),
    0,
  );
}
