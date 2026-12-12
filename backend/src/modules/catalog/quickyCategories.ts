export interface QuickyCategoryEntry {
  id: string;
  label: string;
  placement: 'primary' | 'more';
  mappedCategoryIds: string[];
  mappedSubcategoryIds?: string[];
}

export const QUICKY_CATEGORIES: readonly QuickyCategoryEntry[] = [
  {
    id: 'groceries',
    label: 'Groceries',
    placement: 'primary',
    mappedCategoryIds: ['food-items', 'groceries'],
  },
  {
    id: 'fashion',
    label: 'Fashion',
    placement: 'primary',
    mappedCategoryIds: ['womens-apparel-accessories', 'mens-apparel-accessories', 'footwear', 'fashion'],
  },
  {
    id: 'electronics',
    label: 'Electronics',
    placement: 'primary',
    mappedCategoryIds: ['electronics', 'electronics-mobile-accessories'],
  },
  {
    id: 'home-and-living',
    label: 'Home & Living',
    placement: 'more',
    mappedCategoryIds: ['home-and-living'],
  },
  {
    id: 'beauty',
    label: 'Beauty',
    placement: 'more',
    mappedCategoryIds: ['personal-care', 'beauty'],
  },
  {
    id: 'hardware-tools',
    label: 'Hardware & Tools',
    placement: 'more',
    mappedCategoryIds: ['hardware-tools'],
  },
  {
    id: 'toys-gifts',
    label: 'Toys & Gifts',
    placement: 'more',
    mappedCategoryIds: ['kids-toys-accessories', 'toys-gifts', 'festival-seasonal'],
    mappedSubcategoryIds: ['handicrafts-gifts'],
  },
  {
    id: 'books-stationery',
    label: 'Books & Stationery',
    placement: 'more',
    mappedCategoryIds: ['books-stationery', 'sports-fitness'],
  },
] as const;

export function getQuickyCategoryById(id: string): QuickyCategoryEntry | undefined {
  return QUICKY_CATEGORIES.find((c) => c.id === id);
}
