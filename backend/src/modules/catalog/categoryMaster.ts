import { productMaster } from './productMaster.js';

export const categoryMaster = [
  {
    categoryId: 'home-and-living',
    categoryName: 'Home and Living',
    icon: 'home',
    subcategories: [
      { subcategoryId: 'home-textiles', subcategoryName: 'Home Textiles' },
      { subcategoryId: 'kitchen-dining', subcategoryName: 'Kitchen & Dining' },
      { subcategoryId: 'home-decor-handicrafts', subcategoryName: 'Home Decor & Handicrafts' },
      { subcategoryId: 'bags-storage', subcategoryName: 'Bags & Storage' },
      { subcategoryId: 'household-essentials', subcategoryName: 'Household Essentials' },
      { subcategoryId: 'handicrafts-gifts', subcategoryName: 'Handicrafts & Gifts' },
    ],
  },
  {
    categoryId: 'womens-apparel-accessories',
    categoryName: "Women's Apparel and Accessories",
    icon: 'women',
    subcategories: [
      { subcategoryId: 'jewellery-accessories', subcategoryName: 'Jewellery & Accessories' },
      { subcategoryId: 'dupattas-scarves', subcategoryName: 'Dupattas & Scarves' },
      { subcategoryId: 'sarees-clothing', subcategoryName: 'Sarees & Clothing' },
      { subcategoryId: 'bags-accessories', subcategoryName: 'Bags & Accessories' },
    ],
  },
  {
    categoryId: 'mens-apparel-accessories',
    categoryName: "Men's Apparel and Accessories",
    icon: 'men',
    subcategories: [
      { subcategoryId: 'mens-clothing', subcategoryName: "Men's Clothing" },
      { subcategoryId: 'mens-accessories', subcategoryName: "Men's Accessories" },
    ],
  },
  {
    categoryId: 'personal-care',
    categoryName: 'Personal Care',
    icon: 'care',
    subcategories: [
      { subcategoryId: 'handmade-soaps', subcategoryName: 'Handmade Soaps' },
      { subcategoryId: 'skin-hair-care', subcategoryName: 'Skin & Hair Care' },
      { subcategoryId: 'oils-fragrance', subcategoryName: 'Oils & Fragrances' },
      { subcategoryId: 'personal-hygiene', subcategoryName: 'Personal Hygiene' },
    ],
  },
  {
    categoryId: 'food-items',
    categoryName: 'Food & Grocery',
    icon: 'food',
    subcategories: [
      { subcategoryId: 'chips-namkeen-snacks', subcategoryName: 'Chips, Kurkure, Namkeen & Packaged Snacks' },
      { subcategoryId: 'chocolates-biscuits-sweets', subcategoryName: 'Chocolates, Biscuits & Sweets' },
      { subcategoryId: 'daily-grocery-staples', subcategoryName: 'Atta, Dal, Rice, Oil & Kirana Staples' },
      { subcategoryId: 'papad-snacks', subcategoryName: 'Papad & Local Snacks' },
      { subcategoryId: 'pickles-preserves', subcategoryName: 'Pickles, Chutneys & Murabba' },
      { subcategoryId: 'grains-pulses-spices', subcategoryName: 'Spices, Masala & Seasonings' },
      { subcategoryId: 'beverages-tea-coffee', subcategoryName: 'Tea, Coffee & Cold Beverages' },
      { subcategoryId: 'honey-dairy-products', subcategoryName: 'Honey, Ghee & Dairy Products' },
    ],
  },
  {
    categoryId: 'kids-toys-accessories',
    categoryName: 'Kids Toys & Accessories',
    icon: 'kids',
    subcategories: [
      { subcategoryId: 'wooden-traditional-toys', subcategoryName: 'Wooden & Traditional Toys' },
      { subcategoryId: 'dolls-soft-toys', subcategoryName: 'Dolls & Soft Toys' },
      { subcategoryId: 'baby-toys-accessories', subcategoryName: 'Baby Toys & Accessories' },
      { subcategoryId: 'kids-accessories', subcategoryName: 'Kids Accessories' },
    ],
  },
  {
    categoryId: 'electronics-mobile-accessories',
    categoryName: 'Electronics & Mobile Accessories',
    icon: 'electronics',
    subcategories: [
      { subcategoryId: 'smartphones-tablets', subcategoryName: 'Smartphones & Tablets' },
      { subcategoryId: 'mobile-accessories', subcategoryName: 'Chargers, Cables & Cases' },
      { subcategoryId: 'audio-wearables', subcategoryName: 'Headphones, Speakers & Wearables' },
      { subcategoryId: 'computers-peripherals', subcategoryName: 'Computers & Peripherals' },
      { subcategoryId: 'home-appliances', subcategoryName: 'Small Home Appliances' },
    ],
  },
  {
    categoryId: 'footwear',
    categoryName: 'Footwear',
    icon: 'footwear',
    subcategories: [
      { subcategoryId: 'mens-footwear', subcategoryName: "Men's Footwear" },
      { subcategoryId: 'womens-footwear', subcategoryName: "Women's Footwear" },
      { subcategoryId: 'kids-footwear', subcategoryName: "Kids' Footwear" },
    ],
  },
  {
    categoryId: 'books-stationery',
    categoryName: 'Books & Stationery',
    icon: 'books',
    subcategories: [
      { subcategoryId: 'notebooks-stationery', subcategoryName: 'Notebooks, Pens & Art Supplies' },
      { subcategoryId: 'books-education', subcategoryName: 'Books & Educational Material' },
      { subcategoryId: 'office-supplies', subcategoryName: 'Office & School Supplies' },
    ],
  },
  {
    categoryId: 'sports-fitness',
    categoryName: 'Sports & Fitness',
    icon: 'sports',
    subcategories: [
      { subcategoryId: 'fitness-equipment', subcategoryName: 'Fitness & Gym Equipment' },
      { subcategoryId: 'sports-gear', subcategoryName: 'Cricket, Badminton & Sports Gear' },
    ],
  },
  {
    categoryId: 'hardware-tools',
    categoryName: 'Hardware & Tools',
    icon: 'tools',
    subcategories: [
      { subcategoryId: 'hand-power-tools', subcategoryName: 'Hand & Power Tools' },
      { subcategoryId: 'electrical-plumbing', subcategoryName: 'Electrical, Bulbs & Plumbing' },
    ],
  },
] as const;

export type CategoryId = (typeof categoryMaster)[number]['categoryId'];

export interface CategorySelection {
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  productType: string;
  isFoodProduct: boolean;
}

export interface HierarchyCategory {
  categoryId: string;
  categoryName: string;
  icon: string;
  subcategories: Array<{
    subcategoryId: string;
    subcategoryName: string;
    productTypes: Array<{
      productTypeId: string;
      productType: string;
      isFoodProduct: boolean;
      classificationStatus: string;
      reviewNote?: string;
    }>;
  }>;
}

export function getCategoryHierarchy(): HierarchyCategory[] {
  return categoryMaster.map((category) => ({
    ...category,
    subcategories: category.subcategories.map((subcategory) => ({
      ...subcategory,
      productTypes: productMaster
        .filter((entry) => entry.categoryId === category.categoryId && entry.subcategoryId === subcategory.subcategoryId)
        .map((entry) => ({
          productTypeId: entry.productTypeId,
          productType: entry.productTypeName,
          isFoodProduct: entry.isFoodProduct,
          classificationStatus: entry.classificationStatus,
          reviewNote: entry.reviewNote,
        })),
    })),
  }));
}

export function getCategorySelection(categoryId: string, subcategoryId: string, productType: string): CategorySelection | null {
  const category = categoryMaster.find((entry) => entry.categoryId === categoryId);
  const subcategory = category?.subcategories.find((entry) => entry.subcategoryId === subcategoryId);
  if (!category || !subcategory) return null;

  return {
    categoryId: category.categoryId,
    categoryName: category.categoryName,
    subcategoryId: subcategory.subcategoryId,
    subcategoryName: subcategory.subcategoryName,
    productType: productType.trim(),
    isFoodProduct: category.categoryId === 'food-items',
  };
}

const CATEGORY_FRIENDLY_ALIASES: Record<string, string> = {
  clothing: 'womens-apparel-accessories',
  apparel: 'womens-apparel-accessories',
  fashion: 'womens-apparel-accessories',
  'womens clothing': 'womens-apparel-accessories',
  'women clothing': 'womens-apparel-accessories',
  'womens apparel': 'womens-apparel-accessories',
  'women apparel': 'womens-apparel-accessories',
  'ladies clothing': 'womens-apparel-accessories',
  'mens clothing': 'mens-apparel-accessories',
  'men clothing': 'mens-apparel-accessories',
  'mens apparel': 'mens-apparel-accessories',
  'men apparel': 'mens-apparel-accessories',
  'mens wear': 'mens-apparel-accessories',
  'womens wear': 'womens-apparel-accessories',
  shoes: 'footwear',
  sandals: 'footwear',
  boots: 'footwear',
  grocery: 'food-items',
  groceries: 'food-items',
  food: 'food-items',
  electronics: 'electronics-mobile-accessories',
  mobiles: 'electronics-mobile-accessories',
  beauty: 'personal-care',
  cosmetics: 'personal-care',
  home: 'home-and-living',
  kitchen: 'home-and-living',
  toys: 'kids-toys-accessories',
  kids: 'kids-toys-accessories',
  books: 'books-stationery',
  stationery: 'books-stationery',
  sports: 'sports-fitness',
  fitness: 'sports-fitness',
  hardware: 'hardware-tools',
  tools: 'hardware-tools',
};

export function resolveCategoryByInput(
  categoryInput: string,
  subcategoryInput?: string,
  productType?: string,
): CategorySelection | null {
  const normCat = normalize(categoryInput);
  if (!normCat) return null;
  const normSub = normalize(subcategoryInput ?? '');

  // Disambiguate generic "Clothing" / "Apparel" using subcategory hint if men's
  let aliasedCatId = CATEGORY_FRIENDLY_ALIASES[normCat];
  if (aliasedCatId === 'womens-apparel-accessories' && /\b(men|mens|boys|gents)\b/.test(normSub)) {
    aliasedCatId = 'mens-apparel-accessories';
  }

  const category = categoryMaster.find(
    (entry) =>
      entry.categoryId.toLowerCase() === categoryInput.trim().toLowerCase() ||
      normalize(entry.categoryId) === normCat ||
      normalize(entry.categoryName) === normCat ||
      (aliasedCatId && entry.categoryId === aliasedCatId),
  );
  if (!category) return null;

  const trimmedSub = (subcategoryInput ?? '').trim();
  const matchedSub = trimmedSub
    ? category.subcategories.find(
        (sub) =>
          sub.subcategoryId.toLowerCase() === trimmedSub.toLowerCase() ||
          normalize(sub.subcategoryId) === normSub ||
          normalize(sub.subcategoryName) === normSub ||
          normalize(sub.subcategoryName).includes(normSub) ||
          normSub.includes(normalize(sub.subcategoryId)),
      )
    : category.subcategories[0];

  // If seller provided a friendly subcategory name like "T-Shirts", "Kurtis", or "Jeans" under a valid category,
  // fall back to the primary matching subcategory (e.g. Sarees & Clothing or Men's Clothing) instead of failing the row.
  const subcategory =
    matchedSub ??
    (category.categoryId === 'womens-apparel-accessories'
      ? category.subcategories.find((s) => s.subcategoryId === 'sarees-clothing') ?? category.subcategories[0]
      : category.subcategories[0]);
  if (!subcategory) return null;

  return {
    categoryId: category.categoryId,
    categoryName: category.categoryName,
    subcategoryId: subcategory.subcategoryId,
    subcategoryName: subcategory.subcategoryName,
    productType: (productType || subcategory.subcategoryName).trim(),
    isFoodProduct: category.categoryId === 'food-items',
  };
}

export function isKnownProductType(categoryId: string, subcategoryId: string, productType: string): boolean {
  const normalizedType = normalize(productType);
  return productMaster.some((entry) =>
    entry.categoryId === categoryId
    && entry.subcategoryId === subcategoryId
    && entry.classificationStatus === 'classified'
    && normalize(entry.productTypeName) === normalizedType);
}

export function classifyLegacyProduct(input: { name: string; description: string; category: string }) {
  const text = normalize(`${input.name} ${input.description}`);
  const legacyCategory = input.category.trim().toLowerCase();

  if (legacyCategory === 'bangles' || legacyCategory === 'jewellery' || legacyCategory === 'jewelry') {
    const productType = legacyCategory === 'bangles' ? 'Bangles' : inferJewelleryType(text);
    return getCategorySelection('womens-apparel-accessories', 'jewellery-accessories', productType);
  }
  if (legacyCategory === 'dupattas') {
    return getCategorySelection('womens-apparel-accessories', 'dupattas-scarves', 'Dupatta');
  }

  const matches = productMaster.filter((entry) => {
    const type = normalize(entry.productTypeName);
    return type.length >= 5 && (text.includes(type) || type.includes(normalize(input.name)));
  });
  const targets = new Map(matches.map((entry) => [
    `${entry.categoryId ?? ''}:${entry.subcategoryId ?? ''}`,
    entry,
  ]));
  if (targets.size !== 1) return null;

  const [entry] = targets.values();
  if (!entry || entry.classificationStatus !== 'classified' || !entry.categoryId || !entry.subcategoryId || !entry.subcategoryName) return null;
  const category = categoryMaster.find((item) => item.categoryId === entry.categoryId);
  if (!category) return null;
  const exactMatch = matches.find((match) => normalize(match.productTypeName) === normalize(input.name));

  return {
    categoryId: category.categoryId,
    categoryName: category.categoryName,
    subcategoryId: entry.subcategoryId,
    subcategoryName: entry.subcategoryName,
    productType: exactMatch?.productTypeName ?? input.name.trim(),
    isFoodProduct: entry.isFoodProduct,
  };
}

export function detectFoodProduct(input: { name: string; description: string }): boolean {
  const text = normalize(`${input.name} ${input.description}`);
  return productMaster.some((entry) => {
    if (!entry.isFoodProduct) return false;
    const type = normalize(entry.productTypeName);
    return type.length >= 5 && (text.includes(type) || type.includes(normalize(input.name)));
  });
}

function inferJewelleryType(text: string): string {
  if (text.includes('earring')) return 'Earrings';
  if (text.includes('necklace') || text.includes('pendant')) return 'Necklaces';
  if (text.includes('bangle')) return 'Bangles';
  if (text.includes('anklet')) return 'Anklets';
  if (text.includes('bracelet')) return 'Bracelets';
  return 'Jewellery & Accessories';
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
