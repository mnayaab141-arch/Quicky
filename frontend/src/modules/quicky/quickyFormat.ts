import { ApiError } from '../../api';
import type { Product, User } from '../../types';

export interface QuickyCartLine {
  product: Product;
  quantity: number;
  variantId?: string;
  unavailable?: boolean;
}

export function formatINR(paise?: number | null): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((paise ?? 0) / 100);
}

export function getProductId(product: { _id?: string; id?: string; productId?: string }): string {
  return product._id ?? product.id ?? product.productId ?? '';
}

export function cartLineKey(line: Pick<QuickyCartLine, 'product' | 'variantId'>): string {
  return `${getProductId(line.product)}:${line.variantId ?? 'base'}`;
}

export function normalizePhoneE164(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (input.trim().startsWith('+')) return `+${digits}`;
  return `+91${digits}`;
}

export function displayQuickyError(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Object.entries(error.fields ?? {})
      .flatMap(([field, messages]) => messages.map((msg) => `${field}: ${msg}`))
      .join('; ');
    return details ? `${error.message} (${details})` : error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export function hasActiveDeliveryPortalAccess(user: User | null | undefined): boolean {
  if (!user || user.role !== 'delivery_partner') return false;
  if (user.deliveryPartnerSuspended || user.status === 'disabled') return false;
  if (user.adminStatusLock?.state === 'suspended' || user.adminStatusLock?.state === 'deactivated') return false;
  return true;
}

export function workspacePathForRole(role: User['role'], user?: User | null): string {
  if (role === 'super_admin') return '/super-admin';
  if (role === 'city_admin') return '/city-admin';
  if (role === 'admin' || role === 'staff') return '/admin';
  if (role === 'delivery_partner') {
    if (user && !hasActiveDeliveryPortalAccess(user)) return '/account';
    return '/delivery-partner';
  }
  if (role === 'seller') return '/seller';
  return '/account';
}

export function isCustomerProfileComplete(user: User | null | undefined): boolean {
  if (!user) return false;
  if (typeof user.profileCompleted === 'boolean') return user.profileCompleted;
  const trimmedName = (user.name || '').trim();
  const hasRealName = Boolean(trimmedName && !/^User \d{4}$/.test(trimmedName));
  const hasPhone = Boolean(user.phoneE164 || user.phone);
  const hasEmail = Boolean(user.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email.trim()));
  const hasDeliveryAddress = Array.isArray(user.savedAddresses) && user.savedAddresses.length > 0;
  return Boolean(hasRealName && hasPhone && hasEmail && hasDeliveryAddress);
}
