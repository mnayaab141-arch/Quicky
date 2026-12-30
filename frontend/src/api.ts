import type {
  Address,
  AdminResolutionAction,
  DeliveryExceptionReasonCode,
  RiderRequestedAction,
  AddressSuggestion,
  AuditLogEntry,
  BulkConfirmResponse,
  BulkImportRecord,
  BulkInventoryPreviewResponse,
  BulkProductPreviewResponse,
  CityAdminDashboard,
  CityAdminDeliveryPartner,
  CityAdminOrder,
  CityAdminProduct,
  CityAdminSeller,
  CityAdminProfileData,
  CityAdminServiceZones,
  CustomerBankAccount,
  AdminCommissionRatesResponse,
  CommissionRatesResponse,
  DeliveryPartnerApplication,
  DeliveryPartnerRecord,
  DamohDeliveryPartnerOnboardingPayload,
  Dashboard,
  DeliveryPartner,
  Locality,
  Order,
  PartnerLiveTrackingResponse,
  PartnerProfile,
  PartnerSettlementsResponse,
  PenaltyLedgerEntry,
  ProductCategory,
  PageResult,
  Product,
  ReturnFaultAttribution,
  ReturnReasonCode,
  SellerDashboard,
  SellerInventoryAdjustment,
  SellerOrder,
  SellerSettlementsResponse,
  ServiceArea,
  Settings,
  SellerApplication,
  SellerOnboardingPayload,
  SellerRecord,
  ShgLookupResult,
  SuperAdminOverview,
  SuperAdminCity,
  SuperAdminCitySummary,
  SuperAdminOrder,
  SuperAdminSettlementsLedgerResponse,
  User,
  SupportTicketItem,
  CityAdminSettlementItem,
  SellerPayoutSettlementItem,
  PartnerPayoutSettlementItem,
  PayoutRecordItem,
} from './types';

const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
// Store access token per browser tab so Seller, Delivery, and Customer tabs stay isolated
const TAB_TOKEN_KEY = 'quicky.tab.token';
let accessToken: string | null = (typeof window !== 'undefined' ? sessionStorage.getItem(TAB_TOKEN_KEY) : null);

export function getAccessToken(): string | null {
  return accessToken;
}

const LEGACY_PRODUCT_IMAGE_FALLBACKS: Record<string, string> = {
  '/images/products/chanderi-silk-saree.jpg': 'https://images.unsplash.com/photo-1610030469983-98e550d6193c?auto=format&fit=crop&w=600&q=80',
  '/images/products/terracotta-diya.jpg': 'https://images.unsplash.com/photo-1605651202774-7d573fd3f12d?auto=format&fit=crop&w=600&q=80',
  '/images/products/multani-mitti-soap.jpg': 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=600&q=80',
  '/images/products/zardozi-clutch.jpg': 'https://images.unsplash.com/photo-1594223274512-ad4803739b7c?auto=format&fit=crop&w=600&q=80',
  '/images/products/bamboo-tokri.jpg': 'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?auto=format&fit=crop&w=600&q=80',
};

export function resolveProductImageUrl(imageUrl: string): string {
  if (!imageUrl) return '';
  const mapped = LEGACY_PRODUCT_IMAGE_FALLBACKS[imageUrl.trim()];
  if (mapped) return mapped;
  if (imageUrl.startsWith('data:') || imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
    return imageUrl;
  }
  return new URL(imageUrl, baseUrl || window.location.origin).toString();
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string[]>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string[]>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  if (typeof window !== 'undefined') {
    if (token) sessionStorage.setItem(TAB_TOKEN_KEY, token);
    else sessionStorage.removeItem(TAB_TOKEN_KEY);
  }
}

type Envelope<T> = { success: boolean; data?: T; error?: { code?: string; message?: string; fields?: Record<string, string[]> }; pagination?: PageResult<unknown>['pagination'] };

async function request<T>(path: string, init: RequestInit = {}, retry = true, transientAttempt = 0): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const method = (init.method || 'GET').toUpperCase();
  let response: Response;
  const timeoutSignal = AbortSignal.timeout(25000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'include',
      signal,
    });
  } catch (err: unknown) {
    if (
      err &&
      typeof err === 'object' &&
      'name' in err &&
      ((err as { name: string }).name === 'AbortError' || (err as { name: string }).name === 'TimeoutError')
    ) {
      throw new ApiError(408, 'TIMEOUT', 'Request took too long to respond. Please check your connection and retry.');
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach Quicky right now. Check that the backend is running and try again.');
  }

  if (response.status === 401 && retry && !path.endsWith('/auth/refresh') && !path.includes('/auth/otp/')) {
    const refreshed = await refreshSession().catch(() => false);
    if (refreshed) return request<T>(path, init, false, transientAttempt);
  }

  const payload = await response.json().catch(() => null) as Envelope<T> | null;

  // When backend hot-reloads (tsx watch), Vite dev proxy briefly returns an empty-body 500/502/503.
  // Automatically retry idempotent GET requests up to 2 times so pages recover seamlessly.
  if (
    method === 'GET' &&
    !payload &&
    (response.status === 500 || response.status === 502 || response.status === 503) &&
    transientAttempt < 2
  ) {
    await new Promise((resolve) => setTimeout(resolve, 900 * (transientAttempt + 1)));
    return request<T>(path, init, retry, transientAttempt + 1);
  }

  if (!response.ok || payload?.success === false) {
    const fallbackMessage =
      !payload && (response.status === 500 || response.status === 502 || response.status === 503)
        ? `Quicky backend is restarting or temporarily unreachable (${response.status}). Please wait a moment and click Retry.`
        : `Request failed (${response.status}).`;
    throw new ApiError(
      response.status,
      payload?.error?.code ?? 'REQUEST_FAILED',
      payload?.error?.message ?? fallbackMessage,
      payload?.error?.fields,
    );
  }
  if (!payload) {
    throw new ApiError(response.status, 'INVALID_RESPONSE', 'The server returned an unexpected response.');
  }
  const result = ('data' in payload && payload.data !== undefined) ? payload.data : payload;
  if (Array.isArray(result) && payload.pagination) {
    return { data: result, pagination: payload.pagination } as T;
  }
  return result as T;
}

export interface LocalServiceRequestRecord {
  _id: string;
  requestReference: string;
  customerId?: string;
  customerName: string;
  customerPhoneE164: string;
  customerEmail?: string;
  city: string;
  locality?: string;
  address: string;
  serviceSno: number;
  serviceSlug: string;
  serviceCategory: string;
  serviceName: string;
  serviceMode: string;
  preferredDate?: string;
  preferredTimeSlot?: string;
  notes?: string;
  status: 'pending' | 'contacted' | 'provider_shared' | 'completed' | 'cancelled';
  assignedProvider?: {
    name?: string;
    phone?: string;
    address?: string;
    notes?: string;
    sharedAt?: string;
  };
  cityAdminNotes?: string;
  contactedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const api = {
  root: () => request<{ name: string; apiBase: string; health: string; readiness: string }>('/'),
  discovery: () => request<{ message: string; endpoints: string[]; health: string }>('/api/v1'),
  health: () => request<{ status: string }>('/health'),
  ready: () => request<{ status: string }>('/ready'),
  localServices: () =>
    request<{
      totalServices: number;
      categories: Array<{ slug: string; name: string; count: number }>;
      services: Array<{
        sno: number;
        slug: string;
        category: string;
        categorySlug: string;
        name: string;
        subServices: string;
        serviceMode: string;
      }>;
    }>('/api/v1/services'),
  createServiceRequest: (payload: {
    serviceSlug: string;
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    city?: string;
    pincode: string;
    locality?: string;
    address: string;
    preferredDate?: string;
    preferredTimeSlot?: string;
    notes?: string;
  }) =>
    request<LocalServiceRequestRecord>('/api/v1/services/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  myServiceRequests: () => request<LocalServiceRequestRecord[]>('/api/v1/services/requests/mine'),
  cityAdminServiceRequests: (params?: { status?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    return request<{
      city: string;
      counts: {
        total: number;
        pending: number;
        contacted: number;
        provider_shared: number;
        completed: number;
        cancelled: number;
      };
      items: LocalServiceRequestRecord[];
    }>(`/api/v1/city-admin/service-requests${qs.size ? `?${qs}` : ''}`);
  },
  cityAdminUpdateServiceRequest: (
    id: string,
    payload: {
      status?: 'pending' | 'contacted' | 'provider_shared' | 'completed' | 'cancelled';
      cityAdminNotes?: string;
      providerName?: string;
      providerPhone?: string;
      providerAddress?: string;
      providerNotes?: string;
    },
  ) =>
    request<LocalServiceRequestRecord>(`/api/v1/city-admin/service-requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  sendOtp: (
    phone: string,
    channel: 'phone' | 'email' = 'phone',
    email?: string,
    purpose?: 'auth' | 'signup' | 'link_email' | 'change_phone' | 'cod_verification',
  ) =>
    request<{ message: string; channel?: string; destination?: string; expiresInSeconds?: number }>('/api/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ phone, channel, email, ...(purpose ? { purpose } : {}) }),
    }),
  requestOtp: (
    phone: string,
    channel: 'phone' | 'email' = 'phone',
    email?: string,
    purpose?: 'auth' | 'signup' | 'link_email' | 'change_phone' | 'cod_verification',
  ) =>
    request<{ message: string; channel?: string; destination?: string; expiresInSeconds?: number }>('/api/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ phone, channel, email, ...(purpose ? { purpose } : {}) }),
    }),
  verifyOtp: (
    phone: string,
    otp: string,
    channel: 'phone' | 'email' = 'phone',
    email?: string,
    signIn = false,
    purpose?: 'auth' | 'signup' | 'link_email' | 'change_phone' | 'cod_verification',
  ) =>
    request<{
      accessToken: string;
      token?: string;
      user: User;
      isNewUser?: boolean;
      verified?: boolean;
      codVerificationToken?: string;
      message?: string;
    }>('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        phone,
        otp,
        code: otp,
        channel,
        email,
        ...(signIn ? { signIn: true } : {}),
        ...(purpose ? { purpose } : {}),
      }),
    }, false),
  firebaseLogin: (idToken: string, role = 'customer') => request<{ accessToken: string; token?: string; user: User }>('/api/v1/auth/firebase-login', { method: 'POST', body: JSON.stringify({ idToken, role }) }, false),
  emailRegister: (payload: { name: string; email: string; password: string; phone?: string }) =>
    request<{ accessToken: string; token?: string; user: User }>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, false),
  emailLogin: (payload: { email: string; password: string }) =>
    request<{ accessToken: string; token?: string; user: User }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, false),
  notificationPrefs: () =>
    request<{ orderUpdates: boolean; promotions: boolean }>('/api/v1/auth/me/notifications/prefs'),
  updateNotificationPrefs: (prefs: { orderUpdates?: boolean; promotions?: boolean }) =>
    request<{ orderUpdates: boolean; promotions: boolean }>('/api/v1/auth/me/notifications/prefs', {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    }),
  savedProducts: () => request<{ savedProductIds: string[]; products: Product[] }>('/api/v1/auth/me/saved-products'),
  toggleSavedProduct: (productId: string) =>
    request<{ saved: boolean; savedProductIds: string[] }>(`/api/v1/auth/me/saved-products/${encodeURIComponent(productId)}/toggle`, {
      method: 'POST',
    }),
  subscribeNotifyMe: (productId: string, reason: 'closed_shop' | 'out_of_stock' = 'closed_shop') =>
    request<{ subscribed: boolean; message?: string }>(`/api/v1/products/${encodeURIComponent(productId)}/notify-me`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  getCart: () => request<import('./types').HydratedCart>('/api/v1/cart'),
  addCartItem: (payload: { productId: string; variantId?: string; quantity: number }) =>
    request<import('./types').HydratedCart>('/api/v1/cart/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCartItem: (payload: { productId: string; variantId?: string; quantity: number }) =>
    request<import('./types').HydratedCart>('/api/v1/cart/items', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  removeCartItem: (productId: string, variantId?: string) =>
    request<import('./types').HydratedCart>(
      `/api/v1/cart/items/${encodeURIComponent(productId)}${variantId ? `?variantId=${encodeURIComponent(variantId)}` : ''}`,
      { method: 'DELETE' },
    ),
  mergeCart: (items: Array<{ productId: string; variantId?: string; quantity: number }>) =>
    request<import('./types').HydratedCart>('/api/v1/cart/merge', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  acknowledgeCartPrices: () =>
    request<import('./types').HydratedCart>('/api/v1/cart/acknowledge-prices', { method: 'POST' }),
  quoteCart: (payload: {
    addressLine1?: string;
    latitude?: number;
    longitude?: number;
    locality?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    items?: Array<{ productId: string; variantId?: string; quantity: number }>;
  }) =>
    request<import('./types').HydratedCartQuote>('/api/v1/cart/quote', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  clearCart: () => request<import('./types').HydratedCart>('/api/v1/cart', { method: 'DELETE' }),
  myNotifications: (days = 3, category?: string) =>
    request<import('./types').CustomerNotificationsResponse>(
      `/api/v1/notifications?days=${days}${category ? `&category=${encodeURIComponent(category)}` : ''}`,
    ),
  markNotificationRead: (id: string) =>
    request<{ id: string; readAt: string }>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),
  markAllNotificationsRead: () =>
    request<{ markedRead: number }>('/api/v1/notifications/read-all', { method: 'POST' }),
  refresh: () => request<{ accessToken: string }>('/api/v1/auth/refresh', { method: 'POST' }, false),
  logout: () => request<{ message: string }>('/api/v1/auth/logout', { method: 'POST' }, false),
  me: () => request<User>('/api/v1/auth/me'),
  updateMe: (payload: { name: string; phone?: string; email?: string; gender?: string; dateOfBirth?: string; profilePhotoUrl?: string } | string) =>
    request<User & { savedAddresses?: Address[] }>('/api/v1/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(typeof payload === 'string' ? { name: payload } : payload),
    }),
  changePhone: (phone: string, otp: string) =>
    request<User & { savedAddresses?: Address[] }>('/api/v1/auth/me/phone/verify-change', {
      method: 'POST',
      body: JSON.stringify({ phone, otp }),
    }),
  requestEmailLinkOtp: (email: string) =>
    request<{ channel: string; destination: string; expiresInSeconds?: number; resendAfterSeconds?: number; message: string }>('/api/v1/auth/me/email/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  verifyEmailLinkOtp: (email: string, otp: string) =>
    request<User & { savedAddresses?: Address[]; message?: string }>('/api/v1/auth/me/email/verify-link', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    }),
  mySellerApplication: () =>
    request<{
      hasApplication: boolean;
      role: string;
      isApprovedSeller: boolean;
      application: {
        id: string;
        shgName: string;
        representative: string;
        city: string;
        status: 'pending' | 'approved' | 'rejected' | 'needs_info';
        reviewNote: string | null;
        reviewedAt: string | null;
        createdAt: string;
      } | null;
    }>('/api/v1/seller-applications/me'),
  replaceAddresses: (addresses: Address[]) => request<Address[]>('/api/v1/auth/me/addresses', { method: 'PUT', body: JSON.stringify({ addresses }) }),
  addresses: () => request<Address[]>('/api/v1/auth/me/addresses'),
  createAddress: (address: Omit<Address, 'id' | '_id'>) => request<Address>('/api/v1/auth/me/addresses', { method: 'POST', body: JSON.stringify(address) }),
  updateAddress: (id: string, address: Partial<Omit<Address, 'id' | '_id'>>) => request<Address>(`/api/v1/auth/me/addresses/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(address) }),
  deleteAddress: (id: string) => request<{ deleted: boolean }>(`/api/v1/auth/me/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setDefaultAddress: (id: string) => request<Address>(`/api/v1/auth/me/addresses/${encodeURIComponent(id)}/default`, { method: 'PUT' }),
  searchAddresses: (query: string, signal?: AbortSignal) => request<AddressSuggestion[]>(`/api/v1/auth/me/address-search?q=${encodeURIComponent(query)}`, { signal }),
  reverseAddress: (latitude: number, longitude: number, signal?: AbortSignal) => request<AddressSuggestion>(`/api/v1/auth/me/address-reverse?latitude=${latitude}&longitude=${longitude}`, { signal }),
  categories: () => request<ProductCategory[]>('/api/v1/categories'),
  categoryAlias: () => request<ProductCategory[]>('/api/v1/products/categories'),
  products: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<Product>>(`/api/v1/products${query.size ? `?${query}` : ''}`),
  publicShops: (query: URLSearchParams = new URLSearchParams()) => request<import('./types').PublicShop[]>(`/api/v1/products/shops${query.size ? `?${query}` : ''}`),
  bestSellingProducts: (limit = 5) => request<Product[]>(`/api/v1/products/bestsellers?limit=${limit}`),
  product: (slug: string) => request<Product>(`/api/v1/products/${encodeURIComponent(slug)}`),
  lookupProductBySku: (q: string) =>
    request<{ masterTemplate: import('./data/masterProductCatalog').MasterCatalogProduct | null; existingProduct: Product | null }>(
      `/api/v1/products/lookup-sku?q=${encodeURIComponent(q)}`,
    ),
  generateProductSkusPreview: (payload: {
    categoryId?: string;
    brandOrShg?: string;
    productName: string;
    variantLabels?: string[];
  }) =>
    request<{
      masterSku: string;
      barcode: string;
      variantSkus: Array<{ label: string; sku: string }>;
    }>('/api/v1/products/generate-sku', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  backfillSellerProductSkus: () =>
    request<{ scannedCount: number; updatedCount: number; message: string }>('/api/v1/seller/products/backfill-skus', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  backfillAdminProductSkus: () =>
    request<{ scannedCount: number; updatedCount: number; message: string }>('/api/v1/admin/products/backfill-skus', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  serviceArea: () => request<ServiceArea>('/api/v1/service-area'),
  razorpayConfig: () => request<{ configured: boolean; keyId: string | null }>('/api/v1/payments/razorpay/config'),
  createRazorpayOrder: (orderId: string) =>
    request<{
      razorpayOrderId: string;
      amount: number;
      currency: string;
      keyId: string;
      mode: 'live' | 'mock';
      orderReference: string;
      customerName: string;
      customerPhone: string;
    }>('/api/v1/payments/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ orderId }),
    }),
  verifyRazorpayPayment: (payload: {
    orderId: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) =>
    request<{ verified: boolean; paymentStatus: string; orderReference?: string }>('/api/v1/payments/razorpay/verify-payment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createOrder: (payload: Record<string, unknown>) => request<{ order: Order; paymentInstructions: Record<string, unknown> }>('/api/v1/orders', { method: 'POST', body: JSON.stringify(payload) }),
  myOrders: (page = 1, limit = 20) => request<PageResult<Order>>(`/api/v1/orders?page=${page}&limit=${limit}`),
  myOrder: (id: string) => request<Order>(`/api/v1/orders/${encodeURIComponent(id)}`),
  requestCancellation: (id: string, note?: string) => request<Order>(`/api/v1/orders/${encodeURIComponent(id)}/cancellation-requests`, { method: 'POST', body: JSON.stringify(note ? { note } : {}) }),
  cancelOrderDirect: (id: string, itemId: string, reason?: string) => request<Order>(`/api/v1/orders/${encodeURIComponent(id)}/cancel-direct`, { method: 'POST', body: JSON.stringify({ itemId, ...(reason ? { reason } : {}) }) }),
  getCustomerBankAccount: () =>
    request<{
      customerName?: string;
      customerPhone?: string;
      refundDetailsComplete?: boolean;
      missingRefundFields?: string[];
      bankAccount: CustomerBankAccount;
    }>('/api/v1/orders/bank-account'),
  upsertCustomerBankAccount: (payload: {
    fullName?: string;
    accountHolderName?: string;
    accountNumber?: string;
    ifscCode?: string;
    bankName?: string;
    upiId?: string;
  }) =>
    request<{
      customerName?: string;
      customerPhone?: string;
      refundDetailsComplete?: boolean;
      missingRefundFields?: string[];
      bankAccount: CustomerBankAccount;
    }>('/api/v1/orders/bank-account', { method: 'PUT', body: JSON.stringify(payload) }),
  submitReturnRequest: (
    orderId: string,
    payload: {
      orderItemId?: string;
      productId?: string;
      variantId?: string;
      quantity?: number;
      requestType?: 'return' | 'complaint';
      reasonCode: ReturnReasonCode;
      reasonText: string;
      boxConditionImages: string[];
      productFaultImages: string[];
    },
  ) => request<Order>(`/api/v1/orders/${encodeURIComponent(orderId)}/return-request`, { method: 'POST', body: JSON.stringify(payload) }),
  cancelReturnRequest: (orderId: string, payload?: { returnId?: string; reason?: string }) =>
    request<Order>(`/api/v1/orders/${encodeURIComponent(orderId)}/return-request/cancel`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  registerPushToken: (token: string) => request<{ registered: boolean }>('/api/v1/notifications/push-token', { method: 'POST', body: JSON.stringify({ token }) }),
  removePushToken: (token: string) => request<{ removed: boolean }>('/api/v1/notifications/push-token', { method: 'DELETE', body: JSON.stringify({ token }) }),
  dashboard: () => request<Dashboard>('/api/v1/admin/dashboard'),
  superAdminOverview: (days = 30) => request<SuperAdminOverview>(`/api/v1/super-admin/overview?days=${days}`),
  superAdminSettlements: () => request<SuperAdminSettlementsLedgerResponse>('/api/v1/super-admin/settlements'),
  processSuperAdminRefund: (
    orderId: string,
    payload?: string | { note?: string; utrReference?: string; paymentMethod?: 'upi' | 'bank_transfer' | 'payu'; markPaidDirect?: boolean; returnId?: string },
  ) => {
    const body = typeof payload === 'string' ? { note: payload } : (payload ?? {});
    return request<SuperAdminOrder>(`/api/v1/super-admin/orders/${encodeURIComponent(orderId)}/process-refund`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  updateSuperAdminCityAdminRemuneration: (
    userId: string,
    payload: { eligibleDays?: number; ratingStars?: number; lockRating?: boolean },
  ) =>
    request<{
      cityAdminId: string;
      eligibleDays: number;
      baseRemunerationPaise: number;
      ratingStars: number | null;
      ratingLocked: boolean;
      incentivePercent: number;
      incentivePaise: number;
      totalRemunerationPaise: number;
    }>(`/api/v1/super-admin/city-admins/${encodeURIComponent(userId)}/remuneration`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  settleSuperAdminPenalty: (penaltyId: string) =>
    request<PenaltyLedgerEntry>(`/api/v1/super-admin/penalties/${encodeURIComponent(penaltyId)}/settle`, { method: 'PATCH' }),
  superAdminOrders: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<SuperAdminOrder>>(`/api/v1/super-admin/orders${query.size ? `?${query}` : ''}`),
  superAdminCities: () => request<SuperAdminCitySummary[]>('/api/v1/super-admin/cities'),
  superAdminCity: (city: string) => request<SuperAdminCity>(`/api/v1/super-admin/cities/${encodeURIComponent(city)}`),
  superAdminAddCityZone: (city: string, payload: { name: string; coveredLocalities: string[] | string; postalCodes?: string[] | string; deliveryFeePaise?: number }) =>
    request<{ success: boolean; serviceableLocalities: Locality[] }>(`/api/v1/super-admin/cities/${encodeURIComponent(city)}/zones`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  superAdminUpdateCityZone: (city: string, index: number, payload: { name: string; coveredLocalities: string[] | string; postalCodes?: string[] | string; deliveryFeePaise?: number }) =>
    request<{ success: boolean; serviceableLocalities: Locality[] }>(`/api/v1/super-admin/cities/${encodeURIComponent(city)}/zones/${index}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  superAdminDeleteCityZone: (city: string, index: number) =>
    request<{ success: boolean; serviceableLocalities: Locality[] }>(`/api/v1/super-admin/cities/${encodeURIComponent(city)}/zones/${index}`, {
      method: 'DELETE',
    }),
  superAdminCityAdmins: (page = 1, limit = 20) => request<PageResult<User>>(`/api/v1/super-admin/city-admins?page=${page}&limit=${limit}`),
  superAdminCityAdmin: (id: string) => request<User>(`/api/v1/super-admin/city-admins/${encodeURIComponent(id)}`),
  createCityAdmin: (payload: {
    phone: string;
    name: string;
    city: string;
    email?: string;
    residentialAddress?: string;
    aadhaarNumber?: string;
    compensationRate?: string;
    payerText?: string;
    bankAccount: {
      accountHolderName: string;
      accountNumber: string;
      ifscCode: string;
      bankName: string;
      upiId?: string;
    };
  }) => request<User>('/api/v1/super-admin/city-admins', { method: 'POST', body: JSON.stringify(payload) }),
  updateCityAdmin: (id: string, payload: {
    city?: string;
    name?: string;
    email?: string;
    status?: 'active' | 'disabled';
    bankAccount?: {
      accountHolderName?: string;
      accountNumber?: string;
      ifscCode?: string;
      bankName?: string;
      upiId?: string;
    };
  }) => request<User>(`/api/v1/super-admin/city-admins/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  superAdminSellers: (page = 1, limit = 20) => request<PageResult<User>>(`/api/v1/super-admin/sellers?page=${page}&limit=${limit}`),
  superAdminSeller: (id: string) => request<User>(`/api/v1/super-admin/sellers/${encodeURIComponent(id)}`),
  superAdminAuditLogs: (page = 1, limit = 20) => request<PageResult<AuditLogEntry>>(`/api/v1/super-admin/audit-logs?page=${page}&limit=${limit}`),
  superAdminSupportTickets: (status?: string, category?: string, city?: string) => {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (category) q.set('category', category);
    if (city) q.set('city', city);
    return request<SupportTicketItem[]>(`/api/v1/super-admin/support-tickets${q.size ? `?${q}` : ''}`);
  },
  resolveSuperAdminSupportTicket: (id: string, payload: { status: 'action_taken' | 'resolved' | 'closed'; decisionNote: string; actionTaken?: string }) =>
    request<SupportTicketItem>(`/api/v1/super-admin/support-tickets/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  superAdminCityAdminSettlements: () => request<CityAdminSettlementItem[]>('/api/v1/super-admin/settlements/city-admins'),
  superAdminSellerSettlements: () => request<SellerPayoutSettlementItem[]>('/api/v1/super-admin/settlements/sellers'),
  superAdminPartnerSettlements: () => request<PartnerPayoutSettlementItem[]>('/api/v1/super-admin/settlements/delivery-partners'),
  recordSuperAdminDisbursement: (payload: {
    beneficiaryType: 'city_admin' | 'seller' | 'delivery_partner';
    beneficiaryId: string;
    paymentMethod?: 'upi_intent' | 'bank_transfer' | 'razorpay_manual';
    utrReference?: string;
    markPaidDirect?: boolean;
    notes?: string;
  }) => request<PayoutRecordItem>('/api/v1/super-admin/settlements/disburse', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  cityAdminSupportTickets: () => request<SupportTicketItem[]>('/api/v1/city-admin/support-tickets'),
  cityAdminDailyClosing: () =>
    request<{
      city: string;
      reportDate: string;
      summary: {
        totalOrders: number;
        deliveredOrders: number;
        pendingOrders: number;
        cancelledOrders: number;
        failedDeliveries: number;
        returnRequests: number;
        codCollectedPaise: number;
        hubRemittedPaise: number;
        openTickets: number;
      };
      history: Array<{
        _id: string;
        reportDate: string;
        submittedByName: string;
        submittedAt: string;
        notes: string;
        summary: {
          totalOrders: number;
          deliveredOrders: number;
          pendingOrders: number;
          cancelledOrders: number;
          failedDeliveries: number;
          returnRequests: number;
          codCollectedPaise: number;
          hubRemittedPaise: number;
          openTickets: number;
        };
      }>;
    }>('/api/v1/city-admin/daily-closing'),
  submitCityAdminDailyClosing: (notes?: string) =>
    request('/api/v1/city-admin/daily-closing', {
      method: 'POST',
      body: JSON.stringify(notes ? { notes } : {}),
    }),
  cityAdminAuditLogs: () =>
    request<
      Array<{
        _id: string;
        action: string;
        resourceType: string;
        resourceId: string;
        actorName: string;
        metadata: Record<string, unknown>;
        createdAt: string;
      }>
    >('/api/v1/city-admin/audit-logs'),
  cityAdminRemuneration: () =>
    request<{
      city: string;
      adminName: string;
      joiningDate: string;
      cycleStart: string;
      cycleEnd: string;
      dailyRateRupees: number;
      eligibleDays: number;
      fixedMonthlyRupees: number;
      ratingStars: number | null;
      ratingLocked: boolean;
      incentivePercent: number;
      incentiveRupees: number;
      totalApprovedRupees: number;
      pendingRupees: number;
      paymentStatus: string;
      performance: {
        dailyReportsSubmitted: number;
        operationalActionsLogged: number;
      };
      payoutHistory: Array<{
        _id: string;
        amountPaise: number;
        paymentMethod: string;
        transactionReference: string;
        status: string;
        paidAt: string;
      }>;
    }>('/api/v1/city-admin/remuneration'),
  cityAdminNotifications: () =>
    request<{
      city: string;
      totalUnread: number;
      countsByCategory?: {
        rider_assignment: number;
        delivery_failure: number;
        product_activation: number;
        seller_activation: number;
        partner_activation: number;
        return_refund: number;
        payment_cash: number;
        support_ticket: number;
      };
      countsByRoute?: Record<string, number>;
      items: Array<{
        id: string;
        priority: 'critical' | 'high' | 'medium';
        categoryKey?: string;
        category: string;
        title: string;
        detail: string;
        actionLabel?: string;
        link: string;
        createdAt: string;
      }>;
    }>('/api/v1/city-admin/notifications'),
  createCityAdminSupportTicket: (payload: {
    category: string;
    priority: string;
    subject: string;
    description: string;
    relatedOrderReference?: string;
    relatedParty?: { partyType: string; name?: string; phoneE164?: string };
  }) => request<SupportTicketItem>('/api/v1/city-admin/support-tickets', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  cityAdminProfile: () => request<CityAdminProfileData>('/api/v1/city-admin/profile'),
  cityAdminDashboard: () => request<CityAdminDashboard>('/api/v1/city-admin/dashboard'),
  cityAdminServiceZones: () => request<CityAdminServiceZones>('/api/v1/city-admin/service-zones'),
  requestCityAdminServiceZoneChange: (requestText: string) => request<{ id: string; city: string; status: string; createdAt: string }>('/api/v1/city-admin/service-zone-change-requests', { method: 'POST', body: JSON.stringify({ requestText }) }),
  cityAdminSellers: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<CityAdminSeller>>(`/api/v1/city-admin/sellers${query.size ? `?${query}` : ''}`),
  createCityAdminSeller: (payload: {
    name: string;
    phone: string;
    email?: string;
    shgName?: string;
    category?: string;
    address?: string;
    taxDetails?: Record<string, unknown>;
    pickupAddress?: Record<string, unknown>;
    bankDetails?: Record<string, unknown>;
    supplierDetails?: Record<string, unknown>;
    operatingHours?: Record<string, unknown>;
  }) => request<{ message: string; seller: User }>('/api/v1/city-admin/sellers', { method: 'POST', body: JSON.stringify(payload) }),
  cityAdminProducts: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<CityAdminProduct>>(`/api/v1/city-admin/products${query.size ? `?${query}` : ''}`),
  reviewCityAdminProduct: (productId: string, payload: { decision: 'approved' | 'rejected'; returnAllowed?: boolean; note?: string; categoryId?: string; subcategoryId?: string; productType?: string }) => request<{ productId: string; approvalStatus: 'approved' | 'rejected'; isActive: boolean }>(`/api/v1/city-admin/products/${encodeURIComponent(productId)}/review`, { method: 'PATCH', body: JSON.stringify(payload) }),
  flagCityAdminProduct: (productId: string, reason: string) => request<{ id: string; productId: string; status: string; createdAt: string }>(`/api/v1/city-admin/products/${encodeURIComponent(productId)}/flags`, { method: 'POST', body: JSON.stringify({ reason }) }),
  cityAdminRemittanceSummary: () =>
    request<import('./types').CityAdminRemittanceSummary>('/api/v1/city-admin/remittance/summary'),
  cityAdminSettleRemittance: (partnerId: string, amountPaise: number, handshakePin: string, notes?: string) =>
    request<import('./types').SettleRemittanceResponse>('/api/v1/city-admin/remittance/settle', {
      method: 'POST',
      body: JSON.stringify({ partnerId, amountPaise, handshakePin, notes }),
    }),
  partnerRegenerateRemittancePin: () =>
    request<{ remittancePin: string; expiresInSeconds?: number; generatedAt: string; expiresAt?: string }>('/api/v1/delivery-partners/remittance-pin/regenerate', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  partnerRemitViaUpi: () =>
    request<import('./types').SettleRemittanceResponse>('/api/v1/delivery-partners/remit-cash-upi', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  cityAdminDeliveryPartners: (page = 1, limit = 20, options?: { orderId?: string; sellerLat?: number; sellerLng?: number } | number, sellerLng?: number) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (typeof options === 'number' && sellerLng !== undefined) {
      params.set('sellerLat', String(options));
      params.set('sellerLng', String(sellerLng));
    } else if (options && typeof options === 'object') {
      if (options.orderId) params.set('orderId', options.orderId);
      if (options.sellerLat !== undefined && options.sellerLng !== undefined) {
        params.set('sellerLat', String(options.sellerLat));
        params.set('sellerLng', String(options.sellerLng));
      }
    }
    return request<PageResult<CityAdminDeliveryPartner>>(`/api/v1/city-admin/delivery-partners?${params}`);
  },
  registerCityAdminDeliveryPartner: (payload: Record<string, unknown>) =>
    request<{ applicationId: string; partnerId?: string; status: string; message: string }>(
      '/api/v1/city-admin/delivery-partners/register',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  cityAdminDeliveryPartnerDetails: (partnerId: string) =>
    request<{
      partner: {
        _id: string;
        name: string;
        phoneE164: string;
        email: string;
        assignedCity: string;
        serviceableLocalities: string[];
        status: string;
        isOnline: boolean;
        availabilityStatus: string;
        joinedAt?: string;
      };
      details: {
        applicationId: string;
        verificationStatus: string;
        dateOfBirth: string;
        gender: string;
        selfieUrl: string;
        residentialAddress: string;
        state: string;
        pincode: string;
        identityDocType: string;
        identityDocNumberMasked: string;
        govIdUrl: string;
        addressProofType: string;
        addressProofUrl: string;
        vehicleType: string;
        vehicleRcNumber: string;
        dlNumber: string;
        dlExpiryDate: string;
        dlFrontUrl: string;
        vehicleRcUrl: string;
        vehicleInsuranceUrl: string;
        pollutionCertUrl: string;
        bankDetails: {
          accountHolderName: string;
          bankName: string;
          accountNumberMasked: string;
          ifscCode: string;
          isVerified: boolean;
        };
        emergencyContactName: string;
        emergencyContactRel: string;
        emergencyContactPhone: string;
        reviewNote: string;
      } | null;
    }>(`/api/v1/city-admin/delivery-partners/${encodeURIComponent(partnerId)}/details`),
  updateCityAdminDeliveryPartnerDetails: (partnerId: string, payload: Record<string, unknown>) =>
    request<{ updated: boolean; message: string }>(
      `/api/v1/city-admin/delivery-partners/${encodeURIComponent(partnerId)}/details`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  updateCityAdminDeliveryPartnerStatus: (partnerId: string, status: 'active' | 'unavailable' | 'suspended' | 'deactivated', reason: string) =>
    request<{ partnerId: string; status: string; availabilityStatus: string; message: string }>(
      `/api/v1/city-admin/delivery-partners/${encodeURIComponent(partnerId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
      },
    ),
  cityAdminDeliveryPartnerApplications: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<DeliveryPartnerApplication>>(`/api/v1/city-admin/delivery-partner-applications${query.size ? `?${query}` : ''}`),
    onboardDeliveryPartner: (payload: DamohDeliveryPartnerOnboardingPayload) =>
    request<{
      partner: DeliveryPartnerRecord;
      user: User;
      accessToken: string;
      token: string;
      message: string;
    }>('/api/v1/delivery-partner-applications/onboard', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitDeliveryPartnerApplication: (payload: {
    name: string;
    phone: string;
    city: string;
    requestedLocalities: string[];
    applicantNote?: string;
    selfieUrl?: string;
    emergencyContactName?: string;
    emergencyContactRel?: string;
    emergencyContactPhone?: string;
    residentialAddress?: string;
    pincode?: string;
    vehicleType: 'BICYCLE' | 'MOTORCYCLE' | 'E_RICKSHAW';
    govIdUrl?: string;
    dlNumber?: string;
    dlExpiryDate?: string;
    vehicleRcNumber?: string;
    dlFrontUrl?: string;
    dlBackUrl?: string;
    passbookDocUrl?: string;
    accountNumber?: string;
    confirmAccountNumber?: string;
    ifscCode?: string;
    bankName?: string;
    branchName?: string;
    upiVpa?: string;
  }) => request<{ status: string; message: string; applicationId?: string }>('/api/v1/delivery-partner-applications', { method: 'POST', body: JSON.stringify(payload) }),
  reviewDeliveryPartnerApplication: (
    id: string,
    decision: 'approved' | 'rejected' | 'needs_info' | 'action_required',
    note?: string,
    flaggedFields?: string[],
  ) =>
    request<{ applicationId: string; status: string; partnerId?: string; flaggedFields?: string[] }>(
      `/api/v1/city-admin/delivery-partner-applications/${encodeURIComponent(id)}/review`,
      { method: 'PATCH', body: JSON.stringify({ decision, ...(note ? { note } : {}), ...(flaggedFields ? { flaggedFields } : {}) }) },
    ),
  cityAdminOrder: (id: string) => request<Order>(`/api/v1/city-admin/orders/${encodeURIComponent(id)}`),
  trackOrderPartner: (orderId: string) => request<PartnerLiveTrackingResponse>(`/api/v1/city-admin/track/partner/${encodeURIComponent(orderId)}`),
  assignCityAdminDeliveryPartner: (id: string, payload: { partnerId: string; reassignmentReason?: string }) => request<Order>(`/api/v1/city-admin/orders/${encodeURIComponent(id)}/delivery-partner`, { method: 'PUT', body: JSON.stringify(payload) }),
  arbitrateCityAdminReturnDispute: (
    orderId: string,
    payload: {
      returnId?: string;
      decision: 'approved' | 'rejected';
      faultAttribution?: ReturnFaultAttribution;
      penaltyAmountRupees?: number;
      reviewNote: string;
    },
  ) => request<Order>(`/api/v1/city-admin/orders/${encodeURIComponent(orderId)}/return-arbitration`, { method: 'POST', body: JSON.stringify(payload) }),
  assignCityAdminReversePartner: (orderId: string, payload: { partnerId: string; returnId?: string; note?: string }) =>
    request<Order>(`/api/v1/city-admin/orders/${encodeURIComponent(orderId)}/reverse-partner`, { method: 'PUT', body: JSON.stringify(payload) }),
  escalateCityAdminOrderRefund: (orderId: string, note?: string, exceptionalResolution?: boolean, returnId?: string) =>
    request<Order>(`/api/v1/city-admin/orders/${encodeURIComponent(orderId)}/escalate-refund`, {
      method: 'POST',
      body: JSON.stringify({
        ...(note ? { note } : {}),
        ...(exceptionalResolution ? { exceptionalResolution: true } : {}),
        ...(returnId ? { returnId } : {}),
      }),
    }),
  cityAdminOrders: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<CityAdminOrder>>(`/api/v1/city-admin/orders${query.size ? `?${query}` : ''}`),
  cityAdminEscalatedOrders: (query: URLSearchParams = new URLSearchParams()) =>
    request<PageResult<CityAdminOrder>>(`/api/v1/city-admin/orders/escalations${query.size ? `?${query}` : ''}`),
  resolveCityAdminDeliveryFailure: (
    orderId: string,
    payload: {
      action: AdminResolutionAction;
      newRiderId?: string;
      partnerId?: string;
      adminNotes?: string;
    },
  ) => request<Order>(`/api/v1/city-admin/orders/${encodeURIComponent(orderId)}/delivery-resolution`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  submitSellerApplication: (payload: { shgName: string; representative: string; phone: string; city: string; address: string; categoryId: string; subcategoryId: string; productType: string; fssaiRegistrationNumber?: string }) => request<{ status: string; message: string }>('/api/v1/seller-applications', { method: 'POST', body: JSON.stringify(payload) }),
  cityAdminSellerApplications: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<SellerApplication>>(`/api/v1/seller-applications${query.size ? `?${query}` : ''}`),
  reviewSellerApplication: (id: string, decision: 'approved' | 'rejected' | 'needs_info', note?: string, fssaiDecision?: 'verified' | 'needs_info') => request<{ applicationId: string; status: string; sellerId?: string }>(`/api/v1/seller-applications/${encodeURIComponent(id)}/review`, { method: 'PATCH', body: JSON.stringify({ decision, ...(note ? { note } : {}), ...(fssaiDecision ? { fssaiDecision } : {}) }) }),
  sellerDashboard: () => request<SellerDashboard>('/api/v1/seller/dashboard'),
  updateSellerAvailability: (isOpen: boolean) =>
    request<{ isOpen: boolean; isClosedOverride: boolean }>('/api/v1/seller/availability', {
      method: 'PATCH',
      body: JSON.stringify({ isOpen }),
    }),
  verifyIfsc: (ifscCode: string) =>
    request<{
      valid: boolean;
      ifscCode: string;
      bankName: string;
      branch: string;
      city: string;
      state: string;
      displayBranch: string;
    }>('/api/v1/seller/verify-ifsc', {
      method: 'POST',
      body: JSON.stringify({ ifscCode }),
    }),
  onboardSeller: (payload: SellerOnboardingPayload) =>
    request<{
      seller: SellerRecord;
      user: User;
      pendingApproval?: boolean;
      applicationStatus?: string;
      accessToken: string;
      token: string;
      message: string;
    }>('/api/v1/seller/onboard', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  initiateEnrolment: (payload: { panNumber: string; phone?: string; applicantName?: string; state?: string; district?: string }) =>
    request<{
      sessionId: string;
      pan: string;
      maskedPhone: string;
      demoOtp: string;
      expiresInSeconds: number;
      message: string;
    }>('/api/v1/seller/initiate-enrolment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  confirmEnrolment: (payload: { sessionId: string; panNumber: string; otp: string; applicantName?: string; state?: string; district?: string }) =>
    request<{
      enrolmentId: string;
      pan: string;
      cardholderName: string;
      status: string;
      gstnRegistrationStatus: string;
      stateCode: string;
      stateName: string;
      district: string;
      notificationBasis: string;
      certificateNumber: string;
      turnoverLimit: string;
      verifiedAt: string;
    }>('/api/v1/seller/confirm-enrolment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyEnrolmentId: (payload: { enrolmentId: string; panNumber?: string }) =>
    request<{
      isValid: boolean;
      enrolmentId: string;
      status: string;
      source?: string;
      pan: string;
      cardholderName: string;
      legalNameOfBusiness?: string;
      tradeName?: string;
      effectiveDateOfCreation?: string;
      stateJurisdiction?: string;
      stateCode: string;
      stateName: string;
      legalCategory: string;
      notificationNumber: string;
      turnoverThreshold: string;
      verifiedAt: string;
      gstnRegistryConfirmation: string;
    }>('/api/v1/seller/verify-enrolment-id', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyGstin: (payload: { gstin: string; panNumber?: string; declaredLegalName?: string; declaredTradeName?: string }) =>
    request<{
      isValid: boolean;
      gstin: string;
      status: string;
      legalNameOfBusiness: string;
      tradeName: string;
      effectiveDateOfCreation: string;
      registrationDate: string;
      stateJurisdiction: string;
      constitutionOfBusiness: string;
      taxpayerType: string;
      stateCode: string;
      stateName?: string;
      embeddedPan: string;
      checksumValid?: boolean;
      requiresNameDeclaration?: boolean;
      verifiedSource?: string;
      verifiedAt: string;
      gstnRegistryConfirmation: string;
    }>('/api/v1/seller/verify-gstin', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateEnrolmentId: (payload: { panNumber: string; applicantName?: string; state?: string; district?: string }) =>
    request<{
      enrolmentId: string;
      pan: string;
      stateCode: string;
      stateName: string;
      district: string;
      applicantName: string;
      status: string;
      notificationNumber: string;
      turnoverThreshold: string;
      exemptionScope: string;
      certificateNumber: string;
      isGovernmentLiveRegistered?: boolean;
      governmentRegistrationUrl?: string;
      generatedAt: string;
    }>('/api/v1/seller/generate-enrolment-id', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyPan: (panNumber: string, declaredName?: string) =>
    request<{
      isValid: boolean;
      pan: string;
      cardholderName: string;
      entityCode: string;
      entityName: string;
      surnameInitial: string;
      panStatus: string;
      aadhaarSeeded: boolean;
      isCustomDeclared?: boolean;
      verifiedSource: string;
      verifiedAt: string;
    }>('/api/v1/seller/verify-pan', {
      method: 'POST',
      body: JSON.stringify({ panNumber, declaredName }),
    }),
  lookupShg: (code: string) =>
    request<ShgLookupResult>(`/api/v1/seller/shg-lookup/${encodeURIComponent(code)}`),
  getSellerProfile: () =>
    request<{
      seller: SellerRecord;
      user: User;
      status: string;
    }>('/api/v1/seller/profile'),
  sellerSettlements: () => request<SellerSettlementsResponse>('/api/v1/seller/settlements'),
  updateSellerProfile: (payload: {
    shgName: string;
    representative: string;
    registeredAddress: string;
    storeDescription?: string;
    taxDetails?: {
      hasGst?: boolean;
      gstin?: string;
      hasEnrolmentId?: boolean;
      enrolmentId?: string;
      panNumber?: string;
      panCardUrl?: string;
      gstCertificateUrl?: string;
      businessName?: string;
      email?: string;
    };
    pickupAddress?: {
      streetAddress?: string;
      locality?: string;
      city?: string;
      state?: string;
      pincode?: string;
      landmark?: string;
      latitude?: number;
      longitude?: number;
      storefrontPhotoUrl?: string;
    };
    bankDetails?: {
      accountHolderName?: string;
      bankName?: string;
      accountNumber?: string;
      ifscCode?: string;
      accountType?: 'SAVINGS' | 'CURRENT';
    };
    supplierDetails?: {
      category?: 'HANDICRAFT' | 'TEXTILES' | 'FOOD' | 'HERBAL';
      fssaiNumber?: string;
      numberOfMembers?: number;
    };
    operatingHours?: {
      openTime?: string;
      closeTime?: string;
      splitShift?: {
        enabled?: boolean;
        breakStart?: string;
        breakEnd?: string;
      };
      weeklyOffDays?: string[];
      isClosedOverride?: boolean;
    };
  }) => request<Record<string, unknown>>('/api/v1/seller/profile', { method: 'PATCH', body: JSON.stringify(payload) }),
  sellerProducts: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<Product>>(`/api/v1/seller/products${query.size ? `?${query}` : ''}`),
  uploadSellerProductImage: (file: File) => {
    const body = new FormData();
    body.append('image', file);
    return request<{ imageUrl: string }>('/api/v1/seller/products/images', { method: 'POST', body });
  },
  createMerchantProduct: (payload: {
    name: string;
    slug?: string;
    description: string;
    category?: string;
    categoryId: string;
    subcategoryId?: string;
    productType?: string;
    masterSku?: string;
    barcode?: string;
    hsnCode?: string;
    productGstRate?: number;
    printedUnitMrp: number;
    sellerBasePrice: number;
    minOrderQuantity?: number;
    bestBeforeDate: string;
    stock: number;
    lowStockThreshold?: number;
    imageUrls?: string[];
    sellerTaxProfile?: 'GST_REGISTERED' | 'NON_GST_ENROLMENT';
    isInterState?: boolean;
    sellerAnnualSalesExceeds5Lakh?: boolean;
  }) => request<{ product: Product; financials: any }>('/api/merchant/products', { method: 'POST', body: JSON.stringify(payload) }),
  getMasterCatalogue: (q?: string) => request<{ items: any[]; count: number }>(`/api/merchant/master-catalogue${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getSimilarProductsByMasterSku: (masterSku: string) => request<{ masterSku: string; alternatives: Array<Product & { sellerName?: string }> }>(`/api/merchant/products/similar/${encodeURIComponent(masterSku)}`),
  createSellerProduct: (payload: {
    productGroupId?: string | null;
    name: string;
    slug?: string;
    brand?: string;
    description: string;
    specifications?: Record<string, string>;
    variationAttributes?: Array<{ name: string; values: string[] }>;
    useVariantPricing?: boolean;
    shippingWeightGrams?: number | null;
    shippingDimensionsCm?: { length?: number | null; width?: number | null; height?: number | null } | null;
    status?: 'draft' | 'active' | 'inactive';
    categoryId: string;
    subcategoryId: string;
    productType: string;
    pricePaise: number;
    basePricePaise?: number;
    imageUrls?: string[];
    stock: number;
    lowStockThreshold?: number;
    variants?: Array<{
      _id?: string;
      colorGroupId?: string | null;
      colorGroupName?: string | null;
      optionLabel?: string | null;
      optionValue?: string | null;
      sku?: string;
      attributes?: Record<string, string>;
      stock: number;
      pricePaise?: number | null;
      mrpPaise?: number | null;
      imageUrls?: string[];
      isAvailable?: boolean;
    }>;
    masterSku?: string;
    barcode?: string;
    hsnCode?: string;
    printedUnitMrpPaise?: number;
    sellerBasePricePaise?: number;
    customerUnitPricePaise?: number;
    minOrderQuantity?: number;
    productGstRate?: number;
    bestBeforeDate?: string;
    fssaiNumber?: string;
    isActive?: boolean;
  }) => request<Product>('/api/v1/seller/products', { method: 'POST', body: JSON.stringify(payload) }),
  sellerProduct: (productId: string) =>
    request<Product>(`/api/v1/seller/products/${encodeURIComponent(productId)}`),
  updateSellerProduct: (
    productId: string,
    payload: {
      productGroupId?: string | null;
      name?: string;
      slug?: string;
      brand?: string;
      description?: string;
      specifications?: Record<string, string>;
      variationAttributes?: Array<{ name: string; values: string[] }>;
      useVariantPricing?: boolean;
      shippingWeightGrams?: number | null;
      shippingDimensionsCm?: { length?: number | null; width?: number | null; height?: number | null } | null;
      status?: 'draft' | 'active' | 'inactive';
      categoryId?: string;
      subcategoryId?: string;
      productType?: string;
      pricePaise?: number;
      printedUnitMrpPaise?: number;
      imageUrls?: string[];
      variants?: Array<{
        _id?: string;
        colorGroupId?: string | null;
        colorGroupName?: string | null;
        optionLabel?: string | null;
        optionValue?: string | null;
        sku?: string;
        attributes?: Record<string, string>;
        stock: number;
        pricePaise?: number | null;
        mrpPaise?: number | null;
        imageUrls?: string[];
        isAvailable?: boolean;
      }>;
      lowStockThreshold?: number;
      isActive?: boolean;
      stock?: number;
      masterSku?: string;
      barcode?: string;
      hsnCode?: string;
      productGstRate?: number;
      bestBeforeDate?: string;
      fssaiNumber?: string;
    },
  ) => request<Product>(`/api/v1/seller/products/${encodeURIComponent(productId)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  duplicateSellerProduct: (productId: string) =>
    request<Product>(`/api/v1/seller/products/${encodeURIComponent(productId)}/duplicate`, { method: 'POST', body: JSON.stringify({}) }),
  archiveSellerProduct: (productId: string) =>
    request<{ id: string; isArchived: boolean }>(`/api/v1/seller/products/${encodeURIComponent(productId)}/archive`, { method: 'PATCH', body: JSON.stringify({}) }),
  deleteSellerProduct: (productId: string) =>
    request<{ id: string; deleted: boolean; name?: string }>(`/api/v1/seller/products/${encodeURIComponent(productId)}`, { method: 'DELETE' }),
  bulkSellerProductAction: (payload: { productIds: string[]; action: 'archive' | 'delete' | 'activate' | 'deactivate' | 'publish_drafts' }) =>
    request<{ action: string; affectedCount: number; skipped: Array<{ productId: string; name: string; reason: string }> }>(
      '/api/v1/seller/products/bulk-action',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  downloadSellerCatalogueExport: async (format: 'xlsx' | 'csv') => {
    const token = getAccessToken();
    const res = await fetch(`${baseUrl}/api/v1/seller/products/export?format=${format}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, 'EXPORT_FAILED', 'Could not export seller catalogue.');
    return res.blob();
  },
  downloadBulkImportTemplate: async (type: 'products' | 'inventory' | 'images', format: 'xlsx' | 'csv' | 'zip') => {
    const token = getAccessToken();
    const res = await fetch(`${baseUrl}/api/v1/seller/bulk-imports/template?type=${type}&format=${format}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, 'TEMPLATE_DOWNLOAD_FAILED', 'Could not download template.');
    return res.blob();
  },
  previewBulkProductImport: (file: File, imagesZip?: File | null) => {
    const body = new FormData();
    body.append('file', file);
    if (imagesZip) body.append('imagesZip', imagesZip);
    return request<BulkProductPreviewResponse>('/api/v1/seller/bulk-imports/products/preview', { method: 'POST', body });
  },
  previewBulkInventoryUpdate: (file: File, stockUpdateMode: 'replace' | 'add') => {
    const body = new FormData();
    body.append('file', file);
    body.append('stockUpdateMode', stockUpdateMode);
    return request<BulkInventoryPreviewResponse>('/api/v1/seller/bulk-imports/inventory/preview', { method: 'POST', body });
  },
  confirmBulkImport: (
    importId: string,
    payload: { publishMode?: 'draft' | 'submit_for_review'; stockUpdateMode?: 'replace' | 'add' },
  ) =>
    request<BulkConfirmResponse>(`/api/v1/seller/bulk-imports/${encodeURIComponent(importId)}/confirm`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listSellerBulkImports: (page = 1, limit = 20, importType?: 'products' | 'inventory') => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (importType) params.set('importType', importType);
    return request<PageResult<BulkImportRecord>>(`/api/v1/seller/bulk-imports?${params}`);
  },
  downloadBulkImportReport: async (importId: string, format: 'csv' | 'xlsx' = 'csv') => {
    const token = getAccessToken();
    const res = await fetch(
      `${baseUrl}/api/v1/seller/bulk-imports/${encodeURIComponent(importId)}/report?format=${format}`,
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!res.ok) throw new ApiError(res.status, 'REPORT_DOWNLOAD_FAILED', 'Could not download import report.');
    return res.blob();
  },
  adjustSellerInventory: (productId: string, payload: { quantityChange: number; reason: string; variantId?: string }) => request<Product>(`/api/v1/seller/products/${encodeURIComponent(productId)}/inventory-adjustments`, { method: 'POST', body: JSON.stringify(payload) }),
  sellerInventoryHistory: (productId: string, page = 1, limit = 20) => request<PageResult<SellerInventoryAdjustment>>(`/api/v1/seller/products/${encodeURIComponent(productId)}/inventory-adjustments?page=${page}&limit=${limit}`),
  sellerOrders: (page = 1, limit = 20, status: 'all' | 'new' | 'processing' | 'ready' | 'completed' | 'cancelled' = 'all') => request<PageResult<SellerOrder>>(`/api/v1/seller/orders?page=${page}&limit=${limit}&status=${status}`),
  confirmSellerOrderItem: (orderId: string, itemId: string) =>
    request<SellerOrder>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/confirm`, {
      method: 'POST',
    }),
  rejectSellerOrderItem: (
    orderId: string,
    itemId: string,
    payload: { reasonCode: string; explanation: string },
  ) =>
    request<SellerOrder>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/reject`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  rejectAllSellerOrderItems: (
    orderId: string,
    payload: { reasonCode: string; explanation: string },
  ) =>
    request<SellerOrder>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/reject-all`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  confirmSellerReturnReceipt: (orderId: string, payload: { action: 'received' | 'refused'; returnId?: string; note?: string }) =>
    request<SellerOrder>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/return-receipt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadSellerOrderInspectionImages: (orderId: string, payload: { imageUrls: string[]; inspectionNote?: string }) =>
    request<SellerOrder>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/inspection-images`, { method: 'POST', body: JSON.stringify(payload) }),
  updateSellerOrderStatus: (orderId: string, status: 'accepted' | 'preparing' | 'ready_for_pickup' | 'completed', note?: string, inspectionImageUrls?: string[]) =>
    request<SellerOrder>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        ...(note ? { note } : {}),
        ...(inspectionImageUrls && inspectionImageUrls.length === 5 ? { inspectionImageUrls } : {}),
      }),
    }),
  // Extended Seller APIs (registration lifecycle, product CRUD, inventory, sub-order workflow, handover PIN, returns, notifications, support, security)
  saveSellerRegistrationDraft: (payload: Record<string, unknown>) =>
    request<{ application: any; officialGstEnrolmentUrl: string }>('/api/v1/seller/registration/draft', { method: 'POST', body: JSON.stringify(payload) }),
  submitSellerRegistration: (payload: Record<string, unknown>) =>
    request<{ application: any; officialGstEnrolmentUrl: string }>('/api/v1/seller/registration/submit', { method: 'POST', body: JSON.stringify(payload) }),
  getSellerRegistrationStatus: () =>
    request<{ status: string; sellerStatus: string | null; isShopLive: boolean; application: any; officialGstEnrolmentUrl: string }>('/api/v1/seller/registration/status'),
  uploadSellerDocument: (file: File) => {
    const formData = new FormData();
    formData.append('image', file);
    return request<{ url: string }>('/api/v1/seller/documents', { method: 'POST', body: formData });
  },
  getSellerProductDetail: (productId: string) =>
    request<{ product: Product & { statusLabel?: string; approvalNote?: string; approvalHistory?: any[] } }>(`/api/v1/seller/products/${encodeURIComponent(productId)}`),
  submitSellerProductForApproval: (productId: string) =>
    request<{ product: Product & { statusLabel?: string } }>(`/api/v1/seller/products/${encodeURIComponent(productId)}/submit`, { method: 'POST' }),
  getSellerInventory: (stockFilter = 'all', q = '') =>
    request<{ summary: { totalProducts: number; outOfStock: number; lowStock: number; healthyStock: number }; items: Array<Product & { statusLabel?: string }>; recentHistory: SellerInventoryAdjustment[] }>(
      `/api/v1/seller/inventory?stockFilter=${encodeURIComponent(stockFilter)}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
    ),
  getSellerOrderDetail: (orderId: string) =>
    request<{ order: any }>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}`),
  updateSellerSubOrderWorkflow: (orderId: string, action: 'confirm' | 'preparing' | 'ready_for_pickup') =>
    request<{ orderId: string; fulfilmentStatus: string; subOrder: any }>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/workflow`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    }),
  getSellerHandoverPin: (orderId: string) =>
    request<{ orderReference: string; subOrderId: string; handoverPin: string; expiresInSeconds: number; verifiedAt: string | null; deliveryPartner: { name: string; phoneE164: string } | null }>(
      `/api/v1/seller/orders/${encodeURIComponent(orderId)}/handover-pin`,
    ),
  verifySellerHandover: (orderId: string, pin: string) =>
    request<{ verified: boolean; handoverVerifiedAt: string; subOrderId: string; prepStatus: string }>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/handover/verify`, {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),
  reportSellerHandoverFailure: (orderId: string, reason: string) =>
    request<{ subOrderId: string; prepStatus: string; penaltyAmountPaise: number }>(`/api/v1/seller/orders/${encodeURIComponent(orderId)}/handover/fail`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  listSellerReturns: () => request<{ items: any[] }>('/api/v1/seller/returns'),
  confirmSellerReturnReceived: (orderId: string) =>
    request<{ orderId: string; fulfilmentStatus: string; returnReceivedAt: string }>(`/api/v1/seller/returns/${encodeURIComponent(orderId)}/received`, { method: 'POST' }),
  refuseSellerReturnReceipt: (orderId: string, reason: string) =>
    request<{ orderId: string; returnRefusedAt: string; refundOnHold: boolean }>(`/api/v1/seller/returns/${encodeURIComponent(orderId)}/refuse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  listSellerNotifications: (scope: 'recent' | 'all' = 'recent') =>
    request<{ items: any[]; unreadCount: number; scope: string }>(`/api/v1/seller/notifications?scope=${scope}`),
  markSellerNotificationRead: (id: string) =>
    request<{ notification: any }>(`/api/v1/seller/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllSellerNotificationsRead: () =>
    request<{ readAll: boolean }>('/api/v1/seller/notifications/read-all', { method: 'POST' }),
  listSellerSupportTickets: () => request<{ tickets: any[] }>('/api/v1/seller/support-tickets'),
  createSellerSupportTicket: (payload: { category: string; priority?: string; subject: string; description: string; relatedOrderReference?: string; attachments?: string[] }) =>
    request<{ ticket: any }>('/api/v1/seller/support-tickets', { method: 'POST', body: JSON.stringify(payload) }),
  replySellerSupportTicket: (ticketId: string, message: string) =>
    request<{ ticket: any }>(`/api/v1/seller/support-tickets/${encodeURIComponent(ticketId)}/reply`, { method: 'POST', body: JSON.stringify({ message }) }),
  requestSellerEmailChange: (newEmail: string) =>
    request<{ expiresInSeconds: number; devOtpHint?: string }>('/api/v1/seller/security/email-change/request', { method: 'POST', body: JSON.stringify({ newEmail }) }),
  verifySellerEmailChange: (otp: string) =>
    request<{ email: string }>('/api/v1/seller/security/email-change/verify', { method: 'POST', body: JSON.stringify({ otp }) }),
  requestSellerComplianceChange: (payload: Record<string, unknown>) =>
    request<{ pendingComplianceChange: any }>('/api/v1/seller/profile/compliance-change', { method: 'POST', body: JSON.stringify(payload) }),
  getSellerTempAccessStatus: () => request<{ temporaryAdminAccess: any }>('/api/v1/seller/security/temp-access'),
  authorizeSellerTempAccess: (otp: string, durationHours?: number) =>
    request<any>('/api/v1/seller/security/temp-access/authorize', { method: 'POST', body: JSON.stringify({ otp, ...(durationHours ? { durationHours } : {}) }) }),
  revokeSellerTempAccess: () => request<{ status: string }>('/api/v1/seller/security/temp-access/revoke', { method: 'POST' }),
  requestSellerAccountDeletion: (reason: string) =>
    request<{ deletionRequest: any }>('/api/v1/seller/account/deletion-request', { method: 'POST', body: JSON.stringify({ reason }) }),
  deliveryPartners: (page = 1, limit = 100) => request<PageResult<DeliveryPartner>>(`/api/v1/admin/delivery-partners?page=${page}&limit=${limit}`),
  deliveryPartner: (id: string, page = 1, limit = 20) => request<{ partner: DeliveryPartner; orders: PageResult<Order> }>(`/api/v1/admin/delivery-partners/${encodeURIComponent(id)}?page=${page}&limit=${limit}`),
  updateDeliveryPartnerStatus: (id: string, status: 'active' | 'disabled') => request<DeliveryPartner>(`/api/v1/admin/delivery-partners/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  customers: (page = 1, limit = 20) => request<PageResult<User>>(`/api/v1/admin/customers?page=${page}&limit=${limit}`),
  customer: (id: string) => request<User & { orderCount: number }>(`/api/v1/admin/customers/${encodeURIComponent(id)}`),
  customerOrders: (id: string, page = 1, limit = 20) => request<PageResult<Order>>(`/api/v1/admin/customers/${encodeURIComponent(id)}/orders?page=${page}&limit=${limit}`),
  updateRole: (id: string, role: 'customer' | 'staff' | 'seller' | 'delivery_partner') => request<User>(`/api/v1/admin/users/${encodeURIComponent(id)}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  updateUserStatus: (id: string, status: 'active' | 'disabled') => request<User>(`/api/v1/admin/users/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  adminProducts: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<Product>>(`/api/v1/admin/products${query.size ? `?${query}` : ''}`),
  adminProduct: (id: string) => request<Product>(`/api/v1/admin/products/${encodeURIComponent(id)}`),
  uploadProductImage: (file: File) => {
    const body = new FormData();
    body.append('image', file);
    return request<{ imageUrl: string }>('/api/v1/admin/products/images', { method: 'POST', body });
  },
  createProduct: (payload: Record<string, unknown>) => request<Product>('/api/v1/admin/products', { method: 'POST', body: JSON.stringify(payload) }),
  updateProduct: (id: string, payload: Record<string, unknown>) => request<Product>(`/api/v1/admin/products/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  archiveProduct: (id: string) => request<Product>(`/api/v1/admin/products/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  adminOrders: (query: URLSearchParams = new URLSearchParams()) => request<PageResult<Order>>(`/api/v1/admin/orders${query.size ? `?${query}` : ''}`),
  adminOrder: (id: string) => request<Order>(`/api/v1/admin/orders/${encodeURIComponent(id)}`),
  fulfilOrder: (id: string, status: string, note?: string) => request<Order>(`/api/v1/admin/orders/${encodeURIComponent(id)}/fulfilment`, { method: 'PATCH', body: JSON.stringify(note ? { status, note } : { status }) }),
  assignDeliveryPartner: (id: string, payload: { partnerId?: string; name?: string; phone?: string; internalNotes?: string }) => request<Order>(`/api/v1/admin/orders/${encodeURIComponent(id)}/delivery-partner`, { method: 'PUT', body: JSON.stringify(payload) }),
  bulkAssignDeliveryPartner: (payload: { partnerId: string; orderIds: string[]; internalNotes?: string }) => request<Order[]>('/api/v1/admin/orders/delivery-partner-assignments', { method: 'POST', body: JSON.stringify(payload) }),
  partnerProfile: () => request<PartnerProfile>('/api/v1/delivery-partners/profile'),
  updatePartnerAvailability: (payload: { isOnline?: boolean; availabilityStatus?: 'available' | 'busy' | 'offline'; latitude?: number; longitude?: number }) => request<{ _id: string; isOnline: boolean; availabilityStatus: 'available' | 'busy' | 'offline'; currentLocation: { latitude: number; longitude: number; updatedAt?: string } }>('/api/v1/delivery-partners/availability', { method: 'PATCH', body: JSON.stringify(payload) }),
  partnerOrders: () => request<Order[]>('/api/v1/delivery-partners/orders'),
  unassignPartnerOrder: (orderId: string, reason?: string) =>
    request<{ orderId: string; orderReference: string; fulfilmentStatus: string; message: string }>(
      `/api/v1/delivery-partners/orders/${encodeURIComponent(orderId)}/unassign`,
      { method: 'POST', body: JSON.stringify({ ...(reason ? { reason } : {}) }) },
    ),
  reportPartnerPickupFailure: (
    orderId: string,
    payload: { reason: string; affectedShopName?: string; affectedProductName?: string },
  ) =>
    request<{ orderId: string; orderReference: string; fulfilmentStatus: string; refundInitiated?: boolean; message: string }>(
      `/api/v1/delivery-partners/orders/${encodeURIComponent(orderId)}/pickup-failure`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  reportPartnerEmergency: (orderId: string, note: string) =>
    request<{ orderId: string; orderReference: string; escalatedAt: string; message: string }>(
      `/api/v1/delivery-partners/orders/${encodeURIComponent(orderId)}/emergency`,
      { method: 'POST', body: JSON.stringify({ note }) },
    ),
  partnerOrderHistory: () => request<Order[]>('/api/v1/delivery-partners/orders/history'),
  partnerSettlements: () => request<PartnerSettlementsResponse>('/api/v1/delivery-partners/settlements'),
  reportPartnerDeliveryFailure: (
    id: string,
    payload: {
      reasonCode: DeliveryExceptionReasonCode;
      reasonNotes?: string;
      proofImageUrl?: string;
      riderRequestedAction?: RiderRequestedAction;
    },
  ) => request<Order>(`/api/v1/delivery-partners/orders/${encodeURIComponent(id)}/delivery-failure`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  updatePartnerOrderStatus: (
    id: string,
    status: 'out_for_pickup' | 'picked_up' | 'out_for_delivery' | 'delivered' | 'delivery_failed' | 'return_picked_up' | 'return_delivered_to_seller',
    note?: string,
    paymentCollected?: boolean,
    deliveryOtp?: string,
    paymentMode?: 'cash' | 'upi_qr' | 'prepaid_online',
    upiUtr?: string,
    returnId?: string,
  ) => request<Order>(`/api/v1/delivery-partners/orders/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({
      status,
      ...(note ? { note } : {}),
      ...(paymentCollected !== undefined ? { paymentCollected } : {}),
      ...(deliveryOtp ? { deliveryOtp } : {}),
      ...(paymentMode ? { paymentMode } : {}),
      ...(upiUtr ? { upiUtr } : {}),
      ...(returnId ? { returnId } : {}),
    }),
  }),
  updatePartnerReverseOrderStatus: (
    id: string,
    status: 'return_picked_up' | 'return_delivered_to_seller',
    note?: string,
    returnId?: string,
  ) => request<Order>(`/api/v1/delivery-partners/orders/${encodeURIComponent(id)}/reverse-status`, {
    method: 'PATCH',
    body: JSON.stringify({
      status,
      ...(note ? { note } : {}),
      ...(returnId ? { returnId } : {}),
    }),
  }),
  broadcastPartnerOrderLocation: (id: string, latitude: number, longitude: number) => request<{
    orderId: string;
    fulfilmentStatus: string;
    streamStatus: 'GPS_STREAM_ACTIVE' | 'GPS_STREAM_INACTIVE';
    active: boolean;
    latitude?: number;
    longitude?: number;
    distanceKm?: number;
    updatedAt?: string;
    message?: string;
  }>(`/api/v1/delivery-partners/orders/${encodeURIComponent(id)}/location`, {
    method: 'POST',
    body: JSON.stringify({ latitude, longitude }),
  }),
  failedNotifications: (page = 1) => request<PageResult<FailedNotification>>(`/api/v1/admin/notifications?page=${page}&limit=20`),
  retryNotification: (id: string) => request<{ id: string; deliveryStatus: string }>(`/api/v1/admin/notifications/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  addOrderNote: (id: string, note: string) => request<Order>(`/api/v1/admin/orders/${encodeURIComponent(id)}/notes`, { method: 'POST', body: JSON.stringify({ note }) }),
  reviewPayment: (id: string, status: 'confirmed' | 'rejected', note: string) => request<Order>(`/api/v1/admin/orders/${encodeURIComponent(id)}/payment-review`, { method: 'POST', body: JSON.stringify({ status, note }) }),
  reviewCancellation: (id: string, decision: 'approved' | 'rejected', note?: string) => request<Order>(`/api/v1/admin/orders/${encodeURIComponent(id)}/cancellation-review`, { method: 'POST', body: JSON.stringify(note ? { decision, note } : { decision }) }),
  settings: () => request<Settings | null>('/api/v1/admin/settings'),
  commissionRates: () => request<CommissionRatesResponse>('/api/v1/commission-rates'),
  adminCommissionRates: () => request<AdminCommissionRatesResponse>('/api/v1/admin/settings/commission-rates'),
  saveCommissionRates: (payload: { rates: Record<string, number>; effectiveFrom: string }) =>
    request<AdminCommissionRatesResponse>('/api/v1/admin/settings/commission-rates', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deliveryPricing: () => request<import('./types').DeliveryPricingConfig>('/api/v1/admin/settings/delivery-pricing'),
  saveDeliveryPricing: (pricing: {
    baseDistanceKm: number;
    baseCustomerFeePaise: number | null;
    basePartnerPayoutPaise: number | null;
    perAdditionalKmCustomerFeePaise?: number | null;
    perAdditionalKmPartnerPayoutPaise?: number | null;
    additionalSlabs: import('./types').DeliveryPricingSlab[];
    isActive: boolean;
    effectiveFrom: string | null;
  }) => request<import('./types').DeliveryPricingConfig>('/api/v1/admin/settings/delivery-pricing', {
    method: 'PUT',
    body: JSON.stringify(pricing),
  }),
  saveSettings: (settings: Settings) => request<Settings>('/api/v1/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({
      businessName: settings.businessName,
      phone: settings.phone,
      whatsapp: settings.whatsapp,
      address: settings.address,
      city: settings.city,
      state: settings.state,
      ...(settings.deliveryPricing ? {
        deliveryPricing: {
          baseDistanceKm: settings.deliveryPricing.baseDistanceKm,
          baseCustomerFeePaise: settings.deliveryPricing.baseCustomerFeePaise,
          basePartnerPayoutPaise: settings.deliveryPricing.basePartnerPayoutPaise,
          perAdditionalKmCustomerFeePaise: settings.deliveryPricing.perAdditionalKmCustomerFeePaise ?? null,
          perAdditionalKmPartnerPayoutPaise: settings.deliveryPricing.perAdditionalKmPartnerPayoutPaise ?? null,
          additionalSlabs: settings.deliveryPricing.additionalSlabs,
          isActive: settings.deliveryPricing.isActive,
          effectiveFrom: settings.deliveryPricing.effectiveFrom,
        },
      } : {}),
      serviceableLocalities: settings.serviceableLocalities,
      pickupEnabled: settings.pickupEnabled,
      deliveryEnabled: settings.deliveryEnabled,
      staffEnabled: settings.staffEnabled,
      upiEnabled: settings.upiEnabled,
      upiId: settings.upiId,
      upiQrUrl: settings.upiQrUrl,
      upiInstructions: settings.upiInstructions,
      cashEnabled: settings.cashEnabled,
      cashInstructions: settings.cashInstructions,
      pickupInstructions: settings.pickupInstructions,
      stockReservationHours: settings.stockReservationHours,
      policies: settings.policies,
      lowStockThreshold: settings.lowStockThreshold,
    }),
  }),
  adjustInventory: (id: string, payload: { quantityChange: number; reason: string; variantId?: string }) => request<unknown>(`/api/v1/admin/inventory/${encodeURIComponent(id)}/adjustments`, { method: 'POST', body: JSON.stringify(payload) }),
  cityAdminCashSettlement: (date?: string) =>
    request<CityAdminCashSettlementResponse>(
      date ? `/api/v1/city-admin/cash-settlement?date=${encodeURIComponent(date)}` : '/api/v1/city-admin/cash-settlement',
    ),
  recordCityAdminCashCollection: (payload: {
    amountRupees: number;
    source: 'hub_cash_other' | 'seller_cash' | 'customer_hub_payment' | 'other_authorized';
    relatedOrderRef?: string;
    relatedPartyName?: string;
    notes?: string;
  }) =>
    request<unknown>('/api/v1/city-admin/cash-settlement/collections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitCityAdminBankDeposit: (payload: {
    depositDate: string;
    amountRupees: number;
    bankAccountUsed: string;
    method: string;
    referenceNumber?: string;
    proofUrl: string;
    remarks?: string;
    confirmedMatchesCash: true;
    discrepancyExplanation?: string;
  }) =>
    request<CityAdminDailySettlementRecord>('/api/v1/city-admin/cash-settlement/bank-deposit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitCityAdminQuickyTransfer: (payload: {
    transferDate: string;
    settlementDate?: string;
    amountRupees: number;
    method: string;
    utrNumber: string;
    proofUrl: string;
    remarks?: string;
  }) =>
    request<CityAdminDailySettlementRecord>('/api/v1/city-admin/cash-settlement/quicky-transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  superAdminCashSettlements: (params?: { status?: string; city?: string }) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.city) query.set('city', params.city);
    const suffix = query.toString();
    return request<SuperAdminCashSettlementsResponse>(
      `/api/v1/super-admin/cash-settlements${suffix ? `?${suffix}` : ''}`,
    );
  },
  verifySuperAdminCashSettlement: (
    settlementId: string,
    payload: {
      target: 'deposit' | 'transfer';
      decision: 'verified' | 'rejected' | 'correction_required';
      note?: string;
    },
  ) =>
    request<CityAdminDailySettlementRecord>(
      `/api/v1/super-admin/cash-settlements/${encodeURIComponent(settlementId)}/verify`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),
  orderDocuments: (orderId: string, scope: 'customer' | 'city_admin' | 'super_admin' = 'customer') => {
    const prefix =
      scope === 'city_admin'
        ? '/api/v1/city-admin/orders'
        : scope === 'super_admin'
          ? '/api/v1/super-admin/orders'
          : '/api/v1/orders';
    return request<OrderDocumentsBundle>(`${prefix}/${encodeURIComponent(orderId)}/documents`);
  },
  cityAdminProductChanges: (params?: URLSearchParams) => {
    const suffix = params?.toString();
    return request<PageResult<CityAdminProductChangeItem>>(
      `/api/v1/city-admin/product-changes${suffix ? `?${suffix}` : ''}`,
    );
  },
  cityAdminSellerActivity: (params?: URLSearchParams) => {
    const suffix = params?.toString();
    return request<PageResult<CityAdminSellerActivityItem>>(
      `/api/v1/city-admin/seller-activity${suffix ? `?${suffix}` : ''}`,
    );
  },
  downloadOrderDocumentPdf: async (
    orderId: string,
    docId: string,
    filename: string,
    scope: 'customer' | 'city_admin' | 'super_admin' = 'customer',
    inline = false,
  ): Promise<Blob> => {
    const prefix =
      scope === 'city_admin'
        ? '/api/v1/city-admin/orders'
        : scope === 'super_admin'
          ? '/api/v1/super-admin/orders'
          : '/api/v1/orders';
    const token = getAccessToken();
    const res = await fetch(
      `${baseUrl}${prefix}/${encodeURIComponent(orderId)}/documents/${encodeURIComponent(docId)}/pdf${inline ? '' : '?download=1'}`,
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!res.ok) {
      throw new ApiError(res.status, 'PDF_ERROR', 'Unable to download receipt PDF.');
    }
    const blob = await res.blob();
    if (!inline) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    return blob;
  },
};

export interface OrderDocumentItemSnapshot {
  productName: string;
  variantLabel?: string;
  sku?: string;
  hsnCode?: string;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  gstRate: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
  amountBeforeCommissionPaise?: number;
  commissionRatePercent?: number;
  commissionPaise?: number;
  sellerNetPayablePaise?: number;
  physicalStoreReturnRefundPaise?: number;
}

export interface OrderDocumentSellerSnapshot {
  sellerId: string;
  subOrderId?: string;
  shopName: string;
  address?: string;
  phone?: string;
  hasGst: boolean;
  gstin?: string;
  enrolmentId?: string;
  panNumber?: string;
  taxStatusLabel: string;
  documentNumber?: string;
  documentType?: string;
  subtotalPaise: number;
  taxPaise: number;
  totalBeforeCommissionPaise?: number;
  totalCommissionPaise?: number;
  totalSellerNetPayablePaise?: number;
  totalPhysicalStoreReturnRefundPaise?: number;
  items: OrderDocumentItemSnapshot[];
}

export interface OrderDocumentSnapshot {
  documentNumber: string;
  documentType: 'ORDER_RECEIPT' | 'PAYMENT_RECEIPT' | 'SELLER_TAX_INVOICE' | 'SELLER_BILL_OF_SUPPLY' | 'CREDIT_NOTE_REFUND';
  documentTitle: string;
  documentSubtitle: string;
  issuedAt: string;
  brand: {
    name: string;
    supportPhone?: string;
    supportEmail?: string;
    address?: string;
  };
  order: {
    orderReference: string;
    placedAt: string;
    customerName: string;
    customerPhone: string;
    deliveryAddress: string;
    fulfilmentMethod: string;
    paymentMethod: string;
    paymentStatus: string;
    orderStatus: string;
  };
  seller?: OrderDocumentSellerSnapshot;
  sellers?: OrderDocumentSellerSnapshot[];
  summary: {
    subtotalPaise: number;
    totalBeforeCommissionPaise?: number;
    totalCommissionPaise?: number;
    totalSellerNetPayablePaise?: number;
    totalPhysicalStoreReturnRefundPaise?: number;
    totalDiscountPaise: number;
    totalTaxPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    deliveryFeePaise: number;
    deliverySlabLabel?: string;
    otherChargesPaise: number;
    totalPayablePaise: number;
    amountPaidPaise: number;
    outstandingPaise: number;
  };
  payment: {
    methodLabel: string;
    statusLabel: string;
    isConfirmed: boolean;
    transactionReference?: string;
    paidAt?: string;
    note: string;
  };
  refund?: {
    type: string;
    reason: string;
    status: string;
    refundAmountPaise: number;
    deductionAmountPaise: number;
    transactionReference?: string;
    processedAt?: string;
    affectedItems: OrderDocumentItemSnapshot[];
  };
  disclaimer: string;
  taxComplianceNotes: string[];
}

export interface OrderDocumentRecord {
  _id: string;
  orderId: string;
  parentOrderReference: string;
  subOrderId?: string | null;
  sellerId?: string | null;
  documentNumber: string;
  documentType: 'ORDER_RECEIPT' | 'PAYMENT_RECEIPT' | 'SELLER_TAX_INVOICE' | 'SELLER_BILL_OF_SUPPLY' | 'CREDIT_NOTE_REFUND';
  documentTitle: string;
  issuedAt: string;
  snapshot: OrderDocumentSnapshot;
  pdfSizeBytes?: number;
}

export interface OrderDocumentsBundle {
  orderId: string;
  orderReference: string;
  paymentReceiptEligible: boolean;
  paymentStatusNote: string;
  taxComplianceNotes: string[];
  documents: OrderDocumentRecord[];
}

export interface CityAdminProductChangeItem {
  id: string;
  productId: string;
  productName: string;
  productImage?: string;
  sellerId: string;
  sellerName: string;
  field: string;
  previousValue: string;
  newValue: string;
  updatedBy: string;
  approvalStatus: string;
  createdAt: string;
}

export interface CityAdminSellerActivityItem {
  id: string;
  sellerId: string;
  sellerName: string;
  category: 'orders' | 'products' | 'shop' | 'onboarding';
  description: string;
  relatedRef: string;
  previousValue: string;
  newValue: string;
  status: string;
  timestamp: string;
}

export interface QuickyMainBankDetails {
  accountHolderName: string;
  bankName: string;
  accountNumberMasked: string;
  ifscCode: string;
  instructions: string;
  isConfigured: boolean;
}

export interface CityAdminCashRegisterEntry {
  id: string;
  ref: string;
  collectedAt: string;
  amountPaise: number;
  source: string;
  relatedOrderRef: string;
  relatedPartyName: string;
  notes: string;
  recordedByName: string;
}

export interface CityAdminDailySettlementRecord {
  _id: string;
  city: string;
  settlementDate: string;
  cityAdminName: string;
  openingBalancePaise: number;
  cashCollectedPaise: number;
  totalCashHeldPaise: number;
  settlementStatus: string;
  discrepancyPaise?: number;
  discrepancyExplanation?: string;
  discrepancyResolutionNote?: string;
  deposit?: {
    depositDate?: string;
    amountPaise?: number;
    bankAccountUsed?: string;
    method?: string;
    referenceNumber?: string;
    proofUrl?: string;
    remarks?: string;
    confirmedMatchesCash?: boolean;
    submittedAt?: string;
    status?: string;
    verifiedByName?: string;
    verifiedAt?: string;
    verificationNote?: string;
  };
  transfer?: {
    transferDate?: string;
    amountPaise?: number;
    method?: string;
    utrNumber?: string;
    proofUrl?: string;
    remarks?: string;
    submittedAt?: string;
    status?: string;
    verifiedByName?: string;
    verifiedAt?: string;
    verificationNote?: string;
  };
  auditTrail?: Array<{
    actorName: string;
    actorRole: string;
    action: string;
    previousStatus?: string;
    newStatus?: string;
    amountPaise?: number;
    referenceNumber?: string;
    note?: string;
    timestamp: string;
  }>;
  updatedAt?: string;
}

export interface CityAdminCashSettlementResponse {
  city: string;
  settlementDate: string;
  settlementStatus: string;
  balances: {
    openingBalancePaise: number;
    cashReceivedTodayPaise: number;
    totalCashHeldPaise: number;
    verifiedDepositPaise: number;
    verifiedTransferPaise: number;
    remainingCashInHandPaise: number;
    outstandingQuickyPaise: number;
    unreconciledPaise: number;
  };
  quickyMainAccount: QuickyMainBankDetails;
  todaySettlement: CityAdminDailySettlementRecord | null;
  register: CityAdminCashRegisterEntry[];
  history: CityAdminDailySettlementRecord[];
}

export interface SuperAdminCashSettlementsResponse {
  summary: {
    totalCashAwaitingPaise: number;
    depositsAwaitingVerification: number;
    transfersAwaitingVerification: number;
    completedSettlements: number;
    discrepanciesCount: number;
  };
  settlements: CityAdminDailySettlementRecord[];
  quickyMainAccount: QuickyMainBankDetails;
}

export interface FailedNotification {
  _id: string;
  orderReference: string;
  status: string;
  attempts: number;
  lastErrorCode?: string;
  updatedAt: string;
}

function decodeJwtIdentity(token: string | null): { sub?: string; role?: string } | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = JSON.parse(atob(padded)) as { sub?: string; id?: string; role?: string };
    return { sub: json.sub || json.id, role: json.role };
  } catch {
    return null;
  }
}

let refreshPromise: Promise<boolean> | null = null;
let sessionRefreshListeners: Array<(refreshed: boolean) => void> = [];

export function onSessionRefresh(listener: (refreshed: boolean) => void): () => void {
  sessionRefreshListeners.push(listener);
  return () => {
    sessionRefreshListeners = sessionRefreshListeners.filter((existing) => existing !== listener);
  };
}

export function refreshSession(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  const previousIdentity = decodeJwtIdentity(accessToken);
  refreshPromise = (async () => {
    try {
      const data = await api.refresh();
      const nextIdentity = decodeJwtIdentity(data.accessToken);
      // Prevent cross-tab account hijacking: if this tab was already signed in as one account/role
      // (e.g. Seller) and another tab overwrote the shared refresh cookie with a different account
      // (e.g. City Admin or Customer), do NOT silently replace this tab's token with the wrong role.
      if (
        previousIdentity?.sub &&
        nextIdentity?.sub &&
        (nextIdentity.sub !== previousIdentity.sub ||
          (previousIdentity.role && nextIdentity.role && nextIdentity.role !== previousIdentity.role))
      ) {
        setAccessToken(null);
        for (const listener of sessionRefreshListeners) listener(false);
        return false;
      }
      setAccessToken(data.accessToken);
      for (const listener of sessionRefreshListeners) listener(true);
      return true;
    } catch {
      setAccessToken(null);
      for (const listener of sessionRefreshListeners) listener(false);
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}
