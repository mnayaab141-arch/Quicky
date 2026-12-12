import { Suspense, createContext, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, api, getAccessToken, onSessionRefresh, refreshSession, resolveProductImageUrl, setAccessToken } from './api';
import type { AdminCommissionRatesResponse, AuditLogEntry, CityAdminDeliveryPartner, CityAdminOrder, CityAdminProduct, DeliveryPricingConfig, HydratedCart, HydratedCartLine, Locality, Order, Product, Settings, SuperAdminOrder, User } from './types';
import { autoRegisterPushNotifications } from './pushNotifications';
import type { ForegroundPushMessage } from './pushNotifications';
import {
  CityAdminParentOrderBreakdown,
  CityAdminProductChangesPanel,
  CityAdminSellerActivityPanel,
} from './modules/cityAdmin/CityAdminActivityPanels';
import { QuickyLogo } from './modules/quicky/QuickyLogo';
import { QuickyThemeToggle } from './modules/quicky/QuickyPrimitives';
import { BazaarProvider } from './modules/bazaar/BazaarContext';
import { ClosedShopNoticeModal } from './modules/bazaar/BazaarComponents';
import { AuthContext, useAuth } from './AuthContext';
import { QuickyHeader } from './modules/quicky/QuickyHeader';
import { QuickyFooter } from './modules/quicky/QuickyFooter';
import { QuickyHomePage } from './modules/quicky/QuickyHomePage';
import { QuickySignInPage } from './modules/quicky/QuickySignInPage';
import { QuickyShopPage } from './modules/quicky/QuickyShopPage';
import { QuickyProductDetailPage } from './modules/quicky/QuickyProductDetailPage';
import { QuickyCartPage } from './modules/quicky/QuickyCartPage';
import { QuickyCheckoutPage } from './modules/quicky/QuickyCheckoutPage';
import { QuickyOrderDetailPage, QuickyOrdersPage } from './modules/quicky/QuickyOrderPages';
import { QuickyProfilePage } from './modules/quicky/QuickyProfilePage';
import { QuickyNotificationsPage } from './modules/quicky/QuickyNotificationsPage';
import { QuickyHelpPage } from './modules/quicky/QuickyHelpPage';
import {
  QuickyAboutPage,
  QuickyContactPage,
  QuickyPrivacyPage,
  QuickyReturnsPolicyPage,
  QuickySellerPoliciesPage,
  QuickyTermsPage,
} from './modules/quicky/QuickyInfoPages';
import { DeliveryPartnerCityAdminOnlyPage } from './modules/quicky/RoleGuards';
import { hasActiveDeliveryPortalAccess } from './modules/quicky/quickyFormat';

// Route-level code splitting for heavy portals, maps, and admin desks
const CityAdminLiveTracker = lazy(() => import('./CityAdminLiveTracker').then((m) => ({ default: m.CityAdminLiveTracker })));
const CityAdminCashRemittanceDesk = lazy(() => import('./CityAdminCashRemittanceDesk').then((m) => ({ default: m.CityAdminCashRemittanceDesk })));
const CityAdminReportsPage = lazy(() => import('./modules/cityAdmin/CityAdminReportsPage').then((m) => ({ default: m.CityAdminReportsPage })));
const CityAdminDeliveryPartnerForm = lazy(() => import('./modules/cityAdmin/CityAdminDeliveryPartnerForm').then((m) => ({ default: m.CityAdminDeliveryPartnerForm })));
const CityAdminPartnerDetailModal = lazy(() => import('./modules/cityAdmin/CityAdminPartnerDetailModal').then((m) => ({ default: m.CityAdminPartnerDetailModal })));
const CityAdminRemunerationPage = lazy(() => import('./modules/cityAdmin/CityAdminRemunerationPage').then((m) => ({ default: m.CityAdminRemunerationPage })));
const CityAdminNotificationsPage = lazy(() => import('./modules/cityAdmin/CityAdminNotificationsPage').then((m) => ({ default: m.CityAdminNotificationsPage })));
const CityAdminCashSettlementPage = lazy(() => import('./modules/cityAdmin/CityAdminCashSettlementPage').then((m) => ({ default: m.CityAdminCashSettlementPage })));
const SuperAdminCashSettlementsPanel = lazy(() => import('./modules/superAdmin/SuperAdminCashSettlementsPanel').then((m) => ({ default: m.SuperAdminCashSettlementsPanel })));
const OrderReceiptsModal = lazy(() => import('./components/OrderReceiptsModal').then((m) => ({ default: m.OrderReceiptsModal })));
const DeliveryPartnerCockpit = lazy(() => import('./modules/delivery/DeliveryPartnerCockpit').then((m) => ({ default: m.DeliveryPartnerCockpit })));
const SellerPortal = lazy(() => import('./modules/seller/SellerPortal').then((m) => ({ default: m.SellerPortal })));
const SellerOnboardingWizard = lazy(() => import('./pages/seller/SellerOnboardingWizard').then((m) => ({ default: m.SellerOnboardingWizard })));
const CityAdminDeliveryResolutionPanel = lazy(() => import('./DeliveryEscalationSystem').then((m) => ({ default: m.CityAdminDeliveryResolutionPanel })));
const CityAdminDisputeArbitrationPanel = lazy(() => import('./ReturnDisputeSystem').then((m) => ({ default: m.CityAdminDisputeArbitrationPanel })));
const SuperAdminRefundsAndSettlementsView = lazy(() => import('./ReturnDisputeSystem').then((m) => ({ default: m.SuperAdminRefundsAndSettlementsView })));
const SuperAdminSupportDeskPage = lazy(() => import('./SuperAdminWorkspace').then((m) => ({ default: m.SuperAdminSupportDeskPage })));
const SuperAdminAssistedPayoutDeskPage = lazy(() => import('./SuperAdminWorkspace').then((m) => ({ default: m.SuperAdminAssistedPayoutDeskPage })));
const CityAdminRaiseTicketModal = lazy(() => import('./SuperAdminWorkspace').then((m) => ({ default: m.CityAdminRaiseTicketModal })));

type CartLine = { product: Product; quantity: number; variantId?: string; unavailable?: boolean };
type CartContextValue = {
  lines: CartLine[];
  add: (product: Product, quantity?: number, variantId?: string) => void;
  setQuantity: (key: string, quantity: number) => void;
  remove: (key: string) => void;
  clear: () => void;
  syncProduct: (key: string, product: Product | null, unavailable: boolean) => void;
};
const CartContext = createContext<CartContextValue | null>(null);

function productKey(line: Pick<CartLine, 'product' | 'variantId'>): string {
  return `${line.product._id ?? line.product.id}:${line.variantId ?? 'base'}`;
}

const GUEST_CART_STORAGE_KEY = 'quicky-cart:guest';
function userCartStorageKey(userId: string): string {
  return `quicky-cart:user:${userId}`;
}

function readStoredCart(storage: Storage, key: string): CartLine[] {
  try {
    const stored: unknown = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(stored) ? stored.filter(isCartLine) : [];
  } catch {
    return [];
  }
}

function hydratedLineToCartLine(item: HydratedCartLine): CartLine {
  const product: Product = {
    _id: item.productId,
    id: item.productId,
    name: item.productName,
    slug: item.slug || item.productId,
    description: '',
    category: '',
    categoryId: '',
    categoryName: '',
    subcategoryId: '',
    subcategoryName: '',
    productType: '',
    isFoodProduct: false,
    classificationStatus: 'classified',
    approvalStatus: 'approved',
    foodComplianceStatus: 'not_required',
    pricePaise: item.currentUnitPricePaise,
    stock: item.availableStock,
    lowStockThreshold: 5,
    isActive: !item.isUnavailable,
    isArchived: false,
    imageUrls: item.imageUrl ? [item.imageUrl] : [],
    sellerId: item.sellerId ?? undefined,
    shopName: item.shopName,
    isShopOpen: item.isShopOpen,
    nextOpenTime: item.nextOpenTime,
    minOrderQuantity: item.effectiveMinQuantity,
    variants: item.variantId
      ? [
          {
            _id: item.variantId,
            sku: item.variantSku ?? '',
            attributes: item.variantAttributes ?? {},
            pricePaise: item.currentUnitPricePaise,
            stock: item.availableStock,
            imageUrls: item.imageUrl ? [item.imageUrl] : [],
          },
        ]
      : [],
  };
  return {
    product,
    quantity: item.quantity,
    ...(item.variantId ? { variantId: item.variantId } : {}),
    ...(item.isUnavailable ? { unavailable: true } : {}),
  };
}

function isCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as Partial<CartLine>;
  const product = line.product;
  return typeof line.quantity === 'number'
    && Number.isInteger(line.quantity)
    && line.quantity > 0
    && Boolean(product)
    && typeof product?.slug === 'string'
    && typeof product.name === 'string'
    && typeof product.pricePaise === 'number';
}

function formatMoney(paise?: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format((paise ?? 0) / 100);
}

function displayError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return error.message;
    const summary = `${error.message}${error.code ? ` (${error.code})` : ''}`;
    const details = Object.entries(error.fields ?? {})
      .flatMap(([field, messages]) => messages.map((message) => `${field}: ${message}`))
      .join('; ');
    return details ? `${summary}: ${details}` : summary;
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function getId(item: { _id?: string; id?: string }): string {
  return item._id ?? item.id ?? '';
}

const EMPTY_DEPENDENCIES: unknown[] = [];

function useLoad<T>(load: () => Promise<T>, dependencies: unknown[] = EMPTY_DEPENDENCIES): {
  data: T | null;
  error: string;
  loading: boolean;
  reload: (showLoading?: boolean) => Promise<void>;
  setData: (data: T) => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const inFlightRef = useRef(false);
  const reload = useCallback(async (showLoading = true) => {
    if (!showLoading && inFlightRef.current) return;
    inFlightRef.current = true;
    if (showLoading) setLoading(true);
    setError('');
    try {
      setData(await load());
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      inFlightRef.current = false;
      if (showLoading) setLoading(false);
    }
  // dependencies intentionally identify the request inputs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

function useRefreshOnFocus(reload: (showLoading?: boolean) => Promise<void>, intervalMs = 30_000): void {
  const lastTriggeredRef = useRef(Date.now());
  useEffect(() => {
    const refresh = (minGapMs = 0) => {
      if (document.hidden) return;
      const now = Date.now();
      if (minGapMs > 0 && now - lastTriggeredRef.current < minGapMs) return;
      lastTriggeredRef.current = now;
      void reload(false);
    };
    const timer = window.setInterval(() => refresh(0), intervalMs);
    const onFocusOrVisible = () => refresh(10_000);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [reload, intervalMs]);
}

function App(): ReactNode {
  const location = useLocation();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem('quicky-theme') || localStorage.getItem('esakhi-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [lines, setLines] = useState<CartLine[]>(() => {
    // Clear legacy global cart key so items never leak across different user accounts.
    try { localStorage.removeItem('esakhi-cart'); } catch { /* ignore */ }
    return readStoredCart(sessionStorage, GUEST_CART_STORAGE_KEY);
  });
  const activeCartOwnerRef = useMemo(() => ({ current: '__init__' as string | null }), []);

  const reloadUser = useCallback(async () => {
    const me = await api.me();
    setUser(me);
  }, []);

  const setSession = useCallback((nextUser: User, token: string) => {
    setAccessToken(token);
    setUser(nextUser);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setAccessToken(null);
      setUser(null);
      try { sessionStorage.removeItem(GUEST_CART_STORAGE_KEY); } catch { /* ignore */ }
      setLines([]);
    }
  }, []);

  const syncLinesFromServerCart = useCallback((cart: HydratedCart) => {
    const nextLines = (cart.items || []).map(hydratedLineToCartLine);
    setLines(nextLines);
  }, []);

  const add = useCallback((product: Product, quantity = 1, variantId?: string) => {
    setLines((existing) => {
      const key = `${getId(product)}:${variantId ?? 'base'}`;
      const found = existing.find((line) => productKey(line) === key);
      if (!found) return [...existing, { product, quantity, variantId }];
      return existing.map((line) =>
        productKey(line) === key
          ? { ...line, quantity: Math.min(99, line.quantity + quantity) }
          : line
      );
    });
    const productId = getId(product);
    if (user && productId) {
      void api
        .addCartItem({ productId, ...(variantId ? { variantId } : {}), quantity })
        .then(syncLinesFromServerCart)
        .catch(() => {});
    }
  }, [user, syncLinesFromServerCart]);

  const setQuantity = useCallback((key: string, quantity: number) => {
    setLines((existing) =>
      existing.map((line) =>
        productKey(line) === key ? { ...line, quantity } : line
      )
    );
  }, []);

  const remove = useCallback(
    (key: string) =>
      setLines((existing) => existing.filter((line) => productKey(line) !== key)),
    []
  );

  const clear = useCallback(() => setLines([]), []);

  const syncProduct = useCallback(
    (key: string, product: Product | null, unavailable: boolean) => {
      setLines((existing) => {
        let changed = false;

        const next = existing.map((line) => {
          if (productKey(line) !== key) return line;

          if (product) {
            if (line.product === product && !line.unavailable) return line;
            changed = true;
            return { ...line, product, unavailable: false };
          }

          if (!unavailable || line.unavailable) return line;

          changed = true;
          return { ...line, unavailable: true };
        });

        return changed ? next : existing;
      });
    },
    []
  );

  useEffect(() => {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem('quicky-theme', resolved);
    localStorage.setItem('esakhi-theme', resolved);
  }, [theme]);

  const signedInUserId = user?.id ?? null;

  // Keep each user's cart strictly isolated: hydrate from the signed-in user's own server cart
  useEffect(() => {
    if (!ready) return;
    let active = true;
    activeCartOwnerRef.current = signedInUserId;

    if (!signedInUserId) {
      setLines(readStoredCart(sessionStorage, GUEST_CART_STORAGE_KEY));
      return () => { active = false; };
    }

    // Show this user's own cached cart immediately while fetching authoritative MongoDB cart
    setLines(readStoredCart(localStorage, userCartStorageKey(signedInUserId)));

    const syncUserCart = async () => {
      try {
        const guestLines = readStoredCart(sessionStorage, GUEST_CART_STORAGE_KEY);
        let serverCart: HydratedCart;
        if (guestLines.length > 0) {
          const payload = guestLines
            .map((l) => ({
              productId: getId(l.product),
              ...(l.variantId ? { variantId: l.variantId } : {}),
              quantity: l.quantity,
            }))
            .filter((item) => Boolean(item.productId));
          serverCart = payload.length > 0 ? await api.mergeCart(payload) : await api.getCart();
          try { sessionStorage.removeItem(GUEST_CART_STORAGE_KEY); } catch { /* ignore */ }
        } else {
          serverCart = await api.getCart();
        }
        if (!active) return;
        const nextLines = (serverCart.items || []).map(hydratedLineToCartLine);
        setLines(nextLines);
        try { localStorage.setItem(userCartStorageKey(signedInUserId), JSON.stringify(nextLines)); } catch { /* ignore */ }
      } catch {
        // Keep this user's cached cart on transient network errors
      }
    };

    void syncUserCart();
    return () => { active = false; };
  }, [ready, signedInUserId, activeCartOwnerRef]);

  useEffect(() => {
    if (!ready) return;
    // Prevent writing previous user's lines under a newly switched user's key before sync runs
    if (activeCartOwnerRef.current !== signedInUserId) return;
    try {
      if (signedInUserId) {
        localStorage.setItem(userCartStorageKey(signedInUserId), JSON.stringify(lines));
      } else {
        sessionStorage.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify(lines));
      }
    } catch {
      /* ignore storage quota errors */
    }
  }, [lines, ready, signedInUserId, activeCartOwnerRef]);

  useEffect(() => {
    let active = true;

    const syncCurrentSession = async () => {
      // Keep each browser tab bound to its own sessionStorage token before falling back to the shared refresh cookie
      if (getAccessToken()) {
        try {
          const me = await api.me();
          if (active) setUser(me);
          if (active) setReady(true);
          return;
        } catch {
          setAccessToken(null);
        }
      }

      if (await refreshSession()) {
        try {
          const me = await api.me();
          if (active) setUser(me);
        } catch {
          setAccessToken(null);
          if (active) setUser(null);
        }
      } else if (active) {
        setUser(null);
      }
      if (active) setReady(true);
    };

    void syncCurrentSession();

    const unsubscribeRefresh = onSessionRefresh((refreshed) => {
      if (!active) return;
      if (!refreshed) {
        setUser(null);
        return;
      }
      void api.me().then((me) => {
        if (active) setUser(me);
      }).catch(() => {
        if (active) setUser(null);
      });
    });

    return () => {
      active = false;
      unsubscribeRefresh();
    };
  }, []);

  const [pushToast, setPushToast] = useState<ForegroundPushMessage | null>(null);
  useEffect(() => {
    if (!signedInUserId) return;
    void autoRegisterPushNotifications(api.registerPushToken, setPushToast);
  }, [signedInUserId]);
  useEffect(() => {
    if (!pushToast) return;
    const timer = window.setTimeout(() => setPushToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [pushToast]);

  const authValue = useMemo(
    () => ({ user, ready, setSession, signOut, reloadUser }),
    [user, ready, setSession, signOut, reloadUser]
  );

  const cartValue = useMemo(
    () => ({ lines, add, setQuantity, remove, clear, syncProduct }),
    [lines, add, setQuantity, remove, clear, syncProduct]
  );
  const isDeliveryPortal = location.pathname.startsWith('/delivery-partner');
  const isSellerPortal = location.pathname.startsWith('/seller');
  const isCityAdminPortal = location.pathname.startsWith('/city-admin');

  // Keep the rest of your original App() code here, unchanged.
  return (
    <AuthContext.Provider value={authValue}>
      <CartContext.Provider value={cartValue}>
        <BazaarProvider>
          <div className="app-shell">
            <ClosedShopNoticeModal />
            {pushToast && (
            <div role="status" aria-live="polite" onClick={() => setPushToast(null)} style={{ position: 'fixed', top: '1rem', right: '1rem', zIndex: 10000, maxWidth: '340px', padding: '0.85rem 1rem', borderRadius: '12px', background: '#0f172a', color: '#fff', boxShadow: '0 8px 24px rgba(0,0,0,0.25)', cursor: 'pointer' }}>
              <strong style={{ display: 'block' }}>{pushToast.title}</strong>
              <span style={{ fontSize: '0.88rem' }}>{pushToast.body}</span>
            </div>
          )}
          {!location.pathname.startsWith('/super-admin') && !location.pathname.startsWith('/city-admin') && !isDeliveryPortal && !isSellerPortal && (
            <QuickyHeader
              theme={theme}
              setTheme={setTheme}
              cartCount={lines.reduce((sum, l) => sum + l.quantity, 0)}
            />
          )}
          <main id="main-content">
            <Suspense fallback={<div className="page-container"><Loading label="Loading page…" /></div>}>
            <Routes>
              <Route path="/" element={<QuickyHomePage theme={theme} onAddToCart={add} />} />
              <Route path="/shop" element={<QuickyShopPage onAddToCart={add} />} />
              <Route path="/category/:slug" element={<QuickyShopPage onAddToCart={add} />} />
              <Route path="/search" element={<QuickyShopPage onAddToCart={add} />} />
              <Route path="/shops/:sellerId" element={<QuickyShopPage onAddToCart={add} />} />
              <Route path="/products/:slug" element={<QuickyProductDetailPage onAddToCart={add} />} />
              <Route path="/our-story" element={<QuickyAboutPage />} />
              <Route path="/about" element={<QuickyAboutPage />} />
              <Route path="/contact" element={<QuickyContactPage />} />
              <Route path="/faqs" element={<QuickyHelpPage />} />
              <Route path="/terms" element={<QuickyTermsPage />} />
              <Route path="/privacy" element={<QuickyPrivacyPage />} />
              <Route path="/returns-policy" element={<QuickyReturnsPolicyPage />} />
              <Route path="/seller-policies" element={<QuickySellerPoliciesPage />} />
              <Route path="/service-area" element={<ServiceAreaPage />} />
              <Route path="/help" element={<QuickyHelpPage />} />
              <Route path="/sign-in" element={<QuickySignInPage theme={theme} cartLines={lines} onAddToCart={add} />} />
              <Route path="/signin" element={<Navigate to="/sign-in" replace />} />
              <Route path="/cart" element={<QuickyCartPage lines={lines} onSetQuantity={setQuantity} onRemove={remove} onClear={clear} onSyncServerCart={syncLinesFromServerCart} />} />
              <Route path="/checkout" element={<QuickyCheckoutPage lines={lines} onClearCart={clear} />} />
              <Route path="/complete-profile" element={<QuickyProfilePage forceOnboarding />} />
              <Route path="/account" element={<QuickyProfilePage />} />
              <Route path="/account/profile" element={<QuickyProfilePage />} />
              <Route path="/orders" element={<QuickyOrdersPage />} />
              <Route path="/orders/:id" element={<QuickyOrderDetailPage />} />
              <Route path="/notifications" element={<QuickyNotificationsPage />} />
              <Route path="/delivery-partner/apply" element={<DeliveryPartnerCityAdminOnlyPage />} />
              <Route path="/delivery" element={<Navigate to="/delivery-partner" replace />} />
              <Route path="/delivery-partner" element={<DeliveryPartnerGate><DeliveryPartnerCockpitPage /></DeliveryPartnerGate>} />
              <Route path="/seller" element={<SellerGate><SellerPortal theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/apply" element={<SellerOnboardingWizard />} />
              <Route path="/seller/onboarding" element={<SellerOnboardingWizard />} />
              <Route path="/seller/orders" element={<SellerGate><SellerPortal initialView="orders" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/products" element={<SellerGate><SellerPortal initialView="products" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/products/new" element={<SellerGate><SellerPortal initialView="new_product" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/products/bulk" element={<SellerGate><SellerPortal initialView="bulk_upload" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/passbook" element={<SellerGate><SellerPortal initialView="passbook" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/profile" element={<SellerGate><SellerPortal initialView="profile" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/seller/policies" element={<SellerGate><SellerPortal initialView="policies" theme={theme} onThemeChange={setTheme} /></SellerGate>} />
              <Route path="/super-admin" element={<SuperAdminGate><SuperAdminOverviewPage /></SuperAdminGate>} />
              <Route path="/super-admin/cities" element={<SuperAdminGate><SuperAdminCitiesPage /></SuperAdminGate>} />
              <Route path="/super-admin/cities/:city" element={<SuperAdminGate><SuperAdminCityDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/city-administrators" element={<SuperAdminGate><SuperAdminCityAdministratorsPage /></SuperAdminGate>} />
              <Route path="/super-admin/city-administrators/:id" element={<SuperAdminGate><SuperAdminCityAdminDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/sellers" element={<SuperAdminGate><SuperAdminSellersPage /></SuperAdminGate>} />
              <Route path="/super-admin/sellers/:id" element={<SuperAdminGate><SuperAdminSellerDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/products" element={<SuperAdminGate><SuperAdminProductsPage /></SuperAdminGate>} />
              <Route path="/super-admin/products/:id" element={<SuperAdminGate><SuperAdminProductDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/orders" element={<SuperAdminGate><SuperAdminOrdersPage /></SuperAdminGate>} />
              <Route path="/super-admin/orders/:id" element={<SuperAdminGate><SuperAdminOrderDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/delivery-partners" element={<SuperAdminGate><SuperAdminDeliveryPartnersPage /></SuperAdminGate>} />
              <Route path="/super-admin/delivery-partners/:id" element={<SuperAdminGate><SuperAdminDeliveryPartnerDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/external-delivery-providers" element={<SuperAdminGate><SuperAdminExternalDeliveryProvidersPage /></SuperAdminGate>} />
              <Route path="/super-admin/customers" element={<SuperAdminGate><SuperAdminCustomersPage /></SuperAdminGate>} />
              <Route path="/super-admin/customers/:id" element={<SuperAdminGate><SuperAdminCustomerDetailPage /></SuperAdminGate>} />
              <Route path="/super-admin/support" element={<SuperAdminGate><SuperAdminSupportPage /></SuperAdminGate>} />
              <Route path="/super-admin/finance" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="customer_refunds" /></SuperAdminGate>} />
              <Route path="/super-admin/payments" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="order_payments" /></SuperAdminGate>} />
              <Route path="/super-admin/refunds" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="customer_refunds" /></SuperAdminGate>} />
              <Route path="/super-admin/settlements" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="sellers" /></SuperAdminGate>} />
              <Route path="/super-admin/cash-settlements" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="cash_deposits" /></SuperAdminGate>} />
              <Route path="/super-admin/payouts" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="partners" /></SuperAdminGate>} />
              <Route path="/super-admin/city-admin-payouts" element={<SuperAdminGate><SuperAdminAssistedPayoutDeskPage initialTab="city_admins" /></SuperAdminGate>} />
              <Route path="/super-admin/reports" element={<SuperAdminGate><SuperAdminReportsPage /></SuperAdminGate>} />
              <Route path="/super-admin/settings" element={<SuperAdminGate><SuperAdminSettingsPage /></SuperAdminGate>} />
              <Route path="/super-admin/roles" element={<SuperAdminGate><SuperAdminRolesPage /></SuperAdminGate>} />
              <Route path="/super-admin/security" element={<SuperAdminGate><SuperAdminSecurityPage /></SuperAdminGate>} />
              <Route path="/city-admin" element={<CityAdminGate><CityAdminDashboardPage /></CityAdminGate>} />
              <Route path="/city-admin/service-zones" element={<CityAdminGate><CityAdminServiceZonesPage /></CityAdminGate>} />
              <Route path="/city-admin/sellers" element={<CityAdminGate><CityAdminSellersPage /></CityAdminGate>} />
              <Route path="/city-admin/products" element={<CityAdminGate><CityAdminProductReviewPage /></CityAdminGate>} />
              <Route path="/city-admin/orders" element={<CityAdminGate><CityAdminOrdersPage /></CityAdminGate>} />
              <Route path="/city-admin/orders/:id" element={<CityAdminGate><CityAdminOrderDetailPage /></CityAdminGate>} />
              <Route path="/city-admin/remittance" element={<CityAdminGate><CityAdminCashRemittanceDesk /></CityAdminGate>} />
              <Route path="/city-admin/cash-settlement" element={<CityAdminGate><CityAdminCashSettlementPage /></CityAdminGate>} />
              <Route path="/city-admin/delivery-partners" element={<CityAdminGate><CityAdminDeliveryPartnersPage /></CityAdminGate>} />
              <Route path="/city-admin/reports" element={<CityAdminGate><CityAdminReportsPage /></CityAdminGate>} />
              <Route path="/city-admin/remuneration" element={<CityAdminGate><CityAdminRemunerationPage /></CityAdminGate>} />
              <Route path="/city-admin/notifications" element={<CityAdminGate><CityAdminNotificationsPage /></CityAdminGate>} />
              <Route path="/city-admin/profile" element={<CityAdminGate><CityAdminProfilePage /></CityAdminGate>} />
              <Route path="/admin" element={<AdminGate><AdminDashboardPage /></AdminGate>} />
              <Route path="/admin/products" element={<AdminGate><AdminProductsPage /></AdminGate>} />
              <Route path="/admin/inventory" element={<AdminGate adminOnly><AdminInventoryPage /></AdminGate>} />
              <Route path="/admin/orders" element={<AdminGate><AdminOrdersPage /></AdminGate>} />
              <Route path="/admin/orders/:id" element={<AdminGate><AdminOrderPage /></AdminGate>} />
              <Route path="/admin/delivery-partners" element={<AdminGate adminOnly><AdminDeliveryPartnersPage /></AdminGate>} />
              <Route path="/admin/delivery-partners/:id" element={<AdminGate adminOnly><AdminDeliveryPartnerPage /></AdminGate>} />
              <Route path="/admin/customers" element={<AdminGate adminOnly><AdminCustomersPage /></AdminGate>} />
              <Route path="/admin/customers/:id" element={<AdminGate adminOnly><AdminCustomerPage /></AdminGate>} />
              <Route path="/admin/settings" element={<AdminGate adminOnly><AdminSettingsPage /></AdminGate>} />
              <Route path="/admin/system" element={<AdminGate><SystemPage /></AdminGate>} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
            </Suspense>
          </main>
          {!location.pathname.startsWith('/super-admin')
            && !isCityAdminPortal
            && !isDeliveryPortal
            && !isSellerPortal
            && location.pathname !== '/complete-profile'
            && !(location.pathname === '/account/profile' && Boolean((location.state as { onboarding?: boolean } | null)?.onboarding))
            && <QuickyFooter theme={theme} />}
        </div>
      </BazaarProvider>
    </CartContext.Provider>
    </AuthContext.Provider>
  );
}

function PageIntro({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: string; children?: ReactNode }): ReactNode {
  return <div className="page-intro"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</div>;
}

function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' | 'success' }): ReactNode {
  return <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

function Loading({ label = 'Loading…' }: { label?: string }): ReactNode {
  return <div className="loading-state" role="status"><span className="spinner" />{label}</div>;
}

function EmptyState({ title, children }: { title: string; children?: ReactNode }): ReactNode {
  return <div className="empty-state"><span className="empty-mark" aria-hidden="true">✿</span><h3>{title}</h3>{children}</div>;
}

function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }): ReactNode {
  return <div className="pagination"><button type="button" className="button button-outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button type="button" className="button button-outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button></div>;
}

function ServiceAreaPage(): ReactNode {
  const service = useLoad(() => api.serviceArea());
  const data = service.data;

  return (
    <div className="page-container">
      <PageIntro eyebrow="Local fulfilment" title="Service area" description="Coverage and delivery options shown here come from Quicky store settings." />
      {service.loading ? <Loading label="Loading service-area settings…" /> : service.error ? (
        <><Notice tone="error">{service.error}</Notice><button className="button button-outline" onClick={() => void service.reload()}>Retry</button></>
      ) : data ? (
        <>
          {!data.configured && <Notice>Service-area settings are not configured yet. Ordering options will appear here when the store is ready.</Notice>}
          <div className="service-info-grid">
            <section className="panel">
              <h2>{data.city && data.state ? `${data.city}, ${data.state}` : 'Coverage'}</h2>
              <p>{data.deliveryEnabled ? 'Delivery is enabled for the localities listed below.' : 'Delivery is not currently enabled.'}</p>
              {data.pickupEnabled && <p>Pickup is enabled.{data.pickupInstructions ? ` ${data.pickupInstructions}` : ''}</p>}
              {(data.serviceableLocalities ?? []).length > 0 ? (
                <ul className="service-area-list">
                  {data.serviceableLocalities?.map((locality) => (
                    <li key={locality.name}>
                      <strong>{locality.name}</strong>
                      <span>PIN {locality.postalCodes.join(', ')}</span>
                      {locality.deliveryFeePaise !== undefined && <span>Delivery fee: {formatMoney(locality.deliveryFeePaise)}</span>}
                    </li>
                  ))}
                </ul>
              ) : <p>No delivery localities are currently published.</p>}
            </section>
            <section className="panel">
              <h2>Payment options</h2>
              {data.paymentMethods?.upi || data.paymentMethods?.cash ? (
                <ul className="service-area-list">
                  {data.paymentMethods.upi && <li><strong>UPI</strong>{data.paymentMethods.upi.instructions && <span>{data.paymentMethods.upi.instructions}</span>}</li>}
                  {data.paymentMethods.cash && <li><strong>Cash</strong>{data.paymentMethods.cash.instructions && <span>{data.paymentMethods.cash.instructions}</span>}</li>}
                </ul>
              ) : <p>No payment methods are currently available.</p>}
            </section>
          </div>
          <p className="service-area-footnote">Availability is confirmed again by the server during checkout.</p>
        </>
      ) : null}
    </div>
  );
}

function OrderCard({ order, to }: { order: Order; to: string }): ReactNode {
  return <Link className="order-card" to={to}><div><span className="eyebrow">{order.orderReference}</span><strong>{order.items.map((item) => item.productName).join(', ')}</strong>{order.deliveryPartner && <small>Delivery partner: {order.deliveryPartner.name}</small>}<small>{order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-IN') : ''}</small></div><div className="order-card-meta"><StatusBadge value={order.fulfilmentStatus} fulfilmentMethod={order.fulfilmentMethod} /><strong>{formatMoney(order.totalPaise)}</strong><span>View order →</span></div></Link>;
}

function orderStatusLabel(value: string, fulfilmentMethod?: Order['fulfilmentMethod']): string {
  const labels: Record<string, string> = {
    placed: 'Order Confirmed',
    order_confirmed: 'Order Confirmed',
    accepted: 'Accepted',
    preparing: 'Preparing',
    ready_for_pickup: 'Ready for Pickup',
    delivery_partner_assigned: 'Partner Assigned',
    out_for_pickup: 'Out for Pickup',
    picked_up: 'Picked Up',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    completed: fulfilmentMethod === 'delivery' ? 'Delivered' : 'Completed',
    cancelled: 'Order Cancelled',
    delivery_failed: 'Delivery Failed',
    return_requested: 'Return Requested',
    return_rejected: 'Return Rejected',
    return_accepted: 'Return Accepted',
    return_partner_assigned: 'Return Agent Assigned',
    return_picked_up: 'Return Picked Up',
    return_delivered_to_seller: 'Returned to Seller',
    ready_for_refund: 'Ready for Refund',
    refund_completed: 'Refund Completed',
  };
  return labels[value] ?? value.replaceAll('_', ' ');
}

function StatusBadge({ value, fulfilmentMethod }: { value: string; fulfilmentMethod?: Order['fulfilmentMethod'] }): ReactNode {
  return <span className={`status-badge status-${value}`}>{orderStatusLabel(value, fulfilmentMethod)}</span>;
}

const superAdminNavGroups = [
  {
    label: 'Main',
    items: [{ label: 'Overview', icon: 'overview', path: '/super-admin' }],
  },
  {
    label: 'Operations',
    items: [
      { label: 'Cities & Service Zones', icon: 'cities', path: '/super-admin/cities' },
      { label: 'City Administrators', icon: 'administrators', path: '/super-admin/city-administrators' },
      { label: 'Sellers & SHGs', icon: 'sellers', path: '/super-admin/sellers' },
      { label: 'Products & Inventory', icon: 'products', path: '/super-admin/products' },
      { label: 'Orders & Assignments', icon: 'orders', path: '/super-admin/orders' },
      { label: 'Delivery Partners', icon: 'delivery', path: '/super-admin/delivery-partners' },
      { label: 'External Delivery Providers', icon: 'providers', path: '/super-admin/external-delivery-providers' },
      { label: 'Customers', icon: 'customers', path: '/super-admin/customers' },
      { label: 'Support & Disputes', icon: 'support', path: '/super-admin/support' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { label: 'Finance & Payouts Hub', icon: 'payments', path: '/super-admin/finance' },
    ],
  },
  {
    label: 'Management',
    items: [
      { label: 'Reports & Analytics', icon: 'reports', path: '/super-admin/reports' },
      { label: 'Platform Settings', icon: 'settings', path: '/super-admin/settings' },
      { label: 'Roles & Permissions', icon: 'roles', path: '/super-admin/roles' },
      { label: 'Security & Audit Logs', icon: 'security', path: '/super-admin/security' },
    ],
  },
];

function SuperAdminGate({ children }: { children: ReactNode }): ReactNode {
  const { user, ready } = useAuth();
  const location = useLocation();

  if (!ready) return <div className="page-container"><Loading label="Checking your session…" /></div>;
  if (!user) {
    return (
      <div className="page-container narrow">
        <PageIntro eyebrow="Protected workspace" title="Super Admin sign-in required" description="Continue with the account provisioned for platform administration." />
        <Link to="/sign-in" state={{ from: location.pathname }} className="button">Sign in</Link>
      </div>
    );
  }
  if (user.role !== 'super_admin') {
    return (
      <div className="page-container narrow">
        <Notice tone="error">This workspace requires an explicitly provisioned Super Admin account.</Notice>
        <Link to="/" className="button button-outline">Return to the store</Link>
      </div>
    );
  }
  return <SuperAdminLayout>{children}</SuperAdminLayout>;
}

function SuperAdminLayout({ children }: { children: ReactNode }): ReactNode {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme || localStorage.getItem('quicky-theme') || 'light');
  useEffect(() => {
    const syncTheme = () => {
      setTheme(document.documentElement.dataset.theme || localStorage.getItem('quicky-theme') || 'light');
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  const handleSetTheme = useCallback((next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('quicky-theme', next);
      localStorage.setItem('esakhi-theme', next);
    } catch {
      // ignore storage errors
    }
  }, []);
  const pageTitle = {
    '/super-admin': 'Overview',
    '/super-admin/cities': 'Cities & Service Zones',
    '/super-admin/city-administrators': 'City Administrators',
    '/super-admin/sellers': 'Sellers & SHGs',
    '/super-admin/products': 'Products & Inventory',
    '/super-admin/orders': 'Orders & Assignments',
    '/super-admin/delivery-partners': 'Delivery Partners',
    '/super-admin/external-delivery-providers': 'External Delivery Providers',
    '/super-admin/customers': 'Customers',
    '/super-admin/support': 'Support & Disputes',
    '/super-admin/finance': 'Finance & Payouts Hub',
    '/super-admin/payments': 'Finance & Payouts Hub',
    '/super-admin/cash-settlements': 'Finance & Payouts Hub',
    '/super-admin/refunds': 'Finance & Payouts Hub',
    '/super-admin/settlements': 'Finance & Payouts Hub',
    '/super-admin/payouts': 'Finance & Payouts Hub',
    '/super-admin/city-admin-payouts': 'Finance & Payouts Hub',
    '/super-admin/reports': 'Reports & Analytics',
    '/super-admin/settings': 'Platform Settings',
    '/super-admin/roles': 'Roles & Permissions',
    '/super-admin/security': 'Security & Audit Logs',
  }[pathname] ?? (
    pathname.startsWith('/super-admin/cities/') ? 'City details'
      : pathname.startsWith('/super-admin/city-administrators/') ? 'City Admin details'
        : pathname.startsWith('/super-admin/sellers/') ? 'Seller details'
          : pathname.startsWith('/super-admin/products/') ? 'Product details'
          : pathname.startsWith('/super-admin/orders/') ? 'Order details'
            : pathname.startsWith('/super-admin/delivery-partners/') ? 'Delivery partner details'
              : pathname.startsWith('/super-admin/customers/') ? 'Customer details'
                : 'Overview'
  );

  async function handleSignOut(): Promise<void> {
    setSignOutError('');
    try {
      await signOut();
      navigate('/');
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Unable to sign out. Please try again.');
    }
  }

  return (
    <div className={`super-admin-shell${collapsed ? ' is-collapsed' : ''}`}>
      {mobileOpen && <button className="super-admin-backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`super-admin-sidebar${mobileOpen ? ' is-open' : ''}`}>
        <Link to="/super-admin" className="super-admin-brand">
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1 }}>
            <QuickyLogo theme="dark" height={24} />
            {!collapsed && <span className="super-admin-brand-sub">SUPER ADMIN</span>}
          </div>
        </Link>
        <nav className="super-admin-nav" aria-label="Super Admin navigation">
          {superAdminNavGroups.map((group) => (
            <div className="super-admin-nav-group" key={group.label}>
              <span className="super-admin-nav-label">{group.label}</span>
              {group.items.map((item) => item.path ? (
                <NavLink
                  to={item.path}
                  end={item.path === '/super-admin'}
                  key={item.label}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                >
                  <SuperAdminIcon name={item.icon} />
                  <span>{item.label}</span>
                </NavLink>
              ) : (
                <span className="super-admin-nav-disabled" key={item.label} title={collapsed ? `${item.label} — unavailable` : undefined} aria-disabled="true">
                  <SuperAdminIcon name={item.icon} />
                  <span>{item.label}</span>
                  <small>Planned</small>
                </span>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-user">
          <span className="avatar">{(user?.name || 'S').slice(0, 1).toUpperCase()}</span>
          <span><strong>{user?.name || user?.phone}</strong><small>Super Admin</small></span>
          <button className="super-admin-signout" onClick={() => void handleSignOut()} title="Sign out" aria-label="Sign out">↗</button>
        </div>
      </aside>
      <section className="super-admin-content">
        <div className="super-admin-topbar">
          <div className="super-admin-breadcrumb">
            <button
              className="super-admin-menu-toggle"
              onClick={() => {
                if (window.matchMedia('(max-width: 850px)').matches) setMobileOpen((open) => !open);
                else setCollapsed((value) => !value);
              }}
              aria-label={mobileOpen ? 'Close navigation' : collapsed ? 'Expand navigation' : 'Collapse navigation'}
              title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            >☰</button>
            <span>Platform</span><b>/</b><strong>{pageTitle}</strong>
          </div>
          <div className="super-admin-topbar-actions">
            <QuickyThemeToggle theme={theme} onChange={handleSetTheme} />
            <span className="super-admin-date">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
            <span className="super-admin-profile"><span className="avatar">{(user?.name || 'S').slice(0, 1).toUpperCase()}</span><span>{user?.name || 'Super Admin'}<small>Super Admin</small></span></span>
            <button className="super-admin-mobile-signout" onClick={() => void handleSignOut()}>Sign out</button>
          </div>
        </div>
        {signOutError && <div className="super-admin-signout-error" role="alert">{signOutError}</div>}
        {children}
      </section>
    </div>
  );
}

function SuperAdminModulePage({
  eyebrow,
  title,
  description,
  metrics,
  note,
}: {
  eyebrow: string;
  title: string;
  description: string;
  metrics: Array<{ label: string; value: string | number; detail?: string; icon?: string }>;
  note?: string;
}): ReactNode {
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div>
          <p className="super-admin-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </div>
      <div className="super-admin-metrics">
        {metrics.map((metric) => (
          <SuperAdminMetric
            key={metric.label}
            label={metric.label}
            value="—"
            icon={metric.icon ?? 'overview'}
            detail="No live record is tracked by the current backend."
          />
        ))}
      </div>
      <section className="super-admin-panel super-admin-unavailable-panel">
        <div className="super-admin-panel-heading"><div><h2>Live data unavailable</h2><p>This section has no corresponding records or workflow endpoint in the current Quicky backend.</p></div></div>
        <p>{note || 'No information is shown here until the relevant backend workflow is implemented.'}</p>
      </section>
    </div>
  );
}

const indianStatesAndTerritories = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh',
  'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal',
];

function SuperAdminCitiesPage(): ReactNode {
  const settingsResult = useLoad(() => api.settings(), []);
  const citiesResult = useLoad(() => api.superAdminCities(), []);
  const placesResult = useLoad(() => import('./data/indiaPopulatedPlaces.json').then((module) => module.default), []);
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [directorySearch, setDirectorySearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (settingsResult.data) {
      setCity(settingsResult.data.city);
      setState(settingsResult.data.state);
    }
  }, [settingsResult.data]);

  const cityOptions = Array.from(new Set([
    ...(placesResult.data ?? []).filter((place) => place.state === state).map((place) => place.city),
    ...(state === settingsResult.data?.state && settingsResult.data?.city && !(placesResult.data ?? []).some((place) => place.city.toLocaleLowerCase() === settingsResult.data?.city.toLocaleLowerCase())
      ? [settingsResult.data.city]
      : []),
  ])).sort((left, right) => left.localeCompare(right));
  const selectedCityIsListedForState = (placesResult.data ?? []).some((place) =>
    place.state === state && place.city.toLocaleLowerCase() === city.toLocaleLowerCase(),
  );
  const selectedCityIsLegacyCurrentCity = Boolean(
    placesResult.data && settingsResult.data &&
    state === settingsResult.data.state && city === settingsResult.data.city &&
    !placesResult.data.some((place) => place.city.toLocaleLowerCase() === city.toLocaleLowerCase()),
  );
  const canSaveCity = selectedCityIsListedForState || selectedCityIsLegacyCurrentCity;

  const saveCity = async (event: FormEvent) => {
    event.preventDefault();
    if (!settingsResult.data || !canSaveCity) return;
    setSaving(true); setError(''); setMessage('');
    try {
      await api.saveSettings({ ...settingsResult.data, city: city.trim(), state: state.trim() });
      setMessage('Platform city and state updated successfully.');
      await settingsResult.reload(false);
      await citiesResult.reload(false);
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSaving(false);
    }
  };

  const activeCityName = settingsResult.data?.city || city || 'Damoh';
  const activeStateName = settingsResult.data?.state || state || 'Madhya Pradesh';
  const activeCityRecord = (citiesResult.data ?? []).find(
    (r) => r.city.toLocaleLowerCase() === activeCityName.toLocaleLowerCase(),
  );
  const filteredCities = (citiesResult.data ?? []).filter((record) => {
    const q = directorySearch.trim().toLocaleLowerCase();
    if (!q) return true;
    return (
      record.city.toLocaleLowerCase().includes(q) ||
      (record.state || '').toLocaleLowerCase().includes(q) ||
      (record.cityAdminName || '').toLocaleLowerCase().includes(q)
    );
  });

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div>
          <p className="super-admin-eyebrow">Operations</p>
          <h1>Cities &amp; Service Zones</h1>
          <p>Configure the active platform city, inspect city coverage, and manage delivery sectors &amp; PIN codes.</p>
        </div>
        <Link
          to={`/super-admin/cities/${encodeURIComponent(activeCityName)}`}
          className="sa-btn-mark-paid"
          style={{ textDecoration: 'none' }}
        >
          Manage {activeCityName} Zones →
        </Link>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Configured city" value={activeCityName} icon="cities" detail={activeStateName} />
        <SuperAdminMetric label="Cities in records" value={citiesResult.data?.length ?? '—'} icon="overview" detail="Observed in settings, users, and orders" />
        <SuperAdminMetric label="Total city orders" value={citiesResult.data?.reduce((total, record) => total + record.orderCount, 0) ?? '—'} icon="orders" detail="Across all listed cities" />
        <SuperAdminMetric label="Active service zones" value={settingsResult.data?.serviceableLocalities?.length ?? 0} icon="reports" detail={`Configured for ${activeCityName}`} />
      </div>

      <div className="sa-cities-top-grid">
        <section className="super-admin-panel" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="super-admin-panel-heading">
            <div>
              <h2>Primary City Configuration</h2>
              <p>Select the State / Union Territory first, then choose the active business city for Quicky.</p>
            </div>
          </div>
          <form
            className="stack-form"
            onSubmit={(event) => void saveCity(event)}
            style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, justifyContent: 'space-between' }}
          >
            <div className="sa-city-form-grid">
              <label className="field" style={{ margin: 0 }}>
                <span>State / Union Territory</span>
                <select
                  aria-label="State or Union Territory"
                  required
                  value={state}
                  onChange={(event) => { setState(event.target.value); setCity(''); }}
                >
                  {!indianStatesAndTerritories.includes(state) && state && <option value={state}>{state}</option>}
                  {indianStatesAndTerritories.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>City</span>
                <select aria-label="City" required value={city} onChange={(event) => setCity(event.target.value)}>
                  <option value="">{placesResult.loading ? 'Loading cities…' : placesResult.error ? 'City list unavailable' : 'Select a city'}</option>
                  {cityOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
            </div>
            {placesResult.error && (
              <div className="super-admin-error" role="alert">
                {placesResult.error}
                <button type="button" onClick={() => void placesResult.reload()}>Retry</button>
              </div>
            )}
            <div className="sa-city-form-footer">
              <p className="super-admin-data-note" style={{ margin: 0, flex: '1 1 240px' }}>
                Place names: <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames cities15000</a>, CC BY 4.0. This list does not define service coverage.
              </p>
              <button
                className="sa-btn-mark-paid"
                type="submit"
                disabled={saving || !settingsResult.data || !city.trim() || !state || !canSaveCity}
                style={{ padding: '10px 22px', fontSize: '0.84rem' }}
              >
                {saving ? 'Saving…' : '✓ Save City Details'}
              </button>
            </div>
          </form>
        </section>

        <aside className="sa-city-hub-card">
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: '0.68rem', fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#8EE3B6' }}>
                ACTIVE PLATFORM HUB
              </span>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, padding: '2px 9px', borderRadius: 999, background: 'rgba(34, 197, 94, 0.2)', color: '#86EFAC', border: '1px solid rgba(134, 239, 172, 0.35)' }}>
                ● Live
              </span>
            </div>
            <h2 style={{ margin: '8px 0 2px', fontSize: '1.35rem', fontWeight: 800, color: '#FFFFFF' }}>
              {activeCityName}
            </h2>
            <p style={{ margin: 0, fontSize: '0.78rem', color: '#D8CEF2' }}>
              {activeStateName} · Admin: <strong style={{ color: '#FFFFFF' }}>{activeCityRecord?.cityAdminName || 'Unassigned'}</strong>
            </p>
          </div>

          <div className="sa-city-hub-stats">
            <div className="sa-city-hub-stat">
              <span>Service Zones</span>
              <strong>{activeCityRecord?.serviceZoneCount ?? settingsResult.data?.serviceableLocalities?.length ?? 0}</strong>
            </div>
            <div className="sa-city-hub-stat">
              <span>Sellers &amp; SHGs</span>
              <strong>{activeCityRecord?.sellerCount ?? 0}</strong>
            </div>
            <div className="sa-city-hub-stat">
              <span>Delivery Partners</span>
              <strong>{activeCityRecord?.deliveryPartnerCount ?? 0}</strong>
            </div>
            <div className="sa-city-hub-stat">
              <span>Orders</span>
              <strong>{activeCityRecord?.orderCount ?? 0}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link
              to={`/super-admin/cities/${encodeURIComponent(activeCityName)}`}
              className="sa-btn-mark-paid"
              style={{ textDecoration: 'none', flex: '1 1 auto', justifyContent: 'center' }}
            >
              + Add / Manage Zones
            </Link>
            <Link
              to="/super-admin/city-administrators"
              style={{
                textDecoration: 'none',
                padding: '9px 14px',
                borderRadius: 9,
                fontSize: '0.78rem',
                fontWeight: 700,
                color: '#FFFFFF',
                background: 'rgba(255, 255, 255, 0.1)',
                border: '1px solid rgba(255, 255, 255, 0.22)',
              }}
            >
              City Admins
            </Link>
          </div>
        </aside>
      </div>

      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2>City Directory ({filteredCities.length})</h2>
            <p>City records derived from configured settings, City Admin assignments, sellers, and customer delivery addresses.</p>
          </div>
          <label className="search-field" style={{ minWidth: 220, maxWidth: 300 }}>
            <span className="sr-only">Filter cities</span>
            <input
              type="search"
              placeholder="Search city, state, or admin…"
              value={directorySearch}
              onChange={(e) => setDirectorySearch(e.target.value)}
            />
            <span>⌕</span>
          </label>
        </div>
        {citiesResult.error && <div className="super-admin-error" role="alert">{citiesResult.error}<button onClick={() => void citiesResult.reload()}>Retry</button></div>}
        {citiesResult.loading ? <Loading label="Loading cities…" /> : filteredCities.length ? (
          <div className="super-admin-table-wrap"><table className="super-admin-table">
            <thead><tr><th>City</th><th>State</th><th>City Admin</th><th>Sellers</th><th>Partners</th><th>Zones</th><th>Orders</th><th>Status</th><th style={{ textAlign: 'right' }}>Service Zones Action</th></tr></thead>
            <tbody>{filteredCities.map((record) => {
              const displayCity = record.city.charAt(0).toUpperCase() + record.city.slice(1);
              return (
                <tr key={record.city}>
                  <td>
                    <Link to={`/super-admin/cities/${encodeURIComponent(record.city)}`} style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: '0.84rem' }}>{displayCity}</strong>
                      {record.configured && (
                        <span style={{ fontSize: '0.64rem', fontWeight: 800, padding: '1px 6px', borderRadius: 999, background: 'var(--sa-plum-soft)', color: 'var(--sa-plum)', border: '1px solid var(--sa-border-strong)' }}>
                          Primary
                        </span>
                      )}
                    </Link>
                  </td>
                  <td>{record.state || '—'}</td>
                  <td>
                    <span style={{ display: 'block', fontWeight: 600, color: 'var(--sa-text)' }}>{record.cityAdminName || 'Unassigned'}</span>
                    <small>{record.cityAdminCount} account(s)</small>
                  </td>
                  <td><strong>{record.sellerCount}</strong></td>
                  <td><strong>{record.deliveryPartnerCount}</strong></td>
                  <td><strong>{record.serviceZoneCount}</strong></td>
                  <td><strong>{record.orderCount}</strong></td>
                  <td>
                    <span className={`sa-city-badge ${record.configured ? 'is-active' : 'is-observed'}`}>
                      {record.configured ? '● Active' : 'Observed'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <Link
                      to={`/super-admin/cities/${encodeURIComponent(record.city)}`}
                      className="sa-zone-action-btn"
                    >
                      Manage &amp; Add Zones ({record.serviceZoneCount}) →
                    </Link>
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        ) : <div className="super-admin-empty">{directorySearch.trim() ? `No cities match “${directorySearch.trim()}”.` : 'No city records exist yet. Configure a platform city or add city-scoped users and orders to populate this directory.'}</div>}
      </section>
    </div>
  );
}

function SuperAdminCityDetailPage(): ReactNode {
  const { city = '' } = useParams();
  const result = useLoad(() => api.superAdminCity(city), [city]);
  const record = result.data;

  // Service Zone Modal State
  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZoneIndex, setEditingZoneIndex] = useState<number | null>(null);
  const [zoneName, setZoneName] = useState('');
  const [coveredLocalitiesInput, setCoveredLocalitiesInput] = useState('');
  const [postalCodesInput, setPostalCodesInput] = useState('470661');
  const [deliveryFeeRupees, setDeliveryFeeRupees] = useState('29');
  const [savingZone, setSavingZone] = useState(false);
  const [zoneActionError, setZoneActionError] = useState('');

  const openAddZone = () => {
    setEditingZoneIndex(null);
    setZoneName('');
    setCoveredLocalitiesInput('');
    setPostalCodesInput('470661');
    setDeliveryFeeRupees('29');
    setZoneActionError('');
    setZoneModalOpen(true);
  };

  const openEditZone = (zone: Locality, index: number) => {
    setEditingZoneIndex(index);
    setZoneName(zone.name);
    setCoveredLocalitiesInput((zone.coveredLocalities || []).join(', '));
    setPostalCodesInput((zone.postalCodes || []).join(', '));
    setDeliveryFeeRupees(zone.deliveryFeePaise !== undefined ? (zone.deliveryFeePaise / 100).toFixed(0) : '29');
    setZoneActionError('');
    setZoneModalOpen(true);
  };

  const handleSaveZone = async (e: FormEvent) => {
    e.preventDefault();
    if (!zoneName.trim()) {
      setZoneActionError('Zone / Sector name is required.');
      return;
    }
    setSavingZone(true);
    setZoneActionError('');

    const localities = coveredLocalitiesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const postalCodes = postalCodesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const feePaise = Math.round(parseFloat(deliveryFeeRupees || '0') * 100);

    try {
      if (editingZoneIndex !== null) {
        await api.superAdminUpdateCityZone(city, editingZoneIndex, {
          name: zoneName.trim(),
          coveredLocalities: localities.length ? localities : [zoneName.trim()],
          postalCodes: postalCodes.length ? postalCodes : ['470661'],
          deliveryFeePaise: isNaN(feePaise) ? 2900 : feePaise,
        });
      } else {
        await api.superAdminAddCityZone(city, {
          name: zoneName.trim(),
          coveredLocalities: localities.length ? localities : [zoneName.trim()],
          postalCodes: postalCodes.length ? postalCodes : ['470661'],
          deliveryFeePaise: isNaN(feePaise) ? 2900 : feePaise,
        });
      }
      setZoneModalOpen(false);
      void result.reload(false);
    } catch (err) {
      setZoneActionError(err instanceof Error ? err.message : 'Failed to save service zone.');
    } finally {
      setSavingZone(false);
    }
  };

  const handleDeleteZone = async (index: number, name: string) => {
    if (!window.confirm(`Are you sure you want to delete service zone "${name}"?`)) return;
    try {
      await api.superAdminDeleteCityZone(city, index);
      void result.reload(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete service zone.');
    }
  };

  if (result.loading) return <div className="super-admin-page"><Loading label="Loading city details…" /></div>;
  if (!record) return <div className="super-admin-page"><Notice tone="error">{result.error || 'City not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/cities">← Back to cities</Link></div>;
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div><p className="super-admin-eyebrow"><Link to="/super-admin/cities">Cities & Service Zones</Link> / City profile</p><h1>{record.city}</h1><p>{record.state || 'State not configured'} · {record.configured ? 'Configured platform city' : 'Observed from live records'}</p></div>
      </div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="City Admins" value={record.metrics.cityAdmins} icon="administrators" />
        <SuperAdminMetric label="Sellers & SHGs" value={record.metrics.sellers} icon="sellers" />
        <SuperAdminMetric label="Delivery partners" value={record.metrics.deliveryPartners} icon="delivery" detail="Associated through city orders" />
        <SuperAdminMetric label="Orders" value={record.metrics.orders} icon="orders" />
      </div>
      <section className="super-admin-panel">
        <div className="super-admin-panel-heading">
          <div>
            <h2>Service zones</h2>
            <p>Configured delivery sectors, covered localities, and flat delivery fees for {record.city}.</p>
          </div>
          <button
            type="button"
            className="sa-btn-mark-paid"
            onClick={openAddZone}
          >
            <span>+</span> Add Service Zone
          </button>
        </div>
        {record.serviceableLocalities.length ? (
          <div className="super-admin-table-wrap">
            <table className="super-admin-table">
              <thead>
                <tr>
                  <th>Zone / Sector</th>
                  <th>Covered Localities</th>
                  <th>Postal codes</th>
                  <th>Delivery fee</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {record.serviceableLocalities.map((zone, idx) => (
                  <tr key={`${zone.name}-${idx}`}>
                    <td><strong>{zone.name}</strong></td>
                    <td>
                      {zone.coveredLocalities && zone.coveredLocalities.length > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                          {zone.coveredLocalities.map((loc) => (
                            <span key={loc} className="sa-locality-chip">
                              {loc}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--sa-muted, #64748b)' }}>{zone.name}</span>
                      )}
                    </td>
                    <td>{zone.postalCodes.join(', ') || '470661'}</td>
                    <td>{zone.deliveryFeePaise === undefined ? '₹29.00' : formatMoney(zone.deliveryFeePaise)}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => openEditZone(zone, idx)}
                          style={{ color: 'var(--sa-blue-text, #0284c7)', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => void handleDeleteZone(idx, zone.name)}
                          style={{ color: 'var(--sa-red-text, #dc2626)', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="super-admin-empty">No serviceable localities are configured for this city. Click "+ Add Service Zone" to create one.</div>
        )}
      </section>

      {/* ADD / EDIT SERVICE ZONE MODAL */}
      {zoneModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(10, 7, 20, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 9999,
            display: 'grid',
            placeItems: 'center',
            padding: '20px',
          }}
          onClick={() => setZoneModalOpen(false)}
        >
          <div
            style={{
              background: 'var(--sa-surface, #ffffff)',
              color: 'var(--sa-text, #0f172a)',
              border: '1px solid var(--sa-border-strong, #cbd5e1)',
              borderRadius: '16px',
              maxWidth: '560px',
              width: '100%',
              boxShadow: '0 24px 48px rgba(0, 0, 0, 0.35)',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--sa-border, #e2e8f0)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--sa-text, #0f172a)' }}>
                {editingZoneIndex !== null ? `Edit Service Zone: ${zoneName}` : `Add New Service Zone for ${record.city}`}
              </h3>
              <button
                type="button"
                onClick={() => setZoneModalOpen(false)}
                className="sa-btn-outline"
                style={{ padding: '4px 9px', fontSize: '13px' }}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveZone} style={{ padding: '22px' }}>
              {zoneActionError && (
                <div style={{ background: 'var(--sa-red-soft, #fef2f2)', border: '1px solid var(--sa-red-border, #fecaca)', color: 'var(--sa-red-text, #b91c1c)', padding: '10px 14px', borderRadius: '8px', fontSize: '13px', marginBottom: '16px' }}>
                  {zoneActionError}
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #334155)', textTransform: 'uppercase', marginBottom: '6px' }}>
                    Zone / Sector Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={zoneName}
                    onChange={(e) => setZoneName(e.target.value)}
                    placeholder="e.g. Damoh Civil Lines & Station Area"
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '14px' }}
                  />
                  <small style={{ color: 'var(--sa-muted, #64748b)', fontSize: '12px', marginTop: '4px', display: 'block' }}>
                    Descriptive name of the operational zone or delivery sector.
                  </small>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #334155)', textTransform: 'uppercase', marginBottom: '6px' }}>
                    Covered Localities (Comma Separated) *
                  </label>
                  <textarea
                    rows={3}
                    value={coveredLocalitiesInput}
                    onChange={(e) => setCoveredLocalitiesInput(e.target.value)}
                    placeholder="e.g. Civil Lines, Station Road, Collectorate, Mission Compound, Police Lines"
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '14px' }}
                  />
                  <small style={{ color: 'var(--sa-muted, #64748b)', fontSize: '12px', marginTop: '4px', display: 'block' }}>
                    Comma-separated list of colonies, mohallas, and landmarks inside this delivery sector.
                  </small>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #334155)', textTransform: 'uppercase', marginBottom: '6px' }}>
                      Postal / PIN Codes
                    </label>
                    <input
                      type="text"
                      value={postalCodesInput}
                      onChange={(e) => setPostalCodesInput(e.target.value)}
                      placeholder="e.g. 470661"
                      style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '14px' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #334155)', textTransform: 'uppercase', marginBottom: '6px' }}>
                      Express Delivery Fee (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={deliveryFeeRupees}
                      onChange={(e) => setDeliveryFeeRupees(e.target.value)}
                      placeholder="e.g. 29"
                      style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '14px' }}
                    />
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '22px', paddingTop: '16px', borderTop: '1px solid var(--sa-border, #e2e8f0)' }}>
                <button
                  type="button"
                  onClick={() => setZoneModalOpen(false)}
                  disabled={savingZone}
                  className="sa-btn-outline"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingZone}
                  className="sa-btn-mark-paid"
                >
                  {savingZone ? 'Saving…' : editingZoneIndex !== null ? '✓ Update Zone' : '+ Create Zone'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="super-admin-detail-grid">
        <SuperAdminRecordTable title="City administrators" description="Administrators assigned to this city." empty="No City Admin is assigned." headers={['Name', 'Phone', 'Status']} rows={record.cityAdmins.map((admin) => [
          <Link key="name" to={`/super-admin/city-administrators/${getId(admin)}`}>{admin.name || 'City Admin'}</Link>,
          admin.phoneE164 || '—',
          <StatusBadge key="status" value={admin.status || 'active'} />,
        ])} />
        <SuperAdminRecordTable title="Sellers & SHGs" description="Seller accounts assigned to this city." empty="No seller accounts are assigned." headers={['Name', 'Phone', 'Status']} rows={record.sellers.map((seller) => [
          <Link key="name" to={`/super-admin/sellers/${getId(seller)}`}>{seller.name || 'Seller'}</Link>,
          seller.phoneE164 || '—',
          <StatusBadge key="status" value={seller.status || 'active'} />,
        ])} />
        <SuperAdminRecordTable title="Delivery partners" description="Partners associated through current or historical deliveries in this city." empty="No delivery partner is associated with a city order." headers={['Name', 'Phone', 'Status']} rows={record.deliveryPartners.map((partner) => [
          <Link key="name" to={`/super-admin/delivery-partners/${getId(partner)}`}>{partner.name || 'Delivery Partner'}</Link>,
          partner.phoneE164 || '—',
          <StatusBadge key="status" value={partner.status || 'active'} />,
        ])} />
      </div>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading"><div><h2>Recent city orders</h2><p>Latest orders delivered or placed in {record.city}.</p></div></div>
        {record.recentOrders.length ? <SuperAdminOrderTable orders={record.recentOrders} /> : <div className="super-admin-empty">No orders are recorded for this city.</div>}
      </section>
    </div>
  );
}

function SuperAdminCityAdministratorsPage(): ReactNode {
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({
    phone: '',
    name: '',
    email: '',
    city: '',
    residentialAddress: '',
    aadhaarNumber: '',
    compensationRate: '5% commission on completed city orders',
    payerText: 'Super Admin / Quicky Platform',
    accountHolderName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    bankName: '',
    upiId: '',
  });
  const [saving, setSaving] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const result = useLoad(() => api.superAdminCityAdmins(page, 20), [page]);
  const settingsResult = useLoad(() => api.settings(), []);
  const citiesResult = useLoad(() => api.superAdminCities(), []);

  useEffect(() => {
    if (settingsResult.data?.city) setForm((current) => current.city ? current : { ...current, city: settingsResult.data?.city ?? '' });
  }, [settingsResult.data]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(''); setMessage('');

    if (!form.phone.trim()) {
      setError('Please enter a valid phone number.');
      setSaving(false); return;
    }
    if (!form.name.trim()) {
      setError('City administrator full name is required.');
      setSaving(false); return;
    }
    if (!form.city.trim()) {
      setError('Assigned operational city is required.');
      setSaving(false); return;
    }
    if (!form.residentialAddress.trim()) {
      setError('Residential / Living address of the City Admin is required.');
      setSaving(false); return;
    }
    if (!form.accountHolderName.trim()) {
      setError('Bank Account Holder Name is mandatory.');
      setSaving(false); return;
    }
    const cleanAcc = form.accountNumber.trim();
    if (!/^\d{9,18}$/.test(cleanAcc)) {
      setError('Bank Account Number must be between 9 and 18 digits.');
      setSaving(false); return;
    }
    if (cleanAcc !== form.confirmAccountNumber.trim()) {
      setError('Bank Account Numbers do not match. Please verify double-entry.');
      setSaving(false); return;
    }
    const cleanIfsc = form.ifscCode.trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      setError('Enter a valid 11-character Indian IFSC code (e.g. SBIN0000358).');
      setSaving(false); return;
    }
    if (!form.bankName.trim()) {
      setError('Bank Name (e.g. State Bank of India, HDFC Bank) is mandatory.');
      setSaving(false); return;
    }

    try {
      await api.createCityAdmin({
        phone: form.phone,
        name: form.name.trim(),
        email: form.email.trim() || undefined,
        city: form.city.trim(),
        residentialAddress: form.residentialAddress.trim() || undefined,
        aadhaarNumber: form.aadhaarNumber.trim() || undefined,
        compensationRate: form.compensationRate.trim() || undefined,
        payerText: form.payerText.trim() || undefined,
        bankAccount: {
          accountHolderName: form.accountHolderName.trim(),
          accountNumber: cleanAcc,
          ifscCode: cleanIfsc,
          bankName: form.bankName.trim(),
          upiId: form.upiId.trim() || undefined,
        },
      });
      setForm({
        phone: '',
        name: '',
        email: '',
        city: form.city,
        residentialAddress: '',
        aadhaarNumber: '',
        compensationRate: '5% commission on completed city orders',
        payerText: 'Super Admin / Quicky Platform',
        accountHolderName: '',
        accountNumber: '',
        confirmAccountNumber: '',
        ifscCode: '',
        bankName: '',
        upiId: '',
      });
      setMessage('City administrator appointed successfully with verified identity and banking coordinates.');
      await result.reload(false);
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (admin: User) => {
    const id = admin._id ?? admin.id;
    if (!id) return;
    const nextStatus = admin.status === 'disabled' ? 'active' : 'disabled';
    setError(''); setMessage('');
    try {
      await api.updateCityAdmin(id, { city: admin.assignedCity, status: nextStatus, name: admin.name, email: admin.email });
      setMessage(`City admin ${nextStatus === 'active' ? 'activated' : 'disabled'} successfully.`);
      await result.reload(false);
    } catch (cause) {
      setError(displayError(cause));
    }
  };

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div>
          <p className="super-admin-eyebrow">Operations</p>
          <h1>City Administrators</h1>
          <p>Manage city-scoped administrators, account status, and locked disbursement bank accounts.</p>
        </div>
        <button
          type="button"
          className={showAddForm ? 'sa-btn-outline' : 'sa-btn-mark-paid'}
          onClick={() => setShowAddForm((open) => !open)}
        >
          {showAddForm ? '✕ Close Form' : '+ Appoint City Admin'}
        </button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}

      {/* Full-Width City Admin Directory (no cramped horizontal scrollbar) */}
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading">
          <div>
            <h2>City Admin Directory ({result.data?.pagination.total ?? result.data?.data.length ?? 0})</h2>
            <p>All City Admin accounts, assigned cities, and verified payout bank accounts.</p>
          </div>
        </div>
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading city administrators…" /> : result.data?.data.length ? (
          <div className="super-admin-table-wrap">
            <table className="super-admin-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>City</th>
                  <th>Disbursement Bank</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {result.data.data.map((admin) => (
                  <tr key={getId(admin)}>
                    <td>
                      <Link to={`/super-admin/city-administrators/${getId(admin)}`}>
                        <strong>{admin.name || 'City Admin'}</strong>
                      </Link>
                    </td>
                    <td>{admin.phoneE164 || admin.phone || '—'}</td>
                    <td>
                      {admin.assignedCity ? (
                        <Link to={`/super-admin/cities/${encodeURIComponent(admin.assignedCity)}`}>{admin.assignedCity}</Link>
                      ) : '—'}
                    </td>
                    <td>
                      {admin.bankAccount?.accountNumber ? (
                        <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--sa-green-text, #047857)' }}>
                          ✓ {admin.bankAccount.bankName || 'Bank'} (••••{admin.bankAccount.accountNumber.slice(-4)})
                        </span>
                      ) : (
                        <span style={{ fontSize: '12px', color: 'var(--sa-amber-text, #b45309)', fontWeight: 700 }}>
                          ⚠️ Pending Setup
                        </span>
                      )}
                    </td>
                    <td><StatusBadge value={admin.status ?? 'active'} /></td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                        <Link to={`/super-admin/city-administrators/${getId(admin)}`} className="sa-zone-action-btn" style={{ padding: '4px 10px', fontSize: '12px' }}>
                          View Profile
                        </Link>
                        <button
                          type="button"
                          className="sa-btn-outline"
                          style={{ padding: '5px 11px', fontSize: '12px' }}
                          onClick={() => void toggleStatus(admin)}
                        >
                          {admin.status === 'disabled' ? 'Activate' : 'Disable'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="super-admin-empty">No city administrators have been created yet. Click “+ Appoint City Admin” to add one.</div>
        )}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>

      {/* Clean Full-Width Add City Admin Form (Toggleable, Dual Light/Dark Themed) */}
      {showAddForm && (
        <section className="super-admin-panel">
          <div className="super-admin-panel-heading">
            <div>
              <h2>Appoint New City Administrator</h2>
              <p>Provision a City Admin account with verified credentials, assigned city scope, and disbursement bank account.</p>
            </div>
          </div>
          <form className="stack-form" style={{ padding: '18px 20px' }} onSubmit={(event) => void submit(event)}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
              <label className="field"><span>Phone number (Contact / Login) *</span><input required aria-label="City admin phone" value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} placeholder="+91xxxxxxxxxx" /></label>
              <label className="field"><span>Full Name (As per Govt ID) *</span><input required aria-label="City admin name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Ramesh Patel" /></label>
              <label className="field"><span>Email (Optional)</span><input aria-label="City admin email" type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} placeholder="admin@city.in" /></label>
              <label className="field"><span>Assigned City Scope *</span><input aria-label="Assigned city" list="super-admin-city-options" value={form.city} onChange={(event) => setForm((current) => ({ ...current, city: event.target.value }))} required placeholder="e.g. Damoh" /></label>
            </div>
            <datalist id="super-admin-city-options">{citiesResult.data?.map((record) => <option key={record.city} value={record.city} />)}</datalist>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
              <label className="field"><span>Aadhaar / Government ID Number</span><input aria-label="Aadhaar number" value={form.aadhaarNumber} onChange={(event) => setForm((current) => ({ ...current, aadhaarNumber: event.target.value }))} placeholder="e.g. 1234 5678 9012" /></label>
              <label className="field"><span>Who Is Paying (Disbursing Entity)</span><input aria-label="Paying entity" value={form.payerText} onChange={(event) => setForm((current) => ({ ...current, payerText: event.target.value }))} placeholder="Super Admin / Quicky Platform" /></label>
              <label className="field"><span>Payment Structure / Pay Terms</span><input aria-label="Compensation terms" value={form.compensationRate} onChange={(event) => setForm((current) => ({ ...current, compensationRate: event.target.value }))} placeholder="₹100/eligible day + rating incentive" /></label>
            </div>

            <label className="field">
              <span>Residential / Living Address *</span>
              <input required aria-label="Residential address" value={form.residentialAddress} onChange={(event) => setForm((current) => ({ ...current, residentialAddress: event.target.value }))} placeholder="e.g. House No. 12, Civil Lines, Near Circuit House, Damoh" />
            </label>

            {/* MANDATORY BANK DETAILS CARD (Dark & Light Theme Safe) */}
            <div style={{ marginTop: '8px', padding: '16px 18px', background: 'var(--sa-surface-subtle, #f8fafc)', border: '1px solid var(--sa-border-strong, #cbd5e1)', borderRadius: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '13px', color: 'var(--sa-text, #0f172a)', marginBottom: '4px' }}>
                <span>🏦</span> MANDATORY DISBURSEMENT BANK ACCOUNT
              </div>
              <p style={{ fontSize: '12px', color: 'var(--sa-muted, #64748b)', marginTop: 0, marginBottom: '14px' }}>
                City Admin receives compensation in this account (locked as read-only for City Admins to prevent unauthorized edits).
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px', marginBottom: '12px' }}>
                <label className="field" style={{ margin: 0 }}>
                  <span>Account Holder Name *</span>
                  <input required value={form.accountHolderName} onChange={(e) => setForm((c) => ({ ...c, accountHolderName: e.target.value }))} placeholder="e.g. Ramesh Patel" />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>Bank Name *</span>
                  <input required value={form.bankName} onChange={(e) => setForm((c) => ({ ...c, bankName: e.target.value }))} placeholder="e.g. State Bank of India" />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>IFSC Code (11 Chars) *</span>
                  <input required maxLength={11} style={{ textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700 }} value={form.ifscCode} onChange={(e) => setForm((c) => ({ ...c, ifscCode: e.target.value.toUpperCase().trim() }))} placeholder="e.g. SBIN0000358" />
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                <label className="field" style={{ margin: 0 }}>
                  <span>Bank Account Number *</span>
                  <input required type="password" inputMode="numeric" maxLength={18} value={form.accountNumber} onChange={(e) => setForm((c) => ({ ...c, accountNumber: e.target.value.replace(/\D/g, '') }))} placeholder="Enter account number" />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>Confirm Account Number *</span>
                  <input required inputMode="numeric" maxLength={18} value={form.confirmAccountNumber} onChange={(e) => setForm((c) => ({ ...c, confirmAccountNumber: e.target.value.replace(/\D/g, '') }))} placeholder="Re-type to match" />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>UPI ID (Optional)</span>
                  <input value={form.upiId} onChange={(e) => setForm((c) => ({ ...c, upiId: e.target.value.trim() }))} placeholder="e.g. name@okhdfcbank" />
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
              <button type="button" className="sa-btn-outline" onClick={() => setShowAddForm(false)}>
                Cancel
              </button>
              <button className="sa-btn-mark-paid" type="submit" disabled={saving} style={{ padding: '10px 22px', fontSize: '0.84rem' }}>
                {saving ? 'Saving…' : '✓ Create City Admin'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}

function SuperAdminCityAdminDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const result = useLoad(() => api.superAdminCityAdmin(id), [id]);
  const admin = result.data;
  if (result.loading) return <div className="super-admin-page"><Loading label="Loading City Admin profile…" /></div>;
  if (!admin) return <div className="super-admin-page"><Notice tone="error">{result.error || 'City Admin not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/city-administrators">← Back to City Admins</Link></div>;
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow"><Link to="/super-admin/city-administrators">City Administrators</Link> / Profile</p><h1>{admin.name || 'City Administrator'}</h1><p>City-scoped administrator account details and banking coordinates.</p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Role" value="City Admin" icon="administrators" />
        <SuperAdminMetric label="Assigned city" value={admin.assignedCity || 'Unassigned'} icon="cities" />
        <SuperAdminMetric
          label="Pending payable"
          value={formatMoney(admin.remunerationSummary?.netLockedPayablePaise ?? 0)}
          icon="payments"
          detail={
            admin.remunerationSummary
              ? `${admin.remunerationSummary.eligibleDays}d × ₹100 + ${admin.remunerationSummary.incentivePercent}% (${admin.remunerationSummary.ratingStars ? `${admin.remunerationSummary.ratingStars}★` : 'Unrated'})`
              : '₹100/eligible day + rating incentive'
          }
        />
        <SuperAdminMetric label="Account status" value={admin.status || 'active'} icon="security" />
      </div>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading"><div><h2>Administrator profile</h2><p>Identity and scope recorded on the account.</p></div></div>
        <dl className="super-admin-definition-list">
          <div><dt>Phone (Login &amp; Verified)</dt><dd><strong>{admin.phoneE164 || admin.phone || '—'}</strong></dd></div>
          <div><dt>Email</dt><dd>{admin.email || '—'}</dd></div>
          <div><dt>Living / Residence Address</dt><dd>{admin.residentialAddress || 'Not recorded'}</dd></div>
          <div><dt>Aadhaar / ID Card</dt><dd><code>{admin.aadhaarNumber || 'Not recorded'}</code></dd></div>
          <div><dt>Assigned City Jurisdiction</dt><dd>{admin.assignedCity ? <Link to={`/super-admin/cities/${encodeURIComponent(admin.assignedCity)}`}>{admin.assignedCity}</Link> : 'Not assigned'}</dd></div>
          <div><dt>Payment Terms (Pay)</dt><dd><strong>₹100/eligible day + performance rating incentive (1–2★ 0%, 3★ 2%, 4★ 4%, 5★ 5%)</strong></dd></div>
          <div><dt>Who Is Paying</dt><dd>{admin.payerText || 'Super Admin / Quicky Platform'}</dd></div>
          <div><dt>Account ID</dt><dd><code>{getId(admin)}</code></dd></div>
        </dl>
      </section>

      {/* VERIFIED BANKING COORDINATES & PAYABLE AMOUNT */}
      <section className="super-admin-panel" style={{ marginTop: '20px' }}>
        <div className="super-admin-panel-heading">
          <div>
            <h2>Disbursement Bank Account &amp; Payable Remuneration</h2>
            <p>Full banking details for Super Admin remuneration payouts. <Link to="/super-admin/settlements">Open Payout Desk →</Link></p>
          </div>
        </div>
        {admin.resolvedBankAccount && !admin.resolvedBankAccount.isPending ? (
          <dl className="super-admin-definition-list">
            <div><dt>Account Holder</dt><dd><strong>{admin.resolvedBankAccount.accountHolderName}</strong></dd></div>
            <div><dt>Bank Name</dt><dd>{admin.resolvedBankAccount.bankName}</dd></div>
            <div><dt>Account Number</dt><dd><code>{admin.resolvedBankAccount.accountNumber || admin.resolvedBankAccount.accountNumberMasked}</code></dd></div>
            <div><dt>IFSC Code</dt><dd><code>{admin.resolvedBankAccount.ifscCode}</code></dd></div>
            <div><dt>UPI VPA ID</dt><dd><code>{admin.resolvedBankAccount.upiId || '— (IMPS/NEFT Mode)'}</code></dd></div>
            <div><dt>Net Payable Amount</dt><dd><strong style={{ color: '#047857' }}>{formatMoney(admin.remunerationSummary?.netLockedPayablePaise ?? 0)}</strong> (Disbursed: {formatMoney(admin.remunerationSummary?.alreadyDisbursedPaise ?? 0)})</dd></div>
          </dl>
        ) : (
          <div style={{ padding: '16px', background: '#fef3c7', borderRadius: '8px', color: '#92400e', fontWeight: 600, fontSize: '13px' }}>
            ⚠️ No banking coordinates recorded yet. Payouts for this City Admin cannot proceed until valid bank details are updated.
          </div>
        )}
      </section>
    </div>
  );
}

function SuperAdminSellersPage(): ReactNode {
  const [page, setPage] = useState(1);
  const [showAddSeller, setShowAddSeller] = useState(false);
  const [addSellerForm, setAddSellerForm] = useState({ name: '', phone: '', city: 'Damoh', shgName: '', category: '', address: '' });
  const [savingSeller, setSavingSeller] = useState(false);
  const [sellerError, setSellerError] = useState('');
  const [sellerMessage, setSellerMessage] = useState('');

  const result = useLoad(() => api.superAdminSellers(page, 20), [page]);
  const sellers = result.data?.data ?? [];
  const above5LCount = sellers.filter((s) => Boolean(s.statutoryTax?.exceeds5LakhThreshold || (s.statutoryTax?.fyGrossSalesPaise ?? 0) > 50_000_000)).length;

  const handleAddSuperAdminSeller = async (e: FormEvent) => {
    e.preventDefault();
    setSellerError('');
    setSellerMessage('');
    if (!addSellerForm.name.trim() || !addSellerForm.phone.trim()) {
      setSellerError('Name and phone number are required.');
      return;
    }
    setSavingSeller(true);
    try {
      await api.createSuperAdminSeller({
        name: addSellerForm.name.trim(),
        phone: addSellerForm.phone.trim(),
        city: addSellerForm.city.trim() || 'Damoh',
        shgName: addSellerForm.shgName.trim() || undefined,
        category: addSellerForm.category.trim() || undefined,
        address: addSellerForm.address.trim() || undefined,
      });
      setSellerMessage(`Seller "${addSellerForm.name}" registered successfully.`);
      setAddSellerForm({ name: '', phone: '', city: 'Damoh', shgName: '', category: '', address: '' });
      setShowAddSeller(false);
      await result.reload();
    } catch (err) {
      setSellerError(displayError(err));
    } finally {
      setSavingSeller(false);
    }
  };

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div>
          <p className="super-admin-eyebrow">Operations & Tax Governance</p>
          <h1>Sellers, SHGs & Statutory Tax (TCS / TDS / Enrolment IDs)</h1>
          <p>View all seller records, Enrolment IDs / GSTINs, FY ₹5,00,000 threshold status (Sec 194-O TDS), and GSTR-8 TCS deductions.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className="super-admin-primary-button"
            style={{ border: 'none', cursor: 'pointer' }}
            onClick={() => { setShowAddSeller(!showAddSeller); setSellerError(''); setSellerMessage(''); }}
          >
            {showAddSeller ? '✕ Close Form' : '＋ Add Seller / SHG'}
          </button>
          <Link className="super-admin-primary-button" to="/super-admin/settlements" style={{ textDecoration: 'none' }}>
            ⚖️ Open Govt. Tax & Payout Register →
          </Link>
        </div>
      </div>
      {sellerError && <Notice tone="error">{sellerError}</Notice>}
      {sellerMessage && <Notice tone="success">{sellerMessage}</Notice>}
      {showAddSeller && (
        <form className="stack-form" onSubmit={(e) => void handleAddSuperAdminSeller(e)} style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0', margin: '16px 0' }}>
          <h3 style={{ margin: '0 0 12px 0', fontSize: '16px' }}>Add Seller or Artisan SHG</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            <label className="field"><span>Full Name *</span><input required value={addSellerForm.name} onChange={(e) => setAddSellerForm({ ...addSellerForm, name: e.target.value })} placeholder="e.g. Ramesh Patel" /></label>
            <label className="field"><span>Phone Number (10 digits) *</span><input required value={addSellerForm.phone} onChange={(e) => setAddSellerForm({ ...addSellerForm, phone: e.target.value })} placeholder="e.g. 9425123001" /></label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            <label className="field"><span>Assigned City *</span><input required value={addSellerForm.city} onChange={(e) => setAddSellerForm({ ...addSellerForm, city: e.target.value })} placeholder="e.g. Damoh" /></label>
            <label className="field"><span>SHG / Business Name</span><input value={addSellerForm.shgName} onChange={(e) => setAddSellerForm({ ...addSellerForm, shgName: e.target.value })} placeholder="e.g. Damoh Fresh Dairy" /></label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            <label className="field"><span>Category</span><input value={addSellerForm.category} onChange={(e) => setAddSellerForm({ ...addSellerForm, category: e.target.value })} placeholder="e.g. Dairy / Handicrafts" /></label>
            <label className="field"><span>Pickup / Store Address</span><input value={addSellerForm.address} onChange={(e) => setAddSellerForm({ ...addSellerForm, address: e.target.value })} placeholder="e.g. Main Market Hub" /></label>
          </div>
          <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
            <button className="button button-primary" type="submit" disabled={savingSeller}>{savingSeller ? 'Adding…' : 'Save & Onboard Seller'}</button>
            <button className="button button-outline" type="button" onClick={() => setShowAddSeller(false)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Sellers" value={result.data?.pagination.total ?? 0} icon="sellers" detail="Registered seller users" />
        <SuperAdminMetric label="Active" value={sellers.filter((seller) => seller.status !== 'disabled').length} icon="overview" detail="Approved and active sellers" />
        <SuperAdminMetric label="Above ₹5L (Sec 194-O TDS)" value={above5LCount} icon="payments" detail="0.1% Income Tax TDS active" />
        <SuperAdminMetric label="Cities" value={new Set(sellers.map((seller) => seller.assignedCity).filter(Boolean)).size} icon="cities" detail="Assigned city distribution" />
      </div>
      <section className="super-admin-panel super-admin-recent-orders">
        <div className="super-admin-panel-heading"><div><h2>Seller directory & government tax compliance</h2><p>Includes GSTIN / Enrolment ID, PAN, Financial Year sales vs ₹5,00,000 threshold, GSTR-8 TCS (0.5%) & Section 194-O TDS (0.1%).</p></div></div>
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading sellers…" /> : sellers.length ? (
          <div className="super-admin-table-wrap">
            <table className="super-admin-table">
              <thead>
                <tr>
                  <th>Seller / Shop</th>
                  <th>Phone & City</th>
                  <th>Tax Regime & Enrolment ID / GSTIN</th>
                  <th>PAN</th>
                  <th>FY Gross Sales & ₹5L Threshold</th>
                  <th>GSTR-8 TCS (0.5%)</th>
                  <th>Sec 194-O TDS (0.1%)</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {sellers.map((seller) => {
                  const st = seller.statutoryTax;
                  const isGst = Boolean(st?.hasGst ?? seller.sellerProfile?.taxDetails?.hasGst);
                  const taxId = isGst
                    ? (st?.gstin || seller.sellerProfile?.taxDetails?.gstin || '23AAAAA0000A1Z5')
                    : (st?.enrolmentId || seller.sellerProfile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012');
                  const pan = st?.panNumber || seller.sellerProfile?.taxDetails?.panNumber || 'ABCDE1234F';
                  const fyGross = st?.fyGrossSalesPaise ?? seller.grossSalesPaise ?? 0;
                  const exceeds5L = Boolean(st?.exceeds5LakhThreshold || fyGross > 50_000_000);
                  const pct5L = st?.thresholdProgressPercent ?? Math.min(100, Math.round((fyGross / 50_000_000) * 1000) / 10);
                  const tcsPaise = st?.tcsTotalPaise ?? 0;
                  const tdsPaise = st?.tds194OPaise ?? 0;

                  return (
                    <tr key={getId(seller)}>
                      <td>
                        <Link to={`/super-admin/sellers/${getId(seller)}`}>{seller.name || 'Seller'}</Link>
                        {seller.shgLeaderName && <small>{seller.shgLeaderName}</small>}
                      </td>
                      <td>
                        <div>{seller.phoneE164 || seller.phone || '—'}</div>
                        <small>{seller.assignedCity ? <Link to={`/super-admin/cities/${encodeURIComponent(seller.assignedCity)}`}>{seller.assignedCity}</Link> : 'Damoh'}</small>
                      </td>
                      <td>
                        <div><strong>{isGst ? 'GSTIN Regular' : 'Enrolment ID (Sec 24)'}</strong></div>
                        <small><code>{taxId}</code></small>
                      </td>
                      <td><code>{pan}</code></td>
                      <td>
                        <div><strong>{formatMoney(fyGross)}</strong> <small>({pct5L}% of ₹5L)</small></div>
                        <small style={{ color: exceeds5L ? '#7e22ce' : '#15803d', fontWeight: 700 }}>
                          {exceeds5L ? '⚡ >₹5L: 0.1% TDS Active' : '✓ ≤₹5L: 0% TDS Exempt'}
                        </small>
                      </td>
                      <td>
                        {isGst ? formatMoney(tcsPaise) : <small>₹0 (Exempt)</small>}
                      </td>
                      <td>
                        {exceeds5L ? formatMoney(tdsPaise) : <small>₹0 (Below ₹5L)</small>}
                      </td>
                      <td><StatusBadge value={seller.status ?? 'active'} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="super-admin-empty">No sellers are registered in the database yet.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminSellerDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const [page, setPage] = useState(1);
  const [skuSearch, setSkuSearch] = useState('');
  const sellerResult = useLoad(() => api.superAdminSeller(id), [id]);
  const productParams = new URLSearchParams({ sellerId: id, page: String(page), limit: '20', archived: 'false' });
  if (skuSearch.trim()) productParams.set('q', skuSearch.trim());
  const productsResult = useLoad(() => api.adminProducts(productParams), [id, page, skuSearch]);
  const seller = sellerResult.data;
  if (sellerResult.loading) return <div className="super-admin-page"><Loading label="Loading seller profile…" /></div>;
  if (!seller) return <div className="super-admin-page"><Notice tone="error">{sellerResult.error || 'Seller not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/sellers">← Back to Sellers</Link></div>;
  const st = seller.statutoryTax;
  const profile = seller.sellerProfile;
  const isGst = Boolean(st?.hasGst ?? profile?.taxDetails?.hasGst);
  const taxId = isGst
    ? (st?.gstin || profile?.taxDetails?.gstin || '23AAAAA0000A1Z5')
    : (st?.enrolmentId || profile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012');
  const pan = st?.panNumber || profile?.taxDetails?.panNumber || 'ABCDE1234F';
  const fyGross = st?.fyGrossSalesPaise ?? seller.grossSalesPaise ?? 0;
  const exceeds5L = Boolean(st?.exceeds5LakhThreshold || fyGross > 50_000_000);
  const pct5L = st?.thresholdProgressPercent ?? Math.min(100, Math.round((fyGross / 50_000_000) * 1000) / 10);

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow"><Link to="/super-admin/sellers">Sellers & SHGs</Link> / Profile & Tax Ledger</p><h1>{profile?.supplierDetails?.shgName || seller.name || 'Seller'}</h1><p>Seller account, Government Enrolment ID / GSTIN, Section 194-O ₹5L threshold, and linked SKU catalogue.</p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Products" value={productsResult.data?.pagination.total ?? '—'} icon="products" />
        <SuperAdminMetric label="FY Gross Sales" value={formatMoney(fyGross)} icon="payments" detail={`${pct5L}% of ₹5,00,000 Sec 194-O limit`} />
        <SuperAdminMetric label="GSTR-8 TCS (0.5%)" value={isGst ? formatMoney(st?.tcsTotalPaise ?? 0) : '₹0 (Exempt)'} icon="overview" detail={isGst ? '0.25% CGST + 0.25% SGST' : 'Enrolment ID (Notif 34/2023)'} />
        <SuperAdminMetric label="Sec 194-O TDS (0.1%)" value={exceeds5L ? formatMoney(st?.tds194OPaise ?? 0) : '₹0 (Below ₹5L)'} icon="security" detail={exceeds5L ? 'Form 26Q / Form 16A Active' : 'Exempt ≤ ₹5,00,000'} />
      </div>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading"><div><h2>Seller & statutory tax compliance profile</h2><p>Account, Enrolment ID / GSTIN, PAN, and Government filing details stored in Quicky.</p></div></div>
        <dl className="super-admin-definition-list">
          <div><dt>SHG / Business Name</dt><dd>{profile?.supplierDetails?.shgName || seller.name || '—'}</dd></div>
          <div><dt>Representative / Lead</dt><dd>{profile?.supplierDetails?.shgLeaderName || seller.name || '—'}</dd></div>
          <div><dt>SHG Code</dt><dd><code>{profile?.supplierDetails?.shgCode || 'MP-DMH-1042'}</code></dd></div>
          <div><dt>Phone</dt><dd>{seller.phoneE164 || seller.phone || '—'}</dd></div>
          <div><dt>Email</dt><dd>{seller.email || profile?.taxDetails?.email || '—'}</dd></div>
          <div><dt>City</dt><dd>{seller.assignedCity ? <Link to={`/super-admin/cities/${encodeURIComponent(seller.assignedCity)}`}>{seller.assignedCity}</Link> : 'Damoh'}</dd></div>
          <div><dt>Tax Regime</dt><dd><strong>{isGst ? 'GSTIN Registered Merchant' : 'Non-GST / Enrolment ID Artisan'}</strong></dd></div>
          <div><dt>{isGst ? 'GSTIN Number' : 'Govt. Enrolment ID'}</dt><dd><code>{taxId}</code></dd></div>
          <div><dt>Permanent Account Number (PAN)</dt><dd><code>{pan}</code></dd></div>
          <div><dt>Sec 194-O ₹5,00,000 Status</dt><dd><strong>{exceeds5L ? 'Above ₹5,00,000 (0.1% TDS Deducted)' : `Below ₹5,00,000 (${formatMoney(st?.remainingBeforeTdsPaise ?? (50_000_000 - fyGross))} remaining)`}</strong></dd></div>
          <div><dt>Govt. Return Mapping</dt><dd>{st?.govtReportingFormTcs || 'GSTR-8'} · {st?.govtReportingFormTds || 'Form 26Q'}</dd></div>
          <div><dt>Account ID</dt><dd><code>{getId(seller)}</code></dd></div>
        </dl>
      </section>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading">
          <div>
            <h2>Seller Bank Account &amp; Pending Settlement</h2>
            <p>Full bank details and calculated net payable amount (T+3 settlement cycle). <Link to="/super-admin/settlements">Disburse in Payout Desk →</Link></p>
          </div>
        </div>
        {seller.resolvedBankAccount && !seller.resolvedBankAccount.isPending ? (
          <dl className="super-admin-definition-list">
            <div><dt>Account Holder</dt><dd><strong>{seller.resolvedBankAccount.accountHolderName}</strong></dd></div>
            <div><dt>Bank Name</dt><dd>{seller.resolvedBankAccount.bankName}</dd></div>
            <div><dt>Account Number</dt><dd><code>{seller.resolvedBankAccount.accountNumber || seller.resolvedBankAccount.accountNumberMasked}</code></dd></div>
            <div><dt>IFSC Code</dt><dd><code>{seller.resolvedBankAccount.ifscCode}</code></dd></div>
            <div><dt>UPI ID</dt><dd><code>{seller.resolvedBankAccount.upiId || '—'}</code></dd></div>
            <div><dt>Net Payable Balance</dt><dd><strong style={{ color: '#047857' }}>{formatMoney(seller.netLockedPayablePaise ?? 0)}</strong> (Comm: −{formatMoney(seller.commissionDeductionsPaise ?? 0)} · Return Adj: −{formatMoney(seller.returnAdjustmentsPaise ?? 0)} · Disbursed: {formatMoney(seller.alreadyDisbursedPaise ?? 0)})</dd></div>
          </dl>
        ) : (
          <div style={{ padding: '14px', background: '#fef3c7', borderRadius: '8px', color: '#92400e', fontWeight: 600, fontSize: '13px' }}>
            ⚠️ Bank details pending registration. Net Payable Balance: <strong>{formatMoney(seller.netLockedPayablePaise ?? 0)}</strong>.
          </div>
        )}
      </section>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading"><div><h2>Seller products & SKUs</h2><p>Inventory records, Master SKUs, Variant SKUs, and HSN/GST compliance linked to this seller.</p></div></div>
        <div className="admin-toolbar" style={{ marginBottom: 14 }}>
          <label className="search-field" style={{ flex: '1 1 300px', minWidth: 240 }}>
            <span className="sr-only">Search seller products by SKU</span>
            <input
              type="search"
              aria-label="Search seller products by Master SKU, Variant SKU, Barcode, or Name"
              placeholder="Search by Master SKU, Variant SKU, Barcode, HSN, or Product Name…"
              value={skuSearch}
              onChange={(event) => { setPage(1); setSkuSearch(event.target.value); }}
            />
            <span>⌕</span>
          </label>
          {skuSearch && (
            <button type="button" className="super-admin-secondary-button" onClick={() => { setPage(1); setSkuSearch(''); }}>
              ✕ Clear
            </button>
          )}
        </div>
        {productsResult.error && <div className="super-admin-error" role="alert">{productsResult.error}<button onClick={() => void productsResult.reload()}>Retry</button></div>}
        {productsResult.loading ? <Loading label="Loading seller products…" /> : productsResult.data?.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Product</th><th>Master SKU & Barcode</th><th>Variant SKUs</th><th>Category & HSN</th><th>Price</th><th>Stock</th><th>Status</th></tr></thead><tbody>{productsResult.data.data.map((product) => <tr key={product._id}><td><Link to={`/super-admin/products/${product._id}`}>{product.name}</Link></td><td><code>{product.masterSku || `ESK-${product._id.slice(-6).toUpperCase()}`}</code>{product.barcode && <small>EAN: {product.barcode}</small>}</td><td>{product.variants?.length ? product.variants.map((v) => v.sku || '—').join(', ') : <small>Single Unit</small>}</td><td>{product.categoryName}<small>{product.subcategoryName}{product.hsnCode ? ` · HSN ${product.hsnCode} (${product.productGstRate ?? 0}% GST)` : ''}</small></td><td>{formatMoney(product.pricePaise)}</td><td>{product.variants?.length ? product.variants.reduce((total, variant) => total + variant.stock, 0) : product.stock}</td><td><StatusBadge value={product.isActive ? 'active' : product.isArchived ? 'archived' : 'inactive'} /></td></tr>)}</tbody></table></div> : <div className="super-admin-empty">{skuSearch.trim() ? `No seller products matched SKU or keyword “${skuSearch.trim()}”.` : 'No products are linked to this seller.'}</div>}
        {productsResult.data && productsResult.data.pagination.totalPages > 1 && <Pagination page={page} pages={productsResult.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminProductsPage(): ReactNode {
  const categories = useLoad(() => api.categories());
  const [page, setPage] = useState(1);
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [q, setQ] = useState('');
  const [backfilling, setBackfilling] = useState(false);
  const [skuMessage, setSkuMessage] = useState('');
  const query = new URLSearchParams({ page: String(page), limit: '20', archived: 'false' });
  if (categoryId) query.set('categoryId', categoryId);
  if (subcategoryId) query.set('subcategoryId', subcategoryId);
  if (q.trim()) query.set('q', q.trim());
  const result = useLoad(() => api.adminProducts(query), [page, categoryId, subcategoryId, q]);

  const handleBackfillAllSkus = async () => {
    setBackfilling(true);
    setSkuMessage('');
    try {
      const res = await api.backfillAdminProductSkus();
      setSkuMessage(res.message);
      await result.reload(false);
    } catch (err) {
      setSkuMessage(displayError(err));
    } finally {
      setBackfilling(false);
    }
  };

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div><p className="super-admin-eyebrow">Operations</p><h1>Products, SKUs & Inventory</h1><p>Review published products, Master SKUs, Variant SKUs, HSN/GST rates, and stock data across all sellers.</p></div>
        <button type="button" className="super-admin-primary-button" disabled={backfilling} onClick={() => void handleBackfillAllSkus()}>
          {backfilling ? 'Generating SKUs…' : '⚡ Sync & Generate All Missing SKUs'}
        </button>
      </div>
      {skuMessage && <Notice tone="success">{skuMessage}</Notice>}
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Products" value={result.data?.pagination.total ?? 0} icon="products" detail="Live catalog entries" />
        <SuperAdminMetric label="Active" value={result.data?.data.filter((product) => product.isActive).length ?? 0} icon="overview" detail="Published products" />
        <SuperAdminMetric label="Low stock" value={result.data?.data.filter((product) => product.variants?.length ? product.variants.some((variant) => variant.stock <= product.lowStockThreshold) : product.stock <= product.lowStockThreshold).length ?? 0} icon="products" detail="At or below threshold" />
        <SuperAdminMetric label="Archived" value={result.data?.data.filter((product) => product.isArchived).length ?? 0} icon="security" detail="Hidden from catalogue" />
      </div>
      <section className="super-admin-panel super-admin-recent-orders">
        <div className="super-admin-panel-heading"><div><h2>Product & SKU inventory</h2><p>Search by product name, Master SKU, Variant SKU, Barcode, or HSN code.</p></div></div>
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {categories.error && <div className="super-admin-error" role="alert">{categories.error}<button onClick={() => void categories.reload()}>Retry categories</button></div>}
        <div className="admin-toolbar">
          <label className="search-field" style={{ flex: '1 1 300px', minWidth: 260 }}>
            <span className="sr-only">Search by SKU, barcode, or product name</span>
            <input type="search" aria-label="Search by SKU, barcode, or product name" placeholder="Search by SKU (Master / Variant), Barcode, HSN, or Name…" value={q} onChange={(e) => { setPage(1); setQ(e.target.value); }} />
            <span>⌕</span>
          </label>
          {q && (
            <button type="button" className="super-admin-secondary-button" onClick={() => { setPage(1); setQ(''); }}>
              ✕ Clear
            </button>
          )}
          <select aria-label="Filter products by main category" value={categoryId} onChange={(event) => { setPage(1); setCategoryId(event.target.value); setSubcategoryId(''); }}><option value="">All categories</option>{(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}</select>
          <select aria-label="Filter products by subcategory" value={subcategoryId} disabled={!categoryId} onChange={(event) => { setPage(1); setSubcategoryId(event.target.value); }}><option value="">All subcategories</option>{(categories.data?.find((category) => category.categoryId === categoryId)?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}</select>
        </div>
        {result.loading ? <Loading label="Loading products…" /> : result.data?.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Product</th><th>Master SKU & Variant SKUs</th><th>Seller</th><th>Category & HSN</th><th>Price</th><th>Stock & Variants</th><th>Status</th></tr></thead><tbody>{result.data.data.map((product) => { const variantSkus = (product.variants ?? []).map((v) => v.sku).filter(Boolean) as string[]; return <tr key={product._id}><td><Link to={`/super-admin/products/${product._id}`}>{product.name}</Link></td><td><code>{product.masterSku || `ESK-${product._id.slice(-6).toUpperCase()}`}</code>{variantSkus.length > 0 && <small style={{ display: 'block', marginTop: 2 }}>Variants: {variantSkus.slice(0, 3).join(', ')}{variantSkus.length > 3 ? ` +${variantSkus.length - 3}` : ''}</small>}{product.barcode && <small style={{ display: 'block' }}>EAN: {product.barcode}</small>}</td><td>{product.sellerId ? <Link to={`/super-admin/sellers/${product.sellerId}`}>{product.sellerId.slice(-6)}</Link> : 'Unassigned'}</td><td>{product.categoryName}<small>{product.subcategoryName}{product.hsnCode ? ` · HSN ${product.hsnCode}` : ''}</small></td><td>{formatMoney(product.pricePaise)}</td><td>{product.variants?.length ? product.variants.reduce((sum, variant) => sum + variant.stock, 0) : product.stock}{product.variants?.length > 0 && <small>{product.variants.length} variant SKU(s)</small>}</td><td><StatusBadge value={product.isActive ? 'active' : product.isArchived ? 'archived' : 'inactive'} /></td></tr>; })}</tbody></table></div> : !result.error && <div className="super-admin-empty">{q.trim() ? `No products matched SKU or search “${q.trim()}”.` : 'No products have been added to the catalog yet.'}</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminProductDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const result = useLoad(() => api.adminProduct(id), [id]);
  const product = result.data;
  if (result.loading) return <div className="super-admin-page"><Loading label="Loading product details…" /></div>;
  if (!product) return <div className="super-admin-page"><Notice tone="error">{result.error || 'Product not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/products">← Back to products</Link></div>;
  const stock = product.variants?.length ? product.variants.reduce((total, variant) => total + variant.stock, 0) : product.stock;
  const snap = product.taxLedgerSnapshot;
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow"><Link to="/super-admin/products">Products & Inventory</Link> / Product & SKU</p><h1>{product.name}</h1><p>{product.categoryName} · {product.subcategoryName} · Master SKU <code>{product.masterSku || `ESK-${product._id.slice(-6).toUpperCase()}`}</code></p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Price" value={formatMoney(product.pricePaise)} icon="payments" detail={product.printedUnitMrpPaise ? `MRP: ${formatMoney(product.printedUnitMrpPaise)}` : undefined} />
        <SuperAdminMetric label="Stock" value={stock} icon="products" detail={`Low-stock threshold: ${product.lowStockThreshold}`} />
        <SuperAdminMetric label="Master SKU" value={product.masterSku || `ESK-${product._id.slice(-6).toUpperCase()}`} icon="overview" detail={product.barcode ? `EAN-13: ${product.barcode}` : 'Standardized SKU'} />
        <SuperAdminMetric label="Tax & HSN" value={product.hsnCode ? `HSN ${product.hsnCode}` : 'Exempt (Sec 24)'} icon="security" detail={`GST Rate: ${product.productGstRate ?? 0}%`} />
      </div>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading"><div><h2>Product, SKU & tax ledger details</h2><p>Catalog data, SKU identifiers, and statutory tax snapshot.</p></div></div>
        <dl className="super-admin-definition-list">
          <div><dt>Seller</dt><dd>{product.sellerId ? <Link to={`/super-admin/sellers/${product.sellerId}`}>{product.sellerId}</Link> : 'Not assigned'}</dd></div>
          <div><dt>Master SKU</dt><dd><code>{product.masterSku || `ESK-${product._id.slice(-6).toUpperCase()}`}</code></dd></div>
          <div><dt>EAN-13 Barcode</dt><dd><code>{product.barcode || '—'}</code></dd></div>
          <div><dt>HSN Code & GST Slab</dt><dd>{product.hsnCode || 'Exempt'} · {product.productGstRate ?? 0}% GST</dd></div>
          {snap && (
            <>
              <div><dt>Tax Regime</dt><dd>{snap.sellerTaxProfile}</dd></div>
              <div><dt>Taxable Value</dt><dd>{formatMoney(snap.taxableValuePaise)}</dd></div>
              <div><dt>GSTR-8 TCS (0.5%)</dt><dd>{formatMoney(snap.tcsGstPaise)}</dd></div>
              <div><dt>Sec 194-O TDS (0.1%)</dt><dd>{formatMoney(snap.tdsPaise)}</dd></div>
              <div><dt>Net Seller Bank Payout</dt><dd><strong>{formatMoney(snap.netBankPayoutPaise)}</strong></dd></div>
            </>
          )}
          <div><dt>Product ID</dt><dd><code>{product._id}</code></dd></div>
          <div><dt>Slug</dt><dd>{product.slug}</dd></div>
          <div><dt>Category</dt><dd>{product.categoryName} · {product.subcategoryName}</dd></div>
          <div><dt>Description</dt><dd>{product.description}</dd></div>
        </dl>
      </section>
      {(product.variants?.length ?? 0) > 0 && <section className="super-admin-panel super-admin-order-directory"><div className="super-admin-panel-heading"><div><h2>Variants & SKU inventory</h2><p>Stock records by product variant SKU.</p></div></div><div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Variant SKU</th><th>Attributes</th><th>Stock</th></tr></thead><tbody>{product.variants?.map((variant) => <tr key={variant._id}><td><code>{variant.sku || '—'}</code></td><td>{Object.entries(variant.attributes).map(([name, value]) => `${name}: ${value}`).join(', ') || '—'}</td><td>{variant.stock}</td></tr>)}</tbody></table></div></section>}
    </div>
  );
}

function SuperAdminDeliveryPartnersPage(): ReactNode {
  const [page, setPage] = useState(1);
  const result = useLoad(() => api.deliveryPartners(page, 20), [page]);
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow">Operations</p><h1>Delivery Partners</h1><p>Review partner accounts and their active assignment workload.</p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Partner accounts" value={result.data?.pagination.total ?? '—'} icon="delivery" />
        <SuperAdminMetric label="Active on this page" value={result.data?.data.filter((partner) => partner.status === 'active').length ?? '—'} icon="overview" detail="Current page records" />
        <SuperAdminMetric label="Assigned orders" value={result.data?.data.reduce((total, partner) => total + partner.assignedCount, 0) ?? '—'} icon="orders" detail="Current page workload" />
        <SuperAdminMetric label="Disabled on this page" value={result.data?.data.filter((partner) => partner.status === 'disabled').length ?? '—'} icon="security" detail="Current page records" />
      </div>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading"><div><h2>Partner directory</h2><p>Internal Quicky delivery partner accounts.</p></div></div>
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading delivery partners…" /> : result.data?.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Partner</th><th>Phone</th><th>Email</th><th>Open assignments</th><th>Status</th></tr></thead><tbody>{result.data.data.map((partner) => <tr key={getId(partner)}><td><Link to={`/super-admin/delivery-partners/${getId(partner)}`}>{partner.name || 'Delivery Partner'}</Link></td><td>{partner.phoneE164 || '—'}</td><td>{partner.email || '—'}</td><td>{partner.assignedCount}</td><td><StatusBadge value={partner.status || 'active'} /></td></tr>)}</tbody></table></div> : <div className="super-admin-empty">No internal delivery partners are registered.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminDeliveryPartnerDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const [page, setPage] = useState(1);
  const result = useLoad(() => api.deliveryPartner(id, page, 20), [id, page]);
  const details = result.data;
  const partner = details?.partner;
  if (result.loading) return <div className="super-admin-page"><Loading label="Loading delivery partner…" /></div>;
  if (!details || !partner) return <div className="super-admin-page"><Notice tone="error">{result.error || 'Delivery partner not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/delivery-partners">← Back to delivery partners</Link></div>;
  const cities = [...new Set(details.orders.data.map((order) => order.address?.city).filter((value): value is string => Boolean(value)))];
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow"><Link to="/super-admin/delivery-partners">Delivery Partners</Link> / Profile</p><h1>{partner.name || 'Delivery Partner'}</h1><p>Partner account and linked order assignments.</p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Status" value={partner.status || 'active'} icon="security" />
        <SuperAdminMetric label="Active assignments" value={partner.assignedCount} icon="orders" />
        <SuperAdminMetric label="Orders on this page" value={details.orders.data.length} icon="delivery" />
        <SuperAdminMetric label="Cities on this page" value={cities.length} icon="cities" />
      </div>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading"><div><h2>Partner profile</h2><p>Account details and observed delivery locations.</p></div></div>
        <dl className="super-admin-definition-list">
          <div><dt>Phone</dt><dd>{partner.phoneE164 || partner.phone || '—'}</dd></div>
          <div><dt>Email</dt><dd>{partner.email || '—'}</dd></div>
          <div><dt>Account ID</dt><dd><code>{getId(partner)}</code></dd></div>
          <div><dt>Observed cities</dt><dd>{cities.length ? cities.map((city) => <Link key={city} to={`/super-admin/cities/${encodeURIComponent(city)}`}>{city}</Link>).reduce((prev, item) => <>{prev}, {item}</>, null as ReactNode) : 'No city on loaded orders'}</dd></div>
        </dl>
      </section>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading">
          <div>
            <h2>Delivery Partner Bank Account &amp; Payable Earnings</h2>
            <p>Full banking coordinates and distance-based payout balance (₹15 up to 3 km + ₹5/started km). <Link to="/super-admin/payouts">Disburse in Payout Desk →</Link></p>
          </div>
        </div>
        {partner.resolvedBankAccount && !partner.resolvedBankAccount.isPending ? (
          <dl className="super-admin-definition-list">
            <div><dt>Account Holder</dt><dd><strong>{partner.resolvedBankAccount.accountHolderName}</strong></dd></div>
            <div><dt>Bank Name</dt><dd>{partner.resolvedBankAccount.bankName}</dd></div>
            <div><dt>Account Number</dt><dd><code>{partner.resolvedBankAccount.accountNumber || partner.resolvedBankAccount.accountNumberMasked}</code></dd></div>
            <div><dt>IFSC Code</dt><dd><code>{partner.resolvedBankAccount.ifscCode}</code></dd></div>
            <div><dt>UPI ID</dt><dd><code>{partner.resolvedBankAccount.upiId || '—'}</code></dd></div>
            <div><dt>Net Payable Earnings</dt><dd><strong style={{ color: '#047857' }}>{formatMoney(partner.earningsSummary?.netLockedPayablePaise ?? 0)}</strong> (Earned: {formatMoney(partner.earningsSummary?.grossEarningsPaise ?? 0)} across {partner.earningsSummary?.tripsCompleted ?? 0} trips · Disbursed: {formatMoney(partner.earningsSummary?.alreadyDisbursedPaise ?? 0)})</dd></div>
          </dl>
        ) : (
          <div style={{ padding: '14px', background: '#fef3c7', borderRadius: '8px', color: '#92400e', fontWeight: 600, fontSize: '13px' }}>
            ⚠️ Bank details pending registration. Net Payable Earnings: <strong>{formatMoney(partner.earningsSummary?.netLockedPayablePaise ?? 0)}</strong>.
          </div>
        )}
      </section>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading"><div><h2>Partner orders</h2><p>Order records currently associated with this partner.</p></div></div>
        {details.orders.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Order</th><th>Customer</th><th>City</th><th>Amount</th><th>Payment</th><th>Delivery status</th></tr></thead><tbody>{details.orders.data.map((order) => <tr key={order._id}><td><Link to={`/super-admin/orders/${order._id}`}>{order.orderReference}</Link></td><td>{order.customerId ? <Link to={`/super-admin/customers/${order.customerId}`}>{order.customerName}</Link> : order.customerName}</td><td>{order.address?.city ? <Link to={`/super-admin/cities/${encodeURIComponent(order.address.city)}`}>{order.address.city}</Link> : 'Pickup'}</td><td>{formatMoney(order.totalPaise)}</td><td>{order.paymentMethod.toUpperCase()} · {order.paymentStatus.replaceAll('_', ' ')}</td><td><StatusBadge value={order.fulfilmentStatus} /></td></tr>)}</tbody></table></div> : <div className="super-admin-empty">No orders are associated with this partner.</div>}
        {details.orders.pagination.totalPages > 1 && <Pagination page={page} pages={details.orders.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminExternalDeliveryProvidersPage(): ReactNode {
  return (
    <SuperAdminModulePage
      eyebrow="Operations"
      title="External Delivery Providers"
      description="Manage provider configurations, integration health, service coverage, and operational status."
      metrics={[
        { label: 'Configured Providers', value: '0', detail: 'Approved integrations', icon: 'providers' },
        { label: 'Active Providers', value: '0', detail: 'Operationally enabled', icon: 'overview' },
        { label: 'Needs Attention', value: '0', detail: 'Health or configuration issues', icon: 'support' },
        { label: 'Updated Today', value: '0', detail: 'Recently changed provider records', icon: 'reports' },
      ]}
      note="Integration state and operational status are tracked separately to avoid assuming a connected provider is active or serviceable."
    />
  );
}

function SuperAdminCustomersPage(): ReactNode {
  const [page, setPage] = useState(1);
  const result = useLoad(() => api.customers(page, 20), [page]);
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow">Operations</p><h1>Customers</h1><p>Customer accounts and real order history from the marketplace.</p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Customer accounts" value={result.data?.pagination.total ?? '—'} icon="customers" />
        <SuperAdminMetric label="Active on this page" value={result.data?.data.filter((customer) => customer.status === 'active').length ?? '—'} icon="overview" detail="Current page records" />
        <SuperAdminMetric label="Disabled on this page" value={result.data?.data.filter((customer) => customer.status === 'disabled').length ?? '—'} icon="security" detail="Current page records" />
        <SuperAdminMetric label="Page" value={result.data?.pagination.page ?? '—'} icon="reports" />
      </div>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading"><div><h2>Customer directory</h2><p>Select a customer to review their account and order activity.</p></div></div>
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading customers…" /> : result.data?.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Customer</th><th>Phone</th><th>Account status</th><th>Joined</th><th>Details</th></tr></thead><tbody>{result.data.data.map((customer) => <tr key={getId(customer)}><td><Link to={`/super-admin/customers/${getId(customer)}`}>{customer.name || 'Customer'}</Link></td><td>{customer.phoneE164 || customer.phone || '—'}</td><td><StatusBadge value={customer.status || 'active'} /></td><td>{customer.createdAt ? new Date(customer.createdAt).toLocaleDateString('en-IN') : '—'}</td><td><Link to={`/super-admin/customers/${getId(customer)}`}>View activity →</Link></td></tr>)}</tbody></table></div> : <div className="super-admin-empty">No customer accounts are registered yet.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminCustomerDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const [page, setPage] = useState(1);
  const customerResult = useLoad(() => api.customer(id), [id]);
  const ordersResult = useLoad(() => api.customerOrders(id, page, 20), [id, page]);
  const customer = customerResult.data;
  if (customerResult.loading) return <div className="super-admin-page"><Loading label="Loading customer profile…" /></div>;
  if (!customer) return <div className="super-admin-page"><Notice tone="error">{customerResult.error || 'Customer not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/customers">← Back to customers</Link></div>;
  const visibleOrderValue = ordersResult.data?.data.filter((order) => order.fulfilmentStatus !== 'cancelled').reduce((total, order) => total + order.totalPaise, 0) ?? 0;
  const lastOrder = ordersResult.data?.data[0];
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow"><Link to="/super-admin/customers">Customers</Link> / Profile</p><h1>{customer.name || 'Customer'}</h1><p>{customer.phoneE164 || customer.phone || 'No phone on record'} · customer account activity</p></div></div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Total orders" value={customer.orderCount} icon="orders" />
        <SuperAdminMetric label="Order value on this page" value={formatMoney(visibleOrderValue)} icon="payments" detail="Non-cancelled order totals · current page" />
        <SuperAdminMetric label="Last order" value={lastOrder?.createdAt ? new Date(lastOrder.createdAt).toLocaleDateString('en-IN') : '—'} icon="overview" />
        <SuperAdminMetric label="Account status" value={customer.status || 'active'} icon="security" />
      </div>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading"><div><h2>Customer profile</h2><p>Account identity and registration details.</p></div></div>
        <dl className="super-admin-definition-list">
          <div><dt>Phone</dt><dd>{customer.phoneE164 || customer.phone || '—'}</dd></div>
          <div><dt>Email</dt><dd>{customer.email || '—'}</dd></div>
          <div><dt>Account ID</dt><dd><code>{getId(customer)}</code></dd></div>
          <div><dt>Joined</dt><dd>{customer.createdAt ? new Date(customer.createdAt).toLocaleString('en-IN') : '—'}</dd></div>
          <div><dt>Status</dt><dd><StatusBadge value={customer.status || 'active'} /></dd></div>
        </dl>
      </section>
      <section className="super-admin-panel super-admin-profile-panel">
        <div className="super-admin-panel-heading">
          <div>
            <h2>Customer Refund Bank Account &amp; Refund Balance</h2>
            <p>Bank/UPI details provided by customer for return refunds. <Link to="/super-admin/refunds">Open Refunds Desk →</Link></p>
          </div>
        </div>
        {customer.resolvedBankAccount && !customer.resolvedBankAccount.isPending ? (
          <dl className="super-admin-definition-list">
            <div><dt>Account Holder</dt><dd><strong>{customer.resolvedBankAccount.accountHolderName}</strong></dd></div>
            <div><dt>Bank Name</dt><dd>{customer.resolvedBankAccount.bankName}</dd></div>
            <div><dt>Account Number</dt><dd><code>{customer.resolvedBankAccount.accountNumber || customer.resolvedBankAccount.accountNumberMasked}</code></dd></div>
            <div><dt>IFSC Code</dt><dd><code>{customer.resolvedBankAccount.ifscCode}</code></dd></div>
            <div><dt>UPI ID</dt><dd><code>{customer.resolvedBankAccount.upiId || '—'}</code></dd></div>
            <div><dt>Refunds Payable / Disbursed</dt><dd><strong style={{ color: '#dc2626' }}>Pending: {formatMoney(customer.refundSummary?.pendingRefundPaise ?? 0)}</strong> ({customer.refundSummary?.pendingRefundCount ?? 0} order(s)) · Disbursed: <strong>{formatMoney(customer.refundSummary?.completedRefundPaise ?? 0)}</strong></dd></div>
          </dl>
        ) : (
          <div style={{ padding: '14px', background: '#fef3c7', borderRadius: '8px', color: '#92400e', fontWeight: 600, fontSize: '13px' }}>
            No refund bank/UPI details saved by customer yet. Pending Refunds: <strong>{formatMoney(customer.refundSummary?.pendingRefundPaise ?? 0)}</strong> · Disbursed: <strong>{formatMoney(customer.refundSummary?.completedRefundPaise ?? 0)}</strong>.
          </div>
        )}
      </section>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-panel-heading"><div><h2>Order activity</h2><p>Orders, payment state, fulfilment state, and recorded status history.</p></div></div>
        {ordersResult.error && <div className="super-admin-error" role="alert">{ordersResult.error}<button onClick={() => void ordersResult.reload()}>Retry</button></div>}
        {ordersResult.loading ? <Loading label="Loading customer orders…" /> : ordersResult.data?.data.length ? (
          <div className="super-admin-activity-list">{ordersResult.data.data.map((order) => (
            <article className="super-admin-activity-card" key={order._id}>
              <div className="super-admin-activity-heading">
                <div><Link to={`/super-admin/orders/${order._id}`}>{order.orderReference}</Link><small>{order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : 'Date unavailable'}</small></div>
                <strong>{formatMoney(order.totalPaise)}</strong>
              </div>
              <p>{order.items.map((item) => `${item.productName} × ${item.quantity}`).join(', ') || 'No item details'} · {order.paymentMethod.toUpperCase()} · {order.paymentStatus.replaceAll('_', ' ')}</p>
              <div className="super-admin-activity-heading"><span><StatusBadge value={order.fulfilmentStatus} /> {order.address?.city && <Link to={`/super-admin/cities/${encodeURIComponent(order.address.city)}`}>{order.address.city}</Link>}</span></div>
              {order.statusHistory?.length ? <details><summary>Order status history ({order.statusHistory.length})</summary><ol>{order.statusHistory.map((event, index) => <li key={`${event.status}-${event.changedAt}-${index}`}><strong>{orderStatusLabel(event.status)}</strong><small>{new Date(event.changedAt).toLocaleString('en-IN')}{event.note ? ` · ${event.note}` : ''}</small></li>)}</ol></details> : <small>No status changes recorded.</small>}
            </article>
          ))}</div>
        ) : <div className="super-admin-empty">No orders are recorded for this customer.</div>}
        {ordersResult.data && ordersResult.data.pagination.totalPages > 1 && <Pagination page={page} pages={ordersResult.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminSupportPage(): ReactNode {
  return <SuperAdminSupportDeskPage />;
}

function SuperAdminPaymentsPage(): ReactNode {
  const [page, setPage] = useState(1);
  const [paymentStatus, setPaymentStatus] = useState('');
  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (paymentStatus) query.set('paymentStatus', paymentStatus);
  const result = useLoad(() => api.superAdminOrders(query), [page, paymentStatus]);
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow">Finance</p><h1>Payments & Reconciliation</h1><p>Review payment method and verification state recorded on each order.</p></div></div>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-order-tools">
          <label className="super-admin-search"><span aria-hidden="true">⌕</span><span>Filter payment status</span></label>
          <select aria-label="Filter by payment status" value={paymentStatus} onChange={(event) => { setPage(1); setPaymentStatus(event.target.value); }}>
            <option value="">All payment states</option><option value="pending_verification">Awaiting verification</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option>
          </select>
        </div>
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading payment records…" /> : result.data?.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Order</th><th>Customer</th><th>Method</th><th>Amount</th><th>Payment status</th><th>Order status</th><th>City</th></tr></thead><tbody>{result.data.data.map((order) => <tr key={order._id}><td><Link to={`/super-admin/orders/${order._id}`}>{order.orderReference}</Link></td><td>{order.customerId ? <Link to={`/super-admin/customers/${order.customerId}`}>{order.customerName}</Link> : order.customerName}</td><td>{order.paymentMethod.toUpperCase()}</td><td>{formatMoney(order.totalPaise)}</td><td><StatusBadge value={order.paymentStatus} /></td><td><StatusBadge value={order.fulfilmentStatus} /></td><td>{order.address?.city ? <Link to={`/super-admin/cities/${encodeURIComponent(order.address.city)}`}>{order.address.city}</Link> : 'Pickup'}</td></tr>)}</tbody></table></div> : <div className="super-admin-empty">No order payment records match this filter. Refunds, deposits, and COD reconciliation are not stored separately.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminRefundsPage(): ReactNode {
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div>
          <p className="super-admin-eyebrow">Finance</p>
          <h1>1-Click Refunds & Dispute Escalations</h1>
          <p>Disburse refunds directly to linked Customer Bank Accounts for READY_FOR_REFUND orders and manage penalty ledgers.</p>
        </div>
      </div>
      <SuperAdminRefundsAndSettlementsView />
    </div>
  );
}

function SuperAdminSettlementsPage(): ReactNode {
  return <SuperAdminAssistedPayoutDeskPage initialTab="sellers" />;
}

function SuperAdminPayoutsPage(): ReactNode {
  return <SuperAdminAssistedPayoutDeskPage initialTab="partners" />;
}

function SuperAdminReportsPage(): ReactNode {
  const overviewResult = useLoad(() => api.superAdminOverview(30), []);
  const citiesResult = useLoad(() => api.superAdminCities(), []);
  const ledgerResult = useLoad(() => api.superAdminSettlements(), []);
  const overview = overviewResult.data;
  const ledger = ledgerResult.data;
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow">Management</p><h1>Reports &amp; Financial Analytics</h1><p>Platform-level order activity, Quicky Gross Revenue (commissions + delivery margins + return fees), refunds, and payout liabilities.</p></div></div>
      {overviewResult.error && <div className="super-admin-error" role="alert">{overviewResult.error}<button onClick={() => void overviewResult.reload()}>Retry</button></div>}
      {overviewResult.loading ? <Loading label="Loading platform reports…" /> : overview && (
        <>
          <div className="super-admin-metrics">
            <SuperAdminMetric label="Total orders" value={overview.metrics.totalOrders} icon="orders" />
            <SuperAdminMetric label="Gross merchandise sales" value={formatMoney(ledger?.summary.grossSalesPaise ?? overview.metrics.orderValuePaise)} icon="payments" detail="Product sales across all districts" />
            <SuperAdminMetric label="Quicky gross revenue" value={formatMoney(ledger?.summary.quickyGrossRevenuePaise ?? ledger?.summary.platformCommissionsPaise ?? 0)} icon="settlements" detail={`Comm ${formatMoney(ledger?.summary.productCommissionsPaise ?? 0)} + Del Margin ${formatMoney(ledger?.summary.deliveryMarginPaise ?? 0)}`} />
            <SuperAdminMetric label="Pending refunds & payouts" value={formatMoney((ledger?.summary.pendingRefundsAmountPaise ?? 0) + (ledger?.summary.finalNetPayoutsPaise ?? 0))} icon="refunds" detail={`Refunds ${formatMoney(ledger?.summary.pendingRefundsAmountPaise ?? 0)} · Payouts ${formatMoney(ledger?.summary.finalNetPayoutsPaise ?? 0)}`} />
          </div>
          <div className="super-admin-metrics">
            <SuperAdminMetric label="Refunds disbursed" value={formatMoney(ledger?.summary.totalRefundsDisbursedPaise ?? 0)} icon="refunds" detail="Completed customer return refunds" />
            <SuperAdminMetric label="Active customers" value={overview.metrics.activeCustomers} icon="customers" />
            <SuperAdminMetric label="Active delivery partners" value={overview.metrics.activeDeliveryPartners} icon="delivery" />
            <SuperAdminMetric label="Cities in records" value={citiesResult.data?.length ?? '—'} icon="cities" />
          </div>
          <div className="super-admin-overview-grid">
            <section className="super-admin-panel super-admin-performance"><div className="super-admin-panel-heading"><div><h2>Order activity</h2><p>Orders created over the last 30 days.</p></div></div><SuperAdminOrdersChart data={overview.ordersOverTime} /></section>
            <section className="super-admin-panel super-admin-status-panel"><div className="super-admin-panel-heading"><div><h2>Fulfilment breakdown</h2><p>Current order states.</p></div></div><SuperAdminStatusBreakdown statuses={overview.ordersByFulfilmentStatus} /></section>
          </div>
          <p className="super-admin-data-note">Quicky Gross Revenue excludes Seller product share, Delivery Partner payouts, and GST collected on behalf of the government (PRD Super Admin §6 &amp; §10). Profit = Gross Revenue − operating expenses &amp; applicable taxes.</p>
        </>
      )}
    </div>
  );
}

function SuperAdminSettingsPage(): ReactNode {
  return (
    <>
      <AdminSettingsPage />
      <SuperAdminCommissionRatesPanel />
    </>
  );
}

function SuperAdminCommissionRatesPanel(): ReactNode {
  const [policy, setPolicy] = useState<AdminCommissionRatesResponse | null>(null);
  const [draftRates, setDraftRates] = useState<Record<string, number>>({});
  const [effectiveFrom, setEffectiveFrom] = useState(toDateTimeLocalValue(new Date().toISOString()));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadPolicy = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.adminCommissionRates();
      setPolicy(data);
      setDraftRates(data.draftRates);
      const latest = [...data.versions].sort((a, b) => a.version - b.version).at(-1);
      setEffectiveFrom(toDateTimeLocalValue(latest?.effectiveFrom ?? new Date().toISOString()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load category commission rates.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPolicy();
  }, []);

  const savePolicy = async () => {
    if (!policy) return;
    const parsedDate = new Date(effectiveFrom);
    const rates = Object.fromEntries(policy.categories.map(({ key }) => [key, Number(draftRates[key])]));
    if (!Number.isFinite(parsedDate.getTime())) {
      setError('Choose a valid effective date and time.');
      return;
    }
    if (Object.values(rates).some((val) => !Number.isFinite(val) || val < 0 || val > 50)) {
      setError('Each commission rate must be between 0% and 50%.');
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const updated = await api.saveCommissionRates({ rates, effectiveFrom: parsedDate.toISOString() });
      setPolicy(updated);
      setDraftRates(updated.draftRates);
      setMessage(`Commission rates saved as version ${updated.nextVersion - 1}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save category commission rates.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '0 1.25rem 2rem' }}>
      <section className="card" style={{ padding: '1.25rem', border: '1px solid var(--border-color, #e2e8f0)' }}>
        <h2 style={{ margin: '0 0 0.35rem' }}>Category commission rates</h2>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-muted, #64748b)' }}>
          Rates are assigned automatically by product category. New rates apply to orders placed at or after the effective date; existing orders keep their locked rate.
        </p>
        {loading ? (
          <p>Loading commission policy…</p>
        ) : error && !policy ? (
          <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '0.75rem' }}>
              {policy?.categories.map((cat) => (
                <label key={cat.key} style={{ display: 'grid', gridTemplateColumns: '1fr 90px', alignItems: 'center', gap: '0.65rem' }}>
                  <span>{cat.label}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.1"
                      value={draftRates[cat.key] ?? ''}
                      onChange={(e) => setDraftRates((prev) => ({ ...prev, [cat.key]: Number(e.target.value) }))}
                      aria-label={`${cat.label} commission percentage`}
                      style={{ width: '100%', padding: '0.45rem', border: '1px solid #cbd5e1', borderRadius: 8 }}
                    />
                    <span>%</span>
                  </span>
                </label>
              ))}
            </div>
            <label style={{ display: 'block', marginTop: '1rem' }}>
              <span style={{ display: 'block', marginBottom: '0.35rem', fontWeight: 700 }}>Effective from</span>
              <input
                type="datetime-local"
                required
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                style={{ padding: '0.5rem', border: '1px solid #cbd5e1', borderRadius: 8 }}
              />
            </label>
            {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
            {message && <p role="status" style={{ color: '#15803d' }}>{message}</p>}
            <button type="button" className="button" disabled={saving} onClick={() => void savePolicy()} style={{ marginTop: '1rem' }}>
              {saving ? 'Saving…' : 'Save commission policy'}
            </button>
            {policy?.versions.length ? (
              <div style={{ marginTop: '1.25rem' }}>
                <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>Scheduled and previous versions</h3>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {policy.versions.map((ver) => (
                    <li key={ver.version}>
                      Version {ver.version} · effective {new Date(ver.effectiveFrom).toLocaleString()}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

function SuperAdminRolesPage(): ReactNode {
  const rows: ReactNode[][] = [
    ['Super Admin', 'Platform-wide', 'Global operations and platform configuration', <Link key="access" to="/super-admin">Open workspace</Link>],
    ['City Admin', 'Assigned city', 'City-scoped order operations; cannot grant broader roles', <Link key="access" to="/super-admin/city-administrators">City Admin directory</Link>],
    ['Seller', 'Own account', 'Own products and seller order items', <Link key="access" to="/super-admin/sellers">Seller directory</Link>],
    ['Delivery Partner', 'Own assignments', 'Assigned delivery updates and history', <Link key="access" to="/super-admin/delivery-partners">Partner directory</Link>],
    ['Customer', 'Own account', 'Own profile, addresses, and orders', <Link key="access" to="/super-admin/customers">Customer directory</Link>],
  ];
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow">Management</p><h1>Roles & Permissions</h1><p>Current application roles and their backend-enforced scope. Permissions are not editable from this screen.</p></div></div>
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Role</th><th>Scope</th><th>Current access summary</th><th>Related page</th></tr></thead><tbody>{rows.map((row, index) => <tr key={`${String(row[0])}-${index}`}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>
      </section>
      <p className="super-admin-data-note">The role labels summarize existing route authorization. They are not a configurable permission matrix; server middleware remains authoritative.</p>
    </div>
  );
}

function SuperAdminSecurityPage(): ReactNode {
  const [page, setPage] = useState(1);
  const result = useLoad(() => api.superAdminAuditLogs(page, 20), [page]);
  const affectedRecordLink = (entry: AuditLogEntry): string | null => {
    if (entry.resourceType === 'order') return `/super-admin/orders/${encodeURIComponent(entry.resourceId)}`;
    if (entry.resourceType === 'user' && (entry.action.includes('city_admin') || entry.metadata?.role === 'city_admin')) return `/super-admin/city-administrators/${encodeURIComponent(entry.resourceId)}`;
    if (entry.resourceType === 'user' && entry.metadata?.role === 'seller') return `/super-admin/sellers/${encodeURIComponent(entry.resourceId)}`;
    return null;
  };
  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading"><div><p className="super-admin-eyebrow">Management</p><h1>Security & Audit Logs</h1><p>Recent recorded actions, actor identities, and affected database records.</p></div></div>
      <div className="super-admin-metrics"><SuperAdminMetric label="Audit entries" value={result.data?.pagination.total ?? '—'} icon="security" detail="Persisted audit log records" /></div>
      <section className="super-admin-panel super-admin-order-directory">
        {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading audit logs…" /> : result.data?.data.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Timestamp</th><th>Actor</th><th>Role</th><th>Action</th><th>Affected record</th></tr></thead><tbody>{result.data.data.map((entry) => {
          const target = affectedRecordLink(entry);
          const actor = entry.actorId;
          return <tr key={entry._id}>
            <td>{new Date(entry.createdAt).toLocaleString('en-IN')}</td>
            <td>{actor?.name || actor?.phoneE164 || (entry.actorType === 'system' ? 'System' : 'Unknown')}</td>
            <td>{actor?.role || entry.actorType}</td>
            <td>{entry.action.replaceAll('.', ' ')}</td>
            <td>{target ? <Link to={target}>{entry.resourceType} · {entry.resourceId}</Link> : <span>{entry.resourceType} · {entry.resourceId}</span>}</td>
          </tr>;
        })}</tbody></table></div> : <div className="super-admin-empty">No audit records are available.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
      <p className="super-admin-data-note">The current audit schema does not record IP addresses or a standardized success/result field, so those values are not displayed.</p>
    </div>
  );
}

function SuperAdminOverviewPage(): ReactNode {
  const [days, setDays] = useState(30);
  const result = useLoad(() => api.superAdminOverview(days), [days]);
  useRefreshOnFocus(result.reload);
  const overview = result.data;
  const metrics = overview?.metrics;

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div><p className="super-admin-eyebrow">Dashboard</p><h1>Platform Overview</h1><p>Monitor Quicky operations and platform activity.</p></div>
        <Link className="super-admin-primary-action" to="/super-admin/cities">＋ Manage Cities</Link>
      </div>
      {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      {result.loading ? <Loading label="Loading global overview…" /> : overview && metrics ? (
        <>
          <div className="super-admin-live-caption"><span className="super-admin-live-dot" /> Live database data <span>Updated {new Date(overview.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></div>
          <div className="sa-quick-hero-grid">
            <Link to="/super-admin/support" className="sa-hero-link is-plum">
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', color: '#C7D2FE', textTransform: 'uppercase' }}>
                  City Escalations Desk
                </span>
                <div style={{ fontSize: '18px', fontWeight: 800, marginTop: '3px', color: '#FFFFFF' }}>
                  Support &amp; Area Disputes
                </div>
                <div style={{ fontSize: '12.5px', color: '#E0E7FF', marginTop: '4px', lineHeight: 1.4 }}>
                  Arbitrate City Admin escalations, customer return claims &amp; delivery disputes →
                </div>
              </div>
              <div style={{ fontSize: '26px', backgroundColor: 'rgba(255,255,255,0.14)', padding: '10px 14px', borderRadius: '12px', flexShrink: 0 }}>
                🛡️
              </div>
            </Link>

            <Link to="/super-admin/payouts" className="sa-hero-link is-mint">
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', color: '#8EE3B6', textTransform: 'uppercase' }}>
                  Assisted Payout &amp; Mark Paid Desk
                </span>
                <div style={{ fontSize: '18px', fontWeight: 800, marginTop: '3px', color: '#FFFFFF' }}>
                  Financial Settlements, Refunds &amp; Salaries
                </div>
                <div style={{ fontSize: '12.5px', color: '#D1FAE5', marginTop: '4px', lineHeight: 1.4 }}>
                  One-tap Mark Paid for ₹100/day + ★ City Admins, category-wise Sellers &amp; ₹15/3km + ₹5/km Delivery Partners →
                </div>
              </div>
              <div style={{ fontSize: '26px', backgroundColor: 'rgba(255,255,255,0.14)', padding: '10px 14px', borderRadius: '12px', flexShrink: 0 }}>
                💳
              </div>
            </Link>
          </div>
          <div className="super-admin-metrics">
            <SuperAdminMetric label="Total Orders" value={metrics.totalOrders} icon="orders" />
            <SuperAdminMetric label="Order Value" value={formatMoney(metrics.orderValuePaise)} icon="payments" detail="Non-cancelled order totals · not revenue" />
            <SuperAdminMetric label="Active Customers" value={metrics.activeCustomers} icon="customers" />
            <SuperAdminMetric label="Delivery Partners" value={metrics.activeDeliveryPartners} icon="delivery" />
            <SuperAdminMetric label="Orders Needing Action" value={metrics.ordersNeedingAction} icon="support" />
            <SuperAdminMetric label="Payments to Review" value={metrics.pendingPayments} icon="payments" />
            <SuperAdminMetric label="Unassigned Deliveries" value={metrics.unassignedDeliveryOrders} icon="providers" />
            <SuperAdminMetric label="Low-Stock Items" value={metrics.lowStockItems} icon="products" />
          </div>
          <div className="super-admin-insight-grid">
            <section className="super-admin-panel super-admin-performance">
              <div className="super-admin-panel-heading">
                <div><h2>Order Activity</h2><p>Orders created over time</p></div>
                <select aria-label="Order activity date range" value={days} onChange={(event) => setDays(Number(event.target.value))}>
                  <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
                </select>
              </div>
              <SuperAdminOrdersChart data={overview.ordersOverTime} />
            </section>
            <section className="super-admin-panel super-admin-status-panel">
              <div className="super-admin-panel-heading"><div><h2>Order Status</h2><p>Current fulfilment breakdown</p></div></div>
              <SuperAdminStatusBreakdown statuses={overview.ordersByFulfilmentStatus} />
            </section>
          </div>
          <div className="super-admin-lower-grid">
            <section className="super-admin-panel super-admin-recent-orders">
              <div className="super-admin-panel-heading"><div><h2>Recent Orders</h2><p>Latest orders recorded on the platform</p></div><Link to="/super-admin/orders" className="super-admin-text-link">View all <span aria-hidden="true">→</span></Link></div>
              {overview.recentOrders.length ? <SuperAdminOrderTable orders={overview.recentOrders} /> : <div className="super-admin-empty">No orders have been recorded yet.</div>}
            </section>
            <section className="super-admin-panel super-admin-attention-panel">
              <div className="super-admin-panel-heading"><div><h2>Needs Attention</h2><p>Live work queues and inventory alerts</p></div></div>
              <div className="super-admin-attention-list">
                <Link to="/super-admin/orders?paymentStatus=pending_verification" className="super-admin-attention-row"><span className="super-admin-attention-icon is-amber">₨</span><span><strong>Payments to review</strong><small>Awaiting verification</small></span><b>{metrics.pendingPayments}</b></Link>
                <Link to="/super-admin/orders" className="super-admin-attention-row"><span className="super-admin-attention-icon is-purple">↗</span><span><strong>Orders needing action</strong><small>Open fulfilment work</small></span><b>{metrics.ordersNeedingAction}</b></Link>
                <Link to="/super-admin/orders" className="super-admin-attention-row"><span className="super-admin-attention-icon is-blue">⇄</span><span><strong>Unassigned deliveries</strong><small>Delivery orders without a partner</small></span><b>{metrics.unassignedDeliveryOrders}</b></Link>
                <div className="super-admin-attention-row is-unavailable"><span className="super-admin-attention-icon is-red">!</span><span><strong>Low-stock items</strong><small>Inventory detail page is not available</small></span><b>{metrics.lowStockItems}</b></div>
              </div>
            </section>
          </div>
          <p className="super-admin-data-note">Order value is a sum of non-cancelled order totals; it is not platform revenue, verified collections, or a settlement balance.</p>
        </>
      ) : null}
    </div>
  );
}

function SuperAdminOrdersPage(): ReactNode {
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [queryText, setQueryText] = useState('');
  const [paymentStatus, setPaymentStatus] = useState(() => searchParams.get('paymentStatus') ?? '');
  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (queryText.trim()) query.set('q', queryText.trim());
  if (paymentStatus) query.set('paymentStatus', paymentStatus);
  const result = useLoad(() => api.superAdminOrders(query), [page, queryText, paymentStatus]);
  useRefreshOnFocus(result.reload);

  return (
    <div className="super-admin-page">
      <div className="super-admin-page-heading">
        <div><p className="super-admin-eyebrow">Operations</p><h1>Orders & Assignments</h1><p>Track real-time customer orders, assigned delivery riders, and fulfilment states across all cities.</p></div>
      </div>
      {result.error && <div className="super-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      <section className="super-admin-panel super-admin-order-directory">
        <div className="super-admin-order-tools">
          <label className="super-admin-search"><span aria-hidden="true">⌕</span><input aria-label="Search order reference or customer" placeholder="Search order or customer" value={queryText} onChange={(event) => { setPage(1); setQueryText(event.target.value); }} /></label>
          <select aria-label="Filter by payment status" value={paymentStatus} onChange={(event) => { setPage(1); setPaymentStatus(event.target.value); }}>
            <option value="">All payment states</option><option value="pending_verification">Awaiting review</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option>
          </select>
        </div>
        {result.loading ? <Loading label="Loading orders…" /> : result.data?.data.length ? <SuperAdminOrderTable orders={result.data.data} /> : <div className="super-admin-empty">No orders match these filters.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

function SuperAdminOrderDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const [showReceipts, setShowReceipts] = useState(false);
  const result = useLoad(() => api.adminOrder(id), [id]);
  useRefreshOnFocus(result.reload);
  const order = result.data;
  if (result.loading) return <div className="super-admin-page"><Loading label="Loading order details…" /></div>;
  if (!order) return <div className="super-admin-page"><Notice tone="error">{result.error || 'Order not found.'}</Notice><Link className="super-admin-text-link" to="/super-admin/orders">← Back to orders</Link></div>;
  return (
    <div className="super-admin-page">
      {showReceipts && <OrderReceiptsModal orderId={order._id} scope="super_admin" onClose={() => setShowReceipts(false)} />}
      <div className="super-admin-page-heading">
        <div><p className="super-admin-eyebrow"><Link to="/super-admin/orders">Orders & Assignments</Link> / Order</p><h1>{order.orderReference}</h1><p>{order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : 'Date unavailable'} · {order.items.length} line item(s)</p></div>
        <button type="button" className="super-admin-primary-button" onClick={() => setShowReceipts(true)}>Receipts &amp; Seller Bills (PDF)</button>
      </div>
      <div className="super-admin-metrics">
        <SuperAdminMetric label="Total" value={formatMoney(order.totalPaise)} icon="payments" />
        <SuperAdminMetric label="Payment" value={order.paymentStatus.replaceAll('_', ' ')} icon="payments" detail={order.paymentMethod.toUpperCase()} />
        <SuperAdminMetric label="Fulfilment" value={orderStatusLabel(order.fulfilmentStatus)} icon="orders" />
        <SuperAdminMetric label="Delivery" value={order.deliveryPartner?.name || 'Unassigned'} icon="delivery" />
      </div>
      <div className="super-admin-detail-grid">
        <section className="super-admin-panel super-admin-profile-panel">
          <div className="super-admin-panel-heading"><div><h2>Customer, Seller & Governance</h2><p>Read-only multi-role order participants and locations.</p></div></div>
          <dl className="super-admin-definition-list">
            <div><dt>Customer</dt><dd>{order.customerId ? <Link to={`/super-admin/customers/${order.customerId}`}>{order.customerName}</Link> : order.customerName}</dd></div>
            <div><dt>Customer phone</dt><dd>{order.customerPhoneE164 || order.customerPhone || '—'}</dd></div>
            <div><dt>Seller / SHG</dt><dd>{order.sellerPickup?.sellerId ? <Link to={`/super-admin/sellers/${order.sellerPickup.sellerId}`}>{order.sellerPickup.sellerName}</Link> : order.sellerPickup?.sellerName || '—'}</dd></div>
            <div><dt>Seller pickup address</dt><dd>{order.sellerPickup ? `${order.sellerPickup.address}, ${order.sellerPickup.city}${order.sellerPickup.latitude !== undefined && order.sellerPickup.longitude !== undefined ? ` (${order.sellerPickup.latitude.toFixed(4)}, ${order.sellerPickup.longitude.toFixed(4)})` : ''}` : '—'}</dd></div>
            <div><dt>City</dt><dd>{order.address?.city ? <Link to={`/super-admin/cities/${encodeURIComponent(order.address.city)}`}>{order.address.city}</Link> : 'Pickup'}</dd></div>
            <div><dt>City Admin responsible</dt><dd>{order.cityAdminDetails?.id ? <Link to={`/super-admin/city-admins/${order.cityAdminDetails.id}`}>{order.cityAdminDetails.name}</Link> : order.cityAdminDetails?.name || '—'}{order.cityAdminDetails?.phoneE164 ? ` · ${order.cityAdminDetails.phoneE164}` : ''}</dd></div>
            <div><dt>Locality</dt><dd>{order.address?.locality || '—'}</dd></div>
            <div><dt>Delivery partner</dt><dd>{order.deliveryPartner?.userId ? <Link to={`/super-admin/delivery-partners/${order.deliveryPartner.userId}`}>{order.deliveryPartner.name}</Link> : order.deliveryPartner?.name || 'Not assigned'}{order.deliveryPartner?.distanceKm !== undefined && order.deliveryPartner?.distanceKm !== null ? ` (${order.deliveryPartner.distanceKm} km from Seller)` : ''}</dd></div>
          </dl>
        </section>
        <section className="super-admin-panel super-admin-profile-panel">
          <div className="super-admin-panel-heading"><div><h2>Payment and fulfilment</h2><p>Current states recorded on the order.</p></div></div>
          <dl className="super-admin-definition-list">
            <div><dt>Payment method</dt><dd>{order.paymentMethod.toUpperCase()}</dd></div>
            <div><dt>Payment status</dt><dd><StatusBadge value={order.paymentStatus} /></dd></div>
            <div><dt>Fulfilment method</dt><dd>{order.fulfilmentMethod}</dd></div>
            <div><dt>Fulfilment status</dt><dd><StatusBadge value={order.fulfilmentStatus} /></dd></div>
            <div><dt>Subtotal</dt><dd>{formatMoney(order.subtotalPaise)}</dd></div>
            <div><dt>Delivery fee</dt><dd>{formatMoney(order.deliveryFeePaise)}</dd></div>
          </dl>
        </section>
      </div>
      <section className="super-admin-panel">
        <div className="super-admin-panel-heading"><div><h2>Items</h2><p>Product snapshots recorded when the order was placed.</p></div></div>
        <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr><th>Product</th><th>Quantity</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>{order.items.map((item, index) => <tr key={`${item.productId}-${index}`}><td>{item.productName}</td><td>{item.quantity}</td><td>{formatMoney(item.unitPricePaise)}</td><td>{formatMoney(item.lineTotalPaise)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="super-admin-panel">
        <div className="super-admin-panel-heading"><div><h2>Order activity</h2><p>Recorded fulfilment and payment events.</p></div></div>
        <div className="super-admin-timeline">
          {order.statusHistory?.map((event, index) => <div className="super-admin-timeline-item" key={`${event.status}-${event.changedAt}-${index}`}><span className="super-admin-timeline-dot" /><div><strong>{orderStatusLabel(event.status)}</strong><small>{new Date(event.changedAt).toLocaleString('en-IN')}{event.note ? ` · ${event.note}` : ''}</small></div></div>)}
          {order.paymentEvents?.map((event, index) => <div className="super-admin-timeline-item" key={`payment-${event.createdAt}-${index}`}><span className="super-admin-timeline-dot is-payment" /><div><strong>Payment {event.status.replaceAll('_', ' ')}</strong><small>{new Date(event.createdAt).toLocaleString('en-IN')} · {event.note}</small></div></div>)}
          {!order.statusHistory?.length && !order.paymentEvents?.length && <div className="super-admin-empty">No activity events are recorded on this order.</div>}
        </div>
      </section>
    </div>
  );
}

function SuperAdminIcon({ name }: { name: string }): ReactNode {
  const paths: Record<string, string> = {
    overview: 'M3 3h7v7H3z M14 3h7v4h-7z M14 11h7v10h-7z M3 14h7v7H3z',
    cities: 'M3 21h18 M5 21V7l7-4 7 4v14 M9 9h1 M14 9h1 M9 13h1 M14 13h1 M11 21v-4h2v4',
    administrators: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 8v6 M17 11h6',
    sellers: 'M3 10h18 M5 10l1-6h12l1 6 M5 10v10h14V10 M9 20v-6h6v6',
    products: 'M4 5h16l1 4H3l1-4z M5 9v11h14V9 M9 13h6 M9 17h6',
    orders: 'M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h5',
    delivery: 'M3 6h11v11H3z M14 10h4l3 3v4h-7z M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    providers: 'M12 3v18 M3 12h18 M5.6 5.6l12.8 12.8 M18.4 5.6 5.6 18.4',
    customers: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 8v6',
    support: 'M12 18h.01 M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
    payments: 'M3 6h18v12H3z M3 10h18 M7 15h4',
    refunds: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
    settlements: 'M4 5h16v14H4z M8 9h8 M8 13h5',
    payouts: 'M12 3v13 M7 11l5 5 5-5 M4 21h16',
    compensation: 'M12 2v20 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
    reports: 'M4 19V5 M4 19h17 M8 15l4-4 3 2 5-7',
    settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.6 2.8-.2-.1a1.7 1.7 0 0 0-1.9.3l-.1.1h-3.2l-.1-.2a1.7 1.7 0 0 0-1.7-1l-.2.1-2.8-1.6.1-.2a1.7 1.7 0 0 0-.3-1.9l-.1-.1v-3.2l.2-.1a1.7 1.7 0 0 0 1-1.7l-.1-.2 1.6-2.8.2.1a1.7 1.7 0 0 0 1.9-.3l.1-.1h3.2l.1.2a1.7 1.7 0 0 0 1.7 1l.2-.1 2.8 1.6-.1.2a1.7 1.7 0 0 0 .3 1.9l.1.1v3.2z',
    roles: 'M12 15l-3 1.6.6-3.4-2.5-2.4 3.4-.5L12 7l1.5 3.3 3.4.5-2.5 2.4.6 3.4z M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
    security: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z M9 12l2 2 4-4',
  };
  return <svg className="super-admin-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] ?? paths.overview} /></svg>;
}

function SuperAdminMetric({ label, value, icon, detail }: { label: string; value: string | number; icon: string; detail?: string }): ReactNode {
  return <article className="super-admin-metric"><div className="super-admin-metric-top"><span>{label}</span><SuperAdminIcon name={icon} /></div><strong>{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</strong><small>{detail ?? 'Live database count'}</small></article>;
}

function SuperAdminRecordTable({
  title,
  description,
  empty,
  headers,
  rows,
}: {
  title: string;
  description: string;
  empty: string;
  headers: string[];
  rows: ReactNode[][];
}): ReactNode {
  return (
    <section className="super-admin-panel super-admin-order-directory">
      <div className="super-admin-panel-heading"><div><h2>{title}</h2><p>{description}</p></div></div>
      {rows.length ? <div className="super-admin-table-wrap"><table className="super-admin-table"><thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div> : <div className="super-admin-empty">{empty}</div>}
    </section>
  );
}

function SuperAdminOrdersChart({ data }: { data: Array<{ day: string; count: number }> }): ReactNode {
  if (!data.length) return <div className="super-admin-empty">No order activity is available for this period.</div>;
  const max = Math.max(...data.map(({ count }) => count), 1);
  const points = data.map(({ count }, index) => {
    const x = data.length === 1 ? 300 : 34 + (index / (data.length - 1)) * 532;
    const y = 174 - (count / max) * 142;
    return { x, y, day: data[index].day, count };
  });
  const line = points.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ');
  const area = `${line} L ${points[points.length - 1].x} 182 L ${points[0].x} 182 Z`;
  const labelIndexes = data.length <= 7
    ? data.map((_, index) => index)
    : [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
  return (
    <div className="super-admin-chart">
      <svg viewBox="0 0 600 220" role="img" aria-label={`Orders per day over the last ${data.length} days`}>
        {[40, 85, 130, 175].map((y, index) => <g key={y}><line x1="34" y1={y} x2="566" y2={y} className="super-admin-chart-grid" /><text x="27" y={y + 3} textAnchor="end">{Math.round(max * (3 - index) / 3)}</text></g>)}
        <path d={area} className="super-admin-chart-area" />
        <path d={line} className="super-admin-chart-line" />
        {points.map(({ x, y, day, count }) => <circle key={day} cx={x} cy={y} r={data.length > 10 ? 2.5 : 4} className="super-admin-chart-point"><title>{`${day}: ${count} orders`}</title></circle>)}
        {labelIndexes.map((index) => <text key={index} x={points[index].x} y="210" textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}>{new Date(`${points[index].day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</text>)}
      </svg>
    </div>
  );
}

function SuperAdminStatusBreakdown({ statuses }: { statuses: Array<{ status: string; count: number }> }): ReactNode {
  const total = statuses.reduce((sum, item) => sum + item.count, 0);
  const colors: Record<string, string> = {
    placed: '#d99116', order_confirmed: '#d99116', accepted: '#7351a6', preparing: '#ce6d3d', ready_for_pickup: '#3e81ae',
    delivery_partner_assigned: '#2563eb', out_for_pickup: '#0891b2', picked_up: '#7c3aed',
    out_for_delivery: '#a43d83', delivered: '#21865b', completed: '#597e70', cancelled: '#c4c6ce', delivery_failed: '#d94b4b',
  };
  let offset = 0;
  const segments = statuses.filter(({ count }) => count > 0).map(({ status, count }) => {
    const start = offset;
    offset += total ? (count / total) * 100 : 0;
    return `${colors[status] ?? '#9ca3af'} ${start}% ${offset}%`;
  });
  return (
    <div className="super-admin-status-content">
      {total ? <div className="super-admin-donut" style={{ background: `conic-gradient(${segments.join(', ')})` }} role="img" aria-label={`Fulfilment status breakdown for ${total} orders`}><span><strong>{total.toLocaleString('en-IN')}</strong><small>Orders</small></span></div> : <div className="super-admin-donut is-empty"><span><strong>0</strong><small>Orders</small></span></div>}
      <div className="super-admin-status-legend">
        {statuses.length ? statuses.map(({ status, count }) => <div key={status}><span><i style={{ backgroundColor: colors[status] ?? '#9ca3af' }} />{orderStatusLabel(status)}</span><strong>{count.toLocaleString('en-IN')}</strong></div>) : <p>No fulfilment records yet.</p>}
      </div>
    </div>
  );
}

function renderOrderPaymentBadge(order: {
  paymentMethod: string;
  paymentStatus: string;
  doorstepPayment?: {
    mode?: string;
    remittedToCityAdmin?: boolean;
    remittedReceiptNumber?: string;
    upiUtr?: string;
  };
  fulfilmentStatus?: string;
}): ReactNode {
  const isPrepaid = order.paymentMethod !== 'cash';
  if (isPrepaid) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
        <span style={{
          background: '#dcfce7',
          color: '#15803d',
          fontWeight: 700,
          fontSize: '11px',
          padding: '2px 8px',
          borderRadius: '999px',
          letterSpacing: '0.03em',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px'
        }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#16a34a' }} />
          PREPAID · UPI
        </span>
        <small style={{ color: '#16a34a', fontWeight: 600, fontSize: '11px' }}>Payment Confirmed</small>
      </div>
    );
  }

  const isDigitalDoorstep = order.doorstepPayment?.mode === 'upi_qr' || order.doorstepPayment?.mode === 'prepaid_online';
  const isRemitted = Boolean(order.doorstepPayment?.remittedToCityAdmin);
  const isDelivered = order.fulfilmentStatus === 'delivered' || order.fulfilmentStatus === 'completed';

  if (isDigitalDoorstep) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
        <span style={{
          background: '#e0f2fe',
          color: '#0369a1',
          fontWeight: 700,
          fontSize: '11px',
          padding: '2px 8px',
          borderRadius: '999px',
          letterSpacing: '0.03em',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px'
        }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#0284c7' }} />
          COD · DIGITAL UPI
        </span>
        <small style={{ color: '#0284c7', fontWeight: 600, fontSize: '11px' }}>
          Paid via QR at Doorstep (₹0 Cash)
        </small>
      </div>
    );
  }

  if (isRemitted) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
        <span style={{
          background: '#ede9fe',
          color: '#6d28d9',
          fontWeight: 700,
          fontSize: '11px',
          padding: '2px 8px',
          borderRadius: '999px',
          letterSpacing: '0.03em',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px'
        }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#7c3aed' }} />
          COD · CASH SETTLED
        </span>
        <small style={{ color: '#6d28d9', fontWeight: 600, fontSize: '11px' }}>
          {order.doorstepPayment?.remittedReceiptNumber ? `Voucher: ${order.doorstepPayment.remittedReceiptNumber}` : 'Remitted to Hub'}
        </small>
      </div>
    );
  }

  if (isDelivered) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
        <span style={{
          background: '#fef3c7',
          color: '#b45309',
          fontWeight: 700,
          fontSize: '11px',
          padding: '2px 8px',
          borderRadius: '999px',
          letterSpacing: '0.03em',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px'
        }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#f59e0b' }} />
          COD CASH · WITH FLEET
        </span>
        <small style={{ color: '#d97706', fontWeight: 600, fontSize: '11px' }}>
          Pending Hub Drop (PIN)
        </small>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
      <span style={{
        background: '#f1f5f9',
        color: '#475569',
        fontWeight: 700,
        fontSize: '11px',
        padding: '2px 8px',
        borderRadius: '999px',
        letterSpacing: '0.03em',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px'
      }}>
        COD · DUE ON DELIVERY
      </span>
      <small style={{ color: '#64748b', fontSize: '11px' }}>Collect at Doorstep</small>
    </div>
  );
}

function SuperAdminOrderTable({ orders }: { orders: SuperAdminOrder[] }): ReactNode {
  return (
    <div className="super-admin-table-wrap">
      <table className="super-admin-table">
        <thead><tr><th>Order</th><th>Customer</th><th>Seller</th><th>City & Admin</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th><th>Assigned partner</th><th>Timestamps</th></tr></thead>
        <tbody>{orders.map((order) => (
          <tr key={order._id}>
            <td><Link to={`/super-admin/orders/${order._id}`}>{order.orderReference}</Link><small>{order._id}</small></td>
            <td>{order.customerId ? <Link to={`/super-admin/customers/${order.customerId}`}>{order.customerName}</Link> : order.customerName}</td>
            <td>{order.sellerDetails?.sellerName || order.sellerPickup?.sellerName || '—'}<small>{order.sellerDetails?.phoneE164 || order.sellerPickup?.phoneE164 || ''}</small></td>
            <td>
              {order.address?.city ? <Link to={`/super-admin/cities/${encodeURIComponent(order.address.city)}`}>{order.address.city}</Link> : 'Pickup'}
              <small>{order.cityAdminDetails?.name ? `Admin: ${order.cityAdminDetails.name}` : '—'}</small>
            </td>
            <td className="super-admin-order-items">{order.items.map((item) => item.productName).slice(0, 2).join(', ')}{order.items.length > 2 ? ` +${order.items.length - 2}` : ''}</td>
            <td>{formatMoney(order.totalPaise)}</td>
            <td>{renderOrderPaymentBadge(order)}</td>
            <td><span className={`super-admin-status-badge status-${order.fulfilmentStatus}`}>{orderStatusLabel(order.fulfilmentStatus)}</span></td>
            <td>
              {order.deliveryPartner?.userId ? <Link to={`/super-admin/delivery-partners/${order.deliveryPartner.userId}`}>{order.deliveryPartner.name}</Link> : order.deliveryPartner?.name || '—'}
              {order.deliveryPartner?.distanceKm !== undefined && order.deliveryPartner?.distanceKm !== null && <small>{order.deliveryPartner.distanceKm} km from Seller</small>}
            </td>
            <td>
              <small>Placed: {new Date(order.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</small>
              {order.updatedAt && <small>Updated: {new Date(order.updatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</small>}
            </td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function CityAdminGate({ children }: { children: ReactNode }): ReactNode {
  const { user, ready } = useAuth();
  const location = useLocation();

  if (!ready) return <div className="page-container"><Loading label="Checking your session…" /></div>;
  if (!user) {
    return <div className="page-container narrow"><PageIntro eyebrow="Protected workspace" title="City Admin sign-in required" description="Sign in with the account assigned to this city." /><Link to="/sign-in" state={{ from: location.pathname }} className="button">Sign in</Link></div>;
  }
  if (user.role !== 'city_admin') {
    return <div className="page-container narrow"><Notice tone="error">This workspace requires a City Admin account. Other role permissions cannot access this city dashboard.</Notice><Link to="/" className="button button-outline">Return to the store</Link></div>;
  }
  if (!user.assignedCity) {
    return <div className="page-container narrow"><Notice tone="error">This account has no assigned city. Contact a Super Admin to configure its city scope.</Notice></div>;
  }
  return <CityAdminLayout>{children}</CityAdminLayout>;
}

const cityAdminNavGroups = [
  { label: 'Main', items: [{ label: 'Overview', icon: 'overview', path: '/city-admin' }] },
  {
    label: 'Local Operations',
    items: [
      { label: 'My Service Zones', icon: 'cities', path: '/city-admin/service-zones' },
      { label: 'Sellers & Shops', icon: 'sellers', path: '/city-admin/sellers' },
      { label: 'Products & Inventory', icon: 'products', path: '/city-admin/products' },
      { label: 'Orders & Assignments', icon: 'orders', path: '/city-admin/orders' },
      { label: 'Cash Remittance Desk', icon: 'payments', path: '/city-admin/remittance' },
      { label: 'Daily Cash & Settlement', icon: 'payments', path: '/city-admin/cash-settlement' },
      { label: 'Delivery Partners', icon: 'delivery', path: '/city-admin/delivery-partners' },
      { label: 'Reports & Closing', icon: 'overview', path: '/city-admin/reports' },
    ],
  },
  {
    label: 'Account',
    items: [
      { label: 'Notifications', icon: 'support', path: '/city-admin/notifications' },
      { label: 'My Performance & Pay', icon: 'payments', path: '/city-admin/remuneration' },
      { label: 'My Profile', icon: 'roles', path: '/city-admin/profile' },
    ],
  },
];

function computeDistanceKm(
  lat1?: number,
  lon1?: number,
  lat2?: number,
  lon2?: number,
): number | null {
  if (
    typeof lat1 !== 'number' || !Number.isFinite(lat1) ||
    typeof lon1 !== 'number' || !Number.isFinite(lon1) ||
    typeof lat2 !== 'number' || !Number.isFinite(lat2) ||
    typeof lon2 !== 'number' || !Number.isFinite(lon2)
  ) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

function partnerAvailabilityBadge(partner: CityAdminDeliveryPartner): string {
  if (!partner.isOnline || partner.availabilityStatus === 'offline') return 'OFFLINE';
  if (partner.availabilityStatus === 'busy' || partner.activeDeliveries > 0) return 'ONLINE · ON DELIVERY';
  return 'ONLINE & AVAILABLE';
}

function CityAdminLayout({ children }: { children: ReactNode }): ReactNode {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme || localStorage.getItem('quicky-theme') || 'light');
  useEffect(() => {
    const syncTheme = () => {
      const active = document.documentElement.dataset.theme || localStorage.getItem('quicky-theme') || 'light';
      setTheme(active);
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  const handleSetTheme = useCallback((next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('quicky-theme', next);
      localStorage.setItem('esakhi-theme', next);
    } catch {
      // ignore storage errors
    }
  }, []);
  const displayName = user?.name || 'City Administrator';
  const readyPickupQuery = useMemo(() => new URLSearchParams({ page: '1', limit: '20', fulfilmentStatus: 'ready_for_pickup', unassignedOnly: 'true' }), []);
  const readyOrders = useLoad(() => api.cityAdminOrders(readyPickupQuery), [user?.id, user?.assignedCity]);
  const workNotifications = useLoad(() => api.cityAdminNotifications(), [user?.id, user?.assignedCity]);
  const [dismissedReadyIds, setDismissedReadyIds] = useState<string[]>([]);
  const [manualPopupOpen, setManualPopupOpen] = useState(false);
  const [selectedPartners, setSelectedPartners] = useState<Record<string, string>>({});
  const [assigningOrderId, setAssigningOrderId] = useState('');
  const [popupError, setPopupError] = useState('');
  const [popupMessage, setPopupMessage] = useState('');

  const unassignedReadyOrders = readyOrders.data?.data ?? [];
  const hasNewReadyOrder = unassignedReadyOrders.some((order) => !dismissedReadyIds.includes(order._id));
  const showReadyPopup = manualPopupOpen || hasNewReadyOrder;
  const totalPendingWorkCount = workNotifications.data?.totalUnread ?? 0;
  const routeBadgeCounts = workNotifications.data?.countsByRoute ?? {};

  // Only fetch the delivery partner directory when the Ready-for-Pickup assignment popup is actually open
  const readyPartners = useLoad(
    () =>
      showReadyPopup
        ? api.cityAdminDeliveryPartners(1, 100)
        : Promise.resolve({ data: [] as CityAdminDeliveryPartner[], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } }),
    [user?.id, user?.assignedCity, showReadyPopup],
  );

  useEffect(() => {
    const refreshReady = () => {
      if (document.hidden) return;
      void readyOrders.reload(false);
      void workNotifications.reload(false);
      if (showReadyPopup) {
        void readyPartners.reload(false);
      }
    };
    const timer = window.setInterval(refreshReady, 25_000);
    window.addEventListener('city-admin-order-updated', refreshReady);
    window.addEventListener('city-admin-work-updated', refreshReady);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('city-admin-order-updated', refreshReady);
      window.removeEventListener('city-admin-work-updated', refreshReady);
    };
  }, [readyOrders.reload, workNotifications.reload, readyPartners.reload, showReadyPopup]);

  const activeCityPartners = (readyPartners.data?.data ?? []).filter((partner) => partner.status === 'active');

  function getEligiblePartnersForOrder(order: CityAdminOrder): Array<CityAdminDeliveryPartner & { computedDistanceKm: number | null }> {
    const orderLocality = order.address?.locality ?? '';
    const sellerLat = order.sellerPickup?.latitude ?? 23.8388;
    const sellerLng = order.sellerPickup?.longitude ?? 79.4422;
    return activeCityPartners
      .filter((partner) =>
        (!orderLocality || !partner.serviceableLocalities?.length || partner.serviceableLocalities.some((loc) => loc.toLocaleLowerCase() === orderLocality.toLocaleLowerCase()))
        && partner.isOnline !== false
        && partner.availabilityStatus === 'available',
      )
      .map((partner) => ({
        ...partner,
        computedDistanceKm: computeDistanceKm(
          sellerLat,
          sellerLng,
          partner.currentLocation?.latitude,
          partner.currentLocation?.longitude,
        ) ?? partner.distanceKm ?? null,
      }))
      .sort((a, b) => (a.computedDistanceKm ?? 9999) - (b.computedDistanceKm ?? 9999));
  }

  async function assignPartnerFromPopup(order: CityAdminOrder): Promise<void> {
    const eligibleForOrder = getEligiblePartnersForOrder(order);
    const chosenPartnerId = selectedPartners[order._id] || eligibleForOrder[0]?._id || '';
    if (!chosenPartnerId) {
      setPopupError('Please select an ONLINE & AVAILABLE delivery partner to assign.');
      return;
    }
    setAssigningOrderId(order._id);
    setPopupError('');
    setPopupMessage('');
    try {
      await api.assignCityAdminDeliveryPartner(order._id, { partnerId: chosenPartnerId });
      const chosenPartner = eligibleForOrder.find((p) => p._id === chosenPartnerId);
      const partnerName = chosenPartner?.name || 'Delivery Partner';
      const distText = chosenPartner?.computedDistanceKm !== null && chosenPartner?.computedDistanceKm !== undefined
        ? ` (${chosenPartner.computedDistanceKm} km from Seller)`
        : '';
      setPopupMessage(`Assigned ${partnerName}${distText} to order #${order.orderReference}! Status is now DELIVERY_PARTNER_ASSIGNED.`);
      await Promise.all([readyOrders.reload(false), readyPartners.reload(false)]);
      window.dispatchEvent(new Event('city-admin-order-updated'));
    } catch (cause) {
      setPopupError(displayError(cause));
    } finally {
      setAssigningOrderId('');
    }
  }

  function closeReadyPopup(): void {
    setManualPopupOpen(false);
    setDismissedReadyIds(unassignedReadyOrders.map((order) => order._id));
  }

  async function handleSignOut(): Promise<void> {
    await signOut();
    navigate('/');
  }

  function submitSearch(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const query = new URLSearchParams();
    if (search.trim()) query.set('q', search.trim());
    navigate(`/city-admin/orders${query.size ? `?${query}` : ''}`);
  }

  return (
    <div className="city-admin-shell">
      {mobileOpen && <button className="city-admin-backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`city-admin-sidebar${mobileOpen ? ' is-open' : ''}`}>
        <Link to="/city-admin" className="city-admin-brand">
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1 }}>
            <QuickyLogo theme="dark" height={24} />
            <span className="city-admin-brand-sub">CITY ADMIN</span>
          </div>
        </Link>
        <div className="city-admin-assigned-city"><span>ASSIGNED CITY</span><strong>{user?.assignedCity}</strong><small>City Admin scope</small></div>
        <nav className="city-admin-nav" aria-label="City Admin navigation">
          {cityAdminNavGroups.map((group) => (
            <div className="city-admin-nav-group" key={group.label}>
              <span className="city-admin-nav-label">{group.label}</span>
              {group.items.map((item) => {
                const badgeCount = item.path ? (routeBadgeCounts[item.path] ?? 0) : 0;
                const isNotifLink = item.path === '/city-admin/notifications';
                return item.path ? (
                  <NavLink to={item.path} end={item.path === '/city-admin'} key={item.label} onClick={() => setMobileOpen(false)}>
                    <SuperAdminIcon name={item.icon} />
                    <span>{item.label}</span>
                    {badgeCount > 0 && (
                      <span
                        className={`city-admin-nav-badge${isNotifLink ? '' : ' is-amber'}`}
                        title={`${badgeCount} pending item${badgeCount === 1 ? '' : 's'} awaiting City Admin action`}
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </NavLink>
                ) : (
                  <span className="city-admin-nav-disabled" key={item.label} aria-disabled="true" title={`${item.label} is not available yet`}>
                    <SuperAdminIcon name={item.icon} /><span>{item.label}</span><small>Planned</small>
                  </span>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="city-admin-user">
          <span className="city-admin-avatar">{displayName.slice(0, 1).toUpperCase()}</span>
          <span>
            <strong>{displayName}</strong>
            <small>City Administrator</small>
          </span>
          <button onClick={() => void handleSignOut()} aria-label="Sign out" title="Sign out">↗</button>
        </div>
      </aside>
      <main className="city-admin-main">
        <header className="city-admin-topbar">
          <div className="city-admin-topbar-leading">
            <button className="city-admin-menu-toggle" onClick={() => setMobileOpen((open) => !open)} aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}>☰</button>
            <form className="city-admin-search" onSubmit={submitSearch}><span aria-hidden="true">⌕</span><input aria-label="Search orders" placeholder="Search orders, customers…" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌘ K</kbd></form>
          </div>
          <div className="city-admin-topbar-actions">
            {totalPendingWorkCount > 0 && (
              <Link to="/city-admin/notifications" className="city-admin-notif-pill" title="View all pending City Admin work items">
                <span aria-hidden="true">🔔</span>
                <span>{totalPendingWorkCount} Pending Work</span>
              </Link>
            )}
            {unassignedReadyOrders.length > 0 && (
              <button
                type="button"
                className="city-admin-primary-button"
                onClick={() => { setPopupError(''); setPopupMessage(''); setManualPopupOpen(true); }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', padding: '0.4rem 0.85rem', fontSize: '0.8rem', borderRadius: '6px' }}
              >
                <span aria-hidden="true">🔔</span> Ready for Pickup ({unassignedReadyOrders.length}) — Assign Partner
              </button>
            )}
            <QuickyThemeToggle theme={theme} onChange={handleSetTheme} />
            <span className="city-admin-live-badge">
              <span className="pulse-dot-green" style={{ width: '7px', height: '7px' }} />
              Live Operations · {user?.assignedCity ?? 'Damoh'}
            </span>
            <button className="city-admin-mobile-signout" onClick={() => void handleSignOut()}>Sign out</button>
          </div>
        </header>
        {popupMessage && !showReadyPopup && (
          <div style={{ margin: '1rem 1.5rem 0' }}>
            <Notice tone="success">{popupMessage}</Notice>
          </div>
        )}
        {showReadyPopup && (
          <div
            className="city-admin-ready-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="city-admin-ready-popup-title"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1200,
              background: 'rgba(28, 16, 24, 0.58)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1.25rem',
            }}
          >
            <div
              className="city-admin-panel city-admin-ready-modal"
              style={{
                width: '100%',
                maxWidth: '680px',
                maxHeight: '88vh',
                overflowY: 'auto',
                background: 'var(--ca-surface, #fff)',
                borderRadius: '18px',
                padding: '1.5rem',
                boxShadow: '0 24px 60px rgba(25, 10, 20, 0.28)',
                border: '2px solid var(--ca-plum, #5B3FD9)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1rem' }}>
                <div>
                  <p className="city-admin-eyebrow" style={{ color: 'var(--ca-plum, #5B3FD9)', fontWeight: 700 }}>🔔 SELLER READY FOR PICKUP NOTIFICATION</p>
                  <h2 id="city-admin-ready-popup-title" style={{ margin: '0.25rem 0', fontSize: '1.35rem' }}>
                    {unassignedReadyOrders.length
                      ? `Order Ready for Pickup — Assign a Delivery Partner (${unassignedReadyOrders.length})`
                      : 'All Ready-for-Pickup Orders Assigned'}
                  </h2>
                  <p style={{ margin: 0, color: 'var(--ca-muted, #6a5864)', fontSize: '0.92rem' }}>
                    The seller has packed and marked the order as <strong>Ready for pickup</strong>. Select and assign a suitable delivery partner below.
                  </p>
                </div>
                <button
                  type="button"
                  className="city-admin-secondary-button"
                  onClick={closeReadyPopup}
                  aria-label="Close popup"
                >
                  Close ✕
                </button>
              </div>
              {popupError && <div className="city-admin-error" role="alert" style={{ marginBottom: '0.85rem' }}>{popupError}</div>}
              {popupMessage && <div style={{ marginBottom: '0.85rem' }}><Notice tone="success">{popupMessage}</Notice></div>}
              {unassignedReadyOrders.length === 0 ? (
                <div className="city-admin-empty">No orders are currently awaiting delivery partner assignment in Ready for Pickup status.</div>
              ) : (
                <div style={{ display: 'grid', gap: '1rem' }}>
                  {unassignedReadyOrders.map((order) => {
                    const orderLocality = order.address?.locality ?? '';
                    const eligibleForOrder = getEligiblePartnersForOrder(order);
                    const currentPartnerId = selectedPartners[order._id] ?? eligibleForOrder[0]?._id ?? '';
                    return (
                      <article
                        key={order._id}
                        style={{
                          border: '1px solid var(--ca-border-strong, rgba(107, 33, 92, 0.2))',
                          borderRadius: '14px',
                          padding: '1.1rem',
                          background: 'var(--ca-surface-subtle, #fdf9fc)',
                          display: 'grid',
                          gap: '0.85rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                          <div>
                            <strong style={{ fontSize: '1.05rem' }}>#{order.orderReference}</strong>
                            <span style={{ marginLeft: '0.6rem' }}><StatusBadge value={order.fulfilmentStatus} fulfilmentMethod="delivery" /></span>
                          </div>
                          <strong>{formatMoney(order.totalPaise)} ({order.paymentMethod === 'cash' ? 'COD' : 'UPI'})</strong>
                        </div>
                        <div style={{ display: 'grid', gap: '0.35rem', fontSize: '0.9rem' }}>
                          <div><strong>Items:</strong> {order.items.map((item) => `${item.productName}${item.quantity ? ` × ${item.quantity}` : ''}`).join(', ')}</div>
                          <div>
                            <strong>Seller Pickup (Origin):</strong> {order.sellerPickup?.sellerName || Array.from(new Set(order.items.map((item) => item.sellerName).filter(Boolean))).join(', ') || 'Assigned Seller'}
                            {order.sellerPickup?.address ? ` — ${order.sellerPickup.address}, ${order.sellerPickup.city}` : ''}
                            {order.sellerPickup?.latitude !== undefined && order.sellerPickup?.longitude !== undefined ? ` (GPS: ${order.sellerPickup.latitude.toFixed(4)}, ${order.sellerPickup.longitude.toFixed(4)})` : ''}
                          </div>
                          <div><strong>Customer Drop-off (Destination):</strong> {order.customerName}{order.customerPhoneE164 ? ` · ${order.customerPhoneE164}` : ''} — {order.address?.formattedAddress || [order.address?.addressLine1, order.address?.locality, order.address?.city, order.address?.postalCode].filter(Boolean).join(', ') || 'Damoh'}{order.address?.latitude !== undefined && order.address?.longitude !== undefined ? ` (GPS: ${order.address.latitude.toFixed(4)}, ${order.address.longitude.toFixed(4)})` : ''}</div>
                        </div>
                        {eligibleForOrder.length > 0 ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end', paddingTop: '0.4rem' }}>
                            <label className="field" style={{ flex: '1 1 280px', margin: 0 }}>
                              <span style={{ fontWeight: 600 }}>Nearest ONLINE & AVAILABLE Partner ({orderLocality || user?.assignedCity})</span>
                              <select
                                aria-label={`Select delivery partner for order ${order.orderReference}`}
                                value={currentPartnerId}
                                onChange={(event) => setSelectedPartners((prev) => ({ ...prev, [order._id]: event.target.value }))}
                              >
                                {eligibleForOrder.map((partner, idx) => (
                                  <option key={partner._id} value={partner._id}>
                                    {idx === 0 ? '★ Nearest: ' : ''}{partner.name || 'Delivery Partner'} · {partner.computedDistanceKm !== null ? `${partner.computedDistanceKm} km from Seller` : 'In city'} · ONLINE & AVAILABLE · {partner.phoneE164}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <button
                              type="button"
                              className="city-admin-primary-button"
                              disabled={assigningOrderId === order._id || !currentPartnerId}
                              onClick={() => void assignPartnerFromPopup(order)}
                            >
                              {assigningOrderId === order._id ? 'Assigning…' : 'Assign Delivery Partner'}
                            </button>
                            <Link
                              to={`/city-admin/orders/${order._id}`}
                              className="city-admin-secondary-button"
                              onClick={closeReadyPopup}
                            >
                              View Order Details
                            </Link>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                            <span style={{ color: 'var(--ca-red-text, #a12626)', fontSize: '0.9rem' }}>
                              No ONLINE & AVAILABLE delivery partner is currently free in {orderLocality || user?.assignedCity}.
                            </span>
                            <Link to="/city-admin/delivery-partners" className="city-admin-secondary-button" onClick={closeReadyPopup}>
                              Check Partner Availability →
                            </Link>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

function CityAdminDashboardPage(): ReactNode {
  const [raiseTicketModalOpen, setRaiseTicketModalOpen] = useState(false);
  const result = useLoad(() => api.cityAdminDashboard());
  const tickets = useLoad(() => api.cityAdminSupportTickets(), []);
  useRefreshOnFocus(result.reload);
  useRefreshOnFocus(tickets.reload, 60_000);
  const dashboard = result.data;
  useEffect(() => {
    const refresh = () => {
      void result.reload(false);
    };
    window.addEventListener('city-admin-order-updated', refresh);
    return () => window.removeEventListener('city-admin-order-updated', refresh);
  }, [result.reload]);
  const metrics = dashboard?.metrics;
  const partnerAppsCount = metrics?.partnerApplications ?? 0;
  const openTicketsCount = metrics?.openSupportTickets ?? 0;

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">{dashboard?.city ? `${dashboard.city} CITY OPERATIONS` : 'CITY OPERATIONS'}</p>
          <h1>City Operations Overview</h1>
          <p>Monitor city-scoped orders and delivery activity for your assigned city.</p>
        </div>
        <div className="city-admin-page-actions">
          <button
            className="city-admin-secondary-button"
            type="button"
            onClick={() => setRaiseTicketModalOpen(true)}
          >
            📢 Escalate to Super Admin
          </button>
          <Link className="city-admin-primary-button" to="/city-admin/orders">
            View all orders <span aria-hidden="true">›</span>
          </Link>
        </div>
      </div>
      {result.error && <div className="city-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      {raiseTicketModalOpen && (
        <CityAdminRaiseTicketModal isOpen={raiseTicketModalOpen} onClose={() => setRaiseTicketModalOpen(false)} onSubmitted={() => void result.reload(false)} />
      )}
      {result.loading ? <Loading label="Loading city operations…" /> : dashboard && metrics ? (
        (() => {
          const pendingSellerConfirm = (metrics as any).pendingSellerConfirmation ?? 0;
          const waitingForAllSellers = (metrics as any).waitingForAllSellers ?? 0;
          const awaitingAssignment = metrics.awaitingAssignment ?? 0;
          const pendingSellerApprovals = metrics.sellerApplicationsToReview ?? 0;
          const pendingProductApprovals = (metrics as any).pendingProductApprovals ?? 0;
          const pendingReturnRequests = (metrics as any).pendingReturnRequests ?? 0;
          const pendingRefundApprovals = (metrics as any).pendingRefundApprovals ?? 0;
          const totalZeroTargetPending =
            pendingSellerConfirm +
            waitingForAllSellers +
            awaitingAssignment +
            pendingSellerApprovals +
            pendingProductApprovals +
            partnerAppsCount +
            pendingReturnRequests +
            pendingRefundApprovals +
            openTicketsCount;
          const cancelledCount = (metrics as any).cancelledOrders ?? 0;
          const failedCount = (metrics as any).failedOrders ?? 0;
          const totalInProgress =
            ((metrics as any).ordersPreparing ?? 0) +
            ((metrics as any).partnerAssigned ?? 0) +
            (metrics.outForDelivery ?? 0);

          return (
            <>
              {/* Quick Guide Legend so City Admin knows instantly what each metric goal means */}
              <div className="ca-metric-legend" role="note" aria-label="Metric goal guide">
                <span className="ca-metric-legend-title">How to read these numbers:</span>
                <span className="ca-legend-pill is-zero">🎯 Target: 0 — Action Queues (clear to 0)</span>
                <span className="ca-legend-pill is-positive">📈 Plus (+) — Growth &amp; Delivered (higher is better)</span>
                <span className="ca-legend-pill is-live">🔄 Live Pipeline — Active Orders in Progress</span>
                <span className="ca-legend-pill is-negative">⚠️ Minus (−) — Losses &amp; Failures (keep as low as possible)</span>
              </div>

              {/* 1. ACTION QUEUES — KEEP AT ZERO */}
              <section className="ca-metric-section" aria-label="Action queues to keep at zero">
                <div className="ca-metric-section-header">
                  <div className="ca-metric-section-title">
                    <h2>🎯 Action Needed — Keep at 0</h2>
                    <span>Work queues &amp; approvals that should be cleared down to zero</span>
                  </div>
                  <span className={`ca-legend-pill ${totalZeroTargetPending > 0 ? 'is-zero' : 'is-positive'}`}>
                    {totalZeroTargetPending > 0
                      ? `⚡ ${totalZeroTargetPending} item${totalZeroTargetPending === 1 ? '' : 's'} need action`
                      : '✓ All Clear (0 pending)'}
                  </span>
                </div>
                <div className="city-admin-metrics">
                  <CityAdminMetric label="Pending Seller Confirm" value={pendingSellerConfirm} icon="orders" category="zero" hint="Keep at 0 · Seller 10m SLA" to="/city-admin/orders?fulfilmentStatus=placed" />
                  <CityAdminMetric label="Waiting for All Sellers" value={waitingForAllSellers} icon="sellers" category="zero" hint="Keep at 0 · Multi-shop hold" to="/city-admin/orders?fulfilmentStatus=preparing" />
                  <CityAdminMetric label="Ready for Assignment" value={awaitingAssignment} icon="delivery" category="zero" hint="Keep at 0 · Assign rider now" to="/city-admin/orders?unassignedOnly=true" />
                  <CityAdminMetric label="Pending Seller Approvals" value={pendingSellerApprovals} icon="sellers" category="zero" hint="Keep at 0 · Verify shops" to="/city-admin/sellers?tab=approvals" />
                  <CityAdminMetric label="Pending Product Approvals" value={pendingProductApprovals} icon="products" category="zero" hint="Keep at 0 · Review listings" to="/city-admin/products" />
                  <CityAdminMetric label="Partner Verifications" value={partnerAppsCount} icon="administrators" category="zero" hint="Keep at 0 · Onboard riders" to="/city-admin/delivery-partners" />
                  <CityAdminMetric label="Pending Return Requests" value={pendingReturnRequests} icon="refunds" category="zero" hint="Keep at 0 · Review returns" to="/city-admin/orders?fulfilmentStatus=return_requested" />
                  <CityAdminMetric label="Pending Refund Approvals" value={pendingRefundApprovals} icon="payments" category="zero" hint="Keep at 0 · Release refunds" to="/city-admin/orders?fulfilmentStatus=return_delivered_to_seller" />
                  <CityAdminMetric label="Unresolved Complaints" value={openTicketsCount} icon="support" category="zero" hint="Keep at 0 · Resolve tickets" to="/city-admin/notifications" />
                </div>
              </section>

              {/* 2. POSITIVE / GROWTH METRICS — HIGHER IS BETTER (+) */}
              <section className="ca-metric-section" aria-label="Growth and completed orders">
                <div className="ca-metric-section-header">
                  <div className="ca-metric-section-title">
                    <h2>📈 Plus (+) Category — Growth &amp; Completed</h2>
                    <span>Good metrics — higher numbers mean stronger city sales &amp; fulfilment</span>
                  </div>
                  <span className="ca-legend-pill is-positive">+ Higher is better</span>
                </div>
                <div className="city-admin-metrics">
                  <CityAdminMetric label="Today’s Orders" value={metrics.todayOrders} icon="orders" category="positive" hint="+ Grow daily orders" to="/city-admin/orders" />
                  <CityAdminMetric label="Total Orders" value={(metrics as any).totalOrders ?? metrics.todayOrders} icon="orders" category="positive" hint="+ Total city volume" to="/city-admin/orders" />
                  <CityAdminMetric label="Delivered Today" value={metrics.deliveredToday} icon="overview" category="positive" hint="+ Completed today" to="/city-admin/orders?fulfilmentStatus=delivered" />
                  <CityAdminMetric label="Total Delivered" value={(metrics as any).deliveredTotal ?? metrics.deliveredToday} icon="overview" category="positive" hint="+ Total fulfilled" to="/city-admin/orders?fulfilmentStatus=delivered" />
                </div>
              </section>

              {/* 3. LIVE IN-PROGRESS PIPELINE */}
              <section className="ca-metric-section" aria-label="Live active delivery pipeline">
                <div className="ca-metric-section-header">
                  <div className="ca-metric-section-title">
                    <h2>🔄 Live Pipeline — Orders Currently Moving</h2>
                    <span>Normal active orders being packed, picked up, or delivered right now</span>
                  </div>
                  <span className="ca-legend-pill is-live">● {totalInProgress} in progress</span>
                </div>
                <div className="city-admin-metrics">
                  <CityAdminMetric label="Orders Preparing" value={(metrics as any).ordersPreparing ?? 0} icon="orders" category="live" hint="● Packing at seller shop" to="/city-admin/orders?fulfilmentStatus=preparing" />
                  <CityAdminMetric label="Partner Assigned" value={(metrics as any).partnerAssigned ?? 0} icon="delivery" category="live" hint="● Rider heading to pickup" to="/city-admin/orders?fulfilmentStatus=delivery_partner_assigned" />
                  <CityAdminMetric label="Out for Delivery" value={metrics.outForDelivery} icon="providers" category="live" hint="● On the way to customer" to="/city-admin/orders?fulfilmentStatus=out_for_delivery" />
                </div>
              </section>

              {/* 4. NEGATIVE / LOSS METRICS — MINIMIZE (−) */}
              <section className="ca-metric-section" aria-label="Cancelled and failed orders to minimize">
                <div className="ca-metric-section-header">
                  <div className="ca-metric-section-title">
                    <h2>⚠️ Minus (−) Category — Exceptions &amp; Losses</h2>
                    <span>Negative metrics — monitor closely and keep as low as possible</span>
                  </div>
                  <span className={`ca-legend-pill ${cancelledCount + failedCount > 0 ? 'is-negative' : 'is-positive'}`}>
                    {cancelledCount + failedCount > 0
                      ? `− ${cancelledCount + failedCount} exception${cancelledCount + failedCount === 1 ? '' : 's'}`
                      : '✓ Zero exceptions'}
                  </span>
                </div>
                <div className="city-admin-metrics">
                  <CityAdminMetric label="Cancelled Orders" value={cancelledCount} icon="orders" category="negative" hint="− Keep cancellations low" to="/city-admin/orders?fulfilmentStatus=cancelled" />
                  <CityAdminMetric label="Failed Orders" value={failedCount} icon="orders" category="negative" hint="− Keep at 0 (delivery failed)" to="/city-admin/orders?fulfilmentStatus=delivery_failed" />
                </div>
              </section>

          <div className="city-admin-insight-grid">
            <section className="city-admin-panel">
              <div className="city-admin-panel-heading"><div><h2>Daily order trend</h2><p>Orders received over the last 7 days</p></div><span className="city-admin-period">Last 7 days</span></div>
              <SuperAdminOrdersChart data={dashboard.ordersOverTime} />
            </section>
            <section className="city-admin-panel">
              <div className="city-admin-panel-heading"><div><h2>Order status</h2><p>Today’s {metrics.todayOrders.toLocaleString('en-IN')} city orders</p></div></div>
              <SuperAdminStatusBreakdown statuses={dashboard.ordersByStatus} />
            </section>
          </div>

          <div className="city-admin-lower-grid">
            <section className="city-admin-panel city-admin-recent">
              <div className="city-admin-panel-heading"><div><h2>Recent orders</h2><p>Latest marketplace orders in {dashboard.city}</p></div><Link to="/city-admin/orders">View all <span aria-hidden="true">→</span></Link></div>
              {dashboard.recentOrders.length ? <CityAdminOrderTable orders={dashboard.recentOrders} /> : <div className="city-admin-empty">No orders have been recorded for this city yet.</div>}
            </section>
            <section className="city-admin-panel">
              <div className="city-admin-panel-heading">
                <div>
                  <h2>Assignment exceptions</h2>
                  <p>Orders needing manual attention</p>
                </div>
                <Link to="/city-admin/orders?unassignedOnly=true">View queue</Link>
              </div>
              {dashboard.assignmentExceptions.length ? (
                <div className="city-admin-exceptions">
                  {dashboard.assignmentExceptions.map((exception) => (
                    <div className="city-admin-exception" key={exception._id}>
                      <span className="city-admin-exception-mark">!</span>
                      <span>
                        <Link to={`/city-admin/orders/${exception._id}`}>
                          <strong>#{exception.orderReference} · {exception.fulfilmentStatus === 'ready_for_pickup' ? 'Ready for pickup — Assign partner' : 'Awaiting assignment'}</strong>
                        </Link>
                        <small>{exception.address?.locality ?? 'Locality not recorded'} · Created {formatElapsed(exception.createdAt)} ago</small>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="city-admin-empty">No unassigned delivery orders need attention.</div>
              )}
              <div className="city-admin-queue-summary">
                <Link to="/city-admin/orders?paymentStatus=pending_verification"><span>Payments awaiting review</span><strong>{metrics.paymentsToReview}</strong></Link>
                <Link to="/city-admin/orders"><span>Orders needing fulfilment action</span><strong>{metrics.ordersNeedingAction}</strong></Link>
              </div>
            </section>
          </div>

          {/* Operational Support Tickets & Super Admin Escalations */}
          <section className="city-admin-panel" style={{ marginTop: '20px' }}>
            <div className="city-admin-panel-heading">
              <div>
                <h2>City Support Tickets &amp; Super Admin Escalations</h2>
                <p>Track disputes, claims, and policy escalations raised with Super Admin.</p>
              </div>
              <button
                type="button"
                className="city-admin-secondary-button"
                style={{ fontSize: '12px' }}
                onClick={() => setRaiseTicketModalOpen(true)}
              >
                + New Ticket
              </button>
            </div>
            {tickets.loading ? (
              <Loading label="Loading support tickets…" />
            ) : tickets.data?.length ? (
              <div className="city-admin-table-wrap">
                <table className="city-admin-table">
                  <thead>
                    <tr>
                      <th>Ticket Ref</th>
                      <th>Category</th>
                      <th>Priority</th>
                      <th>Subject</th>
                      <th>Status</th>
                      <th>Created</th>
                      <th>Resolution Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.data.map((t) => (
                      <tr key={t._id}>
                        <td><strong>{t.ticketReference}</strong></td>
                        <td>{t.category.replaceAll('_', ' ')}</td>
                        <td><span className={`status-pill status-${t.priority}`}>{t.priority.toUpperCase()}</span></td>
                        <td>{t.subject}</td>
                        <td><span className={`status-pill status-${t.status.replaceAll('_', '-')}`}>{t.status.replaceAll('_', ' ')}</span></td>
                        <td>{new Date(t.createdAt).toLocaleDateString('en-IN')}</td>
                        <td>{t.superAdminResolution?.decisionNote || (t.status === 'open' ? 'Awaiting Super Admin review' : '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="city-admin-empty">No active support tickets. Click &quot;Escalate to Super Admin&quot; above to report an issue.</div>
            )}
          </section>
          <p className="city-admin-data-note">
            Counts use the assigned city recorded for your account and the city on each delivery address.
          </p>
        </>
          );
        })()
      ) : null}
    </div>
  );
}

function CityAdminServiceZonesPage(): ReactNode {
  const result = useLoad(() => api.cityAdminServiceZones());
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestText, setRequestText] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function submitChangeRequest(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const request = await api.requestCityAdminServiceZoneChange(requestText.trim());
      setMessage(`Change request submitted for ${request.city}. Request ID: ${request.id}.`);
      setRequestText('');
      setRequestOpen(false);
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSaving(false);
    }
  }

  const data = result.data;
  const admin = data?.assignedAdministrator;

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">Local Operations · {data?.city ?? 'Damoh'}</p>
          <h1>My Service Zones</h1>
          <p>Operational jurisdiction, assigned city administrator, and serviceable delivery sectors.</p>
        </div>
        <button className="city-admin-secondary-button" type="button" onClick={() => setRequestOpen((open) => !open)}>
          <span>✏️</span> Request Zone Change
        </button>
      </div>

      {result.error && <div className="city-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      {error && <div className="city-admin-error" role="alert">{error}</div>}
      {message && <Notice tone="success">{message}</Notice>}

      {requestOpen && (
        <form className="city-admin-panel city-admin-zone-request" style={{ marginBottom: '24px' }} onSubmit={(event) => void submitChangeRequest(event)}>
          <div className="city-admin-panel-heading">
            <div>
              <h2>Request a service-zone change</h2>
              <p>Your request will be submitted directly to Super Admin for approval.</p>
            </div>
          </div>
          <div style={{ padding: '20px' }}>
            <label className="field">
              <span>Describe the requested change</span>
              <textarea
                required
                minLength={10}
                maxLength={1000}
                rows={4}
                value={requestText}
                onChange={(event) => setRequestText(event.target.value)}
                placeholder="Include the locality, PIN code, and the modification requested."
              />
            </label>
            <div className="city-admin-zone-request-actions" style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '14px' }}>
              <button className="city-admin-secondary-button" type="button" disabled={saving} onClick={() => setRequestOpen(false)}>Cancel</button>
              <button className="city-admin-primary-button" type="submit" disabled={saving}>{saving ? 'Submitting…' : 'Submit request'}</button>
            </div>
          </div>
        </form>
      )}

      {/* 4 EXECUTIVE KPI CARDS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '12px', padding: '18px 20px', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', display: 'block' }}>Operational City</span>
          <strong style={{ fontSize: '18px', color: 'var(--ca-text)', display: 'block', marginTop: '6px' }}>{data?.city ?? 'Damoh'}, {data?.state ?? 'Madhya Pradesh'}</strong>
          <small style={{ color: 'var(--ca-blue-text)', fontWeight: 600, display: 'block', marginTop: '4px' }}>Active Platform Hub</small>
        </div>

        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '12px', padding: '18px 20px', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', display: 'block' }}>Designated Administrator</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '6px' }}>
            <span style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--ca-plum-soft)', color: 'var(--ca-plum)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: '13px' }}>
              {(admin?.name || 'A').slice(0, 1).toUpperCase()}
            </span>
            <div>
              <strong style={{ fontSize: '15px', color: 'var(--ca-text)', display: 'block', lineHeight: 1.2 }}>{admin?.name || 'City Administrator'}</strong>
              <small style={{ color: 'var(--ca-muted)', fontSize: '12px' }}>{admin?.phoneE164 || ''}</small>
            </div>
          </div>
        </div>

        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '12px', padding: '18px 20px', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', display: 'block' }}>Coverage Network</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
            <span className="pulse-dot-green" style={{ width: '8px', height: '8px' }} />
            <strong style={{ fontSize: '15px', color: 'var(--ca-green-text)' }}>Active Service Coverage</strong>
          </div>
          <small style={{ color: 'var(--ca-muted)', fontSize: '12px', display: 'block', marginTop: '4px' }}>Local delivery partner fleet ready</small>
        </div>

        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '12px', padding: '18px 20px', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', display: 'block' }}>Standard Delivery Fee</span>
          <strong style={{ fontSize: '20px', color: 'var(--ca-text)', display: 'block', marginTop: '4px' }}>₹29.00</strong>
          <small style={{ color: 'var(--ca-muted)', fontSize: '12px', display: 'block', marginTop: '2px' }}>Flat express rate across all sectors</small>
        </div>
      </div>

      {/* SERVICEABLE LOCALITIES TABLE */}
      <section className="city-admin-panel">
        <div className="city-admin-panel-heading">
          <div>
            <h2>Serviceable Localities &amp; Delivery Sectors</h2>
            <p>Active delivery sectors served by your local delivery partner fleet under PIN 470661.</p>
          </div>
          <span className="city-admin-period">Live Operations</span>
        </div>
        {result.loading ? (
          <Loading label="Loading service zones…" />
        ) : data?.zones && data.zones.length > 0 ? (
          <div className="city-admin-table-wrap">
            <table className="city-admin-table">
              <thead>
                <tr>
                  <th style={{ padding: '12px 20px' }}>Sector / Zone</th>
                  <th style={{ padding: '12px 16px' }}>Covered Localities</th>
                  <th style={{ padding: '12px 16px' }}>PIN Codes</th>
                  <th style={{ padding: '12px 16px' }}>Delivery Fee</th>
                  <th style={{ padding: '12px 16px' }}>Active Orders</th>
                  <th style={{ padding: '12px 20px' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.zones.map((zone) => (
                  <tr key={zone.name}>
                    <td style={{ padding: '14px 20px' }}>
                      <strong style={{ fontSize: '14px', color: 'var(--ca-text)' }}>{zone.name}</strong>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {zone.coveredLocalities.map((loc) => (
                          <span key={loc} style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', color: 'var(--ca-text-soft)', padding: '3px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 500 }}>
                            {loc}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <code style={{ background: 'var(--ca-surface-subtle)', padding: '3px 6px', borderRadius: '4px', border: '1px solid var(--ca-border)', fontSize: '12px' }}>
                        {zone.postalCodes.join(', ')}
                      </code>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <span style={{ fontWeight: 650, color: 'var(--ca-text)' }}>
                        {zone.deliveryFeePaise !== undefined ? formatMoney(zone.deliveryFeePaise) : '₹29.00'}
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <span style={{ fontWeight: 600, color: 'var(--ca-text)' }}>{zone.activeDeliveryCount}</span>
                    </td>
                    <td style={{ padding: '14px 20px' }}>
                      <StatusBadge value={zone.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="city-admin-empty" style={{ padding: '32px 20px' }}>City-wide service coverage is active for {data?.city ?? 'your city'}.</div>
        )}
      </section>
    </div>
  );
}

function CityAdminOrdersPage(): ReactNode {
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [queryText, setQueryText] = useState(() => searchParams.get('q') ?? '');
  const [status, setStatus] = useState(() => searchParams.get('fulfilmentStatus') ?? '');
  const [paymentStatus, setPaymentStatus] = useState(() => searchParams.get('paymentStatus') ?? '');
  const [sellerId, setSellerId] = useState(() => searchParams.get('sellerId') ?? '');
  const [deliveryPartnerId, setDeliveryPartnerId] = useState(() => searchParams.get('deliveryPartnerId') ?? '');
  const [from, setFrom] = useState(() => searchParams.get('from') ?? '');
  const [to, setTo] = useState(() => searchParams.get('to') ?? '');
  const [paymentFilterTab, setPaymentFilterTab] = useState<'all' | 'prepaid_upi' | 'cod_fleet' | 'cod_doorstep_online' | 'cod_settled'>('all');
  const unassignedOnly = searchParams.get('unassignedOnly') === 'true';
  const searchParamsKey = searchParams.toString();
  useEffect(() => {
    setQueryText(searchParams.get('q') ?? '');
    setStatus(searchParams.get('fulfilmentStatus') ?? '');
    setPaymentStatus(searchParams.get('paymentStatus') ?? '');
    setSellerId(searchParams.get('sellerId') ?? '');
    setDeliveryPartnerId(searchParams.get('deliveryPartnerId') ?? '');
    setFrom(searchParams.get('from') ?? '');
    setTo(searchParams.get('to') ?? '');
    setPage(1);
  }, [searchParamsKey]);
  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (queryText.trim()) query.set('q', queryText.trim());
  if (status) query.set('fulfilmentStatus', status);
  if (paymentStatus) query.set('paymentStatus', paymentStatus);
  if (sellerId) query.set('sellerId', sellerId);
  if (deliveryPartnerId) query.set('deliveryPartnerId', deliveryPartnerId);
  if (from) query.set('from', new Date(`${from}T00:00:00`).toISOString());
  if (to) query.set('to', new Date(`${to}T23:59:59.999`).toISOString());
  if (unassignedOnly) query.set('unassignedOnly', 'true');
  const result = useLoad(() => api.cityAdminOrders(query), [page, queryText, status, paymentStatus, sellerId, deliveryPartnerId, from, to, unassignedOnly]);
  const remittance = useLoad(() => api.cityAdminRemittanceSummary(), []);
  const sellers = useLoad(() => api.cityAdminSellers(new URLSearchParams({ page: '1', limit: '100' })), []);
  useEffect(() => {
    const refresh = () => {
      void result.reload(false);
      void remittance.reload(false);
    };
    window.addEventListener('city-admin-order-updated', refresh);
    return () => window.removeEventListener('city-admin-order-updated', refresh);
  }, [result.reload, remittance.reload]);
  const partners = useLoad(() => api.cityAdminDeliveryPartners(1, 100), []);
  useEffect(() => {
    const refresh = () => {
      void partners.reload(false);
    };
    window.addEventListener('city-admin-order-updated', refresh);
    return () => window.removeEventListener('city-admin-order-updated', refresh);
  }, [partners.reload]);

  const rawOrders = result.data?.data || [];
  const prepaidTotalPaise = rawOrders.filter((o) => o.paymentMethod !== 'cash').reduce((acc, o) => acc + o.totalPaise, 0);
  const codOnlineTotalPaise = rawOrders.filter((o) => o.paymentMethod === 'cash' && (o.doorstepPayment?.mode === 'upi_qr' || o.doorstepPayment?.mode === 'prepaid_online')).reduce((acc, o) => acc + o.totalPaise, 0);
  const codSettledTotalPaise = rawOrders.filter((o) => o.paymentMethod === 'cash' && Boolean(o.doorstepPayment?.remittedToCityAdmin)).reduce((acc, o) => acc + o.totalPaise, 0);
  const rawRemittanceTotal = remittance.data?.totalOutstandingRupees;
  const unremittedCashDisplay = rawRemittanceTotal !== undefined && rawRemittanceTotal !== null && rawRemittanceTotal !== ''
    ? (String(rawRemittanceTotal).startsWith('₹') ? String(rawRemittanceTotal) : `₹${rawRemittanceTotal}`)
    : formatMoney(
        rawOrders.filter((o) => o.paymentMethod === 'cash' && !o.doorstepPayment?.remittedToCityAdmin && (o.doorstepPayment?.mode !== 'upi_qr' && o.doorstepPayment?.mode !== 'prepaid_online') && (o.fulfilmentStatus === 'delivered' || o.fulfilmentStatus === 'completed')).reduce((acc, o) => acc + o.totalPaise, 0),
      );
  const pendingPartnerCount = remittance.data?.partners ? remittance.data.partners.filter((p) => p.unremittedCashPaise > 0).length : 0;

  const displayedOrders = rawOrders.filter((o) => {
    if (paymentFilterTab === 'prepaid_upi') {
      return o.paymentMethod !== 'cash';
    }
    if (paymentFilterTab === 'cod_fleet') {
      const isDoorstepOnline = o.doorstepPayment?.mode === 'upi_qr' || o.doorstepPayment?.mode === 'prepaid_online';
      const isRemitted = Boolean(o.doorstepPayment?.remittedToCityAdmin);
      const isDelivered = o.fulfilmentStatus === 'delivered' || o.fulfilmentStatus === 'completed';
      return o.paymentMethod === 'cash' && !isDoorstepOnline && !isRemitted && isDelivered;
    }
    if (paymentFilterTab === 'cod_doorstep_online') {
      return o.paymentMethod === 'cash' && (o.doorstepPayment?.mode === 'upi_qr' || o.doorstepPayment?.mode === 'prepaid_online');
    }
    if (paymentFilterTab === 'cod_settled') {
      return o.paymentMethod === 'cash' && Boolean(o.doorstepPayment?.remittedToCityAdmin);
    }
    return true;
  });

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">Local operations</p>
          <h1>Orders &amp; Assignments</h1>
          <p>Orders for your assigned city with delivery partner assignment, payment status, and cash tracking.</p>
        </div>
        <Link
          to="/city-admin/remittance"
          className="city-admin-primary-button"
          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px' }}
        >
          <span>💵</span> Hub Cash Remittance Desk
          {unremittedCashDisplay && unremittedCashDisplay !== '₹0.00' && (
            <span style={{ background: '#f59e0b', color: '#ffffff', padding: '1px 6px', borderRadius: '10px', fontSize: '11px', fontWeight: 700 }}>
              {unremittedCashDisplay} with fleet
            </span>
          )}
        </Link>
      </div>

      {/* COD & PAYMENT RECONCILIATION SUMMARY BAR */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px', marginBottom: '16px' }}>
        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '10px', padding: '14px 16px', borderLeft: '4px solid #16a34a', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Total Prepaid (UPI / Online)</span>
          <strong style={{ fontSize: '18px', color: 'var(--ca-green-text)', display: 'block', marginTop: '4px' }}>
            {formatMoney(prepaidTotalPaise)}
          </strong>
          <small style={{ color: 'var(--ca-muted)', fontSize: '11px' }}>Auto-Confirmed in Bank</small>
        </div>

        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '10px', padding: '14px 16px', borderLeft: '4px solid #38bdf8', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>COD Paid Online at Doorstep</span>
          <strong style={{ fontSize: '18px', color: 'var(--ca-blue-text)', display: 'block', marginTop: '4px' }}>
            {formatMoney(codOnlineTotalPaise)}
          </strong>
          <small style={{ color: 'var(--ca-muted)', fontSize: '11px' }}>Direct UPI QR · ₹0 Cash Liability</small>
        </div>

        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '10px', padding: '14px 16px', borderLeft: '4px solid #f59e0b', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>COD Cash with Fleet</span>
          <strong style={{ fontSize: '18px', color: 'var(--ca-amber-text)', display: 'block', marginTop: '4px' }}>
            {unremittedCashDisplay}
          </strong>
          <small style={{ color: 'var(--ca-muted)', fontSize: '11px' }}>
            {pendingPartnerCount ? `${pendingPartnerCount} Rider(s) · Requires Handshake PIN` : 'Pending Hub Handover'}
          </small>
        </div>

        <div style={{ background: 'var(--ca-surface)', border: '1px solid var(--ca-border)', borderRadius: '10px', padding: '14px 16px', borderLeft: '4px solid #8b6ff0', boxShadow: 'var(--ca-shadow)' }}>
          <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Settled Cash Remittances</span>
          <strong style={{ fontSize: '18px', color: 'var(--ca-plum)', display: 'block', marginTop: '4px' }}>
            {formatMoney(codSettledTotalPaise)}
          </strong>
          <small style={{ color: 'var(--ca-muted)', fontSize: '11px' }}>Voucher Issued · Deposited in Hub</small>
        </div>
      </div>

      {/* QUICK PAYMENT RECONCILIATION FILTER PILLS */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
        {[
          { id: 'all', label: 'All Orders' },
          { id: 'prepaid_upi', label: '🟢 Prepaid UPI (Confirmed)' },
          { id: 'cod_fleet', label: '🟠 COD Cash with Fleet (Pending Handover)' },
          { id: 'cod_doorstep_online', label: '🔵 COD Paid Online at Doorstep' },
          { id: 'cod_settled', label: '🟣 Settled Cash (Hub Verified)' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setPaymentFilterTab(tab.id as any)}
            style={{
              border: paymentFilterTab === tab.id ? '1.5px solid var(--ca-plum)' : '1px solid var(--ca-border-strong)',
              background: paymentFilterTab === tab.id ? 'var(--ca-active-nav)' : 'var(--ca-surface)',
              color: paymentFilterTab === tab.id ? '#ffffff' : 'var(--ca-text-soft)',
              padding: '6px 14px',
              borderRadius: '20px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: paymentFilterTab === tab.id ? '0 3px 10px rgba(91, 63, 217, 0.3)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {result.error && <div className="city-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      <section className="city-admin-panel city-admin-order-directory">
        {unassignedOnly && <div className="city-admin-filter-note">Showing delivery orders awaiting a partner. <Link to="/city-admin/orders">Clear filter</Link></div>}
        <div className="city-admin-order-tools">
          <label className="city-admin-search-field"><span aria-hidden="true">⌕</span><input aria-label="Search order reference or customer" placeholder="Search order or customer" value={queryText} onChange={(event) => { setPage(1); setQueryText(event.target.value); }} /></label>
          <select aria-label="Filter by fulfilment status" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}>
            <option value="">All fulfilment states</option><option value="placed">Order Confirmed</option><option value="preparing">Preparing</option><option value="ready_for_pickup">Ready for pickup</option><option value="delivery_partner_assigned">Partner Assigned</option><option value="out_for_pickup">Out for Pickup</option><option value="picked_up">Picked Up</option><option value="out_for_delivery">Out for delivery</option><option value="delivered">Delivered</option><option value="completed">Completed</option><option value="return_requested">Return Requested</option><option value="return_accepted">Return Accepted</option><option value="return_partner_assigned">Return Partner Assigned</option><option value="return_picked_up">Return Picked Up</option><option value="return_delivered_to_seller">Returned to Seller</option><option value="ready_for_refund">Ready for Refund</option><option value="refund_completed">Refund Completed</option><option value="cancelled">Cancelled</option><option value="delivery_failed">Delivery failed</option>
          </select>
          <select aria-label="Filter by payment status" value={paymentStatus} onChange={(event) => { setPage(1); setPaymentStatus(event.target.value); }}>
            <option value="">All payment states</option><option value="pending_verification">Awaiting review</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option>
          </select>
          <select aria-label="Filter by seller" value={sellerId} onChange={(event) => { setPage(1); setSellerId(event.target.value); }}><option value="">All city sellers</option>{(sellers.data?.data ?? []).map((seller) => <option key={seller._id} value={seller._id}>{seller.name || seller.phoneE164}{seller.phoneE164 && seller.name ? ` · ${seller.phoneE164.slice(-4)}` : ''}</option>)}</select>
          <select aria-label="Filter by delivery partner" value={deliveryPartnerId} onChange={(event) => { setPage(1); setDeliveryPartnerId(event.target.value); }}><option value="">All delivery partners</option>{(partners.data?.data ?? []).map((partner) => <option key={partner._id} value={partner._id}>{partner.name || partner.phoneE164}{partner.phoneE164 && partner.name ? ` · ${partner.phoneE164.slice(-4)}` : ''}</option>)}</select>
          <label className="city-admin-date-filter"><span>From</span><input aria-label="Orders from date" type="date" value={from} onChange={(event) => { setPage(1); setFrom(event.target.value); }} /></label>
          <label className="city-admin-date-filter"><span>To</span><input aria-label="Orders to date" type="date" value={to} onChange={(event) => { setPage(1); setTo(event.target.value); }} /></label>
        </div>
        {result.loading ? (
          <Loading label="Loading city orders…" />
        ) : displayedOrders.length ? (
          <CityAdminOrderTable orders={displayedOrders} />
        ) : (
          <div className="city-admin-empty">
            {paymentFilterTab !== 'all' ? `No orders found matching the "${paymentFilterTab.replace('_', ' ')}" filter.` : 'No city orders match these filters.'}
          </div>
        )}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
    </div>
  );
}

type CityAdminMetricCategory = 'zero' | 'positive' | 'live' | 'negative';

function CityAdminMetric({
  label,
  value,
  icon,
  alert = false,
  unavailable = false,
  to,
  category,
  hint,
}: {
  label: string;
  value: number | string;
  icon: string;
  alert?: boolean;
  unavailable?: boolean;
  to?: string;
  category?: CityAdminMetricCategory;
  hint?: string;
}): ReactNode {
  const numVal = typeof value === 'number' ? value : Number(value) || 0;
  let toneClass = '';
  let tagClass = 'is-blue';
  let tagLabel = hint ?? 'Live city-scoped data';

  if (unavailable) {
    tagLabel = 'Not tracked by city scope';
  } else if (category === 'zero') {
    if (numVal > 0) {
      toneClass = ' tone-zero-alert';
      tagClass = 'is-amber';
      tagLabel = hint ? `⚡ ${hint}` : '⚡ Action needed · Keep at 0';
    } else {
      toneClass = ' tone-zero-clear';
      tagClass = 'is-green';
      tagLabel = '✓ Clear (Target: 0)';
    }
  } else if (category === 'positive') {
    toneClass = ' tone-positive';
    tagClass = 'is-green';
    tagLabel = hint ?? '+ Higher is better';
  } else if (category === 'live') {
    toneClass = ' tone-live';
    tagClass = 'is-blue';
    tagLabel = hint ?? '● Active in-progress';
  } else if (category === 'negative') {
    if (numVal > 0) {
      toneClass = ' tone-negative-warn';
      tagClass = 'is-red';
      tagLabel = hint ?? '− Minimize';
    } else {
      toneClass = ' tone-negative-clear';
      tagClass = 'is-green';
      tagLabel = '✓ None (0)';
    }
  } else if (alert) {
    toneClass = ' is-alert';
    tagClass = 'is-amber';
    tagLabel = 'Needs attention';
  }

  const className = `city-admin-metric${toneClass}${unavailable ? ' is-unavailable' : ''}${to ? ' is-link' : ''}`;
  const content = (
    <>
      <div>
        <span>{label}</span>
        <SuperAdminIcon name={icon} />
      </div>
      <strong>{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</strong>
      <small className={`ca-metric-tag ${tagClass}`}>{tagLabel}</small>
    </>
  );
  return to ? (
    <Link to={to} className={className} aria-label={`${label}: ${value}. ${tagLabel}`}>
      {content}
    </Link>
  ) : (
    <article className={className}>{content}</article>
  );
}

function CityAdminOrderTable({ orders }: { orders: CityAdminOrder[] }): ReactNode {
  return (
    <div className="city-admin-table-wrap"><table className="city-admin-table">
      <thead><tr><th>Order</th><th>Customer</th><th>Seller</th><th>Items</th><th>Total</th><th>Payment</th><th>Checkpoint Status</th><th>Partner & Proximity</th><th>Created</th></tr></thead>
      <tbody>{orders.map((order) => {
        const orderReturns =
          Array.isArray(order.returnRequests) && order.returnRequests.length > 0
            ? order.returnRequests
            : order.returnRequest?.status
              ? [order.returnRequest]
              : [];
        const activeOrderReturns = orderReturns.filter((r) => !['cancelled'].includes(r.status));
        const hasPartialProductReturn =
          activeOrderReturns.length > 0 &&
          (order.fulfilmentStatus.startsWith('return_') || ['ready_for_refund', 'refund_completed'].includes(order.fulfilmentStatus));
        return (
        <tr key={order._id}>
        <td><Link to={`/city-admin/orders/${order._id}`}><strong>#{order.orderReference}</strong></Link><small>{order.address?.locality ?? 'Pickup order'}</small></td>
        <td>{order.customerName}</td>
        <td>{order.sellerPickup?.sellerName || Array.from(new Set(order.items.map((item) => item.sellerName).filter((name): name is string => Boolean(name)))).join(', ') || 'Seller not linked'}</td>
        <td className="city-admin-items">{order.items.map((item) => item.productName).slice(0, 2).join(', ')}{order.items.length > 2 ? ` +${order.items.length - 2}` : ''}</td>
        <td>{formatMoney(order.totalPaise)}</td>
        <td>{renderOrderPaymentBadge(order)}</td>
        <td>
          {hasPartialProductReturn ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
              <span className="super-admin-status-badge status-delivered">Delivered</span>
              {activeOrderReturns.map((rr, rIdx) => (
                <span
                  key={rr._id || rr.returnRequestId || rIdx}
                  style={{
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'var(--ca-amber-soft)',
                    color: 'var(--ca-amber-text)',
                    border: '1px solid var(--ca-amber-border)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {rr.returnRequestId ? `${rr.returnRequestId} · ` : ''}
                  {rr.productName || 'Product'}: {rr.status.replaceAll('_', ' ')}
                </span>
              ))}
            </div>
          ) : (
            <span className={`super-admin-status-badge status-${order.fulfilmentStatus}`}>{orderStatusLabel(order.fulfilmentStatus)}</span>
          )}
        </td>
        <td>
          {order.deliveryPartner?.name ? (
            <div>
              <strong>{order.deliveryPartner.name}</strong>
              {order.deliveryPartner.distanceKm !== undefined && order.deliveryPartner.distanceKm !== null && <small>{order.deliveryPartner.distanceKm} km from Seller</small>}
            </div>
          ) : order.fulfilmentMethod === 'pickup' ? (
            'Pickup'
          ) : order.fulfilmentStatus === 'placed' ? (
            <div>
              <span style={{ fontSize: '0.78rem', color: (Date.now() - new Date(order.createdAt).getTime()) > 600000 ? '#dc2626' : '#b45309', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span>{(Date.now() - new Date(order.createdAt).getTime()) > 600000 ? '⚠️' : '⏳'}</span> {(Date.now() - new Date(order.createdAt).getTime()) > 600000 ? `Confirm SLA Breached (${Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000)}m)` : 'Awaiting Seller Confirmation (10m SLA)'}
              </span>
            </div>
          ) : ['order_confirmed', 'accepted', 'preparing'].includes(order.fulfilmentStatus) ? (
            <div>
              <span style={{ fontSize: '0.78rem', color: (Date.now() - new Date(order.createdAt).getTime()) > 1200000 ? '#dc2626' : '#b45309', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span>{(Date.now() - new Date(order.createdAt).getTime()) > 1200000 ? '⚠️' : '⏳'}</span> {(Date.now() - new Date(order.createdAt).getTime()) > 1200000 ? `Prep SLA Breached (${Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000)}m)` : 'Awaiting Seller Packing (10m SLA)'}
              </span>
            </div>
          ) : (
            <Link to={`/city-admin/orders/${order._id}`} className="text-button" style={{ color: '#15803d', fontWeight: 700 }}>
              <strong>{order.fulfilmentStatus === 'ready_for_pickup' ? '🚨 Ready (Assign Partner) →' : 'View / Assign →'}</strong>
            </Link>
          )}
        </td>
        <td>{new Date(order.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td>
      </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function CityAdminOrderDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const order = useLoad(() => api.cityAdminOrder(id), [id]);
  const partners = useLoad(() => api.cityAdminDeliveryPartners(1, 100, { orderId: id }), [id]);
  const [partnerId, setPartnerId] = useState('');
  const [reassignmentReason, setReassignmentReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [showReceipts, setShowReceipts] = useState(false);
  const [showFullParentOrder, setShowFullParentOrder] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useRefreshOnFocus(order.reload);
  useRefreshOnFocus(partners.reload);

  const orderLocality = order.data?.address?.locality ?? '';
  const eligiblePartners = (partners.data?.data ?? []).filter((partner) =>
    partner.status === 'active'
    && (!orderLocality || !partner.serviceableLocalities?.length || partner.serviceableLocalities.some((locality) => locality.toLocaleLowerCase() === orderLocality.toLocaleLowerCase()))
    && partner.isOnline !== false
    && (partner.availabilityStatus === 'available' || partner._id === order.data?.deliveryPartner?.userId),
  );
  const assignmentAllowed = order.data && order.data.fulfilmentMethod === 'delivery'
    && ['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup', 'picked_up', 'out_for_delivery', 'delivery_failed'].includes(order.data.fulfilmentStatus)
    && (!order.data.deliveryPartner || order.data.fulfilmentStatus === 'delivery_failed');
  const needsReassignmentReason = Boolean(order.data?.deliveryPartner);

  useEffect(() => {
    setPartnerId(order.data?.deliveryPartner?.userId || eligiblePartners[0]?._id || '');
  }, [order.data?.deliveryPartner?.userId, eligiblePartners.length]);

  async function assignPartner(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!order.data || !partnerId || !assignmentAllowed) return;
    if (needsReassignmentReason && reassignmentReason.trim().length < 10) return;
    const action = needsReassignmentReason ? 'Reassign delivery partner' : 'Assign delivery partner';
    if (!window.confirm(`${action} for order ${order.data.orderReference}?`)) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await api.assignCityAdminDeliveryPartner(id, {
        partnerId,
        ...(reassignmentReason.trim() ? { reassignmentReason: reassignmentReason.trim() } : {}),
      });
      setMessage(needsReassignmentReason ? 'Delivery partner reassigned.' : 'Delivery partner assigned (Status: Partner Assigned).');
      setReassignmentReason('');
      await Promise.all([order.reload(), partners.reload(false)]);
      window.dispatchEvent(new Event('city-admin-order-updated'));
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSaving(false);
    }
  }

  if (order.loading) return <div className="city-admin-page"><Loading label="Loading city order…" /></div>;
  if (!order.data) return <div className="city-admin-page"><Notice tone="error">{order.error || 'Order not found in your assigned city.'}</Notice><Link to="/city-admin/orders" className="city-admin-secondary-button">Back to orders</Link></div>;
  const item = order.data;
  const orderReturnRequests =
    Array.isArray(item.returnRequests) && item.returnRequests.length > 0
      ? item.returnRequests
      : item.returnRequest?.status
        ? [item.returnRequest]
        : [];
  const hasProductReturns = orderReturnRequests.length > 0;
  const showParentSections = !hasProductReturns || showFullParentOrder;

  return <div className="city-admin-page">
    {showReceipts && <OrderReceiptsModal orderId={item._id} scope="city_admin" onClose={() => setShowReceipts(false)} />}
    <div className="breadcrumbs"><Link to="/city-admin/orders">Orders & Assignments</Link><span>/</span>{item.orderReference}</div>
    <div className="city-admin-page-heading">
      <div><p className="city-admin-eyebrow">City order · {item.address?.city ?? 'City unavailable'}</p><h1>{item.orderReference}</h1><p>{item.customerName} · {item.address?.locality ?? 'Pickup order'} · {item.createdAt ? new Date(item.createdAt).toLocaleString('en-IN') : 'Date unavailable'}</p></div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className="city-admin-secondary-button" onClick={() => setShowReceipts(true)}>Receipts &amp; Seller Bills (PDF)</button>
        {hasProductReturns ? (
          <>
            <StatusBadge value="delivered" />
            {orderReturnRequests.map((rr, idx) => (
              <span
                key={rr._id || rr.returnRequestId || idx}
                style={{
                  padding: '5px 11px',
                  borderRadius: 999,
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  background: 'var(--ca-amber-soft)',
                  color: 'var(--ca-amber-text)',
                  border: '1px solid var(--ca-amber-border)',
                }}
              >
                {rr.returnRequestId ? `${rr.returnRequestId} · ` : ''}
                {rr.productName || 'Product'} (Qty {rr.quantity ?? 1}) · {rr.status.replaceAll('_', ' ')}
              </span>
            ))}
          </>
        ) : (
          <StatusBadge value={item.fulfilmentStatus} />
        )}
      </div>
    </div>
    {error && <div className="city-admin-error" role="alert">{error}</div>}{message && <Notice tone="success">{message}</Notice>}

    {/* When product-specific Return Request(s) exist, surface ONLY those Return Request(s) first */}
    {hasProductReturns && (
      <>
        <CityAdminDisputeArbitrationPanel
          orders={[item]}
          partners={partners.data?.data ?? []}
          onRefresh={() => {
            void order.reload(false);
            void partners.reload(false);
            window.dispatchEvent(new Event('city-admin-order-updated'));
          }}
        />
        <div
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            borderRadius: 12,
            background: 'var(--ca-surface)',
            border: '1px solid var(--ca-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ fontSize: '0.84rem', color: 'var(--ca-muted)' }}>
            Showing only the specific product Return Request{orderReturnRequests.length > 1 ? 's' : ''} above. Other products in Parent Order{' '}
            <strong style={{ color: 'var(--ca-text)' }}>#{item.orderReference}</strong> ({item.items.length} total product{item.items.length === 1 ? '' : 's'}) are unaffected.
          </div>
          <button
            type="button"
            className="city-admin-secondary-button"
            onClick={() => setShowFullParentOrder((prev) => !prev)}
          >
            {showFullParentOrder
              ? '▲ Hide Complete Parent Order Details'
              : `▼ View Complete Parent Order (${item.items.length} Products)`}
          </button>
        </div>
      </>
    )}

    {showParentSections && <CityAdminParentOrderBreakdown order={item} />}
    {!hasProductReturns && (
      <CityAdminDisputeArbitrationPanel
        orders={[item]}
        partners={partners.data?.data ?? []}
        onRefresh={() => {
          void order.reload(false);
          void partners.reload(false);
          window.dispatchEvent(new Event('city-admin-order-updated'));
        }}
      />
    )}
    {showParentSections && item.fulfilmentMethod === 'delivery' && (
      <div style={{ marginBottom: '1.25rem' }}>
        <CityAdminLiveTracker
          orderId={item._id}
          orderStatus={item.fulfilmentStatus}
          hasPartner={Boolean(item.deliveryPartner)}
          onOrderDelivered={() => void order.reload(false)}
        />
      </div>
    )}
    <CityAdminDeliveryResolutionPanel
      order={item}
      partners={partners.data?.data ?? []}
      onResolved={() => {
        void order.reload(false);
        void partners.reload(false);
        window.dispatchEvent(new Event('city-admin-order-updated'));
      }}
    />
    {showParentSections && (
    <div className="city-admin-lower-grid">
      <section className="city-admin-panel">
        <div className="city-admin-panel-heading"><div><h2>Items & sellers</h2><p>Order snapshots and assigned city sellers</p></div></div>
        <div className="city-admin-table-wrap"><table className="city-admin-table"><thead><tr><th>Product</th><th>Seller</th><th>Qty</th><th>Line total</th></tr></thead><tbody>{item.items.map((line, index) => <tr key={`${line.productId}-${index}`}><td>{line.productName}</td><td>{line.sellerName || item.sellerPickup?.sellerName || 'Seller not linked to this city'}</td><td>{line.quantity}</td><td>{formatMoney(line.lineTotalPaise)}</td></tr>)}</tbody></table></div>
        <div className="city-admin-order-summary"><span>Subtotal <strong>{formatMoney(item.subtotalPaise)}</strong></span><span>Delivery <strong>{formatMoney(item.deliveryFeePaise)}</strong></span><span>Total <strong>{formatMoney(item.totalPaise)}</strong></span></div>
      </section>
      <section className="city-admin-panel">
        <div className="city-admin-panel-heading"><div><h2>Pickup & Drop-off GPS Locations</h2><p>Seller origin and Customer destination</p></div></div>
        <dl className="city-admin-order-details">
          <div><dt>Payment</dt><dd>{item.paymentMethod.toUpperCase()} · <StatusBadge value={item.paymentStatus} /></dd></div>
          <div><dt>Fulfilment</dt><dd>{item.fulfilmentMethod} · <StatusBadge value={item.fulfilmentStatus} /></dd></div>
          <div><dt>Seller Pickup (Origin)</dt><dd>{item.sellerPickup ? <><strong>{item.sellerPickup.sellerName}</strong>{item.sellerPickup.phoneE164 ? ` · ${item.sellerPickup.phoneE164}` : ''}<br />{item.sellerPickup.address}, {item.sellerPickup.city}{item.sellerPickup.latitude !== undefined && item.sellerPickup.longitude !== undefined && <><br /><small>GPS: {item.sellerPickup.latitude.toFixed(4)}, {item.sellerPickup.longitude.toFixed(4)}</small></>}</> : 'Seller pickup info recorded'}</dd></div>
          <div><dt>Customer Drop-off</dt><dd>{item.address ? <>{item.address.formattedAddress || [item.address.addressLine1, item.address.addressLine2, item.address.area, item.address.landmark, item.address.villageOrCity || item.address.city, item.address.district, item.address.state, item.address.postalCode].filter(Boolean).join(', ')}<br />Recipient: {item.address.name} · {item.address.phoneE164}{item.address.latitude !== undefined && item.address.longitude !== undefined && <><br /><small>GPS: {item.address.latitude.toFixed(4)}, {item.address.longitude.toFixed(4)} · </small><a href={`https://www.google.com/maps/dir/?api=1&destination=${item.address.latitude},${item.address.longitude}`} target="_blank" rel="noreferrer">Open delivery pin in Maps ↗</a></>}</> : 'Pickup order'}</dd></div>
        </dl>
      </section>
    </div>
    )}
    {showParentSections && (
    <section className="city-admin-panel city-admin-assignment-panel">
      <div className="city-admin-panel-heading"><div><h2>Delivery Partner Assignment (Proximity & Availability)</h2><p>Filtered by: 1. Proximity (Nearest to Seller GPS) · 2. Availability (ONLINE & AVAILABLE). Note: Preparation stages (Preparing / Ready for Pickup) are controlled exclusively by the Seller.</p></div></div>
      {item.deliveryPartner && <div className="city-admin-current-assignment"><strong>Currently assigned</strong><span>{item.deliveryPartner.name} · {item.deliveryPartner.phoneE164}{item.deliveryPartner.distanceKm !== undefined && item.deliveryPartner.distanceKm !== null ? ` · ${item.deliveryPartner.distanceKm} km from Seller` : ''}</span></div>}
      {['placed', 'order_confirmed', 'accepted', 'preparing'].includes(item.fulfilmentStatus) && !item.deliveryPartner && (
        <div style={{ padding: '14px 18px', borderRadius: 12, background: 'var(--ca-amber-soft)', border: '1px solid var(--ca-amber-border)', color: 'var(--ca-amber-text)', margin: '12px 0 16px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <span>⏳</span> Seller Is Preparing & Packing
          </strong>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: '#B45309' }}>
            The seller is preparing this order. Partner assignment unlocks automatically once the seller marks the package <strong>Ready for Pickup</strong>.
          </p>
        </div>
      )}
      {item.fulfilmentStatus === 'ready_for_pickup' && !item.deliveryPartner && (
        <div style={{ padding: '14px 18px', borderRadius: 12, background: '#F0FDF4', border: '1px solid #BBF7D0', color: '#166534', margin: '12px 0 16px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <span>📦</span> Package Ready for Pickup — Assign Delivery Partner
          </strong>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: '#15803D' }}>
            The seller has packed and sealed this order. Select an eligible nearby delivery partner below, or allow smart auto-dispatch to assign the nearest online partner.
          </p>
        </div>
      )}
      {assignmentAllowed ? <form className="city-admin-zone-request" onSubmit={(event) => void assignPartner(event)}>
        {partners.error && <div className="city-admin-error" role="alert">{partners.error}<button type="button" onClick={() => void partners.reload()}>Retry</button></div>}
        {eligiblePartners.length ? <label className="field"><span>Eligible ONLINE & AVAILABLE partner (sorted nearest to Seller)</span><select required value={partnerId} onChange={(event) => setPartnerId(event.target.value)}><option value="">Select a partner</option>{eligiblePartners.map((partner, idx) => <option key={partner._id} value={partner._id}>{idx === 0 ? '★ Nearest: ' : ''}{partner.name || 'Delivery Partner'} · {partner.distanceKm !== null && partner.distanceKm !== undefined ? `${partner.distanceKm} km from Seller` : 'In city'} · {partnerAvailabilityBadge(partner)} · {partner.phoneE164}</option>)}</select></label> : <div className="city-admin-empty">No ONLINE & AVAILABLE partner covers this locality right now.</div>}
        {needsReassignmentReason && <label className="field"><span>Reason for reassignment (required)</span><textarea required minLength={10} maxLength={1000} rows={3} value={reassignmentReason} onChange={(event) => setReassignmentReason(event.target.value)} /></label>}
        <div className="city-admin-zone-request-actions"><button className="city-admin-primary-button" type="submit" disabled={saving || !partnerId || (needsReassignmentReason && reassignmentReason.trim().length < 10)}>{saving ? 'Saving…' : needsReassignmentReason ? 'Reassign partner' : 'Assign partner'}</button></div>
      </form> : !item.deliveryPartner && <div className="city-admin-empty">{['placed', 'order_confirmed', 'accepted', 'preparing'].includes(item.fulfilmentStatus) ? 'Awaiting Seller to pack items and mark order READY_FOR_PICKUP before partner assignment.' : 'No assignment action is available for this order status.'}</div>}
      {item.deliveryPartnerHistory?.length ? <div className="city-admin-assignment-history"><h3>Assignment history</h3>{item.deliveryPartnerHistory.map((entry, index) => <p key={`${entry.userId ?? entry.phoneE164}-${index}`}>{entry.name} · {entry.phoneE164} · {new Date(entry.assignedAt).toLocaleString('en-IN')} to {new Date(entry.unassignedAt).toLocaleString('en-IN')}{entry.changeReason ? ` · ${entry.changeReason}` : ''}</p>)}</div> : null}
    </section>
    )}
    {showParentSections && (
    <section className="city-admin-panel city-admin-assignment-panel"><div className="city-admin-panel-heading"><div><h2>Order activity</h2><p>Recorded fulfilment and payment events</p></div></div><div className="city-admin-timeline">
      {[...(item.statusHistory ?? []).map((entry) => ({ kind: 'Order', status: entry.status, createdAt: entry.changedAt, note: entry.note })), ...(item.paymentEvents ?? []).map((entry) => ({ kind: 'Payment', status: entry.status, createdAt: entry.createdAt, note: entry.note }))].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()).map((entry, index) => <div key={`${entry.kind}-${entry.createdAt}-${index}`}><strong>{entry.kind}: {orderStatusLabel(entry.status)}</strong><small>{new Date(entry.createdAt).toLocaleString('en-IN')}{entry.note ? ` · ${entry.note}` : ''}</small></div>)}
      {!item.statusHistory?.length && !item.paymentEvents?.length && <div className="city-admin-empty">No order events recorded.</div>}
    </div></section>
    )}
  </div>;
}

function formatElapsed(timestamp: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function AdminGate({ children, adminOnly = false }: { children: ReactNode; adminOnly?: boolean }): ReactNode {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <div className="page-container"><Loading label="Checking your session…" /></div>;
  if (!user) return <div className="page-container narrow"><PageIntro eyebrow="Protected workspace" title="Please sign in" description="Use your authorized Quicky account to continue." /><Link to="/sign-in" state={{ from: location.pathname }} className="button">Sign in</Link></div>;
  if (adminOnly && user.role !== 'admin' && user.role !== 'super_admin') return <div className="page-container narrow"><Notice tone="error">This workspace action requires an administrator account.</Notice><Link to="/admin" className="button button-outline">Back to workspace</Link></div>;
  if (!adminOnly && user.role !== 'admin' && user.role !== 'staff' && user.role !== 'super_admin') return <div className="page-container narrow"><Notice tone="error">Your account does not have workspace access.</Notice></div>;
  return <AdminLayout>{children}</AdminLayout>;
}

function AdminLayout({ children }: { children: ReactNode }): ReactNode {
  const { user } = useAuth();
  const admin = user?.role === 'admin' || user?.role === 'super_admin';
  return <div className="admin-shell"><aside className="admin-sidebar"><Link to="/admin" className="admin-brand"><img src="/images/esakhi-logo-transparent.png" alt="" /><span>Quicky<br /><small>Maker workspace</small></span></Link><span className="sidebar-label">WORKSPACE</span><nav className="admin-nav"><NavLink to="/admin" end>Overview</NavLink><NavLink to="/admin/products">Products</NavLink>{admin && <NavLink to="/admin/inventory">Inventory</NavLink>}<NavLink to="/admin/orders">Orders</NavLink>{admin && <NavLink to="/admin/delivery-partners">Delivery Partners</NavLink>}{admin && <NavLink to="/admin/customers">Customers</NavLink>}{admin && <NavLink to="/admin/settings">Store settings</NavLink>}<NavLink to="/admin/system">API status</NavLink></nav><div className="sidebar-user"><span className="avatar">{(user?.name || 'E').slice(0, 1).toUpperCase()}</span><span><strong>{user?.name || user?.phone}</strong><small>{user?.role}</small></span></div></aside><section className="admin-content">{children}</section></div>;
}

function AdminDashboardPage(): ReactNode {
  const result = useLoad(() => api.dashboard());
  const dashboard = result.data;
  useEffect(() => {
    const refresh = () => void result.reload(false);
    window.addEventListener('city-admin-order-updated', refresh);
    return () => window.removeEventListener('city-admin-order-updated', refresh);
  }, [result.reload]);
  return <div className="admin-page"><PageIntro eyebrow="Maker workspace" title="Good work starts with a clear view." description="Live operational data from your Quicky store." />{result.error && <Notice tone="error">{result.error}</Notice>}{result.loading ? <Loading /> : dashboard && <><div className="metric-grid"><Metric label="Orders needing action" value={dashboard.ordersNeedingAction} /><Metric label="Payments to review" value={dashboard.pendingPayments} /><Metric label="Low-stock items" value={dashboard.lowStockItems} /></div><div className="admin-panel"><div className="panel-heading"><div><span className="eyebrow">Latest activity</span><h2>Recent orders</h2></div><Link to="/admin/orders" className="quiet-link">Open orders →</Link></div>{dashboard.recentOrders.length ? <div className="admin-table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Payment</th><th>Fulfilment</th></tr></thead><tbody>{dashboard.recentOrders.map((order) => <tr key={order._id}><td><Link to={`/admin/orders/${order._id}`}>{order.orderReference}</Link></td><td>{order.customerName}</td><td>{formatMoney(order.totalPaise)}</td><td><StatusBadge value={order.paymentStatus} /></td><td><StatusBadge value={order.fulfilmentStatus} /></td></tr>)}</tbody></table></div> : <EmptyState title="No orders to show yet">New orders will appear here when customers check out.</EmptyState>}</div></>}{result.error && <button className="button button-outline" onClick={() => void result.reload()}>Retry</button>}</div>;
}

function Metric({ label, value }: { label: string; value: number }): ReactNode {
  return <article className="metric-card"><span>{label}</span><strong>{value.toLocaleString('en-IN')}</strong><i aria-hidden="true">✿</i></article>;
}

function AdminProductsPage(): ReactNode {
  const categories = useLoad(() => api.categories());
  const [queryText, setQueryText] = useState('');
  const [active, setActive] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<Product | null | false>(false);
  const query = new URLSearchParams({ page: String(page), limit: '20', archived: 'false' });
  if (queryText.trim()) query.set('q', queryText.trim());
  if (active) query.set('active', active);
  if (categoryId) query.set('categoryId', categoryId);
  if (subcategoryId) query.set('subcategoryId', subcategoryId);
  const products = useLoad(() => api.adminProducts(query), [page, queryText, active, categoryId, subcategoryId]);
  const { user } = useAuth();
  const refresh = () => void products.reload();
  return <div className="admin-page"><PageIntro eyebrow="Your collection" title="Product catalogue" description="Product details and prices are managed by the store. Stock is adjusted separately." />{products.error && <Notice tone="error">{products.error}</Notice>}{categories.error && <Notice tone="error">{categories.error}</Notice>}<div className="admin-toolbar"><label className="search-field"><span className="sr-only">Search products by SKU or name</span><input placeholder="Search by SKU (Master / Variant), Barcode, or Product Name…" value={queryText} onChange={(event) => { setPage(1); setQueryText(event.target.value); }} /><span>⌕</span></label><select aria-label="Filter by main category" value={categoryId} onChange={(event) => { setPage(1); setCategoryId(event.target.value); setSubcategoryId(''); }}><option value="">All categories</option>{(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}</select><select aria-label="Filter by subcategory" value={subcategoryId} disabled={!categoryId} onChange={(event) => { setPage(1); setSubcategoryId(event.target.value); }}><option value="">All subcategories</option>{(categories.data?.find((category) => category.categoryId === categoryId)?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}</select><select aria-label="Filter by active status" value={active} onChange={(event) => { setPage(1); setActive(event.target.value); }}><option value="">All active states</option><option value="true">Active</option><option value="false">Inactive</option></select>{user?.role === 'admin' && <button className="button" onClick={() => setEditor(null)}>Add product +</button>}</div>{products.loading ? <Loading /> : products.data?.data.length ? <div className="admin-table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Visibility</th><th>Actions</th></tr></thead><tbody>{products.data.data.map((item) => <tr key={getId(item)}><td><div className="table-product">{item.imageUrls?.[0] ? <img src={resolveProductImageUrl(item.imageUrls[0])} alt="" /> : <span className="table-image-placeholder">✿</span>}<span><strong>{item.name}</strong><small>{item.slug}</small></span></div></td><td>{item.categoryName}<small>{item.subcategoryName}</small></td><td>{formatMoney(item.pricePaise)}</td><td>{item.variants?.length ? `${item.variants.length} options` : item.stock}</td><td><StatusBadge value={item.isActive ? 'active' : 'inactive'} />{user?.role === 'admin' && <button className="text-button danger-text" aria-label={`Delete ${item.name}`} onClick={() => void archive(item, refresh)}>Delete</button>}</td><td className="table-actions">{user?.role === 'admin' ? <button className="text-button" onClick={() => setEditor(item)}>Edit</button> : <span>Read only</span>}</td></tr>)}</tbody></table></div> : !products.loading && <EmptyState title="No products match these filters" />}{products.data?.pagination.totalPages && products.data.pagination.totalPages > 1 && <Pagination page={page} pages={products.data.pagination.totalPages} onChange={setPage} />}{editor !== false && <ProductEditor product={editor} onClose={() => setEditor(false)} onSaved={refresh} />}</div>;
}

async function archive(product: Product, refresh: () => void): Promise<void> {
  if (!window.confirm(`Delete “${product.name}” from the store? It will disappear from the customer catalogue, inventory, and this product list. Existing order history will be kept.`)) return;
  try { await api.archiveProduct(getId(product)); refresh(); }
  catch (error) { window.alert(displayError(error)); }
}

function ProductEditor({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: () => void }): ReactNode {
  const categories = useLoad(() => api.categories());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: product?.name ?? '',
    slug: product?.slug ?? '',
    description: product?.description ?? '',
    categoryId: product?.categoryId ?? 'home-and-living',
    subcategoryId: product?.subcategoryId ?? 'home-textiles',
    productType: product?.productType ?? '',
    price: product ? String(product.pricePaise / 100) : '',
    images: product?.imageUrls ?? [],
    stock: String(product?.stock ?? 0),
    lowStockThreshold: String(product?.lowStockThreshold ?? 5),
    isActive: product?.isActive ?? false,
  });
  const [files, setFiles] = useState<File[]>([]);
  const update = (key: keyof typeof form, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));
  const selectedCategory = categories.data?.find((category) => category.categoryId === form.categoryId);
  const selectedSubcategory = selectedCategory?.subcategories.find((subcategory) => subcategory.subcategoryId === form.subcategoryId);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const imageUrls = [...form.images];
      for (const file of files) {
        const uploaded = await api.uploadProductImage(file);
        imageUrls.push(uploaded.imageUrl);
      }
      const payload: Record<string, unknown> = {
        name: form.name, slug: form.slug, description: form.description,
        categoryId: form.categoryId, subcategoryId: form.subcategoryId, productType: form.productType,
        pricePaise: Math.round(Number(form.price) * 100),
        imageUrls,
        lowStockThreshold: Number(form.lowStockThreshold), isActive: form.isActive,
      };
      if (!product) payload.stock = Number(form.stock);
      if (product) await api.updateProduct(getId(product), payload);
      else await api.createProduct(payload);
      onSaved(); onClose();
    } catch (cause) { setError(displayError(cause)); }
    finally { setSaving(false); }
  };
  const chooseImages = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (form.images.length + files.length + selected.length > 10) {
      setError('A product can have up to 10 images.');
      return;
    }
    const invalid = selected.find((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024);
    if (invalid) {
      setError('Choose JPEG, PNG, or WebP images that are 5 MB or smaller.');
      return;
    }
    setError('');
    setFiles((current) => [...current, ...selected]);
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="product-editor-title">
      <div className="modal-heading"><h2 id="product-editor-title">{product ? 'Edit product' : 'Add a product'}</h2><button className="close-button" onClick={onClose} aria-label="Close">×</button></div>
      <p>Choose up to 10 JPEG, PNG, or WebP images (5 MB max each). Stock changes use Inventory.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {categories.error && <Notice tone="error">{categories.error}</Notice>}
      <form className="stack-form" onSubmit={(event) => void submit(event)}>
        <div className="form-grid">
          <label className="field"><span>Product name</span><input required maxLength={160} value={form.name} onChange={(event) => update('name', event.target.value)} /></label>
          <label className="field"><span>URL slug</span><input required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={form.slug} onChange={(event) => update('slug', event.target.value)} /></label>
          <label className="field"><span>Main category</span><select required value={form.categoryId} onChange={(event) => {
            const nextCategory = categories.data?.find((category) => category.categoryId === event.target.value);
            setForm((current) => ({ ...current, categoryId: event.target.value, subcategoryId: nextCategory?.subcategories[0]?.subcategoryId ?? '', productType: '' }));
          }}>{(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}</select></label>
          <label className="field"><span>Subcategory</span><select required value={form.subcategoryId} onChange={(event) => setForm((current) => ({ ...current, subcategoryId: event.target.value, productType: '' }))}>{(selectedCategory?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}</select></label>
          <label className="field span-two"><span>Product type</span><input required list="admin-product-types" value={form.productType} onChange={(event) => update('productType', event.target.value)} /><datalist id="admin-product-types">{(selectedSubcategory?.productTypes ?? []).filter((item) => item.classificationStatus === 'classified').map((item) => <option key={item.productTypeId} value={item.productType} />)}</datalist></label>
          <label className="field"><span>Price (INR)</span><input required type="number" min="0.01" step="0.01" value={form.price} onChange={(event) => update('price', event.target.value)} /></label>
          <label className="field"><span>Low stock threshold</span><input type="number" min="0" value={form.lowStockThreshold} onChange={(event) => update('lowStockThreshold', event.target.value)} /></label>
          {!product && <label className="field"><span>Initial stock</span><input type="number" min="0" value={form.stock} onChange={(event) => update('stock', event.target.value)} /></label>}
          <label className="field span-two"><span>Description</span><textarea required maxLength={5000} rows={4} value={form.description} onChange={(event) => update('description', event.target.value)} /></label>
          <div className="field span-two"><span>Product images</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={chooseImages} disabled={saving || form.images.length + files.length >= 10} /><div className="image-upload-list">{form.images.map((image) => <div className="image-upload-item" key={image}><img src={resolveProductImageUrl(image)} alt="" /><span>{image.split('/').pop()}</span><button type="button" className="text-button danger-text" onClick={() => setForm((current) => ({ ...current, images: current.images.filter((item) => item !== image) }))} disabled={saving}>Remove</button></div>)}{files.map((file, index) => <div className="image-upload-item" key={`${file.name}-${index}`}><span>{file.name}</span><button type="button" className="text-button danger-text" onClick={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))} disabled={saving}>Remove</button></div>)}</div></div>
          <label className="checkbox-field span-two"><input type="checkbox" checked={form.isActive} onChange={(event) => update('isActive', event.target.checked)} /><span>Visible in public catalogue</span></label>
        </div>
        {form.categoryId === 'food-items' && <Notice>Food listings stay unpublished until the seller's FSSAI details have been verified.</Notice>}
        <div className="modal-actions"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button className="button" disabled={saving || categories.loading || !categories.data?.length}>{saving ? 'Uploading and saving…' : 'Save product'}</button></div>
      </form>
    </section>
  </div>;
}

function AdminInventoryPage(): ReactNode {
  const categories = useLoad(() => api.categories());
  const [page, setPage] = useState(1);
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const query = new URLSearchParams({ page: String(page), limit: '100', archived: 'false' });
  if (categoryId) query.set('categoryId', categoryId);
  if (subcategoryId) query.set('subcategoryId', subcategoryId);
  const products = useLoad(() => api.adminProducts(query), [page, categoryId, subcategoryId]);
  const [selection, setSelection] = useState('');
  const [quantityChange, setQuantityChange] = useState('');
  const [reason, setReason] = useState('');
  const [variantId, setVariantId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const selected = products.data?.data.find((product) => getId(product) === selection);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setMessage(''); setSaving(true);
    try {
      await api.adjustInventory(selection, { quantityChange: Number(quantityChange), reason, ...(variantId ? { variantId } : {}) });
      setMessage('Inventory adjustment recorded.');
      setQuantityChange(''); setReason('');
      await products.reload();
    } catch (cause) { setError(displayError(cause)); }
    finally { setSaving(false); }
  };
  return <div className="admin-page"><PageIntro eyebrow="Stock control" title="Inventory" description="Every adjustment is recorded with a reason. Product edit screens do not change stock." />{products.error && <Notice tone="error">{products.error}</Notice>}{categories.error && <Notice tone="error">{categories.error}</Notice>}<div className="admin-toolbar"><select aria-label="Filter inventory by main category" value={categoryId} onChange={(event) => { setPage(1); setCategoryId(event.target.value); setSubcategoryId(''); }}><option value="">All categories</option>{(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}</select><select aria-label="Filter inventory by subcategory" value={subcategoryId} disabled={!categoryId} onChange={(event) => { setPage(1); setSubcategoryId(event.target.value); }}><option value="">All subcategories</option>{(categories.data?.find((category) => category.categoryId === categoryId)?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}</select></div>{products.loading ? <Loading /> : <><div className="admin-panel"><div className="panel-heading"><div><span className="eyebrow">Current inventory</span><h2>Stock at a glance</h2></div></div>{products.data?.data.length ? <div className="admin-table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Stock</th><th>Low stock at</th><th>Variants</th></tr></thead><tbody>{products.data.data.map((product) => <tr key={getId(product)}><td>{product.name}</td><td>{product.categoryName}<small>{product.subcategoryName}</small></td><td>{product.variants?.length ? 'By option' : product.stock}</td><td>{product.lowStockThreshold}</td><td>{product.variants?.length || '—'}</td></tr>)}</tbody></table></div> : <EmptyState title="No products in inventory" />}{products.data?.pagination.totalPages && products.data.pagination.totalPages > 1 && <Pagination page={page} pages={products.data.pagination.totalPages} onChange={setPage} />}</div><form className="panel stock-form" onSubmit={(event) => void submit(event)}><span className="eyebrow">Record a change</span><h2>Adjust stock</h2>{error && <Notice tone="error">{error}</Notice>}{message && <Notice tone="success">{message}</Notice>}<div className="form-grid"><label className="field span-two"><span>Product (current page)</span><select required value={selection} onChange={(event) => { setSelection(event.target.value); setVariantId(''); }}><option value="">Choose a product</option>{(products.data?.data ?? []).map((product) => <option key={getId(product)} value={getId(product)}>{product.name}</option>)}</select></label>{Boolean(selected?.variants?.length) && <label className="field span-two"><span>Variant</span><select required value={variantId} onChange={(event) => setVariantId(event.target.value)}><option value="">Choose option</option>{selected?.variants.map((variant) => <option key={variant._id} value={variant._id}>{Object.values(variant.attributes).join(' · ') || variant.sku}</option>)}</select></label>}<label className="field"><span>Quantity change (+/-)</span><input required type="number" min="-100000" max="100000" value={quantityChange} onChange={(event) => setQuantityChange(event.target.value)} /></label><label className="field"><span>Reason</span><input required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Restock, correction…" /></label></div><button className="button" disabled={saving || !selection}>{saving ? 'Recording…' : 'Record adjustment'}</button></form></>}</div>;
}

function AdminOrdersPage(): ReactNode {
  const { user } = useAuth();
  const [queryText, setQueryText] = useState('');
  const [payment, setPayment] = useState('');
  const [fulfilment, setFulfilment] = useState('');
  const [cancellationRequest, setCancellationRequest] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (queryText.trim()) query.set('q', queryText.trim());
  if (payment) query.set('paymentStatus', payment);
  if (fulfilment) query.set('fulfilmentStatus', fulfilment);
  if (cancellationRequest) query.set('cancellationRequest', cancellationRequest);
  if (from) query.set('from', new Date(from).toISOString());
  if (to) query.set('to', new Date(to).toISOString());
  const result = useLoad(() => api.adminOrders(query), [page, queryText, payment, fulfilment, cancellationRequest, from, to]);
  useRefreshOnFocus(result.reload);
  const notificationFailures = useLoad(
    () => user?.role === 'admin'
      ? api.failedNotifications()
      : Promise.resolve({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }),
    [user?.role],
  );
  const retryNotification = async (id: string) => {
    try {
      await api.retryNotification(id);
      await notificationFailures.reload();
    } catch (cause) {
      window.alert(displayError(cause));
    }
  };
  return (
    <div className="admin-page">
      <PageIntro eyebrow="Customer care" title="Orders" description="Search live orders and handle fulfilment, payment review, and cancellation requests." />
      {result.error && <Notice tone="error">{result.error}</Notice>}
      {user?.role === 'admin' && notificationFailures.error && <Notice tone="error">{notificationFailures.error}</Notice>}
      {user?.role === 'admin' && notificationFailures.data?.data.length ? <section className="admin-panel">
        <div className="panel-heading"><div><span className="eyebrow">Push delivery</span><h2>Failed customer notifications</h2></div></div>
        <div className="notification-retry-list">{notificationFailures.data.data.map((notification) => <div className="notification-retry-item" key={notification._id}>
          <span>{notification.orderReference} · {orderStatusLabel(notification.status)} · {notification.lastErrorCode || 'Delivery failed'}</span>
          <button className="text-button" onClick={() => void retryNotification(notification._id)}>Retry</button>
        </div>)}</div>
      </section> : null}
      <div className="admin-toolbar">
        <label className="search-field"><span className="sr-only">Search orders</span><input value={queryText} onChange={(event) => { setPage(1); setQueryText(event.target.value); }} placeholder="Order, customer, or phone" /><span>⌕</span></label>
        <select aria-label="Filter payment status" value={payment} onChange={(event) => { setPage(1); setPayment(event.target.value); }}><option value="">All payment states</option><option value="pending_verification">Pending verification</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option></select>
        <select aria-label="Filter fulfilment status" value={fulfilment} onChange={(event) => { setPage(1); setFulfilment(event.target.value); }}><option value="">All fulfilment states</option>{['placed', 'accepted', 'preparing', 'ready_for_pickup', 'out_for_delivery', 'delivered', 'completed', 'cancelled'].map((state) => <option key={state} value={state}>{orderStatusLabel(state)}</option>)}</select>
        <select aria-label="Filter cancellation requests" value={cancellationRequest} onChange={(event) => { setPage(1); setCancellationRequest(event.target.value); }}><option value="">All cancellation requests</option><option value="pending">Pending review</option><option value="reviewed">Reviewed</option></select>
        <label className="date-filter"><span>From</span><input type="datetime-local" value={from} onChange={(event) => { setPage(1); setFrom(event.target.value); }} /></label>
        <label className="date-filter"><span>To</span><input type="datetime-local" value={to} onChange={(event) => { setPage(1); setTo(event.target.value); }} /></label>
      </div>
      {result.loading ? <Loading /> : result.data?.data.length ? <><div className="admin-table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Delivery location</th><th>Placed</th><th>Total</th><th>Payment</th><th>Fulfilment</th><th>Delivery partner</th><th>Cancellation</th></tr></thead><tbody>{result.data.data.map((order) => <tr key={order._id}><td><Link to={`/admin/orders/${order._id}`}>{order.orderReference}</Link></td><td>{order.customerName}<small>{order.customerPhoneE164}</small></td><td>{order.fulfilmentMethod === 'pickup' ? 'Pickup' : order.address ? <>{order.address.locality}, {order.address.city}<small>{order.address.state} {order.address.postalCode}</small></> : 'Address unavailable'}</td><td>{order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-IN') : '—'}</td><td>{formatMoney(order.totalPaise)}</td><td><StatusBadge value={order.paymentStatus} /></td><td><StatusBadge value={order.fulfilmentStatus} fulfilmentMethod={order.fulfilmentMethod} /></td><td>{order.deliveryPartner?.name ?? (order.fulfilmentMethod === 'delivery' ? 'Not assigned' : '—')}</td><td>{order.cancellationRequest?.requestedAt ? <Link to={`/admin/orders/${order._id}`}>{order.cancellationRequest.decision ? `Reviewed: ${order.cancellationRequest.decision}` : 'Pending review'}</Link> : '—'}</td></tr>)}</tbody></table></div>{result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}</> : !result.error && <EmptyState title="No orders match these filters" />}
    </div>
  );
}

function AdminOrderPage(): ReactNode {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const order = useLoad(() => api.adminOrder(id), [id]);
  const [note, setNote] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [partnerPage, setPartnerPage] = useState(1);
  const [partnerName, setPartnerName] = useState('');
  const [partnerPhone, setPartnerPhone] = useState('');
  const [partnerNotes, setPartnerNotes] = useState('');
  const [cancellationNote, setCancellationNote] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const admin = user?.role === 'admin' || user?.role === 'super_admin';
  const partners = useLoad(() => admin
    ? api.deliveryPartners(partnerPage, 100)
    : Promise.resolve({ data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } }), [admin, partnerPage]);
  const reload = async () => { await order.reload(); };
  useEffect(() => {
    if (!order.data?.deliveryPartner) return;
    setPartnerId(order.data.deliveryPartner.userId ?? '');
    setPartnerName(order.data.deliveryPartner.name);
    setPartnerPhone(order.data.deliveryPartner.phoneE164);
    setPartnerNotes(order.data.deliveryPartner.internalNotes ?? '');
  }, [order.data?.deliveryPartner]);
  if (order.loading) return <div className="admin-page"><Loading /></div>;
  if (!order.data) return <div className="admin-page"><Notice tone="error">{order.error || 'Order not found.'}</Notice></div>;
  const item = order.data;
  const nextStatus = item.fulfilmentStatus === 'placed' ? 'accepted'
    : item.fulfilmentStatus === 'accepted' ? 'preparing'
      : item.fulfilmentStatus === 'preparing' ? item.fulfilmentMethod === 'pickup' ? 'ready_for_pickup' : 'out_for_delivery'
        : item.fulfilmentStatus === 'ready_for_pickup' ? 'completed'
          : item.fulfilmentStatus === 'out_for_delivery' ? 'delivered'
            : '';
  const statusActionLabel: Record<string, string> = {
    accepted: 'Confirm order',
    preparing: 'Mark as packed',
    ready_for_pickup: 'Mark ready for pickup',
    out_for_delivery: 'Mark as Out for Delivery',
    delivered: 'Mark as Delivered',
    completed: 'Confirm pickup completed',
  };
  const canAssignPartner = item.fulfilmentMethod === 'delivery'
    && ['preparing', 'out_for_delivery', 'delivery_failed'].includes(item.fulfilmentStatus)
    && (!item.deliveryPartner || item.fulfilmentStatus === 'delivery_failed');
  const selectedPartner = partners.data?.data.find((partner) => getId(partner) === partnerId);
  const act = async (operation: () => Promise<unknown>, success: string) => {
    setError(''); setMessage('');
    try { await operation(); setMessage(success); await reload(); }
    catch (cause) { setError(displayError(cause)); }
  };
  const assignPartner = (event: FormEvent) => {
    event.preventDefault();
    void act(
      async () => {
        const assigned = await api.assignDeliveryPartner(id, {
          ...(partnerId ? { partnerId } : { name: partnerName, phone: partnerPhone }),
          ...(partnerNotes.trim() ? { internalNotes: partnerNotes.trim() } : {}),
        });
        await partners.reload(false);
        return assigned;
      },
      item.deliveryPartner ? 'Delivery partner updated.' : 'Delivery partner assigned.',
    );
  };
  return (
    <div className="admin-page">
      <div className="breadcrumbs"><Link to="/admin/orders">Orders</Link><span>/</span>{item.orderReference}</div>
      <PageIntro eyebrow="Order workspace" title={item.orderReference} description={`${item.customerName} · ${item.customerPhoneE164}`}>
        <StatusBadge value={item.fulfilmentStatus} fulfilmentMethod={item.fulfilmentMethod} />
      </PageIntro>
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      <div className="order-detail-grid">
        <section className="panel">
          <h2>Order items</h2>
          {item.items.map((line, index) => <div key={`${line.productId}-${index}`} className="order-line"><span>{line.productName} × {line.quantity}</span><strong>{formatMoney(line.lineTotalPaise)}</strong></div>)}
          <div className="order-line"><span>Subtotal</span><strong>{formatMoney(item.subtotalPaise)}</strong></div>
          <div className="order-line"><span>Delivery</span><strong>{formatMoney(item.deliveryFeePaise)}</strong></div>
          <div className="order-line total-line"><span>Total</span><strong>{formatMoney(item.totalPaise)}</strong></div>
          <h3>Delivery & payment</h3>
          <p>{item.fulfilmentMethod}: {item.address ? `${item.address.addressLine1}, ${item.address.locality}, ${item.address.postalCode}` : 'Pickup'}</p>
          <p>Payment status: <StatusBadge value={item.paymentStatus} /></p>
          {item.paymentEvents?.length ? <div className="order-history-admin"><h3>Payment review history</h3>{item.paymentEvents.map((event, index) => <p key={`${event.status}-${event.createdAt}-${index}`}><StatusBadge value={event.status} /> {new Date(event.createdAt).toLocaleString('en-IN')} · {event.note}</p>)}</div> : null}
          {item.statusHistory?.length ? <div className="order-history-admin"><h3>Status history</h3>{item.statusHistory.map((entry, index) => <p key={`${entry.status}-${entry.changedAt}-${index}`}><StatusBadge value={entry.status} fulfilmentMethod={item.fulfilmentMethod} /> {new Date(entry.changedAt).toLocaleString('en-IN')}{entry.note ? ` · ${entry.note}` : ''}</p>)}</div> : null}
        </section>
        <aside className="panel action-panel">
          <h2>Actions</h2>
          <p>Fulfilment: <StatusBadge value={item.fulfilmentStatus} fulfilmentMethod={item.fulfilmentMethod} /></p>
          {canAssignPartner && <form className="stack-form delivery-partner-form" onSubmit={assignPartner}>
            <h3>Delivery Assignment</h3>
            {admin && <label className="field"><span>Select an existing delivery partner</span><select value={partnerId} onChange={(event) => {
              const selectedId = event.target.value;
              const selected = partners.data?.data.find((partner) => getId(partner) === selectedId);
              setPartnerId(selectedId);
              if (selected) {
                setPartnerName(selected.name ?? '');
                setPartnerPhone(selected.phoneE164 ?? selected.phone ?? '');
              }
            }}><option value="">Manual assignment (legacy)</option>{item.deliveryPartner?.userId && !partners.data?.data.some((partner) => getId(partner) === item.deliveryPartner?.userId) && <option value={item.deliveryPartner.userId}>{item.deliveryPartner.name} · {item.deliveryPartner.phoneE164} · currently assigned</option>}{partners.data?.data.map((partner) => <option key={getId(partner)} value={getId(partner)} disabled={partner.status === 'disabled' && getId(partner) !== item.deliveryPartner?.userId}>{partner.name || 'Delivery Partner'} · {partner.phoneE164 ?? partner.phone} · {partner.status}</option>)}</select></label>}
            {partners.error && admin && <Notice tone="error">{partners.error}</Notice>}
            {selectedPartner && <div className="delivery-partner-card"><strong>Selected partner details</strong><span>{selectedPartner.name || 'Delivery Partner'}</span><a href={`tel:${selectedPartner.phoneE164 ?? selectedPartner.phone}`}>{selectedPartner.phoneE164 ?? selectedPartner.phone}</a>{selectedPartner.email && <span>{selectedPartner.email}</span>}<small>Account {getId(selectedPartner)} · {selectedPartner.status} · {selectedPartner.assignedCount} active orders</small></div>}
            {admin && partners.data && partners.data.pagination.totalPages > 1 && <Pagination page={partnerPage} pages={partners.data.pagination.totalPages} onChange={setPartnerPage} />}
            {!partnerId && <><label className="field"><span>Partner name</span><input required maxLength={120} value={partnerName} onChange={(event) => setPartnerName(event.target.value)} /></label>
            <label className="field"><span>Indian mobile number</span><input required inputMode="tel" pattern="(\\+91)?[6-9][0-9]{9}" value={partnerPhone} onChange={(event) => setPartnerPhone(event.target.value)} /></label></>}
            <label className="field"><span>Internal delivery notes (optional)</span><textarea maxLength={500} rows={2} value={partnerNotes} onChange={(event) => setPartnerNotes(event.target.value)} /></label>
            <button className="button button-outline button-full">{item.deliveryPartner ? 'Save reassignment' : 'Assign partner'}</button>
          </form>}
          {nextStatus && <><label className="field"><span>Customer-visible status note (optional)</span><textarea maxLength={500} rows={2} value={statusNote} onChange={(event) => setStatusNote(event.target.value)} /></label>
            <button className="button button-full" disabled={nextStatus === 'out_for_delivery' && item.fulfilmentMethod === 'delivery' && !item.deliveryPartner} onClick={() => void act(() => api.fulfilOrder(id, nextStatus, statusNote), `${orderStatusLabel(nextStatus, item.fulfilmentMethod)} status recorded.`)}>{statusActionLabel[nextStatus]}</button>
          </>}
          <section className="delivery-partner-card"><strong>Delivery Assignment</strong>{item.deliveryPartner ? <><span>Assignment status: Assigned</span><span>{item.deliveryPartner.name}</span><a href={`tel:${item.deliveryPartner.phoneE164}`}>{item.deliveryPartner.phoneE164}</a><small>Assigned {new Date(item.deliveryPartner.assignedAt).toLocaleString('en-IN')}</small>{item.deliveryPartner.userId && <Link to={`/admin/delivery-partners/${item.deliveryPartner.userId}`}>View partner profile and other orders</Link>}</> : <><span>Not assigned</span>{canAssignPartner && <span>Assign an existing partner above to enable delivery progress.</span>}</>}</section>
          {item.deliveryPartnerHistory?.length ? <div className="delivery-partner-card"><strong>Previous assignments</strong>{item.deliveryPartnerHistory.map((assignment, index) => <span key={`${assignment.userId ?? assignment.name}-${index}`}>{assignment.name} · {assignment.phoneE164} · {new Date(assignment.assignedAt).toLocaleString('en-IN')} to {new Date(assignment.unassignedAt).toLocaleString('en-IN')}</span>)}</div> : null}
          <label className="field"><span>Internal note</span><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Only staff and admins can see this" /></label>
          <button className="button button-outline button-full" disabled={!note.trim()} onClick={() => void act(() => api.addOrderNote(id, note), 'Internal note added.')}>Add note</button>
          {item.internalNotes?.map((entry, index) => <p className="internal-note" key={`${index}-${entry}`}>{entry}</p>)}
          {admin && item.paymentStatus === 'pending_verification' && <><hr /><h3>Review payment status</h3><p>Confirm only after verifying payment. This review is recorded and cannot be changed here afterward.</p><label className="field"><span>Required review note</span><textarea minLength={1} maxLength={1000} rows={2} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} /></label><div className="button-row"><button className="button" disabled={!reviewNote.trim()} onClick={() => void act(() => api.reviewPayment(id, 'confirmed', reviewNote), 'Payment confirmed.')}>Confirm received payment</button><button className="button button-danger" disabled={!reviewNote.trim()} onClick={() => void act(() => api.reviewPayment(id, 'rejected', reviewNote), 'Payment marked rejected.')}>Mark payment rejected</button></div></>}
          {admin && item.cancellationRequest?.requestedAt && <><hr /><h3>Cancellation request</h3><p>Received {new Date(item.cancellationRequest.requestedAt).toLocaleString('en-IN')}</p><p>{item.cancellationRequest.customerNote || 'No customer note provided.'}</p>{item.cancellationRequest.decision ? <Notice>Request {item.cancellationRequest.decision}{item.cancellationRequest.adminNote ? `: ${item.cancellationRequest.adminNote}` : ''}</Notice> : <><label className="field"><span>Response note (optional)</span><textarea maxLength={500} rows={2} value={cancellationNote} onChange={(event) => setCancellationNote(event.target.value)} /></label><div className="button-row"><button className="button" onClick={() => void act(() => api.reviewCancellation(id, 'approved', cancellationNote), 'Cancellation approved.')}>Approve</button><button className="button button-outline" onClick={() => void act(() => api.reviewCancellation(id, 'rejected', cancellationNote), 'Cancellation declined.')}>Decline</button></div></>}</>}
        </aside>
      </div>
    </div>
  );
}

function AdminDeliveryPartnersPage(): ReactNode {
  const [partnerPage, setPartnerPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const partners = useLoad(() => api.deliveryPartners(partnerPage, 100), [partnerPage]);
  const orders = useLoad(() => api.adminOrders(new URLSearchParams({ page: String(orderPage), limit: '100' })), [orderPage]);
  useRefreshOnFocus(partners.reload);
  useRefreshOnFocus(orders.reload);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [internalNotes, setInternalNotes] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const eligibleOrders = orders.data?.data.filter((order) =>
    order.fulfilmentMethod === 'delivery'
      && ['preparing', 'out_for_delivery', 'delivery_failed'].includes(order.fulfilmentStatus)
      && (!order.deliveryPartner || order.fulfilmentStatus === 'delivery_failed'),
  ) ?? [];
  const selectedPartner = partners.data?.data.find((partner) => getId(partner) === selectedPartnerId);

  const toggleOrder = (orderId: string) => {
    if (!selectedOrderIds.includes(orderId) && selectedOrderIds.length >= 100) {
      setError('Bulk assignment is limited to 100 orders per request.');
      return;
    }
    setError('');
    setSelectedOrderIds((current) => current.includes(orderId)
      ? current.filter((id) => id !== orderId)
      : [...current, orderId]);
  };
  const assignSelectedOrders = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedPartnerId || !selectedOrderIds.length) return;
    if (!window.confirm(`Assign ${selectedOrderIds.length} order(s) to ${selectedPartner?.name || 'this delivery partner'}?`)) return;
    setError('');
    setMessage('');
    try {
      await api.bulkAssignDeliveryPartner({
        partnerId: selectedPartnerId,
        orderIds: selectedOrderIds,
        ...(internalNotes.trim() ? { internalNotes: internalNotes.trim() } : {}),
      });
      setSelectedOrderIds([]);
      setInternalNotes('');
      setMessage('Selected orders were assigned.');
      await Promise.all([partners.reload(false), orders.reload(false)]);
    } catch (cause) {
      setError(displayError(cause));
    }
  };

  return <div className="admin-page">
    <PageIntro eyebrow="Fulfilment" title="Delivery Partners" description="Review partner accounts and workload, assign multiple eligible orders, and open individual order assignments." />
    {(partners.error || orders.error || error) && <Notice tone="error">{error || partners.error || orders.error}</Notice>}
    {message && <Notice tone="success">{message}</Notice>}
    <section className="admin-panel">
      <div className="panel-heading"><div><span className="eyebrow">Partner accounts</span><h2>Delivery partner directory</h2></div></div>
      {partners.loading ? <Loading /> : partners.data?.data.length ? <div className="admin-table-wrap"><table><thead><tr><th>Partner</th><th>Mobile</th><th>Email</th><th>Account ID</th><th>Status</th><th>Active orders</th><th>Details</th></tr></thead><tbody>{partners.data.data.map((partner) => <tr key={getId(partner)}><td>{partner.name || 'Delivery Partner'}</td><td><a href={`tel:${partner.phoneE164 ?? partner.phone}`}>{partner.phoneE164 ?? partner.phone}</a></td><td>{partner.email || '—'}</td><td><code>{getId(partner)}</code></td><td><StatusBadge value={partner.status ?? 'active'} /></td><td>{partner.assignedCount}</td><td><Link to={`/admin/delivery-partners/${getId(partner)}`}>View details and orders</Link></td></tr>)}</tbody></table></div> : !partners.error && <EmptyState title="No delivery partner accounts found">Create or promote an account through the existing account workflow; orders do not create partner accounts.</EmptyState>}
      {partners.data && partners.data.pagination.totalPages > 1 && <Pagination page={partnerPage} pages={partners.data.pagination.totalPages} onChange={(page) => { setSelectedPartnerId(''); setPartnerPage(page); }} />}
    </section>
    <section className="admin-panel">
      <div className="panel-heading"><div><span className="eyebrow">Order assignment</span><h2>Assign eligible orders</h2></div></div>
      <form className="stack-form" onSubmit={(event) => void assignSelectedOrders(event)}>
        <label className="field"><span>Delivery partner</span><select required value={selectedPartnerId} onChange={(event) => setSelectedPartnerId(event.target.value)}><option value="">Select an active partner</option>{partners.data?.data.filter((partner) => partner.status === 'active').map((partner) => <option key={getId(partner)} value={getId(partner)}>{partner.name || 'Delivery Partner'} · {partner.phoneE164 ?? partner.phone}</option>)}</select></label>
        {selectedPartner && <div className="delivery-partner-card"><strong>Selected partner</strong><span>{selectedPartner.name || 'Delivery Partner'}</span><a href={`tel:${selectedPartner.phoneE164 ?? selectedPartner.phone}`}>{selectedPartner.phoneE164 ?? selectedPartner.phone}</a>{selectedPartner.email && <span>{selectedPartner.email}</span>}<small>{selectedPartner.assignedCount} active assigned order(s)</small></div>}
        <label className="field"><span>Internal assignment note (optional)</span><textarea maxLength={500} rows={2} value={internalNotes} onChange={(event) => setInternalNotes(event.target.value)} /></label>
        {orders.loading ? <Loading /> : eligibleOrders.length ? <div className="admin-table-wrap"><table><thead><tr><th>Select</th><th>Order</th><th>Customer</th><th>Delivery status</th><th>Assigned partner</th></tr></thead><tbody>{eligibleOrders.map((order) => <tr key={order._id}><td><input type="checkbox" aria-label={`Select order ${order.orderReference}`} checked={selectedOrderIds.includes(order._id)} disabled={!selectedOrderIds.includes(order._id) && selectedOrderIds.length >= 100} onChange={() => toggleOrder(order._id)} /></td><td><Link to={`/admin/orders/${order._id}`}>{order.orderReference}</Link></td><td>{order.customerName}<small>{order.customerPhoneE164}</small></td><td><StatusBadge value={order.fulfilmentStatus} fulfilmentMethod={order.fulfilmentMethod} /></td><td>{order.deliveryPartner?.name || 'Not assigned'}</td></tr>)}</tbody></table></div> : !orders.error && <EmptyState title="No eligible delivery orders on this page" />}
        {orders.data && orders.data.pagination.totalPages > 1 && <Pagination page={orderPage} pages={orders.data.pagination.totalPages} onChange={setOrderPage} />}
        <button className="button" disabled={!selectedPartnerId || !selectedOrderIds.length}>{`Assign ${selectedOrderIds.length || ''} selected order${selectedOrderIds.length === 1 ? '' : 's'}`}</button>
      </form>
    </section>
  </div>;
}

function AdminDeliveryPartnerPage(): ReactNode {
  const { id = '' } = useParams();
  const [page, setPage] = useState(1);
  const result = useLoad(() => api.deliveryPartner(id, page), [id, page]);
  useRefreshOnFocus(result.reload);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const details = result.data;
  const partner = details?.partner;
  const toggleStatus = async () => {
    if (!partner) return;
    const status = partner.status === 'disabled' ? 'active' : 'disabled';
    setError('');
    setMessage('');
    try {
      await api.updateDeliveryPartnerStatus(id, status);
      await result.reload(false);
      setMessage(`Partner account ${status === 'active' ? 'activated' : 'deactivated'}.`);
    } catch (cause) {
      setError(displayError(cause));
    }
  };
  if (result.loading) return <div className="admin-page"><Loading /></div>;
  if (!details || !partner) return <div className="admin-page"><Notice tone="error">{result.error || 'Delivery partner not found.'}</Notice></div>;
  return <div className="admin-page">
    <div className="breadcrumbs"><Link to="/admin/delivery-partners">Delivery Partners</Link><span>/</span>Partner details</div>
    <PageIntro eyebrow="Delivery partner profile" title={partner.name || 'Delivery Partner'} description="Account details and orders currently assigned to this partner." />
    {error && <Notice tone="error">{error}</Notice>}{message && <Notice tone="success">{message}</Notice>}
    <section className="panel delivery-partner-card"><strong>Partner details</strong><span>Mobile: <a href={`tel:${partner.phoneE164 ?? partner.phone}`}>{partner.phoneE164 ?? partner.phone}</a></span><span>Email: {partner.email || 'Not available'}</span><span>Account ID: <code>{getId(partner)}</code></span><span>Status: <StatusBadge value={partner.status ?? 'active'} /></span><span>Assigned orders on this list: {details.orders.pagination.total}</span><button className="button button-outline" onClick={() => void toggleStatus()}>{partner.status === 'disabled' ? 'Activate partner' : 'Deactivate partner'}</button></section>
    <section className="admin-panel"><div className="panel-heading"><div><span className="eyebrow">Current assignments</span><h2>Orders assigned to this partner</h2></div></div>
      {details.orders.data.length ? <div className="admin-table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Delivery status</th><th>Assigned at</th><th>Open</th></tr></thead><tbody>{details.orders.data.map((order) => <tr key={order._id}><td>{order.orderReference}</td><td>{order.customerName}<small>{order.customerPhoneE164}</small></td><td><StatusBadge value={order.fulfilmentStatus} fulfilmentMethod={order.fulfilmentMethod} /></td><td>{order.deliveryPartner?.assignedAt ? new Date(order.deliveryPartner.assignedAt).toLocaleString('en-IN') : '—'}</td><td><Link to={`/admin/orders/${order._id}`}>Open order</Link></td></tr>)}</tbody></table></div> : <EmptyState title="No current orders assigned" />}
      {details.orders.pagination.totalPages > 1 && <Pagination page={page} pages={details.orders.pagination.totalPages} onChange={setPage} />}
    </section>
  </div>;
}

export function SellerRegistrationPage(): ReactNode {
  const { reloadUser } = useAuth();
  const navigate = useNavigate();
  const categories = useLoad(() => api.categories());
  const [submitted, setSubmitted] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    shgName: '',
    representative: '',
    phone: '',
    city: 'Damoh',
    address: '',
    categoryId: 'womens-apparel-accessories',
    subcategoryId: 'jewellery-accessories',
    productType: '',
    fssaiRegistrationNumber: '',
  });

  function updateField(field: keyof typeof form, value: string): void {
    setForm((current) => ({ ...current, [field]: value }));
  }

  const selectedCategory = categories.data?.find((category) => category.categoryId === form.categoryId);
  const selectedSubcategory = selectedCategory?.subcategories.find((subcategory) => subcategory.subcategoryId === form.subcategoryId);
  const isFoodSeller = form.categoryId === 'food-items';

  async function submitApplication(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setSubmitted('');
    setSaving(true);
    try {
      const { fssaiRegistrationNumber, ...application } = form;
      const result = await api.submitSellerApplication({
        ...application,
        ...(isFoodSeller ? { fssaiRegistrationNumber } : {}),
      });
      setSubmitted(result.message || 'Seller profile created and active! Redirecting to your Seller Portal…');
      if (reloadUser) {
        await reloadUser().catch(() => {});
      }
      setTimeout(() => {
        navigate('/seller');
      }, 1200);
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page-container narrow">
      <div className="page-intro">
        <div>
          <span className="eyebrow">Seller onboarding</span>
          <h1>Start as a new seller</h1>
          <p>Register your Self-Help Group or artisan collective. Your store is activated immediately with zero manual bottleneck.</p>
        </div>
        <Link to="/seller" className="button button-outline">Back to seller portal</Link>
      </div>
      <section className="panel seller-application-card">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">SHG application</span>
            <h2>Basic seller profile</h2>
          </div>
        </div>
        <div className="panel-body compact-form">
          {submitted && <Notice tone="success">{submitted}</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          {categories.error && <div className="section-state"><Notice tone="error">{categories.error}</Notice><button type="button" className="button button-outline" onClick={() => void categories.reload()}>Retry categories</button></div>}
          <form className="stack-form" onSubmit={(event) => void submitApplication(event)}>
            <label className="field"><span>SHG or seller name</span><input required value={form.shgName} onChange={(event) => updateField('shgName', event.target.value)} placeholder="Example: Sakhi Craft Collective" /></label>
            <label className="field"><span>Authorized representative</span><input required value={form.representative} onChange={(event) => updateField('representative', event.target.value)} placeholder="Full name" /></label>
            <label className="field"><span>Phone number</span><input required type="tel" inputMode="tel" pattern="(\\+91)?[6-9][0-9]{9}" title="Enter a valid 10-digit Indian mobile number, optionally with +91." maxLength={13} value={form.phone} onChange={(event) => updateField('phone', event.target.value)} placeholder="+919876543210" /></label>
            <div className="form-grid two-up">
              <label className="field"><span>City</span><select value={form.city} onChange={(event) => updateField('city', event.target.value)}><option>Damoh</option></select></label>
              <label className="field"><span>Main category</span><select required disabled={categories.loading || !categories.data?.length} value={form.categoryId} onChange={(event) => {
                const nextCategory = categories.data?.find((category) => category.categoryId === event.target.value);
                setForm((current) => ({ ...current, categoryId: event.target.value, subcategoryId: nextCategory?.subcategories[0]?.subcategoryId ?? '', productType: '', fssaiRegistrationNumber: '' }));
              }}>{(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}</select></label>
            </div>
            <label className="field"><span>Subcategory</span><select required disabled={!selectedCategory} value={form.subcategoryId} onChange={(event) => {
              setForm((current) => ({ ...current, subcategoryId: event.target.value, productType: '' }));
            }}>{(selectedCategory?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}</select></label>
            <label className="field"><span>Primary product type</span><input required list="seller-application-product-types" value={form.productType} onChange={(event) => updateField('productType', event.target.value)} placeholder="Describe the product type" /><datalist id="seller-application-product-types">{(selectedSubcategory?.productTypes ?? []).map((type) => <option key={type.productTypeId} value={type.productType} />)}</datalist></label>
            {isFoodSeller && <label className="field"><span>FSSAI registration or licence number</span><input required inputMode="numeric" pattern="[0-9]{14}" maxLength={14} value={form.fssaiRegistrationNumber} onChange={(event) => updateField('fssaiRegistrationNumber', event.target.value)} placeholder="14-digit number" /><small>Food seller access and food listings stay blocked until verified.</small></label>}
            <label className="field"><span>Registered address</span><textarea required rows={4} value={form.address} onChange={(event) => updateField('address', event.target.value)} placeholder="Street, locality, village, city" /></label>
            <Notice tone="success">Your seller account is activated automatically upon submitting this form. You can immediately access the Seller Portal, list handcrafted products, and receive local customer orders.</Notice>
            <button type="submit" className="button button-full" disabled={saving || categories.loading || !categories.data?.length}>{saving ? 'Activating account…' : 'Submit & Activate Seller Account'}</button>
          </form>
        </div>
      </section>
    </div>
  );
}

function CityAdminSellersPage(): ReactNode {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [tab, setTabState] = useState<'approvals' | 'directory' | 'activity'>(() =>
    initialTab === 'approvals' || initialTab === 'activity' || initialTab === 'directory' ? initialTab : 'directory',
  );
  const pendingCountResult = useLoad(
    () => api.cityAdminSellerApplications(new URLSearchParams({ status: 'pending', page: '1', limit: '1' })),
    [],
  );
  const pendingCount = pendingCountResult.data?.pagination.total ?? 0;

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab === 'approvals' || paramTab === 'activity' || paramTab === 'directory') {
      setTabState(paramTab);
    }
  }, [searchParams]);

  const setTab = (next: 'approvals' | 'directory' | 'activity') => {
    setTabState(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">Local operations</p>
          <h1>Sellers &amp; Shops</h1>
          <p>Approve self-registered sellers, onboard shops directly, and monitor live seller activity in your assigned District.</p>
        </div>
      </div>
      <div className="city-admin-tabs" role="tablist" style={{ marginBottom: 14 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'approvals'}
          className={tab === 'approvals' ? 'active' : ''}
          onClick={() => setTab('approvals')}
        >
          Pending Approvals{pendingCount > 0 ? ` (${pendingCount})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'directory'}
          className={tab === 'directory' ? 'active' : ''}
          onClick={() => setTab('directory')}
        >
          Seller Directory &amp; Onboarding
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'activity'}
          className={tab === 'activity' ? 'active' : ''}
          onClick={() => setTab('activity')}
        >
          ⚡ Seller Activity Monitor
        </button>
      </div>
      {tab === 'approvals' ? (
        <CityAdminSellerApplicationsPanel onReviewed={() => void pendingCountResult.reload(false)} />
      ) : tab === 'directory' ? (
        <CityAdminSellerDirectory />
      ) : (
        <CityAdminSellerActivityPanel />
      )}
    </div>
  );
}

function CityAdminSellerApplicationsPanel({ onReviewed }: { onReviewed: () => void }): ReactNode {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'needs_info' | 'approved' | 'rejected' | ''>('pending');
  const [page, setPage] = useState(1);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [fssaiChecked, setFssaiChecked] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (statusFilter) query.set('status', statusFilter);
  const result = useLoad(() => api.cityAdminSellerApplications(query), [page, statusFilter]);
  useRefreshOnFocus(result.reload);

  const decide = async (app: import('./types').SellerApplication, decision: 'approved' | 'rejected' | 'needs_info') => {
    const isFood =
      app.primaryCategoryId === 'food-items' ||
      app.primaryCategoryId === 'food' ||
      app.primaryCategoryName?.toUpperCase() === 'FOOD' ||
      app.fssaiStatus === 'pending' ||
      Boolean(app.fssaiRegistrationNumber);
    const note = (notes[app._id] || '').trim();
    if (decision === 'rejected' && !note) {
      setError(`Enter a rejection reason for "${app.shgName}" before rejecting.`);
      return;
    }
    if (decision === 'approved' && isFood && !fssaiChecked[app._id]) {
      setError(`Confirm FSSAI verification for food seller "${app.shgName}" before approving.`);
      return;
    }
    setBusyId(app._id);
    setError('');
    setMessage('');
    try {
      await api.reviewSellerApplication(
        app._id,
        decision,
        note || undefined,
        isFood && decision === 'approved' ? 'verified' : undefined,
      );
      setMessage(
        decision === 'approved'
          ? `Approved "${app.shgName}" — Seller role is now active.`
          : decision === 'rejected'
            ? `Rejected seller application for "${app.shgName}".`
            : `Requested more info from "${app.shgName}".`,
      );
      await result.reload(false);
      onReviewed();
      window.dispatchEvent(new Event('city-admin-work-updated'));
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="city-admin-panel city-admin-order-directory">
      <div className="city-admin-order-tools" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {([
            ['pending', 'Pending'],
            ['needs_info', 'Needs Info'],
            ['approved', 'Approved'],
            ['rejected', 'Rejected'],
            ['', 'All'],
          ] as const).map(([val, label]) => (
            <button
              key={label}
              type="button"
              className={statusFilter === val ? 'city-admin-gradient-button' : 'city-admin-secondary-button'}
              onClick={() => { setPage(1); setStatusFilter(val); setError(''); setMessage(''); }}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="city-admin-secondary-button" onClick={() => void result.reload()}>
          ↻ Refresh
        </button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      {result.error && <div className="city-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      {result.loading ? (
        <Loading label="Loading seller applications…" />
      ) : result.data?.data.length ? (
        <div style={{ display: 'grid', gap: '12px', padding: '14px' }}>
          {result.data.data.map((app) => {
            const isFood =
              app.primaryCategoryId === 'food-items' ||
              app.primaryCategoryId === 'food' ||
              app.primaryCategoryName?.toUpperCase() === 'FOOD' ||
              app.fssaiStatus === 'pending' ||
              Boolean(app.fssaiRegistrationNumber);
            const canReview = app.status === 'pending' || app.status === 'needs_info';
            return (
              <div
                key={app._id}
                style={{
                  border: '1px solid var(--ca-border)',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  background: 'var(--ca-surface-subtle)',
                  display: 'grid',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: '15px', color: 'var(--ca-text)' }}>{app.shgName}</strong>
                    <div style={{ fontSize: '13px', color: 'var(--ca-text-soft)', marginTop: '2px' }}>
                      Owner: <strong>{app.representative}</strong> · <a href={`tel:${app.phoneE164}`}>{app.phoneE164}</a> · {app.city}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--ca-muted)', marginTop: '2px' }}>
                      Category: <strong>{app.primaryCategoryName || app.primaryProductType}</strong> · Address: {app.registeredAddress}
                    </div>
                    {isFood && (
                      <div style={{ fontSize: '12px', marginTop: '4px', color: 'var(--ca-text)' }}>
                        FSSAI License: <strong>{app.fssaiRegistrationNumber || 'Missing (cannot approve)'}</strong> · Status: <strong>{app.fssaiStatus}</strong>
                      </div>
                    )}
                  </div>
                  <StatusBadge value={app.status} />
                </div>
                {app.reviewNote && !canReview && (
                  <div style={{ fontSize: '12px', color: 'var(--ca-text-soft)' }}>Review note: {app.reviewNote}</div>
                )}
                {canReview && (
                  <div style={{ display: 'grid', gap: '8px', borderTop: '1px solid var(--ca-border)', paddingTop: '10px' }}>
                    {isFood && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--ca-text)', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(fssaiChecked[app._id])}
                          onChange={(e) => setFssaiChecked((prev) => ({ ...prev, [app._id]: e.target.checked }))}
                        />
                        <span>I have verified the 14-digit FSSAI license ({app.fssaiRegistrationNumber || 'N/A'})</span>
                      </label>
                    )}
                    <input
                      type="text"
                      placeholder="Review note (required for rejection, optional for approval)"
                      value={notes[app._id] || ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [app._id]: e.target.value }))}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: '1px solid var(--ca-border-strong)',
                        background: 'var(--ca-input-bg)',
                        color: 'var(--ca-text)',
                        fontSize: '13px',
                      }}
                    />
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="city-admin-gradient-button"
                        disabled={busyId === app._id}
                        onClick={() => void decide(app, 'approved')}
                      >
                        {busyId === app._id ? 'Saving…' : '✓ Approve & Activate Seller'}
                      </button>
                      <button
                        type="button"
                        className="city-admin-secondary-button"
                        disabled={busyId === app._id}
                        onClick={() => void decide(app, 'needs_info')}
                      >
                        Request Info
                      </button>
                      <button
                        type="button"
                        className="city-admin-secondary-button"
                        style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.4)' }}
                        disabled={busyId === app._id}
                        onClick={() => void decide(app, 'rejected')}
                      >
                        ✕ Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="city-admin-empty">No {statusFilter ? statusFilter.replace('_', ' ') : ''} seller applications found.</div>
      )}
      {result.data && result.data.pagination.totalPages > 1 && (
        <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />
      )}
    </section>
  );
}

function CityAdminSellerDirectory(): ReactNode {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const query = new URLSearchParams({ page: String(page), limit: '20' });
  if (search.trim()) query.set('q', search.trim());
  const result = useLoad(() => api.cityAdminSellers(query), [page, search]);
  useRefreshOnFocus(result.reload);

  return (
    <section className="city-admin-panel city-admin-order-directory">
      <div className="city-admin-order-tools" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <label className="city-admin-search-field">
          <span aria-hidden="true">⌕</span>
          <input
            aria-label="Search city sellers"
            placeholder="Search seller by name or phone"
            value={search}
            onChange={(event) => { setPage(1); setSearch(event.target.value); }}
          />
        </label>
        <button
          className="city-admin-gradient-button"
          onClick={() => { setShowAddForm(!showAddForm); setError(''); setMessage(''); }}
        >
          {showAddForm ? '✕ Close Form' : '＋ Add Seller'}
        </button>
      </div>
      {showAddForm && (
        <div style={{ borderTop: '1px solid var(--ca-border)', borderBottom: '1px solid var(--ca-border)' }}>
          <SellerOnboardingWizard
            cityAdminMode
            assignedCity={user?.assignedCity || 'Damoh'}
            onCancel={() => setShowAddForm(false)}
            onCityAdminComplete={(sellerName) => {
              setMessage(`Seller "${sellerName}" onboarded and activated in ${user?.assignedCity || 'Damoh'}!`);
              setShowAddForm(false);
              void result.reload(false);
            }}
          />
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      {result.error && <div className="city-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
      {result.loading ? (
        <Loading label="Loading city sellers…" />
      ) : result.error ? null : result.data?.data.length ? (
        <div className="city-admin-table-wrap">
          <table className="city-admin-table">
            <thead>
              <tr>
                <th>Seller / Shop</th>
                <th>Contact</th>
                <th>Assigned City</th>
                <th>Categories</th>
                <th>Products</th>
                <th>Orders</th>
              </tr>
            </thead>
            <tbody>
              {result.data.data.map((seller) => (
                <tr key={seller._id}>
                  <td><strong>{seller.name || 'Seller'}</strong></td>
                  <td>
                    <a href={`tel:${seller.phoneE164}`}>{seller.phoneE164}</a>
                    {seller.email && <small style={{ display: 'block', color: '#64748b' }}>{seller.email}</small>}
                  </td>
                  <td>{seller.assignedCity || user?.assignedCity || 'Damoh'}</td>
                  <td>{seller.productCategories.join(', ') || 'No listed products'}</td>
                  <td>{seller.productCount}</td>
                  <td>{seller.orderCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="city-admin-empty">No sellers are registered in {user?.assignedCity ?? 'this city'} yet.</div>
      )}
      {result.data && result.data.pagination.totalPages > 1 && (
        <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />
      )}
    </section>
  );
}

function CityAdminProfilePage(): ReactNode {
  const result = useLoad(() => api.cityAdminProfile(), []);
  useRefreshOnFocus(result.reload);

  const data = result.data;
  const profile = data?.profile;
  const bank = data?.bankAccount;
  const compensation = data?.compensation;

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">Account &amp; Official Records</p>
          <h1>City Administrator Profile</h1>
          <p>Official verified identity, residential credentials, banking coordinates, and earnings ledger.</p>
        </div>
      </div>

      {result.error && (
        <div className="city-admin-error" role="alert">
          {result.error}
          <button type="button" onClick={() => void result.reload()}>Retry</button>
        </div>
      )}

      {result.loading ? (
        <Loading label="Loading profile and compensation details…" />
      ) : profile && bank && compensation ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* READ-ONLY SECURITY NOTICE */}
          <div style={{ background: 'var(--ca-green-soft)', border: '1px solid var(--ca-green-border)', borderRadius: '10px', padding: '16px 20px', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <span style={{ fontSize: '24px' }} role="img" aria-label="shield">🛡️</span>
            <div>
              <strong style={{ display: 'block', color: 'var(--ca-green-text)', fontSize: '15px' }}>Profile Locked &amp; Super Admin Verified</strong>
              <p style={{ margin: 0, color: 'var(--ca-text-soft)', fontSize: '13px' }}>
                For regulatory and compliance safety, personal credentials, residential address, Aadhaar ID, and bank coordinates cannot be edited directly by the City Administrator. If any updates are needed, please contact the Super Administrator.
              </p>
            </div>
          </div>

          {/* TWO COLUMN GRID FOR PERSONAL & BANK DETAILS */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '20px' }}>
            {/* PERSONAL & GOVERNMENT IDENTITY CARD */}
            <section className="city-admin-panel" style={{ margin: 0 }}>
              <div className="city-admin-panel-heading">
                <div>
                  <h2 style={{ fontSize: '18px', margin: 0 }}>Identity &amp; Residential Credentials</h2>
                  <p style={{ margin: 0, fontSize: '13px' }}>Verified details recorded during onboarding by Super Admin</p>
                </div>
                <span className="status-pill status-active" style={{ textTransform: 'uppercase', fontSize: '11px', letterSpacing: '0.05em' }}>{profile.status}</span>
              </div>
              <div className="panel-body" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Administrator Full Name</span>
                  <strong style={{ fontSize: '16px', color: 'var(--ca-text)' }}>{profile.name}</strong>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Verified Contact Number</span>
                    <strong style={{ fontSize: '15px', color: 'var(--ca-text)' }}>{profile.phoneE164}</strong>
                    <span style={{ color: 'var(--ca-green-text)', fontSize: '12px', display: 'block', marginTop: '2px' }}>✓ Verified OTP Mobile</span>
                  </div>
                  <div>
                    <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Registered Email</span>
                    <strong style={{ fontSize: '14px', color: 'var(--ca-text)' }}>{profile.email || 'None on record'}</strong>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Assigned Operational City</span>
                  <strong style={{ fontSize: '15px', color: 'var(--ca-blue-text)' }}>{profile.assignedCity}</strong>
                </div>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Residential / Living Address</span>
                  <p style={{ margin: '4px 0 0', color: 'var(--ca-text-soft)', fontSize: '14px', background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: '6px', padding: '10px 12px' }}>
                    {profile.residentialAddress}
                  </p>
                </div>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Identification / Aadhaar Card Number</span>
                  <code style={{ display: 'inline-block', marginTop: '4px', background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', padding: '4px 8px', borderRadius: '4px', fontSize: '13px', fontWeight: 600, color: 'var(--ca-text)' }}>
                    {profile.aadhaarNumber}
                  </code>
                </div>
              </div>
            </section>

            {/* BANKING & PAYOUT COORDINATES CARD */}
            <section className="city-admin-panel" style={{ margin: 0 }}>
              <div className="city-admin-panel-heading">
                <div>
                  <h2 style={{ fontSize: '18px', margin: 0 }}>Registered Bank Details</h2>
                  <p style={{ margin: 0, fontSize: '13px' }}>Designated beneficiary coordinates for commission disbursements</p>
                </div>
                <span className="status-pill status-approved" style={{ textTransform: 'uppercase', fontSize: '11px', letterSpacing: '0.05em' }}>
                  {bank.verified ? 'Verified Account' : 'Recorded'}
                </span>
              </div>
              <div className="panel-body" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Account Holder Name</span>
                  <strong style={{ fontSize: '16px', color: 'var(--ca-text)' }}>{bank.accountHolderName}</strong>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Bank Name</span>
                    <strong style={{ fontSize: '15px', color: 'var(--ca-text)' }}>{bank.bankName}</strong>
                  </div>
                  <div>
                    <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>IFSC Code</span>
                    <code style={{ fontSize: '13px', color: 'var(--ca-text)' }}>{bank.ifscCode}</code>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Bank Account Number</span>
                  <code style={{ fontSize: '15px', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--ca-text)' }}>
                    {bank.accountNumber && bank.accountNumber !== 'Not provided'
                      ? bank.accountNumber.length > 4
                        ? `•••• •••• ${bank.accountNumber.slice(-4)}`
                        : bank.accountNumber
                      : 'Not provided'}
                  </code>
                </div>
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>UPI ID</span>
                  <strong style={{ fontSize: '14px', color: 'var(--ca-text-soft)' }}>{bank.upiId || 'Not provided'}</strong>
                </div>
                <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: '6px', padding: '10px 12px', marginTop: 'auto' }}>
                  <span style={{ fontSize: '12px', color: 'var(--ca-muted)' }}>Payout Disbursing Authority:</span>
                  <strong style={{ display: 'block', fontSize: '13px', color: 'var(--ca-text)' }}>{compensation.payer}</strong>
                </div>
              </div>
            </section>
          </div>

          {/* COMPENSATION TERMS & EARNINGS BALANCE */}
          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Earnings, Compensation &amp; Payout Balance</h2>
                <p>Contracted compensation rate and real-time ledger of earned commissions and settled payouts.</p>
              </div>
              <span className="city-admin-period">Live Ledger</span>
            </div>

            {/* SUMMARY CARDS */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', padding: '20px 20px 0' }}>
              <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: '8px', padding: '16px' }}>
                <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Compensation Rate</span>
                <strong style={{ fontSize: '16px', color: 'var(--ca-text)', display: 'block', marginTop: '4px' }}>{compensation.rateText}</strong>
                <small style={{ color: 'var(--ca-muted)', display: 'block', marginTop: '2px' }}>Payer: {compensation.payer}</small>
              </div>
              <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: '8px', padding: '16px' }}>
                <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Completed City Sales</span>
                <strong style={{ fontSize: '20px', color: 'var(--ca-text)', display: 'block', marginTop: '4px' }}>{formatMoney(compensation.grossSalesPaise)}</strong>
                <small style={{ color: 'var(--ca-muted)', display: 'block', marginTop: '2px' }}>From {compensation.completedOrdersCount} delivered orders</small>
              </div>
              <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: '8px', padding: '16px' }}>
                <span style={{ fontSize: '11px', color: 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Total Disbursed / Paid Out</span>
                <strong style={{ fontSize: '20px', color: 'var(--ca-green-text)', display: 'block', marginTop: '4px' }}>{formatMoney(compensation.totalDisbursedPaise)}</strong>
                <small style={{ color: 'var(--ca-muted)', display: 'block', marginTop: '2px' }}>Transferred to your bank account</small>
              </div>
              <div style={{ background: compensation.currentPayableBalancePaise > 0 ? 'var(--ca-blue-soft)' : 'var(--ca-surface-subtle)', border: `1px solid ${compensation.currentPayableBalancePaise > 0 ? 'var(--ca-blue-border)' : 'var(--ca-border)'}`, borderRadius: '8px', padding: '16px' }}>
                <span style={{ fontSize: '11px', color: compensation.currentPayableBalancePaise > 0 ? 'var(--ca-blue-text)' : 'var(--ca-muted)', textTransform: 'uppercase', fontWeight: 700, display: 'block' }}>Current Payable Balance</span>
                <strong style={{ fontSize: '22px', color: compensation.currentPayableBalancePaise > 0 ? 'var(--ca-blue-text)' : 'var(--ca-text)', display: 'block', marginTop: '4px' }}>{formatMoney(compensation.currentPayableBalancePaise)}</strong>
                <small style={{ color: compensation.currentPayableBalancePaise > 0 ? 'var(--ca-blue-text)' : 'var(--ca-muted)', display: 'block', marginTop: '2px' }}>
                  {compensation.currentPayableBalancePaise > 0 ? 'Pending Super Admin payout' : 'All earnings fully settled (₹0.00)'}
                </small>
              </div>
            </div>

            <div style={{ padding: '16px 20px', fontSize: '13px', color: 'var(--ca-muted)' }}>
              <p style={{ margin: 0 }}>
                💡 <em>Note: When Super Admin processes your payout disbursement, the transferred funds are sent to your verified bank account and your payable balance automatically updates to ₹0.00.</em>
              </p>
            </div>

            {/* PAYOUT HISTORY */}
            <div style={{ borderTop: '1px solid var(--ca-border)', padding: '20px' }}>
              <h3 style={{ fontSize: '15px', margin: '0 0 12px', color: 'var(--ca-text)' }}>Payout Disbursement History</h3>
              {compensation.payoutHistory && compensation.payoutHistory.length > 0 ? (
                <div className="city-admin-table-wrap">
                  <table className="city-admin-table">
                    <thead>
                      <tr>
                        <th>Disbursement Date</th>
                        <th>Amount Paid</th>
                        <th>UTR / Reference</th>
                        <th>Payment Method</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {compensation.payoutHistory.map((payout, index) => (
                        <tr key={index}>
                          <td>{payout.paidAt ? new Date(payout.paidAt).toLocaleDateString('en-IN') : 'Completed'}</td>
                          <td><strong>{formatMoney(payout.amountPaise)}</strong></td>
                          <td><code>{payout.transactionReference || 'Bank Transfer'}</code></td>
                          <td>{payout.paymentMethod.toUpperCase()}</td>
                          <td><span className="status-pill status-approved">{payout.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="city-admin-empty" style={{ padding: '20px' }}>
                  No past disbursements recorded yet. Payouts processed by Super Admin will appear here.
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}







function CityAdminProductReviewPage(): ReactNode {
  const [searchParams] = useSearchParams();
  const categories = useLoad(() => api.categories());
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [approvalStatus, setApprovalStatus] = useState(() => searchParams.get('approvalStatus') ?? '');
  const urlApprovalStatus = searchParams.get('approvalStatus') ?? '';
  useEffect(() => {
    if (urlApprovalStatus) {
      setApprovalStatus(urlApprovalStatus);
      setStockStatus('all');
      setShowHistory(false);
      setPage(1);
    }
  }, [urlApprovalStatus]);
  const [sellerId, setSellerId] = useState('');
  const [stockStatus, setStockStatus] = useState('all');
  const [listingStatus, setListingStatus] = useState('all');
  const [showHistory, setShowHistory] = useState(false);
  const [flaggingProductId, setFlaggingProductId] = useState('');
  const [flagReason, setFlagReason] = useState('');
  const [reviewingProduct, setReviewingProduct] = useState<CityAdminProduct | null>(null);
  const [selectedPhotoIdx, setSelectedPhotoIdx] = useState(0);
  const [reviewCategoryId, setReviewCategoryId] = useState('');
  const [reviewSubcategoryId, setReviewSubcategoryId] = useState('');
  const [reviewProductType, setReviewProductType] = useState('');
  const [reviewReturnAllowed, setReviewReturnAllowed] = useState<boolean | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [savingFlag, setSavingFlag] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const query = new URLSearchParams({ page: String(page), limit: '20', stockStatus, listingStatus });
  if (search.trim()) query.set('q', search.trim());
  if (categoryId) query.set('categoryId', categoryId);
  if (subcategoryId) query.set('subcategoryId', subcategoryId);
  if (approvalStatus) query.set('approvalStatus', approvalStatus);
  if (sellerId) query.set('sellerId', sellerId);
  const result = useLoad(() => api.cityAdminProducts(query), [page, search, categoryId, subcategoryId, approvalStatus, sellerId, stockStatus, listingStatus]);
  const sellersResult = useLoad(() => api.cityAdminSellers(new URLSearchParams({ page: '1', limit: '100' })), []);
  const selectedCategory = categories.data?.find((category) => category.categoryId === reviewCategoryId);
  const selectedSubcategory = selectedCategory?.subcategories.find((subcategory) => subcategory.subcategoryId === reviewSubcategoryId);
  useRefreshOnFocus(result.reload);

  const getProductPhotos = (product: CityAdminProduct): string[] => {
    const raw = (Array.isArray(product.imageUrls) ? product.imageUrls : [])
      .filter((u): u is string => Boolean(u && u.trim()))
      .map((u) => resolveProductImageUrl(u));
    return Array.from(new Set(raw));
  };

  async function submitFlag(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!flaggingProductId) return;
    setSavingFlag(true);
    setError('');
    setMessage('');
    try {
      await api.flagCityAdminProduct(flaggingProductId, flagReason.trim());
      setMessage('Listing concern recorded and sent for review. Price, stock, and listing status were not changed.');
      setFlaggingProductId('');
      setFlagReason('');
      await result.reload();
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSavingFlag(false);
    }
  }

  function beginProductReview(product: CityAdminProduct): void {
    const category = categories.data?.find((item) => item.categoryId === product.categoryId) ?? categories.data?.[0];
    const subcategory = category?.subcategories.find((item) => item.subcategoryId === product.subcategoryId) ?? category?.subcategories[0];
    setError('');
    setMessage('');
    setFlaggingProductId('');
    setReviewingProduct(product);
    setSelectedPhotoIdx(0);
    setReviewCategoryId(category?.categoryId ?? '');
    setReviewSubcategoryId(subcategory?.subcategoryId ?? '');
    setReviewProductType(product.productType || product.name);
    setReviewReturnAllowed(null);
    setReviewNote('');
  }

  async function reviewProduct(decision: 'approved' | 'rejected'): Promise<void> {
    if (!reviewingProduct) return;
    const returnAllowedChoice = decision === 'approved' ? reviewReturnAllowed : null;
    if (decision === 'approved' && returnAllowedChoice === null) {
      setError('Select Return ON or Return OFF before approval.');
      return;
    }
    setSavingReview(true);
    setError('');
    setMessage('');
    try {
      await api.reviewCityAdminProduct(reviewingProduct._id, {
        decision,
        ...(reviewNote.trim() ? { note: reviewNote.trim() } : {}),
        categoryId: reviewCategoryId,
        subcategoryId: reviewSubcategoryId,
        productType: reviewProductType.trim(),
        ...(returnAllowedChoice !== null ? { returnAllowed: returnAllowedChoice } : {}),
      });
      setMessage(decision === 'approved' ? `"${reviewingProduct.name}" approved and published.` : `"${reviewingProduct.name}" rejected with reason recorded.`);
      setReviewingProduct(null);
      await result.reload(false);
      window.dispatchEvent(new Event('city-admin-work-updated'));
    } catch (cause) {
      setError(displayError(cause));
    } finally {
      setSavingReview(false);
    }
  }

  const quickTab = stockStatus === 'out_of_stock'
    ? 'out_of_stock'
    : stockStatus === 'low_stock'
      ? 'low_stock'
      : approvalStatus || 'all';

  const applyQuickTab = (tab: string) => {
    setPage(1);
    if (tab === 'all') {
      setApprovalStatus('');
      setStockStatus('all');
    } else if (tab === 'low_stock' || tab === 'out_of_stock') {
      setApprovalStatus('');
      setStockStatus(tab);
    } else {
      setApprovalStatus(tab);
      setStockStatus('all');
    }
  };

  const reviewPhotos = reviewingProduct ? getProductPhotos(reviewingProduct) : [];

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">Local operations</p>
          <h1>Products &amp; Inventory</h1>
          <p>Inspect product photos, verify category &amp; compliance, and approve listings from sellers in your District.</p>
        </div>
      </div>

      {/* Quick 1-click Status Tabs */}
      <div className="city-admin-tabs" role="tablist" style={{ marginBottom: 14 }}>
        {[
          { id: 'all', label: 'All Products' },
          { id: 'pending', label: 'Pending Review' },
          { id: 'approved', label: 'Approved' },
          { id: 'rejected', label: 'Rejected' },
          { id: 'low_stock', label: 'Low Stock' },
          { id: 'out_of_stock', label: 'Out of Stock' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={!showHistory && quickTab === t.id}
            className={!showHistory && quickTab === t.id ? 'active' : ''}
            onClick={() => { setShowHistory(false); applyQuickTab(t.id); }}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          role="tab"
          aria-selected={showHistory}
          className={showHistory ? 'active' : ''}
          onClick={() => setShowHistory(true)}
        >
          🕒 Product Change History
        </button>
      </div>

      {error && <div className="city-admin-error" role="alert">{error}</div>}
      {message && <Notice tone="success">{message}</Notice>}
      {categories.error && <div className="city-admin-error" role="alert">Category master unavailable: {categories.error}<button onClick={() => void categories.reload()}>Retry</button></div>}

      {showHistory ? (
        <CityAdminProductChangesPanel sellers={sellersResult.data?.data ?? []} />
      ) : (
      <section className="city-admin-panel city-admin-order-directory">
        <div className="city-admin-order-tools city-admin-product-tools" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <label className="city-admin-search-field" style={{ flex: '1 1 280px', maxWidth: 440 }}>
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              aria-label="Search products by SKU, Barcode, or Name"
              placeholder="Search by SKU (Master / Variant), Barcode, HSN, or Name…"
              value={search}
              onChange={(event) => { setPage(1); setSearch(event.target.value); }}
            />
          </label>
          {search && (
            <button
              type="button"
              className="city-admin-secondary-button"
              style={{ minHeight: 36, padding: '0 12px', fontSize: '0.78rem' }}
              onClick={() => { setPage(1); setSearch(''); }}
            >
              ✕ Clear
            </button>
          )}
          <select aria-label="Filter by main category" value={categoryId} onChange={(event) => { setPage(1); setCategoryId(event.target.value); setSubcategoryId(''); }}>
            <option value="">All categories</option>
            {(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}
          </select>
          {categoryId && (
            <select aria-label="Filter by subcategory" value={subcategoryId} onChange={(event) => { setPage(1); setSubcategoryId(event.target.value); }}>
              <option value="">All subcategories</option>
              {(categories.data?.find((category) => category.categoryId === categoryId)?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}
            </select>
          )}
          <select aria-label="Filter by seller" value={sellerId} onChange={(event) => { setPage(1); setSellerId(event.target.value); }}>
            <option value="">All sellers</option>
            {(sellersResult.data?.data ?? []).map((seller) => <option key={seller._id} value={seller._id}>{seller.name || seller.phoneE164}</option>)}
          </select>
          <select aria-label="Filter by listing status" value={listingStatus} onChange={(event) => { setPage(1); setListingStatus(event.target.value); }}>
            <option value="all">All listings</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="archived">Archived</option>
          </select>
        </div>

        {sellersResult.error && <div className="city-admin-error" role="alert">Seller filter unavailable: {sellersResult.error}<button onClick={() => void sellersResult.reload()}>Retry</button></div>}
        {result.error && <div className="city-admin-error" role="alert">{result.error}<button onClick={() => void result.reload()}>Retry</button></div>}
        {result.loading ? <Loading label="Loading District products…" /> : result.error ? null : result.data?.data.length ? (
          <div className="city-admin-table-wrap">
            <table className="city-admin-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU / Barcode</th>
                  <th>Seller / Shop</th>
                  <th>Category</th>
                  <th>Price</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {result.data.data.map((product) => {
                  const photos = getProductPhotos(product);
                  const thumb = photos[0];
                  const variantSkus = (product.variants ?? []).map((v) => v.sku).filter(Boolean) as string[];
                  const canQuickApprove = product.approvalStatus !== 'approved' && product.classificationStatus === 'classified' && (!product.isFoodProduct || product.foodComplianceStatus === 'verified');
                  return (
                    <tr key={product._id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 210 }}>
                          <div
                            onClick={() => beginProductReview(product)}
                            style={{
                              width: 48,
                              height: 48,
                              borderRadius: 10,
                              overflow: 'hidden',
                              flexShrink: 0,
                              background: 'var(--ca-surface-subtle)',
                              border: '1px solid var(--ca-border)',
                              display: 'grid',
                              placeItems: 'center',
                              cursor: 'pointer',
                            }}
                            title="Click to inspect product photos"
                          >
                            {thumb ? (
                              <img src={thumb} alt={product.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                            ) : (
                              <span style={{ fontSize: '1.1rem', opacity: 0.5 }}>📦</span>
                            )}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ display: 'block', lineHeight: 1.25 }}>{product.name}</strong>
                            <small style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                              <span>📷 {photos.length} {photos.length === 1 ? 'photo' : 'photos'}</span>
                              {product.isFoodProduct && <span>· FSSAI {product.foodComplianceStatus.replaceAll('_', ' ')}</span>}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <code style={{ fontSize: '0.78rem', fontWeight: 700, padding: '2px 6px', borderRadius: 6, background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', display: 'inline-block' }}>
                          {product.masterSku || `ESK-${product._id.slice(-6).toUpperCase()}`}
                        </code>
                        {variantSkus.length > 0 && (
                          <small style={{ display: 'block', marginTop: 3, fontFamily: 'monospace', fontSize: '0.72rem' }}>
                            {variantSkus.slice(0, 2).join(', ')}{variantSkus.length > 2 ? ` +${variantSkus.length - 2}` : ''}
                          </small>
                        )}
                        {product.barcode && (
                          <small style={{ display: 'block', marginTop: 2 }}>EAN: {product.barcode}</small>
                        )}
                      </td>
                      <td>{product.sellerName}</td>
                      <td>
                        <span>{product.categoryName || product.category || 'Uncategorized'}</span>
                        <small>{product.subcategoryName || 'Needs classification'}</small>
                      </td>
                      <td><strong>{formatMoney(product.pricePaise)}</strong></td>
                      <td>
                        <strong style={{ color: product.availableStock === 0 ? 'var(--ca-red)' : product.availableStock <= 5 ? 'var(--ca-amber-text)' : 'var(--ca-text)' }}>
                          {product.availableStock === 0 ? 'Out of stock' : `${product.availableStock} avail`}
                        </strong>
                        {product.reservedStock > 0 && <small>{product.reservedStock} reserved</small>}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                          <StatusBadge value={product.approvalStatus} />
                          {(product.openFlagCount ?? 0) > 0 && (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '2px 7px', borderRadius: 999, background: 'var(--ca-red-soft)', color: 'var(--ca-red-text)', border: '1px solid var(--ca-red-border)' }}>
                              ⚑ {product.openFlagCount}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                          {canQuickApprove && (
                            <button
                              type="button"
                              className="city-admin-gradient-button"
                              style={{ minHeight: 30, padding: '0 10px', fontSize: '0.74rem' }}
                              disabled={savingReview || !categories.data?.length}
                              onClick={() => beginProductReview(product)}
                            >
                              ✓ Review &amp; Approve
                            </button>
                          )}
                          <button
                            type="button"
                            className="city-admin-secondary-button"
                            style={{ minHeight: 30, padding: '0 12px', fontSize: '0.74rem' }}
                            disabled={!categories.data?.length}
                            onClick={() => beginProductReview(product)}
                          >
                            Inspect &amp; Review
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="city-admin-empty">No products from sellers assigned to this District match these filters.</div>}
        {result.data && result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}
      </section>
      )}

      {/* Clean Product Inspection & Review Modal (with Photo Gallery) */}
      {reviewingProduct && (
        <div className="city-admin-modal-backdrop" onClick={() => setReviewingProduct(null)}>
          <div className="city-admin-modal-card" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
              <div>
                <p className="city-admin-eyebrow" style={{ marginBottom: 2 }}>
                  PRODUCT INSPECTION · {reviewingProduct.sellerName}
                  {reviewingProduct.masterSku ? ` · SKU: ${reviewingProduct.masterSku}` : ''}
                </p>
                <h2 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--ca-text)' }}>{reviewingProduct.name}</h2>
              </div>
              <button type="button" className="city-admin-secondary-button" style={{ minHeight: 32, padding: '0 10px' }} onClick={() => setReviewingProduct(null)}>
                ✕
              </button>
            </div>

            {/* Product Photos + Key Info */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, marginBottom: 16 }}>
              <div style={{ display: 'grid', gap: 8 }}>
                <div style={{ width: '100%', aspectRatio: '4 / 3', borderRadius: 12, overflow: 'hidden', background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', display: 'grid', placeItems: 'center' }}>
                  {reviewPhotos[selectedPhotoIdx] ? (
                    <img src={reviewPhotos[selectedPhotoIdx]} alt={reviewingProduct.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  ) : (
                    <span style={{ color: 'var(--ca-muted)', fontSize: '0.84rem' }}>No product photo uploaded</span>
                  )}
                </div>
                {reviewPhotos.length > 1 && (
                  <div style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
                    {reviewPhotos.map((src, idx) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setSelectedPhotoIdx(idx)}
                        style={{
                          width: 48,
                          height: 48,
                          padding: 0,
                          borderRadius: 8,
                          overflow: 'hidden',
                          border: idx === selectedPhotoIdx ? '2px solid var(--ca-plum)' : '1px solid var(--ca-border)',
                          cursor: 'pointer',
                          flexShrink: 0,
                          background: 'transparent',
                        }}
                      >
                        <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      </button>
                    ))}
                  </div>
                )}
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    width: 'fit-content',
                    padding: '3px 10px',
                    borderRadius: 999,
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    background: reviewPhotos.length >= 3 ? 'var(--ca-green-soft)' : 'var(--ca-amber-soft)',
                    border: `1px solid ${reviewPhotos.length >= 3 ? 'var(--ca-green-border)' : 'var(--ca-amber-border)'}`,
                    color: reviewPhotos.length >= 3 ? 'var(--ca-green-text)' : 'var(--ca-amber-text)',
                  }}
                >
                  {reviewPhotos.length >= 3 ? `✓ ${reviewPhotos.length} Photos Uploaded` : `⚠️ ${reviewPhotos.length} / 3 Recommended Photos`}
                </span>
              </div>

              <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: 10, padding: '10px 12px' }}>
                    <small style={{ color: 'var(--ca-muted)', fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase' }}>Selling Price</small>
                    <strong style={{ display: 'block', fontSize: '1.1rem', color: 'var(--ca-text)' }}>{formatMoney(reviewingProduct.pricePaise)}</strong>
                  </div>
                  <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: 10, padding: '10px 12px' }}>
                    <small style={{ color: 'var(--ca-muted)', fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase' }}>Stock</small>
                    <strong style={{ display: 'block', fontSize: '1.1rem', color: 'var(--ca-text)' }}>{reviewingProduct.availableStock} avail</strong>
                  </div>
                </div>
                {reviewingProduct.description && (
                  <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: 10, padding: '10px 12px', fontSize: '0.8rem', color: 'var(--ca-text-soft)', maxHeight: 110, overflowY: 'auto', lineHeight: 1.45 }}>
                    {reviewingProduct.description}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <StatusBadge value={reviewingProduct.approvalStatus} />
                  <StatusBadge value={reviewingProduct.isArchived ? 'archived' : reviewingProduct.isActive ? 'active' : 'inactive'} />
                  {reviewingProduct.isFoodProduct && (
                    <span className="status-pill">Food · FSSAI {reviewingProduct.foodComplianceStatus.replaceAll('_', ' ')}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Classification & Review Form */}
            <div style={{ display: 'grid', gap: 12, borderTop: '1px solid var(--ca-border)', paddingTop: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                <label className="field">
                  <span>Main category</span>
                  <select required value={reviewCategoryId} onChange={(event) => {
                    const nextCategory = categories.data?.find((category) => category.categoryId === event.target.value);
                    setReviewCategoryId(event.target.value);
                    setReviewSubcategoryId(nextCategory?.subcategories[0]?.subcategoryId ?? '');
                  }} style={{ padding: '8px 10px' }}>
                    {(categories.data ?? []).map((category) => <option key={category.categoryId} value={category.categoryId}>{category.categoryName}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Subcategory</span>
                  <select required value={reviewSubcategoryId} onChange={(event) => setReviewSubcategoryId(event.target.value)} style={{ padding: '8px 10px' }}>
                    {(selectedCategory?.subcategories ?? []).map((subcategory) => <option key={subcategory.subcategoryId} value={subcategory.subcategoryId}>{subcategory.subcategoryName}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Product type</span>
                  <input required list="city-admin-product-types" value={reviewProductType} onChange={(event) => setReviewProductType(event.target.value)} style={{ padding: '8px 10px' }} />
                  <datalist id="city-admin-product-types">{(selectedSubcategory?.productTypes ?? []).map((type) => <option key={type.productTypeId} value={type.productType} />)}</datalist>
                </label>
              </div>

              <fieldset style={{ border: '1px solid var(--ca-border)', borderRadius: 10, padding: '10px 12px', display: 'grid', gap: 8 }}>
                <legend style={{ padding: '0 5px', fontSize: '0.8rem', fontWeight: 800, color: 'var(--ca-text)' }}>
                  Customer return policy <span style={{ color: 'var(--ca-red-text)' }}>* Required to publish</span>
                </legend>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.82rem', color: 'var(--ca-text)' }}>
                    <input
                      type="radio"
                      name={`return-policy-${reviewingProduct._id}`}
                      checked={reviewReturnAllowed === true}
                      onChange={() => setReviewReturnAllowed(true)}
                    />
                    Return ON
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.82rem', color: 'var(--ca-text)' }}>
                    <input
                      type="radio"
                      name={`return-policy-${reviewingProduct._id}`}
                      checked={reviewReturnAllowed === false}
                      onChange={() => setReviewReturnAllowed(false)}
                    />
                    Return OFF
                  </label>
                </div>
                <small style={{ color: 'var(--ca-muted)' }}>Choose whether customers may request eligible returns for this product.</small>
              </fieldset>

              <label className="field">
                <span>Review / Rejection Note (required to reject)</span>
                <textarea rows={2} maxLength={1000} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Add an optional approval note or mandatory rejection/correction reason…" style={{ padding: '8px 10px' }} />
              </label>

              {/* Inline Flag Toggle */}
              {flaggingProductId === reviewingProduct._id ? (
                <form onSubmit={(event) => void submitFlag(event)} style={{ background: 'var(--ca-red-soft)', border: '1px solid var(--ca-red-border)', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
                  <strong style={{ fontSize: '0.8rem', color: 'var(--ca-red-text)' }}>⚑ Flag Listing Concern</strong>
                  <textarea required minLength={10} maxLength={1000} rows={2} value={flagReason} onChange={(event) => setFlagReason(event.target.value)} placeholder="Describe the listing concern (min 10 characters)…" style={{ padding: '8px 10px' }} />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button type="button" className="city-admin-secondary-button" onClick={() => setFlaggingProductId('')}>Cancel</button>
                    <button type="submit" className="city-admin-primary-button" disabled={savingFlag || flagReason.trim().length < 10}>{savingFlag ? 'Submitting…' : 'Submit Flag'}</button>
                  </div>
                </form>
              ) : null}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                <button
                  type="button"
                  className="city-admin-secondary-button"
                  onClick={() => { setFlaggingProductId(flaggingProductId === reviewingProduct._id ? '' : reviewingProduct._id); setFlagReason(''); }}
                >
                  ⚑ Flag Concern
                </button>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="button button-light"
                    disabled={savingReview || !reviewNote.trim()}
                    onClick={() => void reviewProduct('rejected')}
                  >
                    {savingReview ? 'Saving…' : 'Reject'}
                  </button>
                  <button
                    type="button"
                    className="city-admin-gradient-button"
                    disabled={savingReview || !reviewCategoryId || !reviewSubcategoryId || !reviewProductType.trim() || reviewReturnAllowed === null}
                    onClick={() => void reviewProduct('approved')}
                  >
                    {savingReview ? 'Saving…' : '✓ Approve & Publish'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <p className="city-admin-data-note">Reserved stock is calculated from active, unexpired unconfirmed order reservations. Food products cannot be published without verified FSSAI seller details.</p>
    </div>
  );
}

function SellerGate({ children }: { children: ReactNode }): ReactNode {
  const { user, ready, reloadUser } = useAuth();
  const location = useLocation();
  const [appState, setAppState] = useState<{
    checked: boolean;
    status: string | null;
    shgName?: string;
    city?: string;
    reviewNote?: string | null;
  }>({ checked: false, status: null });

  useEffect(() => {
    if (!ready || !user || user.role === 'seller') return;
    let active = true;
    api.mySellerApplication()
      .then((res) => {
        if (!active) return;
        if (res.isApprovedSeller) {
          void reloadUser();
          return;
        }
        setAppState({
          checked: true,
          status: res.application?.status ?? null,
          shgName: res.application?.shgName,
          city: res.application?.city,
          reviewNote: res.application?.reviewNote,
        });
      })
      .catch(() => {
        if (active) setAppState({ checked: true, status: null });
      });
    return () => { active = false; };
  }, [ready, user, reloadUser]);

  if (!ready) return <div className="page-container"><Loading label="Checking your session…" /></div>;
  if (!user) return <Navigate to="/sign-in" state={{ from: `${location.pathname}${location.search}` }} replace />;
  if (user.role !== 'seller') {
    if (!appState.checked) return <div className="page-container"><Loading label="Checking seller approval status…" /></div>;
    if (appState.status === 'pending' || appState.status === 'needs_info') {
      return (
        <div className="page-container narrow" style={{ paddingTop: '2rem', display: 'grid', gap: '1rem' }}>
          <Notice tone="info">
            <strong>Seller Application {appState.status === 'needs_info' ? 'Needs Info' : 'Pending City Admin Approval'}</strong>
            <div style={{ marginTop: 6 }}>
              Your Seller role for <strong>{appState.shgName || 'your shop'}</strong>{appState.city ? ` (${appState.city})` : ''} activates only after City Admin approval.
              {appState.reviewNote ? ` Note from City Admin: "${appState.reviewNote}"` : ''}
            </div>
          </Notice>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button type="button" className="q-btn q-btn-primary" onClick={() => void reloadUser()}>Check Approval Status</button>
            {appState.status === 'needs_info' && (
              <Link to="/seller/onboarding" className="q-btn q-btn-secondary">Update Application</Link>
            )}
            <Link to="/" className="q-btn q-btn-secondary">Continue Shopping</Link>
          </div>
        </div>
      );
    }
    if (appState.status === 'rejected') {
      return (
        <div className="page-container narrow" style={{ paddingTop: '2rem', display: 'grid', gap: '1rem' }}>
          <Notice tone="error">
            <strong>Seller Application Rejected</strong>
            <div style={{ marginTop: 6 }}>
              Your application for <strong>{appState.shgName || 'your shop'}</strong> was not approved.
              {appState.reviewNote ? ` Reason: "${appState.reviewNote}"` : ''}
            </div>
          </Notice>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <Link to="/seller/onboarding" className="q-btn q-btn-primary">Update &amp; Re-apply</Link>
            <Link to="/" className="q-btn q-btn-secondary">Back to Store</Link>
          </div>
        </div>
      );
    }
    return (
      <div className="page-container narrow" style={{ paddingTop: '2rem', display: 'grid', gap: '1rem' }}>
        <Notice tone="error">This portal is available only to City Admin–approved sellers.</Notice>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Link to="/seller/onboarding" className="q-btn q-btn-primary">Register as a Seller</Link>
          <Link to="/" className="q-btn q-btn-secondary">Continue Shopping</Link>
        </div>
      </div>
    );
  }
  return children;
}







function DeliveryPartnerGate({ children }: { children: ReactNode }): ReactNode {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <div className="page-container"><Loading label="Checking your session…" /></div>;
  if (!user) return <Navigate to="/sign-in" state={{ from: location.pathname }} replace />;
  if (user.role === 'delivery_partner' && !hasActiveDeliveryPortalAccess(user)) {
    return (
      <div className="page-container narrow" style={{ paddingTop: '2rem', display: 'grid', gap: '1rem' }}>
        <Notice tone="error">
          Your delivery partner dashboard access is currently suspended by City Admin. You can continue shopping and placing orders as a Quicky customer.
        </Notice>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Link to="/" className="q-btn q-btn-primary">Continue Shopping</Link>
          <Link to="/account" className="q-btn q-btn-secondary">My Account</Link>
        </div>
      </div>
    );
  }
  if (user.role !== 'delivery_partner') return <div className="page-container narrow"><Notice tone="error">This portal is available only to delivery partners.</Notice></div>;
  return children;
}

function DeliveryPartnerCockpitPage(): ReactNode {
  const { user, signOut } = useAuth();
  if (!user) return null;
  return <DeliveryPartnerCockpit user={user} onSignOut={signOut} />;
}

function AdminCustomersPage(): ReactNode {
  const [page, setPage] = useState(1);
  const result = useLoad(() => api.customers(page), [page]);
  return <div className="admin-page"><PageIntro eyebrow="Community" title="Customers" description="Customer details are shown only to authorized administrators." />{result.error && <Notice tone="error">{result.error}</Notice>}{result.loading ? <Loading /> : result.data?.data.length ? <><div className="admin-table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Account</th><th>Joined</th><th>Orders</th></tr></thead><tbody>{result.data.data.map((customer) => <tr key={getId(customer)}><td><Link to={`/admin/customers/${getId(customer)}`}>{customer.name || 'Customer'}</Link></td><td>{customer.phone ?? customer.phoneE164}</td><td><StatusBadge value={customer.status ?? 'active'} /></td><td>{customer.createdAt ? new Date(customer.createdAt).toLocaleDateString('en-IN') : '—'}</td><td><Link to={`/admin/customers/${getId(customer)}`}>View →</Link></td></tr>)}</tbody></table></div>{result.data.pagination.totalPages > 1 && <Pagination page={page} pages={result.data.pagination.totalPages} onChange={setPage} />}</> : <EmptyState title="No customers yet" />}</div>;
}

function AdminCustomerPage(): ReactNode {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const customer = useLoad(() => api.customer(id), [id]);
  const orders = useLoad(() => api.customerOrders(id, page), [id, page]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  if (customer.loading) return <div className="admin-page"><Loading /></div>;
  if (!customer.data) return <div className="admin-page"><Notice tone="error">{customer.error || 'Customer not found.'}</Notice></div>;
  const record = customer.data;
  const change = async (call: () => Promise<User>, label: string) => {
    if (!window.confirm(`${label} Continue?`)) return;
    setError(''); setMessage('');
    try { await call(); await customer.reload(); setMessage(label); }
    catch (cause) { setError(displayError(cause)); }
  };
  const promoteToPartner = async () => {
    if (!window.confirm('Grant delivery partner access to this existing account?')) return;
    setError('');
    setMessage('');
    try {
      await api.updateRole(id, 'delivery_partner');
      navigate(`/admin/delivery-partners/${id}`, { replace: true });
    } catch (cause) {
      setError(displayError(cause));
    }
  };
  const promoteToSeller = async () => {
    if (!window.confirm('Confirm that this seller application has completed the required review and approval before granting seller access. Continue?')) return;
    setError('');
    setMessage('');
    try {
      await api.updateRole(id, 'seller');
      navigate('/admin/customers', { replace: true });
    } catch (cause) {
      setError(displayError(cause));
    }
  };
  return <div className="admin-page"><div className="breadcrumbs"><Link to="/admin/customers">Customers</Link><span>/</span>Customer profile</div><PageIntro eyebrow="Customer profile" title={record.name || 'Customer'} description={`${record.phone ?? record.phoneE164} · ${record.orderCount} orders`} /><div className="panel user-actions"><div><span>Account status</span><StatusBadge value={record.status ?? 'active'} /></div><div className="button-row"><button className="button button-outline" onClick={() => void change(() => api.updateUserStatus(id, record.status === 'disabled' ? 'active' : 'disabled'), `${record.status === 'disabled' ? 'Enable' : 'Disable'} account`)}>{record.status === 'disabled' ? 'Enable account' : 'Disable account'}</button><button className="button button-outline" onClick={() => void change(() => api.updateRole(id, 'staff'), 'Grant staff access')}>Grant staff access</button><button className="button button-outline" onClick={() => void promoteToSeller()}>Approve and grant seller access</button><button className="button button-outline" onClick={() => void promoteToPartner()}>Grant delivery partner access</button><button className="button button-outline" onClick={() => void change(() => api.updateRole(id, 'customer'), 'Set role to customer')}>Set as customer</button></div></div>{error && <Notice tone="error">{error}</Notice>}{message && <Notice tone="success">{message}</Notice>}<section className="admin-panel"><div className="panel-heading"><div><span className="eyebrow">Customer history</span><h2>Orders</h2></div></div>{orders.error && <Notice tone="error">{orders.error}</Notice>}{orders.loading ? <Loading /> : orders.data?.data.length ? <><div className="order-list">{orders.data.data.map((order) => <OrderCard key={order._id} order={order} to={`/admin/orders/${order._id}`} />)}</div>{orders.data.pagination.totalPages > 1 && <Pagination page={page} pages={orders.data.pagination.totalPages} onChange={setPage} />}</> : <EmptyState title="No orders recorded for this customer" />}</section></div>;
}

const blankDeliveryPricing: DeliveryPricingConfig = {
  baseDistanceKm: 3,
  baseCustomerFeePaise: 2000,
  basePartnerPayoutPaise: 1500,
  perAdditionalKmCustomerFeePaise: 500,
  perAdditionalKmPartnerPayoutPaise: 500,
  additionalSlabs: [],
  isActive: true,
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  version: 1,
};

function toDateTimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function rupeesInputToPaise(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function paiseToRupeesInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '';
  return String(paise / 100);
}

type SlabDraft = {
  label: string;
  minDistanceKm: string;
  maxDistanceKm: string;
  customerFeeRupees: string;
  partnerPayoutRupees: string;
};

const blankSettings: Settings = {
  businessName: '', city: '', state: '', serviceableLocalities: [],
  pickupEnabled: false, deliveryEnabled: false, staffEnabled: false,
  upiEnabled: false, cashEnabled: false, stockReservationHours: null,
  policies: {}, lowStockThreshold: 5,
};

function AdminSettingsPage(): ReactNode {
  const result = useLoad(() => api.settings());
  const pricingResult = useLoad(() => api.deliveryPricing());
  const [form, setForm] = useState<Settings>(blankSettings);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [localitiesJson, setLocalitiesJson] = useState('[]');
  const [policiesJson, setPoliciesJson] = useState('{}');
  const [localitiesError, setLocalitiesError] = useState('');
  const [policiesError, setPoliciesError] = useState('');
  const [saving, setSaving] = useState(false);

  // Delivery pricing draft state (initialized from backend Settings)
  const [baseDistanceKm, setBaseDistanceKm] = useState('3');
  const [baseCustomerFeeRupees, setBaseCustomerFeeRupees] = useState('20');
  const [basePartnerPayoutRupees, setBasePartnerPayoutRupees] = useState('15');
  const [perKmCustomerFeeRupees, setPerKmCustomerFeeRupees] = useState('5');
  const [perKmPartnerPayoutRupees, setPerKmPartnerPayoutRupees] = useState('5');
  const [slabDrafts, setSlabDrafts] = useState<SlabDraft[]>([]);
  const [pricingActive, setPricingActive] = useState(true);
  const [pricingEffectiveLocal, setPricingEffectiveLocal] = useState('');
  const [pricingVersion, setPricingVersion] = useState<number>(1);
  const [pricingSaving, setPricingSaving] = useState(false);
  const [pricingError, setPricingError] = useState('');
  const [pricingMessage, setPricingMessage] = useState('');

  useEffect(() => {
    if (result.data) {
      setForm(result.data);
      setLocalitiesJson(JSON.stringify(result.data.serviceableLocalities, null, 2));
      setPoliciesJson(JSON.stringify(result.data.policies, null, 2));
    }
  }, [result.data]);

  useEffect(() => {
    const cfg = pricingResult.data ?? result.data?.deliveryPricing ?? blankDeliveryPricing;
    setBaseDistanceKm(String(cfg.baseDistanceKm ?? 3));
    setBaseCustomerFeeRupees(paiseToRupeesInput(cfg.baseCustomerFeePaise));
    setBasePartnerPayoutRupees(paiseToRupeesInput(cfg.basePartnerPayoutPaise));
    setPerKmCustomerFeeRupees(paiseToRupeesInput(cfg.perAdditionalKmCustomerFeePaise));
    setPerKmPartnerPayoutRupees(paiseToRupeesInput(cfg.perAdditionalKmPartnerPayoutPaise));
    setSlabDrafts(
      (cfg.additionalSlabs ?? []).map((s) => ({
        label: s.label ?? '',
        minDistanceKm: String(s.minDistanceKm),
        maxDistanceKm: s.maxDistanceKm === null || s.maxDistanceKm === undefined ? '' : String(s.maxDistanceKm),
        customerFeeRupees: paiseToRupeesInput(s.customerFeePaise),
        partnerPayoutRupees: paiseToRupeesInput(s.partnerPayoutPaise),
      })),
    );
    setPricingActive(Boolean(cfg.isActive));
    setPricingEffectiveLocal(toDateTimeLocalValue(cfg.effectiveFrom));
    setPricingVersion(cfg.version ?? 1);
  }, [pricingResult.data, result.data?.deliveryPricing]);

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => setForm((previous) => ({ ...previous, [key]: value }));

  const addSlabRow = () => {
    const prevMax = slabDrafts.length > 0 ? slabDrafts[slabDrafts.length - 1]!.maxDistanceKm : baseDistanceKm;
    setSlabDrafts((prev) => [
      ...prev,
      { label: '', minDistanceKm: prevMax || baseDistanceKm, maxDistanceKm: '', customerFeeRupees: '', partnerPayoutRupees: '' },
    ]);
  };

  const updateSlabRow = (index: number, patch: Partial<SlabDraft>) => {
    setSlabDrafts((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const removeSlabRow = (index: number) => {
    setSlabDrafts((prev) => prev.filter((_, i) => i !== index));
  };

  const saveDeliveryPricingConfig = async () => {
    setPricingSaving(true);
    setPricingError('');
    setPricingMessage('');
    try {
      const parsedBaseKm = Number(baseDistanceKm);
      if (!Number.isFinite(parsedBaseKm) || parsedBaseKm <= 0) {
        throw new Error('Base delivery distance must be a positive number (e.g. 3 km).');
      }
      const parsedSlabs = slabDrafts.map((row, idx) => {
        const minKm = Number(row.minDistanceKm);
        const maxKm = row.maxDistanceKm.trim() === '' ? null : Number(row.maxDistanceKm);
        const custPaise = rupeesInputToPaise(row.customerFeeRupees);
        const partnerPaise = rupeesInputToPaise(row.partnerPayoutRupees);
        if (!Number.isFinite(minKm) || minKm < parsedBaseKm) {
          throw new Error(`Slab #${idx + 1}: "From km" must be at least ${parsedBaseKm} km.`);
        }
        if (maxKm !== null && (!Number.isFinite(maxKm) || maxKm <= minKm)) {
          throw new Error(`Slab #${idx + 1}: "To km" must be greater than "From km" (or leave blank for open-ended).`);
        }
        if (custPaise === null) {
          throw new Error(`Slab #${idx + 1}: Enter a valid customer delivery fee in ₹.`);
        }
        if (partnerPaise === null) {
          throw new Error(`Slab #${idx + 1}: Enter a valid delivery partner payout in ₹.`);
        }
        return {
          ...(row.label.trim() ? { label: row.label.trim() } : {}),
          minDistanceKm: minKm,
          maxDistanceKm: maxKm,
          customerFeePaise: custPaise,
          partnerPayoutPaise: partnerPaise,
        };
      });

      const effectiveIso = pricingEffectiveLocal.trim()
        ? new Date(pricingEffectiveLocal).toISOString()
        : null;

      const saved = await api.saveDeliveryPricing({
        baseDistanceKm: parsedBaseKm,
        baseCustomerFeePaise: rupeesInputToPaise(baseCustomerFeeRupees),
        basePartnerPayoutPaise: rupeesInputToPaise(basePartnerPayoutRupees),
        perAdditionalKmCustomerFeePaise: rupeesInputToPaise(perKmCustomerFeeRupees),
        perAdditionalKmPartnerPayoutPaise: rupeesInputToPaise(perKmPartnerPayoutRupees),
        additionalSlabs: parsedSlabs,
        isActive: pricingActive,
        effectiveFrom: effectiveIso,
      });
      setPricingVersion(saved.version ?? pricingVersion + 1);
      setPricingMessage(`Delivery pricing saved (v${saved.version ?? pricingVersion + 1}) and recorded in audit log.`);
    } catch (cause) {
      setPricingError(cause instanceof Error ? cause.message : displayError(cause));
    } finally {
      setPricingSaving(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setMessage('');
    if (localitiesError || policiesError) {
      setError([localitiesError, policiesError].filter(Boolean).join(' '));
      setSaving(false);
      return;
    }
    try { const saved = await api.saveSettings(form); setForm(saved); setMessage('Store settings saved.'); }
    catch (cause) { setError(displayError(cause)); }
    finally { setSaving(false); }
  };
  return <div className="admin-page"><PageIntro eyebrow="Store configuration" title="Settings" description="Service area, delivery pricing slabs, fulfilment and payment details shown to customers are controlled here." />{result.loading ? <Loading /> : <>
    <section className="panel form-section" style={{ marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
        <div>
          <h2 style={{ margin: 0 }}>Delivery Charge &amp; Partner Payout Rules</h2>
          <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', opacity: 0.8 }}>
            Calculated from the farthest selected shop to the customer&apos;s delivery address (one combined charge per checkout). Amounts remain unset until entered by an authorized administrator.
          </p>
        </div>
        <span className="status-pill">{pricingActive ? `Active · v${pricingVersion}` : `Inactive · v${pricingVersion}`}</span>
      </div>
      {pricingError && <Notice tone="error">{pricingError}</Notice>}
      {pricingMessage && <Notice tone="success">{pricingMessage}</Notice>}
      <div className="form-grid" style={{ marginTop: '0.75rem' }}>
        <label className="field">
          <span>Base delivery distance (km)</span>
          <input type="number" step="0.1" min="0.1" max="100" value={baseDistanceKm} onChange={(e) => setBaseDistanceKm(e.target.value)} />
        </label>
        <label className="field">
          <span>Base customer delivery fee (₹, up to {baseDistanceKm || '3'} km)</span>
          <input type="number" step="0.01" min="0" placeholder="Unset — enter ₹ amount" value={baseCustomerFeeRupees} onChange={(e) => setBaseCustomerFeeRupees(e.target.value)} />
        </label>
        <label className="field">
          <span>Base delivery partner payout (₹, up to {baseDistanceKm || '3'} km)</span>
          <input type="number" step="0.01" min="0" placeholder="Enter ₹ amount" value={basePartnerPayoutRupees} onChange={(e) => setBasePartnerPayoutRupees(e.target.value)} />
        </label>
        <label className="field">
          <span>Customer fee per started km beyond {baseDistanceKm || '3'} km (₹)</span>
          <input type="number" step="0.01" min="0" placeholder="e.g. 5" value={perKmCustomerFeeRupees} onChange={(e) => setPerKmCustomerFeeRupees(e.target.value)} />
        </label>
        <label className="field">
          <span>Partner payout per started km beyond {baseDistanceKm || '3'} km (₹)</span>
          <input type="number" step="0.01" min="0" placeholder="e.g. 5" value={perKmPartnerPayoutRupees} onChange={(e) => setPerKmPartnerPayoutRupees(e.target.value)} />
        </label>
        <label className="field">
          <span>Effective date &amp; time</span>
          <input type="datetime-local" value={pricingEffectiveLocal} onChange={(e) => setPricingEffectiveLocal(e.target.value)} />
        </label>
      </div>
      <div className="toggle-grid" style={{ marginTop: '0.75rem' }}>
        <Toggle label="Activate delivery pricing rules" checked={pricingActive} onChange={setPricingActive} />
      </div>
      <div style={{ marginTop: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.5rem' }}>
          <strong>Additional distance slabs beyond {baseDistanceKm || '3'} km</strong>
          <button type="button" className="button button-outline" onClick={addSlabRow}>+ Add distance slab</button>
        </div>
        {slabDrafts.length === 0 ? (
          <p style={{ fontSize: '0.84rem', opacity: 0.75 }}>No additional slabs configured yet. Add slabs for distances beyond {baseDistanceKm || '3'} km.</p>
        ) : (
          <div style={{ display: 'grid', gap: '0.65rem' }}>
            {slabDrafts.map((row, idx) => (
              <div key={idx} className="form-grid" style={{ padding: '0.75rem', borderRadius: 8, border: '1px solid rgba(148,163,184,0.35)' }}>
                <label className="field">
                  <span>Slab label (optional)</span>
                  <input placeholder="e.g. 3–5 km" value={row.label} onChange={(e) => updateSlabRow(idx, { label: e.target.value })} />
                </label>
                <label className="field">
                  <span>From km (&gt;)</span>
                  <input type="number" step="0.1" min={baseDistanceKm || '3'} value={row.minDistanceKm} onChange={(e) => updateSlabRow(idx, { minDistanceKm: e.target.value })} />
                </label>
                <label className="field">
                  <span>To km (≤, blank = no upper limit)</span>
                  <input type="number" step="0.1" min="0" placeholder="No upper limit" value={row.maxDistanceKm} onChange={(e) => updateSlabRow(idx, { maxDistanceKm: e.target.value })} />
                </label>
                <label className="field">
                  <span>Customer delivery fee (₹)</span>
                  <input type="number" step="0.01" min="0" placeholder="Enter ₹ amount" value={row.customerFeeRupees} onChange={(e) => updateSlabRow(idx, { customerFeeRupees: e.target.value })} />
                </label>
                <label className="field">
                  <span>Delivery partner payout (₹)</span>
                  <input type="number" step="0.01" min="0" placeholder="Enter ₹ amount" value={row.partnerPayoutRupees} onChange={(e) => updateSlabRow(idx, { partnerPayoutRupees: e.target.value })} />
                </label>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <button type="button" className="button button-light" onClick={() => removeSlabRow(idx)}>Remove</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ marginTop: '1rem' }}>
        <button type="button" className="button" disabled={pricingSaving} onClick={() => void saveDeliveryPricingConfig()}>
          {pricingSaving ? 'Saving delivery pricing…' : 'Save delivery pricing'}
        </button>
      </div>
    </section>
    <form className="settings-form" onSubmit={(event) => void submit(event)}>{!result.data && <Notice>Settings are not configured yet. Complete all required values before enabling checkout.</Notice>}{error && <Notice tone="error">{error}</Notice>}{localitiesError && <Notice tone="error">{localitiesError}</Notice>}{policiesError && <Notice tone="error">{policiesError}</Notice>}{message && <Notice tone="success">{message}</Notice>}<section className="panel form-section"><h2>Business details</h2><div className="form-grid"><TextInput label="Business name" value={form.businessName} onChange={(value) => update('businessName', value)} required /><TextInput label="Phone" value={form.phone ?? ''} onChange={(value) => update('phone', value)} /><TextInput label="WhatsApp" value={form.whatsapp ?? ''} onChange={(value) => update('whatsapp', value)} /><TextInput label="Address" value={form.address ?? ''} onChange={(value) => update('address', value)} /><TextInput label="City" value={form.city} onChange={(value) => update('city', value)} required /><TextInput label="State" value={form.state} onChange={(value) => update('state', value)} required /></div></section><section className="panel form-section"><h2>Service area & fulfilment</h2><p>Edit locality records as JSON. Each item uses a name, six-digit postalCodes list, and optional deliveryFeePaise integer.</p><label className="field"><span>Serviceable localities</span><textarea rows={6} value={localitiesJson} onChange={(event) => { setLocalitiesJson(event.target.value); try { const value: unknown = JSON.parse(event.target.value); if (!Array.isArray(value)) throw new Error('Localities must be a JSON array.'); update('serviceableLocalities', value as Settings['serviceableLocalities']); setLocalitiesError(''); } catch (cause) { setLocalitiesError(cause instanceof Error ? `Localities: ${cause.message}` : 'Localities must be valid JSON.'); } }} /></label><div className="toggle-grid"><Toggle label="Enable local delivery" checked={form.deliveryEnabled} onChange={(checked) => update('deliveryEnabled', checked)} /><Toggle label="Enable pickup" checked={form.pickupEnabled} onChange={(checked) => update('pickupEnabled', checked)} /><Toggle label="Enable staff accounts" checked={form.staffEnabled} onChange={(checked) => update('staffEnabled', checked)} /></div><TextInput label="Pickup instructions" value={form.pickupInstructions ?? ''} onChange={(value) => update('pickupInstructions', value)} /></section><section className="panel form-section"><h2>Payment options</h2><div className="toggle-grid"><Toggle label="Enable UPI" checked={form.upiEnabled} onChange={(checked) => update('upiEnabled', checked)} /><Toggle label="Enable cash" checked={form.cashEnabled} onChange={(checked) => update('cashEnabled', checked)} /></div><div className="form-grid"><TextInput label="UPI ID" value={form.upiId ?? ''} onChange={(value) => update('upiId', value)} /><TextInput label="UPI QR image HTTPS URL" value={form.upiQrUrl ?? ''} onChange={(value) => update('upiQrUrl', value)} /><TextInput label="UPI instructions" value={form.upiInstructions ?? ''} onChange={(value) => update('upiInstructions', value)} /><TextInput label="Cash instructions" value={form.cashInstructions ?? ''} onChange={(value) => update('cashInstructions', value)} /></div></section><section className="panel form-section"><h2>Stock & policies</h2><div className="form-grid"><label className="field"><span>Low-stock threshold</span><input type="number" min="0" value={form.lowStockThreshold} onChange={(event) => update('lowStockThreshold', Number(event.target.value))} /></label><label className="field"><span>Reservation expiry (hours; blank = manual)</span><input type="number" min="1" max="720" value={form.stockReservationHours ?? ''} onChange={(event) => update('stockReservationHours', event.target.value ? Number(event.target.value) : null)} /></label><label className="field span-two"><span>Customer-facing policies (JSON key/value)</span><textarea rows={5} value={policiesJson} onChange={(event) => { setPoliciesJson(event.target.value); try { const parsed: unknown = JSON.parse(event.target.value); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.values(parsed).some((value) => typeof value !== 'string')) throw new Error('Policies must be a JSON object containing string values.'); update('policies', parsed as Record<string, string>); setPoliciesError(''); } catch (cause) { setPoliciesError(cause instanceof Error ? `Policies: ${cause.message}` : 'Policies must be valid JSON.'); } }} /></label></div></section><button className="button" disabled={saving}>{saving ? 'Saving…' : 'Save store settings'}</button></form>
  </>}</div>;
}

function TextInput({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }): ReactNode {
  return <label className="field"><span>{label}</span><input required={required} value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }): ReactNode {
  return <label className="toggle"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>;
}

function SystemPage(): ReactNode {
  const result = useLoad(async () => {
    const checks = await Promise.allSettled([
      api.root(), api.discovery(), api.health(), api.ready(), api.categories(), api.categoryAlias(),
    ]);
    return checks.map((check, index) => ({
      name: ['API root', 'API discovery', 'Liveness', 'Database readiness', 'Categories', 'Product category alias'][index] || 'Endpoint',
      ok: check.status === 'fulfilled',
      detail: check.status === 'fulfilled' ? 'Reachable' : displayError(check.reason),
    }));
  });
  return <div className="admin-page"><PageIntro eyebrow="Integration checks" title="API status" description="Checks non-mutating public endpoints through the frontend's local API connection." />{result.error && <Notice tone="error">{result.error}</Notice>}{result.loading ? <Loading /> : <><div className="connection-list">{(result.data ?? []).map((check) => <div className="connection-row" key={check.name}><span><i className={check.ok ? 'connection-dot ok' : 'connection-dot'} />{check.name}</span><strong>{check.detail}</strong></div>)}</div><button className="button button-outline" onClick={() => void result.reload()}>Run checks again</button></>}</div>;
}

function NotFoundPage(): ReactNode {
  return <div className="page-container not-found"><span className="eyebrow">That page has wandered off</span><h1>Let's find your way back.</h1><Link to="/" className="button">Return home</Link></div>;
}

import { CityAdminRiderAuditPanel } from './CityAdminRiderAudit';

function CityAdminDeliveryPartnersPage(): ReactNode {
  const { user } = useAuth();
  const [tab, setTab] = useState<'directory' | 'applications' | 'audit'>('directory');
  const [showAddPartner, setShowAddPartner] = useState(false);
  const [viewingPartnerId, setViewingPartnerId] = useState<string | null>(null);
  const [status, setStatus] = useState('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const partners = useLoad(() => api.cityAdminDeliveryPartners(1, 100), []);
  useEffect(() => {
    const refresh = () => {
      void partners.reload(false);
    };
    window.addEventListener('city-admin-order-updated', refresh);
    return () => window.removeEventListener('city-admin-order-updated', refresh);
  }, [partners.reload]);
  const query = new URLSearchParams({ page: '1', limit: '50', status });
  const applications = useLoad(() => api.cityAdminDeliveryPartnerApplications(query), [status]);
  useRefreshOnFocus(partners.reload);
  useRefreshOnFocus(applications.reload);

  async function review(applicationId: string, decision: 'approved' | 'rejected' | 'needs_info'): Promise<void> {
    setError('');
    setMessage('');
    try {
      await api.reviewDeliveryPartnerApplication(applicationId, decision, notes[applicationId]?.trim());
      setMessage(decision === 'approved' ? 'Partner approved for the requested configured localities.' : decision === 'rejected' ? 'Partner application rejected.' : 'Partner application returned for more information.');
      await Promise.all([applications.reload(), partners.reload()]);
    } catch (cause) {
      setError(displayError(cause));
    }
  }

  async function updatePartnerStatus(partnerId: string, newStatus: 'active' | 'unavailable' | 'suspended' | 'deactivated'): Promise<void> {
    const promptMessage = newStatus === 'active'
      ? 'Enter verification note confirming partner attended the Damoh Hub in person for reactivation:'
      : `Enter mandatory reason for setting partner status to ${newStatus.toUpperCase()} (min 10 characters):`;
    const reason = window.prompt(promptMessage);
    if (!reason || reason.trim().length < 10) {
      if (reason !== null) alert('A specific reason of at least 10 characters is required.');
      return;
    }
    setError('');
    setMessage('');
    try {
      await api.updateCityAdminDeliveryPartnerStatus(partnerId, newStatus, reason.trim());
      setMessage(`Delivery partner status updated to ${newStatus}.`);
      await partners.reload();
    } catch (cause) {
      setError(displayError(cause));
    }
  }

  return <div className="city-admin-page">
    <div className="city-admin-page-heading">
      <div>
        <p className="city-admin-eyebrow">Local operations</p>
        <h1>Delivery Partners</h1>
        <p>Register, verify, and manage delivery partners for {user?.assignedCity ?? 'your assigned city'}.</p>
      </div>
      <div className="city-admin-page-actions">
        <button
          type="button"
          className="city-admin-gradient-button"
          onClick={() => { setShowAddPartner((v) => !v); setError(''); setMessage(''); }}
        >
          {showAddPartner ? '✕ Close Onboarding Form' : '＋ Add Delivery Partner'}
        </button>
      </div>
    </div>
    {error && <div className="city-admin-error" role="alert">{error}</div>}{message && <Notice tone="success">{message}</Notice>}
    {showAddPartner && (
      <CityAdminDeliveryPartnerForm
        assignedCity={user?.assignedCity || 'Damoh'}
        onCancel={() => setShowAddPartner(false)}
        onSuccess={(msg) => {
          setMessage(msg);
          setShowAddPartner(false);
          void Promise.all([partners.reload(), applications.reload()]);
        }}
      />
    )}
    <div className="city-admin-tabs" role="tablist" aria-label="Delivery partner views"><button type="button" role="tab" aria-selected={tab === 'directory'} className={tab === 'directory' ? 'active' : ''} onClick={() => setTab('directory')}>Partner directory</button><button type="button" role="tab" aria-selected={tab === 'applications'} className={tab === 'applications' ? 'active' : ''} onClick={() => setTab('applications')}>Applications</button><button type="button" role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}>Biodata & Vehicle Audit</button></div>
    {tab === 'audit' ? (
      <section className="city-admin-panel" style={{ marginTop: '1rem' }}>
        <CityAdminRiderAuditPanel
          applications={applications.data?.data ?? []}
          onApplicationUpdated={() => {
            void applications.reload();
            void partners.reload();
          }}
        />
      </section>
    ) : tab === 'directory' ? <section className="city-admin-panel city-admin-order-directory">
      {partners.error && <div className="city-admin-error" role="alert">{partners.error}<button onClick={() => void partners.reload()}>Retry</button></div>}
      {partners.loading ? <Loading label="Loading city delivery partners…" /> : partners.error ? null : partners.data?.data.length ? <div className="city-admin-table-wrap"><table className="city-admin-table"><thead><tr><th>Partner</th><th>Phone</th><th>Approved localities</th><th>Active deliveries</th><th>Completed</th><th>Failed</th><th>Live Availability</th><th>GPS Location / Distance</th><th>Account</th><th>Actions</th></tr></thead><tbody>{partners.data.data.map((partner) => <tr key={partner._id} onClick={() => setViewingPartnerId(partner._id || partner.id || null)} style={{ cursor: 'pointer' }} title="Tap to view or edit full rider details"><td><strong>{partner.name || 'Delivery Partner'}</strong><small style={{ color: 'var(--ca-plum)' }}>Tap for full profile →</small></td><td onClick={(e) => e.stopPropagation()}><a href={`tel:${partner.phoneE164}`}>{partner.phoneE164}</a></td><td>{partner.serviceableLocalities.join(', ')}</td><td>{partner.activeDeliveries}</td><td>{partner.completedDeliveries}</td><td>{partner.failedDeliveries}</td><td><span className={`status-badge status-${partner.availabilityStatus === 'available' && partner.isOnline ? 'delivered' : partner.availabilityStatus === 'busy' ? 'preparing' : 'cancelled'}`}>{partnerAvailabilityBadge(partner)}</span></td><td>{partner.currentLocation ? <small>{partner.currentLocation.latitude.toFixed(4)}, {partner.currentLocation.longitude.toFixed(4)}{partner.distanceKm !== null && partner.distanceKm !== undefined ? ` (${partner.distanceKm} km)` : ''}</small> : '—'}</td><td><StatusBadge value={partner.status ?? 'active'} /></td><td onClick={(e) => e.stopPropagation()}><div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>{partner.status !== 'active' ? <button type="button" className="button button-outline" style={{ fontSize: '11px', padding: '2px 6px' }} onClick={() => void updatePartnerStatus(partner._id || partner.id || '', 'active')}>Reactivate (Hub)</button> : partner.availabilityStatus === 'offline' ? <><button type="button" className="button button-outline" style={{ fontSize: '11px', padding: '2px 6px' }} onClick={() => void updatePartnerStatus(partner._id || partner.id || '', 'active')}>Reactivate (Hub)</button><button type="button" className="button button-light" style={{ fontSize: '11px', padding: '2px 6px', color: '#dc2626' }} onClick={() => void updatePartnerStatus(partner._id || partner.id || '', 'suspended')}>Suspend</button></> : <><button type="button" className="button button-outline" style={{ fontSize: '11px', padding: '2px 6px', color: '#b45309' }} onClick={() => void updatePartnerStatus(partner._id || partner.id || '', 'unavailable')}>Unavailable</button><button type="button" className="button button-light" style={{ fontSize: '11px', padding: '2px 6px', color: '#dc2626' }} onClick={() => void updatePartnerStatus(partner._id || partner.id || '', 'suspended')}>Suspend</button></>}</div></td></tr>)}</tbody></table></div> : <div className="city-admin-empty">No approved delivery partners are assigned to {user?.assignedCity ?? 'this city'}.</div>}
      {viewingPartnerId && (
        <CityAdminPartnerDetailModal
          partnerId={viewingPartnerId}
          onClose={() => setViewingPartnerId(null)}
          onUpdated={() => void partners.reload(false)}
        />
      )}
    </section> : <section className="city-admin-panel city-admin-order-directory">
      <div className="city-admin-order-tools"><select aria-label="Filter partner applications by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="pending">Pending Verification</option><option value="draft">Drafts</option><option value="needs_info">Correction Required</option><option value="approved">Approved / Active</option><option value="rejected">Rejected</option></select></div>
      {applications.error && <div className="city-admin-error" role="alert">{applications.error}<button onClick={() => void applications.reload()}>Retry</button></div>}
      {applications.loading ? <Loading label="Loading partner applications…" /> : applications.error ? null : applications.data?.data.length ? <div className="city-admin-review-grid">{applications.data.data.map((application) => <article key={application._id} className="city-admin-review-card panel">
        <div className="panel-heading"><div><span className="eyebrow">{application.city} · {new Date(application.createdAt).toLocaleDateString('en-IN')}</span><h2>{application.name}</h2></div><span className={`status-pill status-${application.status.replaceAll('_', '-')}`}>{application.status.replaceAll('_', ' ')}</span></div>
        <div className="panel-body"><dl className="review-field-grid"><div><dt>Phone</dt><dd><a href={`tel:${application.phoneE164}`}>{application.phoneE164}</a></dd></div><div><dt>Requested localities</dt><dd>{application.requestedLocalities.join(', ')}</dd></div><div><dt>Note</dt><dd>{application.applicantNote || 'No note provided'}</dd></div>{application.reviewNote && <div><dt>Review note</dt><dd>{application.reviewNote}</dd></div>}</dl>
          {application.status === 'pending' || application.status === 'needs_info' ? <><label className="field"><span>Review note (required to reject)</span><textarea rows={2} maxLength={1000} value={notes[application._id] ?? ''} onChange={(event) => setNotes((current) => ({ ...current, [application._id]: event.target.value }))} /></label><div className="button-row review-actions"><button type="button" className="button" onClick={() => void review(application._id, 'approved')}>Approve for localities</button><button type="button" className="button button-outline" onClick={() => void review(application._id, 'needs_info')}>Request information</button><button type="button" className="button button-light" disabled={!notes[application._id]?.trim()} onClick={() => void review(application._id, 'rejected')}>Reject</button></div></> : application.reviewedAt && <p className="city-admin-data-note">Reviewed {new Date(application.reviewedAt).toLocaleString('en-IN')}</p>}
        </div>
      </article>)}</div> : <div className="city-admin-empty">No partner applications in this queue.</div>}
    </section>}
  </div>;
}

export default App;
