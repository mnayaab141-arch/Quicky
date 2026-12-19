export interface QuickyNavCategory {
  id: string;
  label: string;
  placement: 'primary' | 'more';
}

export const QUICKY_PRIMARY_CATEGORIES: readonly QuickyNavCategory[] = [
  { id: 'groceries', label: 'Groceries', placement: 'primary' },
  { id: 'fashion', label: 'Fashion', placement: 'primary' },
  { id: 'electronics', label: 'Electronics', placement: 'primary' },
  { id: 'services', label: 'Services', placement: 'primary' },
];

export const QUICKY_MORE_CATEGORIES: readonly QuickyNavCategory[] = [
  { id: 'home-and-living', label: 'Home & Living', placement: 'more' },
  { id: 'beauty', label: 'Beauty', placement: 'more' },
  { id: 'hardware-tools', label: 'Hardware & Tools', placement: 'more' },
  { id: 'toys-gifts', label: 'Toys & Gifts', placement: 'more' },
  { id: 'books-stationery', label: 'Books & Stationery', placement: 'more' },
];

export const ALL_QUICKY_CATEGORIES: readonly QuickyNavCategory[] = [
  ...QUICKY_PRIMARY_CATEGORIES,
  ...QUICKY_MORE_CATEGORIES,
];
