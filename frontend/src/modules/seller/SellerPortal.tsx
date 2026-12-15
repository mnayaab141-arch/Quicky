import { useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, resolveProductImageUrl } from '../../api';
import { useAuth } from '../../AuthContext';
import { useLoad, useRefreshOnFocus, Loading, Notice, displayError } from '../../ui';
import type { ProductCategory, SellerOrder, SellerProductDraft, SellerRecord, Product, Variant } from '../../types';
import { SellerOrderCard, SellerOrderSkeleton } from '../../SellerOrderCard';
import { SellerStockStepper } from './SellerStockStepper';
import { SellerBankPassbook } from './SellerBankPassbook';
import { SellerCatalogueListingPage } from './SellerCatalogueListingPage';
import { SellerBulkUploadWorkspace } from './SellerBulkUploadWorkspace';
import { SellerProfileManagementView } from './SellerProfileManagementView';
import { resolveColorSwatch } from './CustomVariantBuilder';
import {
  SellerSalesTrendChart,
  SellerInventoryHistoryPanel,
  DamohCityAdminHelpModal,
} from './SellerComponents';
import { useBazaar } from '../bazaar/BazaarContext';
import { SellerStoreToggleBanner } from '../bazaar/BazaarComponents';
import { QuickyLogo } from '../quicky/QuickyLogo';
import { QuickyThemeToggle } from '../quicky/QuickyPrimitives';
import { SellerPoliciesContent } from '../quicky/QuickyInfoPages';

function formatMoney(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format((paise || 0) / 100);
}

function readSellerProductDraft(key: string): SellerProductDraft | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export type SellerPortalView = 'overview' | 'orders' | 'products' | 'passbook' | 'profile' | 'policies' | 'new_product' | 'bulk_upload' | 'settings';

interface SellerPortalProps {
  initialView?: SellerPortalView;
  theme: string;
  onThemeChange: (next: 'light' | 'dark') => void;
}

export function SellerPortal({ initialView = 'overview', theme, onThemeChange }: SellerPortalProps): ReactNode {
  const { user, signOut } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get('tab') || searchParams.get('view');
  const validViews: SellerPortalView[] = ['overview', 'orders', 'products', 'passbook', 'profile', 'policies', 'new_product', 'bulk_upload', 'settings'];
  const [view, setViewState] = useState<SellerPortalView>(() => {
    if (urlTab && validViews.includes(urlTab as SellerPortalView)) {
      return urlTab as SellerPortalView;
    }
    return initialView;
  });

  const setView = (nextView: SellerPortalView) => {
    setViewState(nextView);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextView === 'overview') {
        next.delete('tab');
        next.delete('view');
      } else {
        next.set('tab', nextView);
        next.delete('view');
      }
      return next;
    }, { replace: true });
  };

  const [helpOpen, setHelpOpen] = useState(false);
  const [productActionNotice, setProductActionNotice] = useState('');
  const [productActionError, setProductActionError] = useState('');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [expandedVariantsProductId, setExpandedVariantsProductId] = useState<string>('');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkActionBusy, setBulkActionBusy] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'xlsx' | 'csv' | ''>('');
  const [quickPriceDrafts, setQuickPriceDrafts] = useState<Record<string, string>>({});
  const [savingVariantKey, setSavingVariantKey] = useState('');
  const [deletingProductId, setDeletingProductId] = useState('');
  const [categories, setCategories] = useState<ProductCategory[]>([]);

  useEffect(() => {
    api.categories().then(setCategories).catch(() => undefined);
  }, []);

  const openNewSingleProduct = () => {
    setEditingProductId(null);
    setView('new_product');
  };

  const openEditProduct = (productId: string) => {
    setEditingProductId(productId);
    setView('new_product');
  };

  const [backfillingSkus, setBackfillingSkus] = useState(false);
  const handleBackfillSkus = async () => {
    setBackfillingSkus(true);
    setProductActionNotice('');
    setProductActionError('');
    try {
      const res = await api.backfillSellerProductSkus();
      setProductActionNotice(`✓ ${res.message}`);
      await products.reload(false);
    } catch (err) {
      setProductActionError(displayError(err));
    } finally {
      setBackfillingSkus(false);
    }
  };

  const handleExportCatalogue = async (format: 'xlsx' | 'csv') => {
    setExportingFormat(format);
    setProductActionError('');
    try {
      const blob = await api.downloadSellerCatalogueExport(format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `quicky-catalogue-export.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setProductActionNotice(`✓ Exported your product catalogue as .${format}.`);
    } catch (err) {
      setProductActionError(displayError(err));
    } finally {
      setExportingFormat('');
    }
  };

  const handleArchiveProduct = async (product: Product) => {
    if (!window.confirm(`Archive "${product.name}"? It will be hidden from customers.`)) return;
    setProductActionError('');
    setProductActionNotice('');
    try {
      await api.archiveSellerProduct(product._id);
      setSelectedProductIds((prev) => prev.filter((id) => id !== product._id));
      setProductActionNotice(`✓ Archived "${product.name}".`);
      await Promise.all([products.reload(false), dashboard.reload(false)]);
    } catch (err) {
      setProductActionError(displayError(err));
    }
  };

  const handleDeleteProduct = async (product: Product) => {
    if (!window.confirm(`Permanently delete "${product.name}"? This cannot be undone.`)) return;
    setDeletingProductId(product._id);
    setProductActionError('');
    setProductActionNotice('');
    try {
      await api.deleteSellerProduct(product._id);
      setSelectedProductIds((prev) => prev.filter((id) => id !== product._id));
      if (expandedVariantsProductId === product._id) setExpandedVariantsProductId('');
      if (historyProductId === product._id) setHistoryProductId('');
      setProductActionNotice(`✓ Permanently deleted "${product.name}".`);
      await Promise.all([products.reload(false), dashboard.reload(false)]);
    } catch (err) {
      setProductActionError(displayError(err));
    } finally {
      setDeletingProductId('');
    }
  };

  const handleBulkAction = async (action: 'archive' | 'delete' | 'activate' | 'deactivate' | 'publish_drafts') => {
    if (!selectedProductIds.length) return;
    if (action === 'archive' && !window.confirm(`Archive ${selectedProductIds.length} selected product(s)?`)) return;
    if (action === 'delete' && !window.confirm(`Permanently delete ${selectedProductIds.length} selected product(s)? This cannot be undone.`)) return;
    setBulkActionBusy(true);
    setProductActionError('');
    setProductActionNotice('');
    try {
      const res = await api.bulkSellerProductAction({ productIds: selectedProductIds, action });
      const skipNote = res.skipped.length ? ` (${res.skipped.length} skipped: ${res.skipped[0]?.reason})` : '';
      setProductActionNotice(`✓ Applied "${action.replaceAll('_', ' ')}" to ${res.affectedCount} product(s).${skipNote}`);
      setSelectedProductIds([]);
      await Promise.all([products.reload(false), dashboard.reload(false)]);
    } catch (err) {
      setProductActionError(displayError(err));
    } finally {
      setBulkActionBusy(false);
    }
  };

  const handleToggleVariantAvailability = async (product: Product, targetVariant: Variant) => {
    const key = `${product._id}:${targetVariant._id}`;
    setSavingVariantKey(key);
    setProductActionError('');
    try {
      const updatedVariants = product.variants.map((v) => ({
        _id: v._id,
        ...(v.sku ? { sku: v.sku } : {}),
        attributes: v.attributes ?? {},
        stock: v.stock,
        ...(v.pricePaise ? { pricePaise: v.pricePaise } : {}),
        ...(v.mrpPaise ? { mrpPaise: v.mrpPaise } : {}),
        imageUrls: v.imageUrls ?? [],
        isAvailable: v._id === targetVariant._id ? targetVariant.isAvailable === false : v.isAvailable !== false,
      }));
      await api.updateSellerProduct(product._id, { variants: updatedVariants });
      await products.reload(false);
    } catch (err) {
      setProductActionError(displayError(err));
    } finally {
      setSavingVariantKey('');
    }
  };

  const handleQuickSaveVariantPrice = async (product: Product, targetVariant: Variant) => {
    const key = `${product._id}:${targetVariant._id}`;
    const raw = quickPriceDrafts[key];
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 1) {
      setProductActionError('Enter a valid variant price (at least ₹1).');
      return;
    }
    setSavingVariantKey(key);
    setProductActionError('');
    try {
      const updatedVariants = product.variants.map((v) => ({
        _id: v._id,
        ...(v.sku ? { sku: v.sku } : {}),
        attributes: v.attributes ?? {},
        stock: v.stock,
        pricePaise: v._id === targetVariant._id ? Math.round(num * 100) : (v.pricePaise ?? product.pricePaise),
        ...(v.mrpPaise ? { mrpPaise: v.mrpPaise } : {}),
        imageUrls: v.imageUrls ?? [],
        isAvailable: v.isAvailable !== false,
      }));
      await api.updateSellerProduct(product._id, { variants: updatedVariants, useVariantPricing: true });
      setProductActionNotice(`✓ Updated price for ${targetVariant.sku || 'variant'} to ₹${num}.`);
      await products.reload(false);
    } catch (err) {
      setProductActionError(displayError(err));
    } finally {
      setSavingVariantKey('');
    }
  };

  // Draft management
  const draftKey = `esakhi.seller.productDraft:${user?.id ?? 'seller'}`;
  const [savedDraft, setSavedDraft] = useState<SellerProductDraft | null>(() => readSellerProductDraft(draftKey));
  useEffect(() => {
    setSavedDraft(readSellerProductDraft(draftKey));
  }, [draftKey]);
  const discardDraft = () => {
    try {
      window.localStorage.removeItem(draftKey);
    } catch {
      /* ignore */
    }
    setSavedDraft(null);
  };

  // Dashboard & Seller Profile data
  const dashboard = useLoad(() => api.sellerDashboard(), [user?.id]);
  const [sellerRecord, setSellerRecord] = useState<SellerRecord | null>(null);
  const { isShopOpen, toggleShopOpenStatus } = useBazaar();
  const shopName = sellerRecord?.supplierDetails?.shgName || user?.name || 'My Local Shop';
  const storeOpen = isShopOpen(shopName);

  useEffect(() => {
    api
      .getSellerProfile()
      .then((res) => {
        if (res.seller) setSellerRecord(res.seller);
      })
      .catch(() => undefined);
  }, [user?.id]);

  // Product listing query state
  const [productPage, setProductPage] = useState(1);
  const [productSearch, setProductSearch] = useState('');
  const [productCategoryId, setProductCategoryId] = useState('');
  const [productStatusFilter, setProductStatusFilter] = useState<'all' | 'draft' | 'active' | 'inactive' | 'archived'>('all');
  const [productApprovalStatus, setProductApprovalStatus] = useState('');
  const [productStockStatus, setProductStockStatus] = useState('all');

  const products = useLoad(() => {
    const query = new URLSearchParams({ page: String(productPage), limit: '20' });
    if (productSearch.trim()) query.set('q', productSearch.trim());
    if (productCategoryId) query.set('categoryId', productCategoryId);
    if (productStatusFilter !== 'all') query.set('status', productStatusFilter);
    if (productApprovalStatus) query.set('approvalStatus', productApprovalStatus);
    if (productStockStatus !== 'all') query.set('stockStatus', productStockStatus);
    return api.sellerProducts(query);
  }, [user?.id, productPage, productSearch, productCategoryId, productStatusFilter, productApprovalStatus, productStockStatus]);

  // Orders query state
  const [orderPage, setOrderPage] = useState(1);
  const [orderStatus, setOrderStatus] = useState<'all' | 'new' | 'processing' | 'ready' | 'completed' | 'cancelled'>('all');
  const orders = useLoad(() => api.sellerOrders(orderPage, 20, orderStatus), [user?.id, orderPage, orderStatus]);

  const orderViewStatus: Partial<Record<typeof orderStatus, string[]>> = {
    new: ['placed', 'order_confirmed', 'partially_confirmed'],
    processing: ['accepted', 'preparing', 'partially_cancelled'],
    ready: ['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup', 'picked_up', 'out_for_delivery', 'return_requested', 'return_accepted', 'return_partner_assigned', 'return_picked_up', 'return_delivered_to_seller', 'return_seller_refused'],
    completed: ['delivered', 'completed', 'ready_for_refund', 'refund_completed', 'return_rejected'],
    cancelled: ['cancelled', 'delivery_failed'],
  };

  const refreshActiveView = useCallback(async (showLoading = false) => {
    if (view === 'orders') {
      await orders.reload(showLoading);
    } else if (view === 'products') {
      await products.reload(showLoading);
    } else if (view === 'overview') {
      await dashboard.reload(showLoading);
    }
  }, [view, orders.reload, products.reload, dashboard.reload]);
  useRefreshOnFocus(refreshActiveView);

  const data = dashboard.data;
  const metrics = data?.metrics;
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const [orderActionMessage, setOrderActionMessage] = useState('');
  const [orderActionError, setOrderActionError] = useState('');
  const [historyProductId, setHistoryProductId] = useState('');

  // Order Status Progression (Confirm automatically transitions directly to Preparing)
  const updateSellerOrderStatus = async (order: SellerOrder, nextStatus: 'accepted' | 'ready_for_pickup' | 'completed') => {
    setUpdatingOrderId(order._id);
    setOrderActionError('');
    setOrderActionMessage('');
    try {
      await api.updateSellerOrderStatus(order._id, nextStatus);
      const confirmation = nextStatus === 'ready_for_pickup'
        ? (order.fulfilmentMethod === 'delivery'
          ? `Order #${order.orderReference} is Ready for Pickup! Courier dispatch desk has been notified to send a rider.`
          : `Order #${order.orderReference} is Ready for Pickup! Customer has been notified.`)
        : nextStatus === 'accepted'
          ? `Order #${order.orderReference} confirmed and moved automatically to Preparing.`
          : `Order #${order.orderReference} marked as Completed.`;
      setOrderActionMessage(confirmation);
      const nextOrderView = nextStatus === 'accepted'
        ? 'processing'
        : nextStatus === 'ready_for_pickup'
          ? 'ready'
          : 'completed';
      const alreadyOnNextView = orderStatus === nextOrderView && orderPage === 1;
      setOrderView(nextOrderView);
      await Promise.all([
        alreadyOnNextView ? orders.reload(false) : Promise.resolve(),
        dashboard.reload(false),
      ]);
    } catch (cause) {
      setOrderActionError(displayError(cause));
    } finally {
      setUpdatingOrderId('');
    }
  };

  const shgLeader = sellerRecord?.supplierDetails?.shgLeaderName || data?.storeProfile?.representative || user?.name || 'Shop Owner';

  const allOrders = orders.data?.data ?? [];
  const visibleOrders = orderStatus === 'all'
    ? allOrders
    : allOrders.filter((order: SellerOrder) => orderViewStatus[orderStatus]?.includes(order.fulfilmentStatus));

  const setOrderView = (status: typeof orderStatus) => {
    setView('orders');
    setOrderStatus(status);
    setOrderPage(1);
  };

  const handleSellerItemConfirmed = async (updatedOrder: SellerOrder) => {
    if (updatedOrder.fulfilmentStatus === 'preparing') {
      setOrderActionMessage(`Order #${updatedOrder.orderReference} confirmed and moved automatically to Preparing.`);
      const alreadyOnProcessingPage = orderStatus === 'processing' && orderPage === 1;
      setOrderView('processing');
      await Promise.all([
        alreadyOnProcessingPage ? orders.reload(false) : Promise.resolve(),
        dashboard.reload(false),
      ]);
      return;
    }
    await Promise.all([
      orders.reload(false),
      dashboard.reload(false),
    ]);
  };

  const orderRows = (rows: SellerOrder[]) =>
    rows.length ? (
      <div className="seller-order-list" style={{ display: 'grid', gap: '1rem' }}>
        {rows.map((order: SellerOrder) => (
          <SellerOrderCard
            key={order._id}
            order={order}
            isUpdating={updatingOrderId === order._id}
            onTransitionStatus={updateSellerOrderStatus}
            onReturnReceipt={async () => {
              await Promise.all([orders.reload(false), dashboard.reload(false)]);
            }}
            onOrderUpdated={async () => {
              await Promise.all([orders.reload(false), dashboard.reload(false)]);
            }}
            onItemConfirmed={handleSellerItemConfirmed}
          />
        ))}
      </div>
    ) : (
      <div className="seller-empty" style={{ textAlign: 'center', padding: '3.5rem 1.5rem', background: 'var(--qs-surface-muted)', borderRadius: '16px', border: '1.5px dashed var(--qs-border)' }}>
        <div style={{ width: '56px', height: '56px', margin: '0 auto 0.75rem', background: 'var(--qs-surface)', border: '1px solid var(--qs-border)', borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: '1.8rem' }}>📦</div>
        <strong style={{ fontSize: '1.15rem', color: 'var(--qs-text)' }}>No orders in this tab</strong>
        <p style={{ fontSize: '0.86rem', color: 'var(--qs-text-muted)', margin: '0.35rem auto 0', maxWidth: '380px', lineHeight: 1.5 }}>
          Customer orders containing your products will appear here automatically when placed.
        </p>
      </div>
    );

  const orderTabs: Array<{ key: typeof orderStatus; label: string; icon: string }> = [
    { key: 'all', label: 'All Orders', icon: '📋' },
    { key: 'new', label: 'New Orders', icon: '🔔' },
    { key: 'processing', label: 'Preparing Orders', icon: '📦' },
    { key: 'ready', label: 'Ready for Pickup', icon: '🚚' },
    { key: 'completed', label: 'Completed', icon: '✅' },
    { key: 'cancelled', label: 'Cancelled', icon: '❌' },
  ];

  return (
    <div className="qs-shell seller-dashboard-shell">
      <aside className="qs-sidebar">
        <Link to="/" className="qs-sidebar-brand">
          <QuickyLogo theme={theme} height={32} />
          <span>SELLER PORTAL</span>
        </Link>

        <section className="qs-sidebar-profile" aria-label="Seller account">
          <span className="qs-sidebar-avatar">{shopName.slice(0, 1).toUpperCase()}</span>
          <div>
            <strong>{shopName}</strong>
            <small>{shgLeader}{sellerRecord?.pickupAddress?.city ? ` · ${sellerRecord.pickupAddress.city}` : ''}</small>
          </div>
          <span className="qs-sidebar-verified" title={`Verified Seller · ${sellerRecord?.taxDetails?.gstin || sellerRecord?.taxDetails?.enrolmentId || sellerRecord?.supplierDetails?.shgCode || 'Quicky'}`}>✓</span>
        </section>

        <nav className="qs-sidebar-nav" aria-label="Seller workspace">
          <span className="qs-sidebar-heading">Workspace</span>
          <button type="button" onClick={() => setView('overview')} className={view === 'overview' ? 'active' : ''} aria-current={view === 'overview' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">⌂</span><span>Overview</span>
          </button>
          <button type="button" onClick={() => setView('orders')} className={view === 'orders' ? 'active' : ''} aria-current={view === 'orders' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">▤</span><span>Orders & Dispatch</span>
            {Boolean(metrics?.newOrders) && <span className="qs-nav-count">{metrics?.newOrders}</span>}
          </button>
          <button type="button" onClick={() => setView('products')} className={view === 'products' || view === 'new_product' ? 'active' : ''} aria-current={view === 'products' || view === 'new_product' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">◇</span><span>Products & Stock</span>
            {Boolean(metrics?.lowStockProducts) && <span className="qs-nav-count is-alert">{metrics?.lowStockProducts}</span>}
          </button>
          <button type="button" onClick={() => setView('bulk_upload')} className={view === 'bulk_upload' ? 'active' : ''} aria-current={view === 'bulk_upload' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">⬆</span><span>Bulk Upload & Stock</span>
          </button>
          <button type="button" onClick={() => setView('passbook')} className={view === 'passbook' ? 'active' : ''} aria-current={view === 'passbook' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">₹</span><span>Bank Passbook</span>
          </button>

          <span className="qs-sidebar-heading">Store</span>
          <button type="button" onClick={() => setView('profile')} className={view === 'profile' ? 'active' : ''} aria-current={view === 'profile' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">⚙</span><span>Store Profile</span>
          </button>
          <button type="button" onClick={() => setView('policies')} className={view === 'policies' ? 'active' : ''} aria-current={view === 'policies' ? 'page' : undefined}>
            <span className="qs-nav-icon" aria-hidden="true">§</span><span>Seller Policies</span>
          </button>
        </nav>

        <div className="qs-sidebar-support">
          <strong>Need seller support?</strong>
          <small>Contact the Damoh City Admin help desk for order or settlement assistance.</small>
          <button type="button" onClick={() => setHelpOpen(true)}>Open help desk</button>
        </div>
      </aside>

      <div className="qs-main">
        <header className="qs-topbar">
          <div className="qs-topbar-inner">
            <div className="qs-page-title">
              <span>SELLER WORKSPACE</span>
              <strong>{view === 'overview' ? 'Dashboard Overview' : view === 'orders' ? 'Orders & Dispatch' : view === 'bulk_upload' ? 'Bulk Product Upload & Inventory' : view === 'products' || view === 'new_product' ? 'Products & Stock' : view === 'passbook' ? 'Bank Passbook' : view === 'policies' ? 'Quicky — Seller Policies' : 'Store Profile'}</strong>
            </div>
            <div className="qs-topbar-actions">
              <div className="qs-topbar-primary-btns">
                <button type="button" className="seller-secondary-action" onClick={() => setView('bulk_upload')}>⬆ Bulk Upload</button>
                <button type="button" className="seller-primary-action" onClick={openNewSingleProduct}>＋ Add Product</button>
              </div>
              <div className="qs-topbar-util-btns">
                <QuickyThemeToggle theme={theme} onChange={onThemeChange} />
                <button type="button" className="qs-sign-out" onClick={() => void signOut()}>Sign out</button>
              </div>
            </div>
          </div>
        </header>

        <main className="qs-content">
        {dashboard.error && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(248, 113, 113, 0.45)', borderRadius: '12px', padding: '0.9rem 1.25rem' }}>
            <div style={{ display: 'grid', gap: '0.2rem' }}>
              <span style={{ color: 'var(--qs-danger-text, #f87171)', fontWeight: 700 }}>
                Error loading dashboard: {dashboard.error}
              </span>
              {/FORBIDDEN|permission|UNAUTHORIZED/i.test(dashboard.error) && (
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.8rem' }}>
                  Your Seller session expired or was switched in another tab. Please sign in again with your Seller account.
                </small>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              {/FORBIDDEN|permission|UNAUTHORIZED/i.test(dashboard.error) && (
                <button type="button" onClick={() => void signOut()} className="seller-primary-action" style={{ fontSize: '0.8rem', padding: '0.4rem 0.85rem' }}>
                  Sign In as Seller
                </button>
              )}
              <button type="button" onClick={() => void dashboard.reload()} className="seller-secondary-action" style={{ fontSize: '0.8rem' }}>
                Retry ↺
              </button>
            </div>
          </div>
        )}
        {productActionNotice && (
          <div
            role="status"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              padding: '0.72rem 1.05rem',
              borderRadius: '12px',
              background: 'rgba(22, 163, 74, 0.14)',
              border: '1px solid rgba(74, 222, 128, 0.45)',
              color: 'var(--qs-success-text, #4ade80)',
              fontSize: '0.86rem',
              fontWeight: 700,
              alignSelf: 'start',
            }}
          >
            <span>{productActionNotice}</span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setProductActionNotice('')}
              style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 800, fontSize: '0.9rem', padding: '0 4px' }}
            >
              ✕
            </button>
          </div>
        )}
        {productActionError && (
          <div
            role="alert"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              padding: '0.72rem 1.05rem',
              borderRadius: '12px',
              background: 'rgba(239, 68, 68, 0.14)',
              border: '1px solid rgba(248, 113, 113, 0.45)',
              color: 'var(--qs-danger-text, #f87171)',
              fontSize: '0.86rem',
              fontWeight: 700,
              alignSelf: 'start',
            }}
          >
            <span>{productActionError}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setProductActionError('')}
              style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 800, fontSize: '0.9rem', padding: '0 4px' }}
            >
              ✕
            </button>
          </div>
        )}
        {orderActionMessage && (
          <div
            role="status"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              padding: '0.72rem 1.05rem',
              borderRadius: '12px',
              background: 'rgba(22, 163, 74, 0.14)',
              border: '1px solid rgba(74, 222, 128, 0.45)',
              color: 'var(--qs-success-text, #4ade80)',
              fontSize: '0.86rem',
              fontWeight: 700,
              alignSelf: 'start',
            }}
          >
            <span>{orderActionMessage}</span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setOrderActionMessage('')}
              style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 800, fontSize: '0.9rem', padding: '0 4px' }}
            >
              ✕
            </button>
          </div>
        )}
        {orderActionError && <Notice tone="error">{orderActionError}</Notice>}

        {/* WORKSPACE 1: OVERVIEW DASHBOARD */}
        {view === 'overview' && (
          <div style={{ display: 'grid', gap: '1.75rem' }}>
            <SellerStoreToggleBanner
              sellerName={shopName}
              storeOpen={storeOpen}
              onToggle={(next) => {
                toggleShopOpenStatus(shopName, next);
                void api.updateSellerAvailability(!next).catch(() => {});
              }}
            />
            {/* Draft notice banner if exists */}
            {savedDraft && (savedDraft.name || savedDraft.price) && (
              <div
                style={{
                  background: '#fef3c7',
                  border: '1.5px solid #f59e0b',
                  borderRadius: '12px',
                  padding: '1rem 1.35rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.85rem',
                }}
              >
                <div>
                  <strong style={{ color: '#92400e', fontSize: '0.92rem' }}>
                    📝 Unsaved draft found on this device: {savedDraft.name || 'Untitled product'} (₹{savedDraft.price || '0'})
                  </strong>
                  <div style={{ fontSize: '0.8rem', color: '#b45309', marginTop: '0.15rem' }}>
                    You have an unsubmitted product draft saved locally on this browser.
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.55rem' }}>
                  <button
                    type="button"
                    onClick={() => setView('new_product')}
                    className="seller-primary-action"
                    style={{ background: '#d97706', color: '#ffffff', fontSize: '0.84rem', padding: '0.4rem 0.85rem' }}
                  >
                    Continue Editing Draft
                  </button>
                  <button
                    type="button"
                    onClick={discardDraft}
                    className="seller-secondary-action"
                    style={{ fontSize: '0.84rem', padding: '0.4rem 0.85rem' }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* 5 KPI Metric Cards */}
            <section className="qs-kpi-grid">
              <button
                type="button"
                className="qs-kpi-card"
                onClick={() => setOrderView('new')}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--qs-text-muted)' }}>New Orders</span>
                  <span style={{ fontSize: '1.3rem' }}>🔔</span>
                </div>
                <div style={{ fontSize: '2rem', fontWeight: 800, color: '#d97706', marginTop: '0.4rem' }}>
                  {metrics?.newOrders ?? 0}
                </div>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>Click to review &amp; confirm</small>
              </button>

              <button
                type="button"
                className="qs-kpi-card"
                onClick={() => setOrderView('processing')}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--qs-text-muted)' }}>Preparing Orders</span>
                  <span style={{ fontSize: '1.3rem' }}>📦</span>
                </div>
                <div style={{ fontSize: '2rem', fontWeight: 800, color: '#2563eb', marginTop: '0.4rem' }}>
                  {metrics?.ordersToPrepare ?? 0}
                </div>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>Pack and mark ready for pickup</small>
              </button>

              <button
                type="button"
                className="qs-kpi-card"
                onClick={() => setView('products')}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--qs-text-muted)' }}>Active Products</span>
                  <span style={{ fontSize: '1.3rem' }}>🛍️</span>
                </div>
                <div style={{ fontSize: '2rem', fontWeight: 800, color: '#15803d', marginTop: '0.4rem' }}>
                  {metrics?.activeProducts ?? 0}
                </div>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>Published in marketplace</small>
              </button>

              <button
                type="button"
                className="qs-kpi-card"
                onClick={() => {
                  setProductStockStatus('low_stock');
                  setView('products');
                }}
                style={Boolean(metrics?.lowStockProducts) ? { borderColor: '#f87171' } : undefined}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--qs-text-muted)' }}>Low Stock Items</span>
                  <span style={{ fontSize: '1.3rem' }}>⚠️</span>
                </div>
                <div style={{ fontSize: '2rem', fontWeight: 800, color: Boolean(metrics?.lowStockProducts) ? '#dc2626' : '#64748b', marginTop: '0.4rem' }}>
                  {metrics?.lowStockProducts ?? 0}
                </div>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>1-Tap restock available</small>
              </button>

              <button
                type="button"
                className="qs-kpi-card"
                onClick={() => setView('passbook')}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--qs-text-muted)' }}>Monthly Sales</span>
                  <span style={{ fontSize: '1.3rem' }}>₹</span>
                </div>
                <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--qs-purple)', marginTop: '0.4rem' }}>
                  {metrics ? formatMoney(metrics.grossPaidProductSalesThisMonthPaise) : '₹0'}
                </div>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>View seller settlement details →</small>
              </button>
            </section>

            {/* Overview Detail Grid: Recent Orders (Left) & Analytics + Stock + Compliance Stack (Right) */}
            <div className="qs-overview-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: '1.75rem', alignItems: 'start' }}>
              {/* LEFT COLUMN: Recent Orders Overview */}
              <section className="qs-card" style={{ padding: '1.5rem' }}>
                <div className="qs-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.15rem', gap: '0.75rem' }}>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--qs-text)' }}>Recent Orders</h3>
                    <div style={{ fontSize: '0.8rem', color: 'var(--qs-text-muted)' }}>Review, confirm, prepare, and hand orders to the delivery partner.</div>
                  </div>
                  <button type="button" onClick={() => setView('orders')} className="seller-secondary-action qs-nowrap-btn" style={{ fontSize: '0.82rem' }}>
                    View All Orders →
                  </button>
                </div>
                {dashboard.loading && !data ? (
                  <SellerOrderSkeleton count={2} />
                ) : (
                  orderRows((data?.recentOrders ?? []).slice(0, 3))
                )}
              </section>

              {/* RIGHT COLUMN: Sales Trend + Top Products & Low Stock + Store Tax & Settlement Status */}
              <div style={{ display: 'grid', gap: '1.35rem' }}>
                {/* 1. Sales Trend Chart */}
                <section className="qs-card" style={{ padding: '1.5rem' }}>
                  <div className="qs-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.1rem', gap: '0.75rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <h3 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--qs-text)' }}>Sales Trend</h3>
                      <div style={{ fontSize: '0.8rem', color: 'var(--qs-text-muted)' }}>Confirmed paid product sales over the last 6 months</div>
                    </div>
                    <span style={{ fontWeight: 800, color: 'var(--qs-purple)', fontSize: '0.92rem', whiteSpace: 'nowrap' }}>
                      {metrics ? formatMoney(metrics.grossPaidProductSalesThisMonthPaise) : '₹0'} <small>this month</small>
                    </span>
                  </div>
                  {data ? <SellerSalesTrendChart rows={data.salesTrend} /> : <Loading label="Loading sales chart…" />}
                </section>

                {/* 2. Top Selling Products & Inventory Alerts Card */}
                <section className="qs-card" style={{ padding: '1.5rem', display: 'grid', gap: '1rem' }}>
                  <div className="qs-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <h3 style={{ margin: 0, fontSize: '1.08rem', color: 'var(--qs-text)' }}>Catalog & Inventory Health</h3>
                      <div style={{ fontSize: '0.78rem', color: 'var(--qs-text-muted)' }}>Top sellers & low-stock alerts in your store</div>
                    </div>
                    <div className="qs-card-header-actions" style={{ display: 'flex', gap: '0.45rem' }}>
                      <button type="button" onClick={() => setView('new_product')} className="seller-primary-action qs-nowrap-btn" style={{ fontSize: '0.78rem', padding: '0.38rem 0.75rem', background: '#4A0E4E', color: '#fff', borderRadius: '8px', border: 'none', fontWeight: 700, cursor: 'pointer' }}>
                        ＋ Add Catalog
                      </button>
                      <button type="button" onClick={() => setView('products')} className="seller-secondary-action qs-nowrap-btn" style={{ fontSize: '0.78rem', padding: '0.38rem 0.75rem' }}>
                        Manage Stock →
                      </button>
                    </div>
                  </div>

                  {/* Low stock alert banner if any */}
                  {(data?.lowStockProducts?.length ?? 0) > 0 && (
                    <div style={{ padding: '0.75rem 0.95rem', borderRadius: '12px', background: '#fef2f2', border: '1px solid #fecaca', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <div style={{ fontSize: '0.82rem', color: '#991b1b' }}>
                        <strong>⚠️ {data?.lowStockProducts?.length} Product(s) Running Low on Stock:</strong>{' '}
                        {data?.lowStockProducts?.map((p) => `${p.name} (${p.stock} left)`).join(', ')}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setProductStockStatus('low_stock');
                          setView('products');
                        }}
                        style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: '7px', padding: '0.3rem 0.7rem', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                      >
                        Restock Now
                      </button>
                    </div>
                  )}

                  {/* Top Selling Products list */}
                  <div style={{ display: 'grid', gap: '0.55rem' }}>
                    {(data?.topSellingProducts ?? []).slice(0, 4).map((prod, idx) => (
                      <div
                        key={prod._id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '0.65rem 0.85rem',
                          borderRadius: '10px',
                          background: 'var(--qs-surface-muted)',
                          border: '1px solid var(--qs-border)',
                        }}
                      >
                        <div>
                          <strong style={{ fontSize: '0.88rem', color: 'var(--qs-text)', textTransform: 'capitalize' }}>
                            {idx + 1}. {prod.productName}
                          </strong>
                          <div style={{ fontSize: '0.75rem', color: 'var(--qs-text-muted)' }}>
                            {prod.unitsSold} units sold · Confirmed orders
                          </div>
                        </div>
                        <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#22c55e' }}>
                          {formatMoney(prod.grossSalesPaise)}
                        </span>
                      </div>
                    ))}
                    {(data?.topSellingProducts?.length ?? 0) === 0 && (
                      <div style={{ padding: '0.85rem', borderRadius: '10px', background: 'var(--qs-surface-muted)', border: '1px solid var(--qs-border)', color: 'var(--qs-text-muted)', fontSize: '0.82rem', textAlign: 'center' }}>
                        Your top-selling products will appear here as orders are completed.
                      </div>
                    )}
                  </div>
                </section>

                {/* 3. Store Compliance & Bank Passbook Quick Card */}
                <section className="qs-tax-card" style={{ background: 'linear-gradient(135deg, #1e1b4b 0%, #3b0764 100%)', color: '#ffffff', borderRadius: '16px', padding: '1.4rem 1.5rem', boxShadow: '0 4px 16px rgba(15, 23, 42, 0.08)', display: 'grid', gap: '0.85rem' }}>
                  <div className="qs-tax-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <span style={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#d8b4fe' }}>
                        Store Tax & Settlement Status
                      </span>
                      <h4 style={{ margin: '0.2rem 0 0', fontSize: '1.02rem', fontWeight: 800, color: '#ffffff' }}>
                        {sellerRecord?.taxDetails?.hasGst
                          ? `GSTIN Registered Merchant (${sellerRecord.taxDetails.gstin})`
                          : `Non-GST Enrolment ID Artisan (${sellerRecord?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012'})`}
                      </h4>
                    </div>
                    <span className="qs-tax-badge" style={{ background: 'rgba(163, 230, 53, 0.2)', color: '#bef264', border: '1px solid rgba(163, 230, 53, 0.4)', borderRadius: '999px', padding: '0.22rem 0.68rem', fontSize: '0.72rem', fontWeight: 800 }}>
                      {sellerRecord?.taxDetails?.hasGst ? '✓ Tax Invoice (CGST+SGST)' : '✓ 0% GST Bill of Supply'}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#e9d5ff', lineHeight: 1.5 }}>
                    {sellerRecord?.taxDetails?.hasGst
                      ? 'Intra-state supplies split 50/50 CGST + SGST. 0.5% Section 52 GST TCS is credited monthly to your GST Cash Ledger via GSTR-8.'
                      : 'Exempt from charging GST under Notification No. 34/2023-CT (0.0% GST on customer bills, ₹0 GST TCS). Flat ₹15 customer delivery fee.'}
                  </div>
                  <div className="qs-tax-card-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', paddingTop: '0.5rem', borderTop: '1px solid rgba(255,255,255,0.14)' }}>
                    <span style={{ fontSize: '0.78rem', color: '#fef08a', fontWeight: 700 }}>
                      🏦 T+3 Seller Settlement Cycle
                    </span>
                    <button
                      type="button"
                      className="qs-nowrap-btn"
                      onClick={() => setView('passbook')}
                      style={{ background: '#ffffff', color: '#1e1b4b', border: 'none', borderRadius: '8px', padding: '0.42rem 0.85rem', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer' }}
                    >
                      Open Bank Passbook →
                    </button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE 2: ORDERS & FULFILMENT */}
        {view === 'orders' && (
          <section className="seller-workspace-panel seller-orders-workspace" style={{ background: '#ffffff', borderRadius: '16px', padding: '1.75rem', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(15, 23, 42, 0.03)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box', gap: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.4rem', color: '#0f172a' }}>Orders & Fulfilment</h2>
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.86rem', color: '#64748b' }}>
                  Confirm incoming orders to begin preparing automatically, then click &quot;Mark Ready for Pickup&quot; once packed.
                </p>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="seller-order-filter-tabs">
              {orderTabs.map((tab) => {
                const isActive = orderStatus === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    className={`seller-order-filter-tab${isActive ? ' active' : ''}`}
                    onClick={() => {
                      setOrderStatus(tab.key);
                      setOrderPage(1);
                    }}
                  >
                    <span style={{ fontSize: '0.95rem' }}>{tab.icon}</span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {orders.loading ? <SellerOrderSkeleton count={3} /> : orders.error ? <Notice tone="error">{orders.error}</Notice> : orderRows(visibleOrders)}

            {orders.data && orders.data.pagination.totalPages > 1 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '1.25rem', borderTop: '1px solid #e2e8f0' }}>
                <button
                  type="button"
                  className="seller-secondary-action"
                  disabled={orderPage <= 1}
                  onClick={() => setOrderPage((p) => p - 1)}
                >
                  ← Previous
                </button>
                <span style={{ fontSize: '0.86rem', color: '#64748b' }}>
                  Page {orderPage} of {orders.data.pagination.totalPages} ({orders.data.pagination.total} orders)
                </span>
                <button
                  type="button"
                  className="seller-secondary-action"
                  disabled={orderPage >= orders.data.pagination.totalPages}
                  onClick={() => setOrderPage((p) => p + 1)}
                >
                  Next →
                </button>
              </div>
            )}
          </section>
        )}

        {/* WORKSPACE 3: PRODUCTS & QUICK STOCK */}
        {view === 'products' && (
          <section className="qs-card" style={{ padding: '1.5rem', display: 'grid', gap: '1.25rem' }}>
            {/* Top Header & Primary Actions */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <span style={{ fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--qs-purple, #a78bfa)' }}>
                  Catalogue &amp; Inventory Hub
                </span>
                <h2 style={{ margin: '0.15rem 0 0', fontSize: '1.42rem', fontWeight: 900, color: 'var(--qs-text)' }}>
                  Product Management &amp; Variant Inventory
                </h2>
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', color: 'var(--qs-text-muted)' }}>
                  Add single products or upload in bulk, manage independent colour/size variants &amp; SKUs, update prices/stock, and export your catalogue.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className="seller-primary-action"
                  onClick={openNewSingleProduct}
                  style={{ fontWeight: 800, padding: '0.58rem 1.15rem', fontSize: '0.84rem' }}
                >
                  ＋ Add Single Product
                </button>
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={() => setView('bulk_upload')}
                  style={{ fontWeight: 700, padding: '0.56rem 0.95rem', fontSize: '0.82rem' }}
                >
                  ⬆ Bulk Upload
                </button>
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={() => void handleExportCatalogue('xlsx')}
                  disabled={Boolean(exportingFormat)}
                  style={{ fontWeight: 700, padding: '0.56rem 0.85rem', fontSize: '0.8rem' }}
                >
                  {exportingFormat === 'xlsx' ? 'Exporting…' : '⬇ Excel'}
                </button>
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={() => void handleExportCatalogue('csv')}
                  disabled={Boolean(exportingFormat)}
                  style={{ fontWeight: 700, padding: '0.56rem 0.85rem', fontSize: '0.8rem' }}
                >
                  {exportingFormat === 'csv' ? 'Exporting…' : '⬇ CSV'}
                </button>
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={() => void handleBackfillSkus()}
                  disabled={backfillingSkus}
                  style={{ fontWeight: 700, padding: '0.56rem 0.85rem', fontSize: '0.8rem' }}
                >
                  {backfillingSkus ? 'Syncing…' : '⚡ Sync SKUs'}
                </button>
              </div>
            </div>

            {/* Compact Catalogue Summary Strip */}
            <div className="qs-stat-strip">
              {[
                { label: 'Total Products', value: metrics?.totalProducts ?? products.data?.pagination.total ?? 0, accent: 'var(--qs-text)' },
                { label: 'Approved & Live', value: metrics?.activeProducts ?? 0, accent: '#4ade80' },
                { label: 'Pending Review', value: metrics?.pendingProducts ?? 0, accent: '#fbbf24' },
                { label: 'Low / Out of Stock', value: (metrics?.lowStockProducts ?? 0) + (metrics?.outOfStockProducts ?? 0), accent: '#f87171' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: '0.75rem 0.95rem',
                    borderRadius: '12px',
                    border: '1px solid var(--qs-border)',
                    background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.06))',
                    display: 'grid',
                    gap: '0.18rem',
                  }}
                >
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--qs-text-muted)' }}>
                    {stat.label}
                  </span>
                  <strong style={{ fontSize: '1.35rem', fontWeight: 900, color: stat.accent }}>
                    {stat.value}
                  </strong>
                </div>
              ))}
            </div>

            {/* Filter Tools (Theme-Aware Dark & Light with Dedicated SKU / Barcode / Product Search Bar) */}
            <div
              className="qs-filter-grid"
              style={{
                background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.08))',
                padding: '1rem 1.05rem',
                borderRadius: '14px',
                border: '1px solid var(--qs-border)',
              }}
            >
              <label className="field" style={{ margin: 0 }}>
                <span style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem', fontWeight: 700 }}>
                  Search by SKU, Barcode, or Product Name
                </span>
                <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                  <input
                    type="search"
                    aria-label="Search products by SKU, barcode, or name"
                    value={productSearch}
                    onChange={(e) => {
                      setProductPage(1);
                      setProductSearch(e.target.value);
                    }}
                    placeholder="Enter Master SKU, Variant SKU, Barcode, or Name…"
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  {productSearch && (
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => {
                        setProductPage(1);
                        setProductSearch('');
                      }}
                      style={{ padding: '0.42rem 0.7rem', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                    >
                      ✕ Clear
                    </button>
                  )}
                </div>
              </label>

              <label className="field" style={{ margin: 0 }}>
                <span style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem', fontWeight: 700 }}>Category</span>
                <select
                  value={productCategoryId}
                  onChange={(e) => {
                    setProductPage(1);
                    setProductCategoryId(e.target.value);
                  }}
                >
                  <option value="">All Categories</option>
                  {categories.map((cat) => (
                    <option key={cat.categoryId} value={cat.categoryId}>{cat.categoryName}</option>
                  ))}
                </select>
              </label>

              <label className="field" style={{ margin: 0 }}>
                <span style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem', fontWeight: 700 }}>Product Status</span>
                <select
                  value={productStatusFilter}
                  onChange={(e) => {
                    setProductPage(1);
                    setProductStatusFilter(e.target.value as 'all' | 'draft' | 'active' | 'inactive' | 'archived');
                  }}
                >
                  <option value="all">All Active &amp; Drafts</option>
                  <option value="draft">Drafts</option>
                  <option value="active">Active / Submitted</option>
                  <option value="inactive">Inactive</option>
                  <option value="archived">Archived</option>
                </select>
              </label>

              <label className="field" style={{ margin: 0 }}>
                <span style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem', fontWeight: 700 }}>Approval Status</span>
                <select
                  value={productApprovalStatus}
                  onChange={(e) => {
                    setProductPage(1);
                    setProductApprovalStatus(e.target.value);
                  }}
                >
                  <option value="">All Reviews</option>
                  <option value="pending">Pending Review</option>
                  <option value="approved">Approved</option>
                  <option value="correction_required">Changes Requested</option>
                  <option value="rejected">Rejected</option>
                </select>
              </label>

              <label className="field" style={{ margin: 0 }}>
                <span style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem', fontWeight: 700 }}>Stock Filter</span>
                <select
                  value={productStockStatus}
                  onChange={(e) => {
                    setProductPage(1);
                    setProductStockStatus(e.target.value);
                  }}
                >
                  <option value="all">All Stock Levels</option>
                  <option value="in_stock">In Stock</option>
                  <option value="low_stock">Low Stock</option>
                  <option value="out_of_stock">Out of Stock</option>
                </select>
              </label>
            </div>

            {/* Top-Level Summary Banner When Any Product Has City Admin Issues */}
            {(() => {
              const flaggedOrReturned = (products.data?.data ?? []).filter(
                (p: Product) =>
                  p.approvalStatus === 'correction_required' ||
                  p.approvalStatus === 'rejected' ||
                  Boolean(p.correctionReason?.trim()) ||
                  (p.cityAdminFlags?.length ?? 0) > 0,
              );
              if (!flaggedOrReturned.length) return null;
              return (
                <div
                  role="alert"
                  style={{
                    padding: '0.9rem 1.15rem',
                    borderRadius: '13px',
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1.5px solid rgba(248, 113, 113, 0.45)',
                    display: 'grid',
                    gap: '0.6rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <strong style={{ fontSize: '0.88rem', color: '#fca5a5' }}>
                      ⚠️ {flaggedOrReturned.length} Product{flaggedOrReturned.length !== 1 ? 's' : ''} {flaggedOrReturned.length === 1 ? 'Has' : 'Have'} Issues Raised by City Admin (Not Live Until Fixed)
                    </strong>
                  </div>
                  <div style={{ display: 'grid', gap: '0.45rem' }}>
                    {flaggedOrReturned.map((p: Product) => {
                      const primaryIssue =
                        p.correctionReason?.trim() ||
                        p.cityAdminFlags?.[0]?.reason ||
                        p.classificationNote?.trim() ||
                        'City Admin requested changes before this product can go live.';
                      return (
                        <div
                          key={p._id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.6rem',
                            padding: '0.55rem 0.8rem',
                            borderRadius: '9px',
                            background: 'var(--qs-surface, rgba(15, 23, 42, 0.45))',
                            border: '1px solid rgba(248, 113, 113, 0.3)',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: '1 1 240px', fontSize: '0.82rem', color: 'var(--qs-text)' }}>
                            <strong>{p.name}</strong>
                            <span style={{ color: 'var(--qs-text-muted)' }}> — </span>
                            <span style={{ color: '#fecaca' }}>{primaryIssue}</span>
                          </div>
                          <button
                            type="button"
                            className="seller-primary-action"
                            onClick={() => openEditProduct(p._id)}
                            style={{ fontSize: '0.76rem', padding: '0.35rem 0.8rem', fontWeight: 800, whiteSpace: 'nowrap' }}
                          >
                            ✎ Fix Issue
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Bulk Selection Action Bar */}
            {selectedProductIds.length > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '0.75rem 1rem', borderRadius: 12, background: 'rgba(139, 92, 246, 0.14)', border: '1.5px solid rgba(167, 139, 250, 0.45)' }}>
                <strong style={{ fontSize: '0.85rem', color: 'var(--qs-text)' }}>
                  {selectedProductIds.length} product(s) selected
                </strong>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="seller-secondary-action" disabled={bulkActionBusy} onClick={() => void handleBulkAction('publish_drafts')} style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem' }}>
                    Publish Drafts
                  </button>
                  <button type="button" className="seller-secondary-action" disabled={bulkActionBusy} onClick={() => void handleBulkAction('activate')} style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem' }}>
                    Activate
                  </button>
                  <button type="button" className="seller-secondary-action" disabled={bulkActionBusy} onClick={() => void handleBulkAction('deactivate')} style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem' }}>
                    Deactivate
                  </button>
                  <button type="button" className="seller-secondary-action" disabled={bulkActionBusy} onClick={() => void handleBulkAction('archive')} style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem', color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.4)' }}>
                    Archive Selected
                  </button>
                  <button type="button" className="seller-secondary-action" disabled={bulkActionBusy} onClick={() => void handleBulkAction('delete')} style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem', color: '#f87171', borderColor: 'rgba(248, 113, 113, 0.5)', background: 'rgba(239, 68, 68, 0.14)', fontWeight: 700 }}>
                    🗑 Delete Selected
                  </button>
                  <button type="button" className="seller-secondary-action" onClick={() => setSelectedProductIds([])} style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem' }}>
                    Clear
                  </button>
                </div>
              </div>
            )}

            {products.loading ? (
              <Loading label="Loading products…" />
            ) : products.error ? (
              <Notice tone="error">{products.error}</Notice>
            ) : products.data?.data.length ? (
              <div style={{ display: 'grid', gap: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: '0.8rem', color: 'var(--qs-text-muted)' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontWeight: 700, color: 'var(--qs-text-muted)' }}>
                    <input
                      type="checkbox"
                      checked={products.data.data.length > 0 && products.data.data.every((p: Product) => selectedProductIds.includes(p._id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedProductIds(products.data!.data.map((p: Product) => p._id));
                        } else {
                          setSelectedProductIds([]);
                        }
                      }}
                    />
                    Select all on this page ({products.data.data.length})
                  </label>
                  <span style={{ fontSize: '0.76rem' }}>
                    Showing {products.data.data.length} of {products.data.pagination.total} product(s)
                  </span>
                </div>
                {products.data.data.map((product: Product) => {
                  const stock = product.variants.length
                    ? product.variants.reduce((sum: number, v: Variant) => sum + (v.isAvailable === false ? 0 : v.stock), 0)
                    : product.stock;
                  const isHistoryOpen = historyProductId === product._id;
                  const isVariantsOpen = expandedVariantsProductId === product._id;
                  const isSelected = selectedProductIds.includes(product._id);
                  const distinctColors = Array.from(
                    new Set(
                      (product.variants ?? [])
                        .map((v) => v.colorGroupName || v.attributes?.Colour || v.attributes?.Color || '')
                        .filter(Boolean),
                    ),
                  );

                  return (
                    <div
                      key={product._id}
                      style={{
                        padding: '1.15rem 1.25rem',
                        borderRadius: '14px',
                        border: isSelected
                          ? '1.5px solid #8b5cf6'
                          : '1px solid var(--qs-border)',
                        background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.06))',
                        display: 'grid',
                        gap: '0.95rem',
                        transition: 'border-color 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                        <div style={{ display: 'flex', gap: '0.95rem', alignItems: 'flex-start', minWidth: 0, flex: '1 1 300px' }}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${product.name}`}
                            checked={isSelected}
                            onChange={(e) => {
                              setSelectedProductIds((prev) =>
                                e.target.checked ? [...new Set([...prev, product._id])] : prev.filter((id) => id !== product._id),
                              );
                            }}
                            style={{ marginTop: 6 }}
                          />
                          <div
                            style={{
                              width: '76px',
                              height: '76px',
                              borderRadius: '12px',
                              overflow: 'hidden',
                              background: 'var(--qs-surface, rgba(15, 23, 42, 0.35))',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              border: '1px solid var(--qs-border)',
                              flexShrink: 0,
                            }}
                          >
                            {product.imageUrls[0] ? (
                              <img
                                src={resolveProductImageUrl(product.imageUrls[0])}
                                alt={product.name}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              <span style={{ fontSize: '1.45rem', opacity: 0.6 }}>📦</span>
                            )}
                          </div>
                          <div style={{ minWidth: 0, display: 'grid', gap: '0.25rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <h4 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: 'var(--qs-text)' }}>
                                {product.name}
                              </h4>
                              {product.status === 'draft' && (
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(148,163,184,0.18)', color: 'var(--qs-text-muted)', border: '1px solid var(--qs-border)' }}>
                                  DRAFT
                                </span>
                              )}
                              {product.status === 'inactive' && (
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(239,68,68,0.16)', color: '#f87171', border: '1px solid rgba(248,113,113,0.4)' }}>
                                  INACTIVE
                                </span>
                              )}
                              {stock === 0 && (
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(239,68,68,0.18)', color: '#f87171' }}>
                                  OUT OF STOCK
                                </span>
                              )}
                            </div>

                            <div style={{ fontSize: '0.8rem', color: 'var(--qs-text-muted)' }}>
                              {product.brand ? `${product.brand} · ` : ''}{product.categoryName} · {product.subcategoryName}
                            </div>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center', marginTop: '0.15rem' }}>
                              <span style={{ fontFamily: 'monospace', fontSize: '0.73rem', fontWeight: 800, background: 'rgba(139, 92, 246, 0.16)', color: '#c4b5fd', border: '1px solid rgba(167, 139, 250, 0.35)', borderRadius: '7px', padding: '0.16rem 0.52rem' }}>
                                SKU: {product.masterSku || `QKY-${product._id.slice(-6).toUpperCase()}`}
                              </span>
                              {product.productGroupId && (
                                <span style={{ fontFamily: 'monospace', fontSize: '0.71rem', fontWeight: 700, background: 'rgba(56, 189, 248, 0.14)', color: '#7dd3fc', border: '1px solid rgba(56, 189, 248, 0.3)', borderRadius: '7px', padding: '0.16rem 0.5rem' }}>
                                  Group: {product.productGroupId}
                                </span>
                              )}
                              {product.hsnCode && (
                                <span style={{ fontSize: '0.71rem', fontWeight: 700, background: 'rgba(22, 163, 74, 0.14)', color: '#86efac', border: '1px solid rgba(74, 222, 128, 0.3)', borderRadius: '7px', padding: '0.16rem 0.5rem' }}>
                                  HSN: {product.hsnCode} · GST {product.productGstRate ?? 0}%
                                </span>
                              )}
                              {distinctColors.map((col) => (
                                <span
                                  key={col}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 5,
                                    fontSize: '0.71rem',
                                    fontWeight: 700,
                                    padding: '0.14rem 0.5rem',
                                    borderRadius: 999,
                                    border: '1px solid var(--qs-border)',
                                    color: 'var(--qs-text)',
                                  }}
                                >
                                  <span style={{ width: 9, height: 9, borderRadius: 999, background: resolveColorSwatch(col), border: '1px solid rgba(148,163,184,0.6)' }} />
                                  {col}
                                </span>
                              ))}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginTop: '0.2rem' }}>
                              <strong style={{ fontSize: '1.12rem', fontWeight: 900, color: '#6FDCE2' }}>
                                {formatMoney(product.pricePaise)}
                              </strong>
                              {product.printedUnitMrpPaise && product.printedUnitMrpPaise > product.pricePaise && (
                                <span style={{ fontSize: '0.82rem', color: 'var(--qs-text-muted)', textDecoration: 'line-through' }}>
                                  {formatMoney(product.printedUnitMrpPaise)}
                                </span>
                              )}
                              <span style={{ fontSize: '0.78rem', fontWeight: 700, color: stock > 0 ? '#4ade80' : '#f87171' }}>
                                {product.variants.length > 0
                                  ? `${product.variants.length} variant${product.variants.length !== 1 ? 's' : ''} · ${stock} available`
                                  : `${stock} units available`}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          {product.status !== 'draft' && (
                            <span
                              style={{
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                padding: '0.28rem 0.72rem',
                                borderRadius: '999px',
                                border: product.approvalStatus === 'approved'
                                  ? '1px solid rgba(74, 222, 128, 0.45)'
                                  : product.approvalStatus === 'pending'
                                    ? '1px solid rgba(251, 191, 36, 0.45)'
                                    : '1px solid rgba(248, 113, 113, 0.45)',
                                background: product.approvalStatus === 'approved'
                                  ? 'rgba(22, 163, 74, 0.16)'
                                  : product.approvalStatus === 'pending'
                                    ? 'rgba(245, 158, 11, 0.16)'
                                    : 'rgba(239, 68, 68, 0.16)',
                                color: product.approvalStatus === 'approved'
                                  ? '#4ade80'
                                  : product.approvalStatus === 'pending'
                                    ? '#fbbf24'
                                    : '#f87171',
                              }}
                            >
                              {product.approvalStatus === 'approved'
                                ? '✓ Approved & Live'
                                : product.approvalStatus === 'pending'
                                  ? '◷ Pending Review'
                                  : product.approvalStatus === 'correction_required'
                                    ? '⚠ Changes Requested'
                                    : '✕ Rejected'}
                            </span>
                          )}

                          {(product.cityAdminFlags?.length ?? 0) > 0 && (
                            <span
                              style={{
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                padding: '0.28rem 0.72rem',
                                borderRadius: '999px',
                                border: '1px solid rgba(248, 113, 113, 0.5)',
                                background: 'rgba(239, 68, 68, 0.18)',
                                color: '#fca5a5',
                              }}
                            >
                              ⚠ {product.cityAdminFlags!.length} City Admin Issue{product.cityAdminFlags!.length !== 1 ? 's' : ''}
                            </span>
                          )}

                          {product.status === 'draft' && (
                            <button
                              type="button"
                              className="seller-primary-action"
                              disabled={bulkActionBusy}
                              onClick={async () => {
                                setBulkActionBusy(true);
                                setProductActionError('');
                                setProductActionNotice('');
                                try {
                                  const res = await api.bulkSellerProductAction({ productIds: [product._id], action: 'publish_drafts' });
                                  if (res.affectedCount > 0) {
                                    setProductActionNotice(`✓ "${product.name}" submitted to City Admin for approval!`);
                                    await Promise.all([products.reload(false), dashboard.reload(false)]);
                                  } else {
                                    const reason = res.skipped[0]?.reason || 'Please add at least 3 product photos and a description.';
                                    setProductActionError(`Cannot submit "${product.name}": ${reason}`);
                                  }
                                } catch (err) {
                                  setProductActionError(displayError(err));
                                } finally {
                                  setBulkActionBusy(false);
                                }
                              }}
                              style={{ fontSize: '0.78rem', padding: '0.38rem 0.85rem', fontWeight: 800 }}
                            >
                              🚀 Submit for Approval
                            </button>
                          )}

                          <button
                            type="button"
                            className="seller-secondary-action"
                            onClick={() => openEditProduct(product._id)}
                            style={{ fontSize: '0.78rem', padding: '0.38rem 0.75rem' }}
                          >
                            ✎ Edit
                          </button>
                          {product.variants.length > 0 && (
                            <button
                              type="button"
                              className="seller-secondary-action"
                              onClick={() => setExpandedVariantsProductId(isVariantsOpen ? '' : product._id)}
                              style={{
                                fontSize: '0.78rem',
                                padding: '0.38rem 0.75rem',
                                ...(isVariantsOpen ? { borderColor: '#a78bfa', background: 'rgba(139,92,246,0.2)' } : {}),
                              }}
                            >
                              {isVariantsOpen ? 'Hide Variants ▲' : `Manage Variants (${product.variants.length}) ▼`}
                            </button>
                          )}
                          <button
                            type="button"
                            className="seller-secondary-action"
                            onClick={() => setHistoryProductId(isHistoryOpen ? '' : product._id)}
                            style={{ fontSize: '0.78rem', padding: '0.38rem 0.75rem' }}
                          >
                            {isHistoryOpen ? 'Hide History ▲' : 'History ▼'}
                          </button>
                          {!product.isArchived && (
                            <button
                              type="button"
                              className="seller-secondary-action"
                              onClick={() => void handleArchiveProduct(product)}
                              style={{ fontSize: '0.78rem', padding: '0.38rem 0.75rem', color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.35)' }}
                            >
                              Archive
                            </button>
                          )}
                          <button
                            type="button"
                            className="seller-secondary-action"
                            disabled={deletingProductId === product._id}
                            onClick={() => void handleDeleteProduct(product)}
                            style={{
                              fontSize: '0.78rem',
                              padding: '0.38rem 0.75rem',
                              color: '#fca5a5',
                              borderColor: 'rgba(248, 113, 113, 0.5)',
                              background: 'rgba(239, 68, 68, 0.14)',
                              fontWeight: 700,
                            }}
                          >
                            {deletingProductId === product._id ? 'Deleting…' : '🗑 Delete'}
                          </button>
                        </div>
                      </div>

                      {/* Draft Checklist Callout — Explains EXACTLY Why a Draft Is Not Sent to City Admin Yet */}
                      {product.status === 'draft' && (() => {
                        const uniquePhotos = new Set([
                          ...(product.imageUrls ?? []).filter(Boolean),
                          ...(product.variants ?? []).flatMap((v) => (v.imageUrls ?? []).filter(Boolean)),
                        ]).size;
                        const missingItems: string[] = [];
                        if (uniquePhotos < 3) {
                          missingItems.push(
                            uniquePhotos === 0
                              ? 'Photos: 0 of 3 required unique product photos added — upload 3 different photos (front, back, detail).'
                              : `Photos: Only ${uniquePhotos} of 3 required unique product photo(s) added — add ${3 - uniquePhotos} more different photo(s).`,
                          );
                        }
                        if (!product.description?.trim()) {
                          missingItems.push('Description: Product description is empty — add a short description or click Auto-Generate.');
                        }
                        if (product.isFoodProduct && !/^\d{14}$/.test(String(product.fssaiNumber || '').replace(/\D/g, ''))) {
                          missingItems.push('FSSAI: 14-digit FSSAI license number is required for food products.');
                        }
                        const isReadyToSubmit = missingItems.length === 0;
                        return (
                          <div
                            role="status"
                            style={{
                              padding: '0.75rem 0.95rem',
                              borderRadius: '11px',
                              background: isReadyToSubmit ? 'rgba(22, 163, 74, 0.1)' : 'rgba(245, 158, 11, 0.1)',
                              border: isReadyToSubmit ? '1px solid rgba(74, 222, 128, 0.4)' : '1px solid rgba(251, 191, 36, 0.4)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '0.75rem',
                            }}
                          >
                            <div style={{ display: 'grid', gap: '0.28rem', minWidth: 0, flex: '1 1 280px' }}>
                              <strong style={{ fontSize: '0.8rem', color: isReadyToSubmit ? '#4ade80' : '#fbbf24' }}>
                                {isReadyToSubmit
                                  ? '✓ Draft Complete — Ready to Submit for City Admin Approval'
                                  : '⚠️ Saved as Draft (Not Sent to City Admin Yet) — Why:'}
                              </strong>
                              {isReadyToSubmit ? (
                                <span style={{ fontSize: '0.8rem', color: 'var(--qs-text-muted)' }}>
                                  All required details ({uniquePhotos} unique photos &amp; description) are complete. Click <strong>Submit for Approval</strong> above to send to City Admin.
                                </span>
                              ) : (
                                <div style={{ display: 'grid', gap: '0.2rem' }}>
                                  {missingItems.map((item, mIdx) => (
                                    <span key={mIdx} style={{ fontSize: '0.8rem', color: 'var(--qs-text)', lineHeight: 1.4 }}>
                                      • {item}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            {!isReadyToSubmit && (
                              <button
                                type="button"
                                className="seller-primary-action"
                                onClick={() => openEditProduct(product._id)}
                                style={{ fontSize: '0.76rem', padding: '0.38rem 0.85rem', fontWeight: 800, whiteSpace: 'nowrap' }}
                              >
                                ✎ Fix &amp; Add Photos
                              </button>
                            )}
                          </div>
                        );
                      })()}

                      {/* City Admin Issues / Requested Changes / Rejection Feedback Callout (Product Cannot Go Live Until Fixed) */}
                      {(product.approvalStatus === 'correction_required' ||
                        product.approvalStatus === 'rejected' ||
                        Boolean(product.correctionReason?.trim()) ||
                        (product.cityAdminFlags?.length ?? 0) > 0 ||
                        Boolean(product.classificationNote?.trim())) && (
                        <div
                          role="alert"
                          style={{
                            padding: '0.85rem 1rem',
                            borderRadius: '11px',
                            background: 'rgba(239, 68, 68, 0.12)',
                            border: '1px solid rgba(248, 113, 113, 0.45)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                          }}
                        >
                          <div style={{ display: 'grid', gap: '0.35rem', minWidth: 0, flex: '1 1 280px' }}>
                            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#fca5a5' }}>
                              {product.approvalStatus === 'rejected'
                                ? '✕ Rejected by City Admin — Product Is NOT Live'
                                : product.approvalStatus === 'correction_required'
                                  ? '⚠️ Changes Requested by City Admin — Product Is NOT Live'
                                  : '⚠️ Issue Reported by City Admin — Action Required'}
                            </div>
                            {(product.approvalStatus === 'correction_required' ||
                              product.approvalStatus === 'rejected' ||
                              Boolean(product.correctionReason?.trim())) && (
                              <div style={{ fontSize: '0.84rem', color: 'var(--qs-text)', lineHeight: 1.45 }}>
                                <strong>City Admin Issue / Feedback:</strong>{' '}
                                {product.correctionReason?.trim()
                                  ? product.correctionReason
                                  : 'City Admin requested updates to this listing (check product details, photos, pricing, or compliance).'}
                              </div>
                            )}
                            {(product.cityAdminFlags?.length ?? 0) > 0 && (
                              <div style={{ display: 'grid', gap: '0.25rem' }}>
                                <strong style={{ fontSize: '0.8rem', color: '#fca5a5' }}>
                                  Flagged Issue{(product.cityAdminFlags?.length ?? 0) > 1 ? 's' : ''} by City Admin:
                                </strong>
                                {product.cityAdminFlags!.map((flag) => (
                                  <div
                                    key={flag._id}
                                    style={{
                                      fontSize: '0.82rem',
                                      color: 'var(--qs-text)',
                                      padding: '0.35rem 0.6rem',
                                      borderRadius: '7px',
                                      background: 'rgba(15, 23, 42, 0.35)',
                                      border: '1px solid rgba(248, 113, 113, 0.3)',
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      gap: '0.5rem',
                                      flexWrap: 'wrap',
                                    }}
                                  >
                                    <span>• {flag.reason}</span>
                                    <small style={{ color: 'var(--qs-text-muted)', whiteSpace: 'nowrap' }}>
                                      {new Date(flag.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                    </small>
                                  </div>
                                ))}
                              </div>
                            )}
                            {product.classificationNote?.trim() && (
                              <div style={{ fontSize: '0.82rem', color: 'var(--qs-text)' }}>
                                <strong>Category Review Note:</strong> {product.classificationNote}
                              </div>
                            )}
                            <div style={{ fontSize: '0.75rem', color: '#fbbf24', fontWeight: 600 }}>
                              {product.approvalStatus === 'correction_required' || product.approvalStatus === 'rejected'
                                ? 'This product will remain hidden from customers and will NOT go live until you apply the requested changes and submit for City Admin re-approval.'
                                : 'Please edit this product to resolve the issue reported by City Admin.'}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="seller-primary-action"
                            onClick={() => openEditProduct(product._id)}
                            style={{ fontSize: '0.8rem', padding: '0.46rem 0.95rem', fontWeight: 800, whiteSpace: 'nowrap' }}
                          >
                            ✎ Fix Changes &amp; Resubmit
                          </button>
                        </div>
                      )}

                      {/* Expandable Variant-Wise Inventory, Price & Availability Manager */}
                      {product.variants.length > 0 && isVariantsOpen && (
                        <div style={{ overflowX: 'auto', border: '1px solid var(--qs-border)', borderRadius: 12, background: 'var(--qs-surface, rgba(15, 23, 42, 0.35))', padding: '0.85rem' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', color: 'var(--qs-text)' }}>
                            <thead>
                              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--qs-border)', color: 'var(--qs-text-muted)', fontSize: '0.72rem', textTransform: 'uppercase' }}>
                                <th style={{ padding: '0.45rem' }}>Variant Combination</th>
                                <th style={{ padding: '0.45rem' }}>SKU</th>
                                <th style={{ padding: '0.45rem' }}>Price (₹)</th>
                                <th style={{ padding: '0.45rem' }}>Stock &amp; Quick Adjust</th>
                                <th style={{ padding: '0.45rem' }}>Availability</th>
                              </tr>
                            </thead>
                            <tbody>
                              {product.variants.map((v, vIdx) => {
                                const vKey = `${product._id}:${v._id}`;
                                const label = Object.entries(v.attributes || {})
                                  .filter(([k]) => !['sellingprice', 'mrp'].includes(k.toLowerCase()))
                                  .map(([k, val]) => `${k}: ${val}`)
                                  .join(' / ') || `Variant ${vIdx + 1}`;
                                const currentRupees = String(((v.pricePaise ?? product.pricePaise) || 0) / 100);
                                const draftPrice = quickPriceDrafts[vKey] ?? currentRupees;
                                const isEnabled = v.isAvailable !== false;

                                return (
                                  <tr key={v._id || vIdx} style={{ borderBottom: '1px solid var(--qs-border)', opacity: isEnabled ? 1 : 0.6 }}>
                                    <td style={{ padding: '0.55rem 0.45rem', fontWeight: 700 }}>{label}</td>
                                    <td style={{ padding: '0.55rem 0.45rem', fontFamily: 'monospace', fontSize: '0.75rem', color: '#c4b5fd' }}>{v.sku || '—'}</td>
                                    <td style={{ padding: '0.55rem 0.45rem' }}>
                                      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                                        <input
                                          type="number"
                                          min="1"
                                          step="0.01"
                                          value={draftPrice}
                                          onChange={(e) => setQuickPriceDrafts((prev) => ({ ...prev, [vKey]: e.target.value }))}
                                          style={{ width: 82, padding: '0.28rem 0.45rem', borderRadius: 7, border: '1px solid var(--qs-border)', background: 'transparent', color: 'var(--qs-text)', fontWeight: 700 }}
                                        />
                                        <button
                                          type="button"
                                          className="seller-secondary-action"
                                          disabled={savingVariantKey === vKey}
                                          onClick={() => void handleQuickSaveVariantPrice(product, v)}
                                          style={{ fontSize: '0.72rem', padding: '0.28rem 0.55rem' }}
                                        >
                                          Save
                                        </button>
                                      </div>
                                    </td>
                                    <td style={{ padding: '0.55rem 0.45rem' }}>
                                      <SellerStockStepper
                                        productId={product._id}
                                        variantId={v._id}
                                        productName={`${product.name} (${label})`}
                                        currentStock={v.stock}
                                        lowStockThreshold={product.lowStockThreshold}
                                        onStockUpdated={() => {
                                          void products.reload(false);
                                          void dashboard.reload(false);
                                        }}
                                      />
                                      {(v.reservedStock ?? 0) > 0 && (
                                        <small style={{ color: 'var(--qs-text-muted)' }}>Reserved in orders: {v.reservedStock}</small>
                                      )}
                                    </td>
                                    <td style={{ padding: '0.55rem 0.45rem' }}>
                                      <button
                                        type="button"
                                        disabled={savingVariantKey === vKey}
                                        onClick={() => void handleToggleVariantAvailability(product, v)}
                                        style={{
                                          padding: '0.28rem 0.68rem',
                                          borderRadius: 999,
                                          fontSize: '0.73rem',
                                          fontWeight: 700,
                                          cursor: 'pointer',
                                          border: isEnabled ? '1px solid rgba(74, 222, 128, 0.5)' : '1px solid var(--qs-border)',
                                          background: isEnabled ? 'rgba(22, 163, 74, 0.18)' : 'rgba(148, 163, 184, 0.14)',
                                          color: isEnabled ? '#4ade80' : 'var(--qs-text-muted)',
                                        }}
                                      >
                                        {isEnabled ? 'Enabled' : 'Disabled'}
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Single-item quick stock stepper (only when no variants) */}
                      {product.variants.length === 0 && (
                        <SellerStockStepper
                          productId={product._id}
                          productName={product.name}
                          currentStock={stock}
                          lowStockThreshold={product.lowStockThreshold}
                          onStockUpdated={() => {
                            void products.reload(false);
                            void dashboard.reload(false);
                          }}
                        />
                      )}

                      {/* History Log Panel */}
                      {isHistoryOpen && <SellerInventoryHistoryPanel productId={product._id} />}
                    </div>
                  );
                })}

                {products.data && products.data.pagination.totalPages > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.75rem', borderTop: '1px solid var(--qs-border)' }}>
                    <button type="button" className="seller-secondary-action" disabled={productPage <= 1} onClick={() => setProductPage((p) => p - 1)}>
                      ← Previous
                    </button>
                    <span style={{ fontSize: '0.84rem', color: 'var(--qs-text-muted)' }}>
                      Page {productPage} of {products.data.pagination.totalPages} ({products.data.pagination.total} products)
                    </span>
                    <button type="button" className="seller-secondary-action" disabled={productPage >= products.data.pagination.totalPages} onClick={() => setProductPage((p) => p + 1)}>
                      Next →
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '3rem 1rem', background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.06))', border: '1px dashed var(--qs-border)', borderRadius: '14px' }}>
                <span style={{ fontSize: '2.2rem', display: 'block', opacity: 0.7 }}>📦</span>
                <strong style={{ fontSize: '1.1rem', color: 'var(--qs-text)' }}>No products found</strong>
                <p style={{ fontSize: '0.86rem', color: 'var(--qs-text-muted)' }}>
                  {productSearch || productCategoryId || productStatusFilter !== 'all' || productApprovalStatus || productStockStatus !== 'all'
                    ? 'Try clearing your search or filters.'
                    : 'Add your first single product or upload a spreadsheet in bulk to start selling on Quicky.'}
                </p>
                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', marginTop: '1rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="seller-primary-action"
                    onClick={openNewSingleProduct}
                    style={{ fontWeight: 800, padding: '0.62rem 1.3rem' }}
                  >
                    ＋ Add Single Product
                  </button>
                  <button
                    type="button"
                    className="seller-secondary-action"
                    onClick={() => setView('bulk_upload')}
                    style={{ fontWeight: 700, padding: '0.62rem 1.1rem' }}
                  >
                    ⬆ Bulk Product Upload
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* WORKSPACE 4: BANK EARNINGS & PASSBOOK */}
        {view === 'passbook' && (
          <SellerBankPassbook
            sellerRecord={sellerRecord}
            grossSalesMonthPaise={metrics?.grossPaidProductSalesThisMonthPaise ?? 0}
          />
        )}

        {/* WORKSPACE 5: STORE PROFILE */}
        {view === 'profile' && (
          <SellerProfileManagementView
            user={user!}
            onProfileUpdated={async () => {
              await Promise.all([
                dashboard.reload(false),
                api.getSellerProfile().then((res) => res.seller && setSellerRecord(res.seller)),
              ]);
            }}
          />
        )}

        {/* WORKSPACE 6: ADD / EDIT SINGLE PRODUCT */}
        {view === 'new_product' && (
          <SellerCatalogueListingPage
            sellerRecord={sellerRecord}
            editingProductId={editingProductId}
            onCancel={() => {
              setEditingProductId(null);
              setView('products');
            }}
            onOpenBulkUpload={() => {
              setEditingProductId(null);
              setView('bulk_upload');
            }}
            onSubmitted={(msg) => {
              setEditingProductId(null);
              if (msg) setProductActionNotice(`✓ ${msg}`);
              setView('products');
              void products.reload(false);
              void dashboard.reload(false);
            }}
            onDraftSaved={setSavedDraft}
          />
        )}

        {/* WORKSPACE 7: BULK PRODUCT UPLOAD & INVENTORY UPDATE */}
        {view === 'bulk_upload' && (
          <SellerBulkUploadWorkspace
            onBack={() => setView('products')}
            onImportCompleted={(msg) => {
              if (msg) setProductActionNotice(`✓ ${msg}`);
              void products.reload(false);
              void dashboard.reload(false);
            }}
          />
        )}
        {/* WORKSPACE 8: OFFICIAL SELLER POLICIES */}
        {view === 'policies' && (
          <div style={{ maxWidth: 920, display: 'grid', gap: '1rem' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.35rem' }}>Quicky — Seller Policies</h2>
              <p style={{ margin: '0.25rem 0 0', fontSize: '0.88rem', opacity: 0.8 }}>
                Confirmed rules governing Seller registration, product listings, order fulfilment, food safety (FSSAI), returns, settlements, and authorized City Admin access.
              </p>
            </div>
            <SellerPoliciesContent />
          </div>
        )}
      </main>
      </div>

      {/* Damoh City Admin Help Desk Modal */}
      <DamohCityAdminHelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
