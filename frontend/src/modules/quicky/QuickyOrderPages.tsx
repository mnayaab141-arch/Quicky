import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  ExternalLink,
  MapPin,
  Package,
  PartyPopper,
  Phone,
  Printer,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Truck,
  User as UserIcon,
} from 'lucide-react';
import { api, resolveProductImageUrl } from '../../api';
import { useAuth } from '../../AuthContext';
import { OrderReceiptsModal } from '../../components/OrderReceiptsModal';
import { CustomerReturnAndCancelPanel } from '../../ReturnDisputeSystem';
import type { Order } from '../../types';
import { QuickyStatePanel, QuickyStatusBadge, type QuickyBadgeVariant } from './QuickyPrimitives';
import { displayQuickyError, formatINR } from './quickyFormat';

/* Spec §5: Full 8-step customer-visible Quicky Delivery Journey (NO separate Payment Completed step) */
const DELIVERY_JOURNEY_STEPS = [
  { key: 'confirmed', label: 'Order Confirmed' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'partner_assigned', label: 'Rider Assigned' },
  { key: 'out_for_pickup', label: 'Out for Pickup' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' },
] as const;

function journeyIndexForOrder(status: string): number {
  const normalized = (status || '').toLowerCase();
  if (
    normalized === 'placed' ||
    normalized === 'order_confirmed' ||
    normalized === 'confirmed' ||
    normalized === 'partially_confirmed' ||
    normalized === 'accepted' ||
    normalized === 'partially_cancelled'
  ) {
    return 0;
  }
  if (normalized === 'preparing' || normalized === 'packing') return 1;
  if (normalized === 'ready_for_pickup' || normalized === 'ready_for_dispatch') return 2;
  if (normalized === 'delivery_partner_assigned' || normalized === 'partner_assigned' || normalized === 'assigned') return 3;
  if (normalized === 'out_for_pickup') return 4;
  if (normalized === 'picked_up' || normalized === 'in_transit') return 5;
  if (normalized === 'out_for_delivery') return 6;
  if (normalized === 'delivered' || normalized === 'completed' || normalized.startsWith('return_') || normalized.includes('refund')) return 7;
  return 0;
}

const CUSTOMER_INACTIVE_ITEM_STATUSES = new Set(['rejected', 'confirmation_timeout', 'cancelled']);
const CUSTOMER_INTERNAL_VARIANT_KEYS = new Set(['sellingprice', 'mrp', 'baseprice']);

const CUSTOMER_ITEM_STATUS_META: Record<string, { labelEn: string; labelHi: string; variant: QuickyBadgeVariant }> = {
  pending_confirmation: { labelEn: 'Awaiting Seller Confirmation', labelHi: 'विक्रेता पुष्टि की प्रतीक्षा', variant: 'pending' },
  confirmed: { labelEn: 'Preparing', labelHi: 'तैयार किया जा रहा है', variant: 'brand' },
  preparing: { labelEn: 'Preparing', labelHi: 'तैयार किया जा रहा है', variant: 'brand' },
  ready_for_pickup: { labelEn: 'Ready for Pickup', labelHi: 'पिकअप के लिए तैयार', variant: 'brand' },
  picked_up: { labelEn: 'Picked Up by Rider', labelHi: 'राइडर ने पिक किया', variant: 'brand' },
  out_for_delivery: { labelEn: 'Out for Delivery', labelHi: 'डिलीवरी के लिए निकला', variant: 'brand' },
  delivered: { labelEn: 'Delivered', labelHi: 'डिलीवर हुआ', variant: 'success' },
  rejected: { labelEn: 'Unavailable / Cancelled', labelHi: 'उपलब्ध नहीं / रद्द', variant: 'error' },
  confirmation_timeout: { labelEn: 'Unavailable / Cancelled', labelHi: 'उपलब्ध नहीं / रद्द', variant: 'error' },
  cancelled: { labelEn: 'Cancelled', labelHi: 'रद्द', variant: 'error' },
};

function buildShopMapsUrl(shop: {
  latitude?: number;
  longitude?: number;
  sellerName?: string;
  address?: string;
  city?: string;
  pincode?: string;
}): string {
  if (
    typeof shop.latitude === 'number' &&
    typeof shop.longitude === 'number' &&
    Number.isFinite(shop.latitude) &&
    Number.isFinite(shop.longitude) &&
    (shop.latitude !== 0 || shop.longitude !== 0)
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${shop.latitude},${shop.longitude}`;
  }
  const query = [shop.sellerName, shop.address, shop.city, shop.pincode].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || 'Quicky Local Shop')}`;
}

function badgeVariantForStatus(status: string): QuickyBadgeVariant {
  const s = (status || '').toLowerCase();
  if (s === 'delivered' || s === 'completed' || s === 'refund_completed') return 'success';
  if (s === 'cancelled' || s === 'rejected' || s === 'delivery_failed') return 'error';
  if (s.startsWith('return_')) return 'brand';
  return 'pending';
}

function formatStatusLabel(status: string): string {
  return (status || 'confirmed')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function QuickyOrdersPage() {
  const { user, ready } = useAuth();
  const navigate = useNavigate();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'delivered' | 'cancelled'>('all');
  const [receiptOrderId, setReceiptOrderId] = useState<string | null>(null);

  const loadOrders = async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const page = await api.myOrders(1, 30);
      setOrders(page.data ?? []);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setLoading(false);
      return;
    }
    void loadOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user?.id]);

  if (!ready || loading) {
    return (
      <div className="q-page-narrow">
        <div className="q-skeleton" style={{ height: 42, width: 220, marginBottom: '1.25rem' }} />
        <div style={{ display: 'grid', gap: '1rem' }}>
          <div className="q-skeleton" style={{ height: 120 }} />
          <div className="q-skeleton" style={{ height: 120 }} />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="q-page-narrow">
        <QuickyStatePanel
          variant="empty"
          title="Sign in to view your orders"
          description="Track live deliveries, download tax invoices, and manage returns."
          actionLabel="Sign In"
          onAction={() => navigate('/sign-in', { state: { from: '/orders' } })}
        />
      </div>
    );
  }

  const filtered = orders.filter((order) => {
    const s = (order.fulfilmentStatus || '').toLowerCase();
    if (filter === 'delivered') return s === 'delivered' || s === 'completed';
    if (filter === 'cancelled') return s === 'cancelled';
    if (filter === 'active') return !['delivered', 'completed', 'cancelled'].includes(s);
    return true;
  });

  return (
    <div className="q-page-narrow">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '1rem', marginBottom: '1.25rem' }}>
        <div>
          <span className="q-eyebrow">Quicky Order History</span>
          <h1 className="q-display-title" style={{ margin: 0, fontSize: 'clamp(1.65rem, 3vw, 2.25rem)' }}>
            My Orders
          </h1>
        </div>

        <button type="button" className="q-btn q-btn-secondary q-btn-sm" onClick={() => void loadOrders()}>
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Status Filter Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
        {(['all', 'active', 'delivered', 'cancelled'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            className={`q-btn q-btn-sm ${filter === tab ? 'q-btn-primary' : 'q-btn-secondary'}`}
            onClick={() => setFilter(tab)}
          >
            {tab === 'all' ? `All (${orders.length})` : formatStatusLabel(tab)}
          </button>
        ))}
      </div>

      {error ? (
        <QuickyStatePanel
          variant="error"
          title="Could not load orders"
          description={error}
          actionLabel="Retry"
          onAction={() => void loadOrders()}
        />
      ) : filtered.length === 0 ? (
        <QuickyStatePanel
          variant="empty"
          title="No orders in this view"
          description={
            user.role === 'seller'
              ? `You are currently signed in as Seller (${user.name || user.phoneE164}). Incoming shop orders are in your Seller Dashboard, and customer orders placed on another mobile number appear under that customer account.`
              : 'Place an order from your nearby local shops and track every step live right here.'
          }
          actionLabel={user.role === 'seller' ? 'Open Seller Dashboard' : 'Explore Nearby Shops'}
          onAction={() => navigate(user.role === 'seller' ? '/seller' : '/shop')}
        />
      ) : (
        <div style={{ display: 'grid', gap: '1rem' }}>
          {filtered.map((order) => (
            <Link
              key={order._id}
              to={`/orders/${order._id}`}
              className="q-card"
              style={{
                padding: '1.15rem 1.25rem',
                textDecoration: 'none',
                color: 'inherit',
                display: 'grid',
                gap: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ fontSize: '0.98rem' }}>{order.orderReference}</strong>
                  <span style={{ marginLeft: '0.65rem', fontSize: '0.8rem', color: 'var(--q-text-muted)' }}>
                    {order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : ''}
                  </span>
                </div>
                <QuickyStatusBadge
                  variant={badgeVariantForStatus(order.fulfilmentStatus)}
                  label={formatStatusLabel(order.fulfilmentStatus)}
                />
              </div>

              <div style={{ fontSize: '0.88rem', color: 'var(--q-text-body)' }}>
                {order.items.slice(0, 3).map((i) => `${i.productName} × ${i.quantity}`).join(' • ')}
                {order.items.length > 3 ? ` +${order.items.length - 3} more` : ''}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid var(--q-border)', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.82rem', color: 'var(--q-text-muted)' }}>
                  Payment: <strong>{order.paymentMethod.toUpperCase()}</strong> ({formatStatusLabel(order.paymentStatus)})
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                  <strong style={{ color: 'var(--q-price-accent)', fontSize: '1.05rem' }}>
                    {formatINR(order.totalPaise)}
                  </strong>
                  <button
                    type="button"
                    className="q-btn q-btn-secondary q-btn-sm"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setReceiptOrderId(order._id);
                    }}
                  >
                    <Printer size={13} />
                    <span>Receipt / PDF</span>
                  </button>
                  <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--q-purple)' }}>
                    Track Order →
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
      {receiptOrderId && (
        <OrderReceiptsModal
          orderId={receiptOrderId}
          scope="customer"
          onClose={() => setReceiptOrderId(null)}
        />
      )}
    </div>
  );
}

export function QuickyOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, ready } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const justPlaced = Boolean((location.state as { justPlaced?: boolean } | null)?.justPlaced);

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [showSlip, setShowSlip] = useState(false);
  const [noticeLang, setNoticeLang] = useState<'en' | 'hi'>('en');
  const [openReturnPickerSignal, setOpenReturnPickerSignal] = useState(0);

  const loadOrder = async (silent = false) => {
    if (!id || !user) return;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError('');
    try {
      const data = await api.myOrder(id);
      setOrder(data);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setLoading(false);
      return;
    }
    void loadOrder(false);
    // Live poll every 12s while viewing active order
    const timer = window.setInterval(() => { void loadOrder(true); }, 12_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user?.id, id]);

  const handleCopyRef = () => {
    if (!order?.orderReference) return;
    void navigator.clipboard?.writeText(order.orderReference);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  if (!ready || loading) {
    return (
      <div className="q-page-narrow">
        <div className="q-skeleton" style={{ height: 46, width: 280, marginBottom: '1.25rem' }} />
        <div className="q-skeleton" style={{ height: 220, marginBottom: '1rem' }} />
        <div className="q-skeleton" style={{ height: 220 }} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="q-page-narrow">
        <QuickyStatePanel
          variant="empty"
          title="Sign in to track this order"
          description="Verify your account to see live delivery progress and invoice details."
          actionLabel="Sign In"
          onAction={() => navigate('/sign-in', { state: { from: `/orders/${id || ''}` } })}
        />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="q-page-narrow">
        <QuickyStatePanel
          variant="error"
          title="Order not found"
          description={error || 'We could not load this order.'}
          actionLabel="Back to My Orders"
          onAction={() => navigate('/orders')}
        />
      </div>
    );
  }

  const isPrepaid = order.isPrepaid ?? (order.paymentMethod !== 'cash' && order.paymentMethod !== 'doorstep_upi');
  const currentStepIdx = journeyIndexForOrder(order.fulfilmentStatus);
  const isCancelled = (order.fulfilmentStatus || '').toLowerCase() === 'cancelled';
  const deliveredHistoryEntry = [...(order.statusHistory ?? [])]
    .reverse()
    .find((entry) => entry.status === 'delivered' || entry.status === 'completed');
  const deliveredTimestamp = deliveredHistoryEntry?.changedAt
    ? new Date(deliveredHistoryEntry.changedAt)
    : null;
  const orderReturnRequests =
    order.returnRequests && order.returnRequests.length > 0
      ? order.returnRequests
      : order.returnRequest?.status
        ? [order.returnRequest]
        : [];
  const isDelivered =
    (order.fulfilmentStatus || '').toLowerCase() === 'delivered' ||
    (order.fulfilmentStatus || '').toLowerCase() === 'completed' ||
    Boolean(deliveredTimestamp) ||
    orderReturnRequests.length > 0;
  const showSmsOtpNotice = Boolean(isPrepaid && !isDelivered && !isCancelled);
  const handleOpenReturnSection = () => {
    setOpenReturnPickerSignal((n) => n + 1);
    window.setTimeout(() => {
      document.getElementById('quicky-return-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };
  const rejectedItems = order.items.filter((it) => CUSTOMER_INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
  const activeItems = order.items.filter((it) => !CUSTOMER_INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
  const hasPartialRejection = rejectedItems.length > 0 && activeItems.length > 0;
  const isCelebratory = !isCancelled && !hasPartialRejection && (justPlaced || ['placed', 'confirmed', 'delivered', 'completed'].includes((order.fulfilmentStatus || '').toLowerCase()));
  const rawRecipient = (order.address?.name || order.customerName || '').trim();
  const recipientDisplay = /^User \d{4}$/i.test(rawRecipient)
    ? (user.name && !/^User \d{4}$/i.test(user.name.trim()) ? user.name.trim() : 'Doorstep Delivery')
    : (rawRecipient || 'Doorstep Delivery');

  // Build seller-wise groups with full shop owner details & location for every participating shop
  const sellerGroups = (() => {
    const groups: Array<{
      sellerKey: string;
      sellerName: string;
      ownerName?: string;
      phoneE164?: string;
      address: string;
      locality?: string;
      city?: string;
      pincode?: string;
      latitude?: number;
      longitude?: number;
      prepStatus?: string;
      items: Order['items'];
    }> = [];
    const subOrders = order.subOrders ?? [];
    const pickupStops = order.pickupStops ?? [];

    if (subOrders.length > 0) {
      for (const sub of subOrders) {
        const sId = sub.sellerId ? String(sub.sellerId) : sub.sellerName;
        const matchedStop = pickupStops.find((st) => st.sellerId && String(st.sellerId) === sId);
        const matchedPrimary = order.sellerPickup && (!order.sellerPickup.sellerId || String(order.sellerPickup.sellerId) === sId)
          ? order.sellerPickup
          : undefined;
        const groupItems = order.items.filter((it) =>
          subOrders.length === 1 ? true : (it.sellerId ? String(it.sellerId) === sId : false),
        );
        groups.push({
          sellerKey: sId,
          sellerName: (sub.sellerName || matchedStop?.sellerName || matchedPrimary?.sellerName || 'Quicky Local Shop').replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop'),
          ownerName: sub.ownerName || matchedStop?.ownerName || matchedPrimary?.ownerName,
          phoneE164: sub.phoneE164 || matchedStop?.phoneE164 || matchedPrimary?.phoneE164,
          address: sub.shopAddress || matchedStop?.address || matchedPrimary?.address || 'Local Neighborhood Store',
          locality: sub.locality || matchedStop?.locality || matchedPrimary?.locality,
          city: sub.city || matchedStop?.city || matchedPrimary?.city,
          pincode: sub.pincode || matchedStop?.pincode || matchedPrimary?.pincode,
          latitude: sub.latitude ?? matchedStop?.latitude ?? matchedPrimary?.latitude,
          longitude: sub.longitude ?? matchedStop?.longitude ?? matchedPrimary?.longitude,
          prepStatus: sub.prepStatus,
          items: groupItems,
        });
      }
      // Catch any items not matched to a subOrder
      const assigned = new Set(groups.flatMap((g) => g.items));
      const unassigned = order.items.filter((it) => !assigned.has(it));
      if (unassigned.length > 0 && groups[0]) {
        groups[0].items = [...groups[0].items, ...unassigned];
      }
    } else {
      groups.push({
        sellerKey: order.sellerPickup?.sellerId || 'primary-shop',
        sellerName: (order.sellerPickup?.sellerName || 'Quicky Local Shop').replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop'),
        ownerName: order.sellerPickup?.ownerName,
        phoneE164: order.sellerPickup?.phoneE164,
        address: order.sellerPickup?.address || 'Local Neighborhood Store',
        locality: order.sellerPickup?.locality,
        city: order.sellerPickup?.city,
        pincode: order.sellerPickup?.pincode,
        latitude: order.sellerPickup?.latitude,
        longitude: order.sellerPickup?.longitude,
        items: order.items,
      });
    }
    return groups;
  })();

  return (
    <div className="q-page-narrow">
      {showSlip && (
        <OrderReceiptsModal
          orderId={order._id}
          scope="customer"
          onClose={() => setShowSlip(false)}
        />
      )}

      {/* Top Action Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '1rem' }}>
        <Link to="/orders" className="q-btn q-btn-ghost q-btn-sm">
          <ArrowLeft size={15} />
          <span>Back to My Orders</span>
        </Link>

        <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
          {isDelivered && !isCancelled && (
            <button type="button" className="q-btn q-btn-primary q-btn-sm" onClick={handleOpenReturnSection}>
              <Package size={14} />
              <span>{noticeLang === 'hi' ? 'उत्पाद वापस करें' : 'Return Product'}</span>
            </button>
          )}
          <button type="button" className="q-btn q-btn-secondary q-btn-sm" onClick={() => setShowSlip(true)}>
            <Printer size={14} />
            <span>Receipts &amp; Bills (PDF)</span>
          </button>
          <button type="button" className="q-btn q-btn-secondary q-btn-sm" onClick={handleCopyRef}>
            <ClipboardCopy size={14} />
            <span>{copied ? 'Copied!' : 'Copy Order ID'}</span>
          </button>
          <button type="button" className="q-btn q-btn-secondary q-btn-sm" disabled={refreshing} onClick={() => void loadOrder(true)}>
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span>Refresh Live</span>
          </button>
          <Link to="/shop" className="q-btn q-btn-primary q-btn-sm">
            <ShoppingBag size={14} />
            <span>Continue Shopping</span>
          </Link>
        </div>
      </div>

      {/* Celebratory Hero Order Banner */}
      <section className={isCelebratory ? 'q-order-celebration-hero' : 'q-card'} style={isCelebratory ? undefined : { padding: '1.4rem 1.5rem', marginBottom: '1.25rem' }}>
        {isCelebratory && (
          <>
            <span className="q-confetti-dot" style={{ width: 10, height: 10, top: 18, right: '14%', background: '#6FDCE2' }} />
            <span className="q-confetti-dot" style={{ width: 8, height: 8, top: 44, right: '24%', background: '#B1E88D', animationDelay: '0.4s' }} />
            <span className="q-confetti-dot" style={{ width: 12, height: 12, bottom: 20, right: '9%', background: '#A792E8', animationDelay: '0.8s' }} />
            <span className="q-confetti-dot" style={{ width: 7, height: 7, bottom: 26, left: '34%', background: '#8EE3B6', animationDelay: '1.1s' }} />
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1.15rem', flexWrap: 'wrap', position: 'relative', zIndex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', flex: 1, minWidth: 0 }}>
            {isCelebratory && (
              <div className="q-order-celebration-badge" aria-hidden="true">
                {isDelivered ? <Sparkles size={26} /> : <PartyPopper size={26} />}
              </div>
            )}
            <div>
              <span className="q-eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                {isCelebratory && <Sparkles size={12} />}
                <span>
                  {isDelivered
                    ? 'Delivered with Care'
                    : isCancelled
                      ? 'Order Update'
                      : order.fulfilmentStatus === 'preparing'
                        ? 'Preparing'
                        : order.fulfilmentStatus === 'ready_for_pickup'
                          ? 'Ready for Pickup'
                          : 'Hooray! Order Confirmed'}
                </span>
              </span>
              <h1 className="q-display-title" style={{ margin: '0 0 0.35rem', fontSize: 'clamp(1.65rem, 3.2vw, 2.3rem)' }}>
                {isCancelled
                  ? 'Order Cancelled'
                  : isDelivered
                    ? 'Yay! Your Order Has Arrived!'
                    : order.fulfilmentStatus === 'preparing'
                      ? 'Order Confirmed — Preparing Your Order'
                      : order.fulfilmentStatus === 'ready_for_pickup'
                        ? 'Your Order Is Ready for Pickup'
                        : 'Woohoo! Order Placed & Confirmed!'}
              </h1>
              <p style={{ margin: '0 0 0.65rem', fontSize: '0.92rem', color: 'var(--q-text-body)', maxWidth: 560 }}>
                {isCancelled
                  ? 'This order was cancelled. Any eligible prepaid refund is processed back to your selected refund method.'
                  : isDelivered
                    ? 'Thank you for shopping local with Quicky! We hope you love your neighborhood finds.'
                    : order.fulfilmentStatus === 'preparing'
                      ? 'The seller has confirmed your order and is preparing your items for pickup.'
                      : order.fulfilmentStatus === 'ready_for_pickup'
                        ? 'Your order is packed and ready for pickup by our delivery partner.'
                        : 'Your neighborhood shop has received your order and will confirm it shortly.'}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <span className="q-celebration-pill">
                  <span>Order ID:</span>
                  <strong>{order.orderReference}</strong>
                </span>
                <span className="q-celebration-pill">
                  <span>Total:</span>
                  <strong style={{ color: 'var(--q-price-accent)' }}>{formatINR(order.totalPaise)}</strong>
                </span>
                {order.createdAt && (
                  <span style={{ fontSize: '0.78rem', color: 'var(--q-text-muted)' }}>
                    Ordered {new Date(order.createdAt).toLocaleString('en-IN')}
                  </span>
                )}
                {deliveredTimestamp && (
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--q-success)' }}>
                    • Delivered {deliveredTimestamp.toLocaleString('en-IN')}
                  </span>
                )}
              </div>
            </div>
          </div>

          <QuickyStatusBadge
            variant={badgeVariantForStatus(order.fulfilmentStatus)}
            label={formatStatusLabel(order.fulfilmentStatus)}
          />
        </div>

        {/* Prepaid ONLY: Delivery OTP sent via SMS / Message (never shown as a separate PIN on the website) */}
        {showSmsOtpNotice && (
          <div
            style={{
              marginTop: '1.25rem',
              padding: '1rem 1.2rem',
              borderRadius: 16,
              background: 'var(--q-purple-soft)',
              border: '1.5px solid rgba(94, 63, 163, 0.3)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--q-purple)' }}>
                <ShieldCheck size={15} />
                <span>Delivery OTP via SMS</span>
              </div>
              <p style={{ margin: '0.3rem 0 0', fontSize: '0.84rem', color: 'var(--q-text-body)', maxWidth: 620 }}>
                Your delivery OTP is sent to your registered mobile number via SMS or message. Share it with your delivery partner at doorstep.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Consolidated Multi-Seller Readiness Banner */}
      {!isCancelled && order.subOrders && order.subOrders.length > 1 && (() => {
        const activeSubOrders = order.subOrders.filter((s) => s.prepStatus !== 'cancelled');
        const totalActiveSellers = activeSubOrders.length;
        const readySellers = activeSubOrders.filter((s) => s.prepStatus === 'ready_for_pickup' || s.prepStatus === 'picked_up').length;
        if (totalActiveSellers > 0 && readySellers < totalActiveSellers) {
          return (
            <section
              className="q-card"
              style={{
                padding: '1rem 1.25rem',
                marginBottom: '1.1rem',
                borderColor: 'rgba(245, 158, 11, 0.4)',
                background: 'rgba(245, 158, 11, 0.08)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--q-text-heading)' }}>
                  Waiting for Active Sellers ({readySellers}/{totalActiveSellers} Active Shop{totalActiveSellers === 1 ? '' : 's'} Ready)
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--q-text-body)', marginTop: 2 }}>
                  One Quicky Delivery Partner will be assigned once all seller confirmations are resolved and all remaining active shops are ready for pickup.
                </div>
              </div>
              <QuickyStatusBadge variant="pending" label={`${readySellers}/${totalActiveSellers} Ready`} />
            </section>
          );
        }
        return null;
      })()}

      {/* Customer Alert Banner When Any Product Is Unavailable / Rejected */}
      {rejectedItems.length > 0 && (
        <section
          className="q-card"
          style={{
            padding: '1rem 1.25rem',
            marginBottom: '1.1rem',
            borderColor: 'rgba(239, 68, 68, 0.45)',
            background: 'rgba(239, 68, 68, 0.06)',
            display: 'grid',
            gap: '0.45rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '0.95rem', color: '#dc2626' }}>
              {isCancelled
                ? noticeLang === 'hi'
                  ? 'ऑर्डर रद्द — कोई उत्पाद उपलब्ध नहीं है'
                  : 'Order Cancelled — All Products Were Unavailable'
                : noticeLang === 'hi'
                  ? `${rejectedItems.length} उत्पाद उपलब्ध नहीं — शेष ${activeItems.length} उत्पाद जारी हैं`
                  : `${rejectedItems.length} Product${rejectedItems.length === 1 ? '' : 's'} Unavailable — ${activeItems.length} Confirmed Item${activeItems.length === 1 ? '' : 's'} Continuing`}
            </strong>
            <div style={{ display: 'inline-flex', gap: '0.3rem' }}>
              <button
                type="button"
                className={`q-btn q-btn-sm ${noticeLang === 'en' ? 'q-btn-primary' : 'q-btn-secondary'}`}
                onClick={() => setNoticeLang('en')}
              >
                English
              </button>
              <button
                type="button"
                className={`q-btn q-btn-sm ${noticeLang === 'hi' ? 'q-btn-primary' : 'q-btn-secondary'}`}
                onClick={() => setNoticeLang('hi')}
              >
                हिंदी
              </button>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--q-text-body)' }}>
            {isCancelled
              ? noticeLang === 'hi'
                ? 'आपके ऑर्डर के सभी उत्पाद वर्तमान में उपलब्ध नहीं हैं। यदि आपने ऑनलाइन भुगतान किया है, तो पूरी राशि (डिलीवरी शुल्क सहित) स्वतः रिफंड कर दी जाएगी।'
                : 'None of the products in this order could be fulfilled. No delivery partner will be assigned. If you paid online, your full paid amount (including delivery fee) is queued for refund; COD / Doorstep UPI payable is ₹0.'
              : noticeLang === 'hi'
                ? `आपका ऑर्डर ID (${order.orderReference}) वही रहेगा। उपलब्ध उत्पाद सामान्य रूप से डिलीवर किए जाएंगे और कुल राशि अपडेट कर दी गई है।`
                : `Your Parent Order ID (${order.orderReference}) remains unchanged. Confirmed products are continuing through normal delivery, and your order total has been recalculated below.`}
          </p>
        </section>
      )}

      {/* 8-Stage Quicky Delivery Journey Stepper (Spec §5) */}
      {!isCancelled && (
        <section className="q-card" style={{ padding: '1.25rem 1.4rem', marginBottom: '1.25rem' }}>
          <h2 style={{ margin: '0 0 1rem', fontSize: '1rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <Truck size={17} style={{ color: 'var(--q-purple)' }} />
            <span>Delivery Journey</span>
          </h2>
          <div className="q-journey-track">
            {DELIVERY_JOURNEY_STEPS.map((step, idx) => {
              const stateClass = idx < currentStepIdx ? 'done' : idx === currentStepIdx ? 'current' : '';
              return (
                <div key={step.key} className={`q-journey-step ${stateClass}`}>
                  <CheckCircle2 size={16} />
                  <span>{step.label}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Seller Shop Owner Details & Exact Shop Locations (For Inquiries or Manual Visit / Return) */}
      <section className="q-card" style={{ padding: '1.25rem 1.4rem', marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.9rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
              <Store size={16} style={{ color: 'var(--q-purple)' }} />
              <span>Shop Owner Details &amp; Store Location{sellerGroups.length > 1 ? `s (${sellerGroups.length} Shops)` : ''}</span>
            </h2>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--q-text-muted)' }}>
              Need to contact the shop or visit in person (for pickup, inquiries, or manual return)? Find the verified owner contact and shop directions below.
            </p>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: '0.85rem' }}>
          {sellerGroups.map((shop) => {
            const mapsUrl = buildShopMapsUrl(shop);
            const fullAddress = [shop.address, shop.locality && !shop.address.includes(shop.locality) ? shop.locality : '', shop.city && !shop.address.includes(shop.city) ? shop.city : '', shop.pincode && !shop.address.includes(shop.pincode) ? `PIN ${shop.pincode}` : '']
              .filter(Boolean)
              .join(', ');
            return (
              <div
                key={shop.sellerKey}
                style={{
                  padding: '0.95rem 1rem',
                  borderRadius: 12,
                  background: 'var(--q-surface-muted)',
                  border: '1px solid var(--q-border)',
                  display: 'grid',
                  gap: '0.45rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '0.95rem', color: 'var(--q-text-heading)' }}>{shop.sellerName}</strong>
                  {shop.prepStatus && (
                    <QuickyStatusBadge
                      variant={badgeVariantForStatus(shop.prepStatus)}
                      label={formatStatusLabel(shop.prepStatus)}
                    />
                  )}
                </div>

                {shop.ownerName && (
                  <div style={{ fontSize: '0.84rem', color: 'var(--q-text-body)', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                    <UserIcon size={14} style={{ color: 'var(--q-purple)', flexShrink: 0 }} />
                    <span>
                      Shop Owner / Representative: <strong>{shop.ownerName}</strong>
                    </span>
                  </div>
                )}

                <div style={{ fontSize: '0.83rem', color: 'var(--q-text-body)', display: 'flex', alignItems: 'flex-start', gap: '0.4rem' }}>
                  <MapPin size={14} style={{ color: 'var(--q-purple)', flexShrink: 0, marginTop: 2 }} />
                  <span>{fullAddress}</span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.3rem' }}>
                  {shop.phoneE164 && (
                    <a
                      href={`tel:${shop.phoneE164}`}
                      className="q-btn q-btn-secondary q-btn-sm"
                      style={{ textDecoration: 'none' }}
                    >
                      <Phone size={13} />
                      <span>Call Shop ({shop.phoneE164})</span>
                    </a>
                  )}
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="q-btn q-btn-primary q-btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <MapPin size={13} />
                    <span>Shop Location / Directions</span>
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Transit Route & Multi-Shop Pickup Stops */}
      <section className="q-card" style={{ padding: '1.25rem 1.4rem', marginBottom: '1.25rem' }}>
        <h2 style={{ margin: '0 0 0.9rem', fontSize: '1rem', fontWeight: 800 }}>
          Transit Route &amp; Dispatch Details
        </h2>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: '1rem' }}>
          <div style={{ padding: '0.9rem 1rem', borderRadius: 12, background: 'var(--q-surface-muted)', border: '1px solid var(--q-border)' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-purple)', marginBottom: '0.35rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <Store size={13} /> Active Pickup Origin
            </div>
            {isCancelled ? (
              <div style={{ fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>
                Order cancelled — no rider pickup scheduled.
              </div>
            ) : order.pickupStops && order.pickupStops.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.84rem', display: 'grid', gap: '0.3rem' }}>
                {order.pickupStops.map((stop) => (
                  <li key={stop.stopIndex}>
                    <strong>{stop.sellerName}</strong> — {stop.address}
                  </li>
                ))}
              </ul>
            ) : (
              <div style={{ fontSize: '0.86rem', color: 'var(--q-text-body)' }}>
                <strong style={{ display: 'block', color: 'var(--q-text-heading)' }}>
                  {(order.sellerPickup?.sellerName || 'Verified Local Quicky Shop').replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop')}
                </strong>
                <span>{order.sellerPickup?.address || 'Local Neighborhood Store'}</span>
              </div>
            )}
          </div>

          <div style={{ padding: '0.9rem 1rem', borderRadius: 12, background: 'var(--q-surface-muted)', border: '1px solid var(--q-border)' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-success)', marginBottom: '0.35rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <MapPin size={13} /> Delivery Destination
            </div>
            <div style={{ fontSize: '0.86rem', color: 'var(--q-text-body)' }}>
              <strong style={{ display: 'block', color: 'var(--q-text-heading)' }}>
                {recipientDisplay}
              </strong>
              <span>
                {order.address?.formattedAddress ||
                  [
                    order.address?.houseNumber,
                    order.address?.street,
                    order.address?.area,
                    order.address?.addressLine1,
                    order.address?.locality,
                    order.address?.city,
                    order.address?.postalCode ? `PIN ${order.address.postalCode}` : '',
                  ]
                    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
                    .join(', ') ||
                  'Doorstep Delivery Address'}
              </span>
            </div>
          </div>
        </div>

        {order.deliveryPartner && (
          <div style={{ marginTop: '0.9rem', padding: '0.8rem 1rem', borderRadius: 12, border: '1px solid var(--q-border)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', fontSize: '0.86rem' }}>
            <span>
              Assigned Delivery Partner: <strong>{order.deliveryPartner.name}</strong>
            </span>
            {order.deliveryPartner.phoneE164 && (
              <a href={`tel:${order.deliveryPartner.phoneE164}`} style={{ color: 'var(--q-purple)', fontWeight: 700 }}>
                Call {order.deliveryPartner.phoneE164}
              </a>
            )}
          </div>
        )}
      </section>

      {/* Order Items (Grouped by Seller with Product-Level Status & Rejection Reason) & Payment Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(290px, 100%), 1fr))', gap: '1.25rem', marginBottom: '1.25rem' }}>
        <section className="q-card" style={{ padding: '1.25rem 1.4rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.9rem', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
              <Package size={16} style={{ color: 'var(--q-purple)' }} />
              <span>Order Items ({order.items.length})</span>
            </h2>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              {rejectedItems.length > 0 && (
                <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#dc2626' }}>
                  {activeItems.length} active · {rejectedItems.length} unavailable
                </span>
              )}
              {isDelivered && (
                <div style={{ display: 'inline-flex', gap: '0.25rem' }}>
                  <button
                    type="button"
                    className={`q-btn q-btn-sm ${noticeLang === 'en' ? 'q-btn-primary' : 'q-btn-secondary'}`}
                    style={{ padding: '0.22rem 0.55rem', fontSize: '0.72rem' }}
                    onClick={() => setNoticeLang('en')}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    className={`q-btn q-btn-sm ${noticeLang === 'hi' ? 'q-btn-primary' : 'q-btn-secondary'}`}
                    style={{ padding: '0.22rem 0.55rem', fontSize: '0.72rem' }}
                    onClick={() => setNoticeLang('hi')}
                  >
                    हिंदी
                  </button>
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gap: '1rem', paddingBottom: '0.9rem', borderBottom: '1px solid var(--q-border)' }}>
            {sellerGroups.map((group) => (
              <div key={group.sellerKey} style={{ display: 'grid', gap: '0.65rem' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                    padding: '0.38rem 0.65rem',
                    borderRadius: 8,
                    background: 'var(--q-surface-muted)',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                  }}
                >
                  <span>🏪 {group.sellerName}{group.ownerName ? ` (${group.ownerName})` : ''}</span>
                  {group.prepStatus && (
                    <span style={{ color: group.prepStatus === 'cancelled' ? '#dc2626' : 'var(--q-purple)' }}>
                      {formatStatusLabel(group.prepStatus)}
                    </span>
                  )}
                </div>

                {group.items.map((item, idx) => {
                  const effStatus = item.itemStatus || (isCancelled ? 'cancelled' : isDelivered ? 'delivered' : 'confirmed');
                  const isItemUnavailable = CUSTOMER_INACTIVE_ITEM_STATUSES.has(effStatus);
                  const isTimeout = effStatus === 'confirmation_timeout' || Boolean(item.rejection?.timedOut);
                  const statusMeta = CUSTOMER_ITEM_STATUS_META[effStatus] ?? {
                    labelEn: formatStatusLabel(effStatus),
                    labelHi: formatStatusLabel(effStatus),
                    variant: 'pending' as QuickyBadgeVariant,
                  };
                  const variantChips = Object.entries(item.variantAttributes || {}).filter(
                    ([k, v]) => v && !CUSTOMER_INTERNAL_VARIANT_KEYS.has(k.toLowerCase()),
                  );
                  const itemReturnAllowed = Boolean(item.policySnapshot?.returnAllowed);
                  const itemReturnRequests = orderReturnRequests.filter(
                    (rr) =>
                      (rr.orderItemId && item._id && String(rr.orderItemId) === String(item._id)) ||
                      (rr.productId &&
                        item.productId &&
                        String(rr.productId) === String(item.productId) &&
                        (!item.variantId || !rr.variantId || String(rr.variantId) === String(item.variantId))),
                  );
                  const activeItemReturn = itemReturnRequests.find((rr) => !['cancelled', 'rejected'].includes(rr.status));
                  const latestItemReturn = activeItemReturn ?? itemReturnRequests[itemReturnRequests.length - 1];

                  const thumb = (
                    <div
                      style={{
                        width: 54,
                        height: 54,
                        borderRadius: 10,
                        overflow: 'hidden',
                        background: 'var(--q-surface-muted)',
                        border: '1px solid var(--q-border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        opacity: isItemUnavailable ? 0.65 : 1,
                      }}
                    >
                      {item.imageUrl ? (
                        <img
                          src={resolveProductImageUrl(item.imageUrl)}
                          alt={item.productName}
                          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                        />
                      ) : (
                        <ShoppingBag size={18} style={{ color: 'var(--q-text-muted)' }} />
                      )}
                    </div>
                  );

                  return (
                    <div
                      key={item._id || `${item.productId}-${idx}`}
                      style={{
                        display: 'grid',
                        gap: '0.5rem',
                        padding: isItemUnavailable ? '0.7rem' : '0.25rem 0',
                        borderRadius: isItemUnavailable ? 12 : 0,
                        background: isItemUnavailable ? 'rgba(239, 68, 68, 0.05)' : 'transparent',
                        border: isItemUnavailable ? '1px solid rgba(239, 68, 68, 0.3)' : 'none',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', fontSize: '0.88rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minWidth: 0 }}>
                          {item.slug ? (
                            <Link to={`/products/${item.slug}`} style={{ flexShrink: 0 }}>{thumb}</Link>
                          ) : thumb}
                          <div style={{ minWidth: 0, display: 'grid', gap: '0.2rem' }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.4rem' }}>
                              {item.slug ? (
                                <Link
                                  to={`/products/${item.slug}`}
                                  style={{
                                    fontWeight: 700,
                                    color: 'var(--q-text-heading)',
                                    textDecoration: isItemUnavailable ? 'line-through' : 'none',
                                  }}
                                >
                                  {item.productName}
                                </Link>
                              ) : (
                                <span style={{ fontWeight: 700, textDecoration: isItemUnavailable ? 'line-through' : 'none' }}>
                                  {item.productName}
                                </span>
                              )}
                              <QuickyStatusBadge
                                variant={statusMeta.variant}
                                label={noticeLang === 'hi' ? statusMeta.labelHi : statusMeta.labelEn}
                              />
                            </div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--q-text-muted)', display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                              <span>Qty {item.quantity} × {formatINR(item.unitPricePaise)}</span>
                              {variantChips.map(([k, v]) => (
                                <span key={k} style={{ fontWeight: 600 }}>• {k}: {v}</span>
                              ))}
                              {deliveredTimestamp && !isItemUnavailable && (
                                <span>• Delivered {deliveredTimestamp.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                              )}
                            </div>
                            {isDelivered && !isItemUnavailable && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center', marginTop: '0.18rem' }}>
                                <QuickyStatusBadge
                                  variant={itemReturnAllowed ? 'success' : 'pending'}
                                  label={
                                    itemReturnAllowed
                                      ? noticeLang === 'hi'
                                        ? 'रिटर्न उपलब्ध'
                                        : 'Return Available'
                                      : noticeLang === 'hi'
                                        ? 'रिटर्न उपलब्ध नहीं'
                                        : 'Return Not Available'
                                  }
                                />
                                {latestItemReturn && (
                                  <QuickyStatusBadge
                                    variant={
                                      latestItemReturn.status === 'refund_completed'
                                        ? 'success'
                                        : latestItemReturn.status === 'rejected'
                                          ? 'error'
                                          : 'brand'
                                    }
                                    label={`${latestItemReturn.returnRequestId || 'Return'}: ${formatStatusLabel(latestItemReturn.status)}`}
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        <strong
                          style={{
                            whiteSpace: 'nowrap',
                            textDecoration: isItemUnavailable ? 'line-through' : 'none',
                            color: isItemUnavailable ? 'var(--q-text-muted)' : 'inherit',
                          }}
                        >
                          {formatINR(item.lineTotalPaise || (item.unitPricePaise || 0) * (item.quantity || 1))}
                        </strong>
                      </div>

                      {/* Transparent Customer-Facing Rejection / Unavailability Notice */}
                      {isItemUnavailable && (
                        <div
                          style={{
                            padding: '0.6rem 0.75rem',
                            borderRadius: 10,
                            background: 'rgba(239, 68, 68, 0.08)',
                            border: '1px solid rgba(239, 68, 68, 0.25)',
                            fontSize: '0.8rem',
                            display: 'grid',
                            gap: '0.2rem',
                          }}
                        >
                          <strong style={{ color: '#dc2626' }}>
                            {noticeLang === 'hi' ? 'उत्पाद उपलब्ध नहीं है' : 'Product unavailable'}
                          </strong>
                          <span style={{ color: 'var(--q-text-body)' }}>
                            {isTimeout
                              ? noticeLang === 'hi'
                                ? 'यह उत्पाद वर्तमान में उपलब्ध नहीं है और आपके ऑर्डर से हटा दिया गया है।'
                                : 'This product is currently unavailable and has been removed from your order.'
                              : noticeLang === 'hi'
                                ? 'विक्रेता इस उत्पाद की पूर्ति नहीं कर सका।'
                                : 'This product could not be fulfilled by the Seller.'}
                          </span>
                          {!isTimeout && (item.rejection?.reasonLabel || item.rejection?.reasonCode) && (
                            <span style={{ color: 'var(--q-text-body)' }}>
                              <strong>{noticeLang === 'hi' ? 'कारण:' : 'Reason:'}</strong>{' '}
                              {item.rejection?.reasonLabel || item.rejection?.reasonCode}
                            </span>
                          )}
                          {!isTimeout && item.rejection?.explanation && (
                            <span style={{ color: 'var(--q-text-body)' }}>
                              <strong>{noticeLang === 'hi' ? 'विक्रेता का स्पष्टीकरण:' : "Seller's explanation:"}</strong>{' '}
                              {item.rejection.explanation}
                            </span>
                          )}
                          <span style={{ fontSize: '0.76rem', color: 'var(--q-text-muted)', marginTop: '0.1rem' }}>
                            {item.refund?.refundId
                              ? `↺ Refund ${formatINR(item.refund.amountPaise || item.lineTotalPaise)} (${formatStatusLabel(item.refund.status || 'pending')}) · Ref: ${item.refund.refundId}`
                              : !isPrepaid
                                ? '✓ Removed from your pay-on-delivery amount.'
                                : '↺ Eligible paid amount is queued for refund.'}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gap: '0.45rem', paddingTop: '0.8rem', fontSize: '0.88rem' }}>
            {rejectedItems.length > 0 && (order.originalSubtotalPaise ?? 0) > order.subtotalPaise && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--q-text-muted)' }}>
                  <span>Original Items Subtotal</span>
                  <span style={{ textDecoration: 'line-through' }}>{formatINR(order.originalSubtotalPaise ?? 0)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626' }}>
                  <span>Unavailable Items Removed</span>
                  <span>-{formatINR(order.rejectedItemsSubtotalPaise ?? ((order.originalSubtotalPaise ?? 0) - order.subtotalPaise))}</span>
                </div>
              </>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--q-text-body)' }}>{rejectedItems.length > 0 ? 'Revised Active Subtotal' : 'Items Subtotal'}</span>
              <span>{formatINR(order.subtotalPaise)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--q-text-body)' }}>Delivery Fee</span>
              <span>{isCancelled ? '₹0.00 (Waived / Refunded)' : order.deliveryFeePaise ? formatINR(order.deliveryFeePaise) : 'Free'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', fontWeight: 800, paddingTop: '0.4rem', borderTop: '1px solid var(--q-border)' }}>
              <span>{rejectedItems.length > 0 ? 'Revised Order Total' : 'Total'}</span>
              <span style={{ color: 'var(--q-price-accent)' }}>{formatINR(order.totalPaise)}</span>
            </div>
          </div>
        </section>

        <section className="q-card" style={{ padding: '1.25rem 1.4rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>Payment &amp; Refund Summary</h2>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: 700 }}>
              {order.paymentMethod === 'cash'
                ? 'Cash on Delivery (COD)'
                : order.paymentMethod === 'doorstep_upi'
                  ? 'Doorstep UPI (Pay upon Arrival)'
                  : 'Paid Online (UPI / Card / NetBanking)'}
            </span>
            <QuickyStatusBadge
              variant={order.paymentStatus === 'confirmed' ? 'success' : order.paymentStatus === 'rejected' ? 'error' : 'pending'}
              label={order.paymentStatus === 'confirmed' ? 'Paid & Verified' : formatStatusLabel(order.paymentStatus)}
            />
          </div>
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--q-text-body)' }}>
            {isCancelled && !isPrepaid
              ? 'Order cancelled — ₹0.00 payable on delivery.'
              : order.paymentStatus === 'confirmed' || isDelivered
                ? `Active order payable: ${formatINR(order.totalPaise)}${order.paymentMethod === 'cash' || order.paymentMethod === 'doorstep_upi' ? ' upon doorstep delivery' : ' (prepaid online)'}.`
                : order.paymentMethod === 'cash' || order.paymentMethod === 'doorstep_upi'
                  ? `Updated amount to pay on arrival: ${formatINR(order.totalPaise)}`
                  : 'Your payment is being verified with Quicky and covered under Quicky Buyer Guarantee.'}
          </p>

          {/* Item-Level Prepaid Refund Ledger */}
          {order.itemRefunds && order.itemRefunds.length > 0 && (
            <div
              style={{
                padding: '0.75rem 0.9rem',
                borderRadius: 12,
                background: 'rgba(34, 197, 94, 0.08)',
                border: '1px solid rgba(34, 197, 94, 0.3)',
                display: 'grid',
                gap: '0.4rem',
                fontSize: '0.82rem',
              }}
            >
              <strong style={{ color: '#15803d' }}>
                ↺ Prepaid Refund{order.itemRefunds.length > 1 ? 's' : ''} ({formatINR(order.itemRefunds.reduce((s, r) => s + (r.amountPaise || 0), 0))})
              </strong>
              {order.itemRefunds.map((rf) => (
                <div key={rf.refundKey || rf.refundId} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span>
                    {rf.productName || 'Unavailable item'}{' '}
                    <small style={{ opacity: 0.75 }}>({formatStatusLabel(rf.status)} · {rf.refundId})</small>
                  </span>
                  <strong>{formatINR(rf.amountPaise)}</strong>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            className="q-btn q-btn-secondary q-btn-sm"
            style={{ marginTop: 'auto', alignSelf: 'flex-start' }}
            onClick={() => setShowSlip(true)}
          >
            <Printer size={14} />
            <span>View / Download Receipts &amp; Bills (PDF)</span>
          </button>
        </section>
      </div>

      {/* Order Activity & Verification Log */}
      {order.statusHistory && order.statusHistory.length > 0 && (
        <section className="q-card" style={{ padding: '1.25rem 1.4rem', marginBottom: '1.25rem' }}>
          <h2 style={{ margin: '0 0 0.85rem', fontSize: '1rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <Clock size={16} style={{ color: 'var(--q-purple)' }} />
            <span>Order Activity & Verification Log</span>
          </h2>
          <div style={{ display: 'grid', gap: '0.6rem' }}>
            {[...order.statusHistory].reverse().map((entry, idx) => (
              <div
                key={`${entry.status}-${idx}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '1rem',
                  paddingBottom: '0.55rem',
                  borderBottom: '1px solid var(--q-border)',
                  fontSize: '0.85rem',
                }}
              >
                <div>
                  <strong>{formatStatusLabel(entry.status)}</strong>
                  {entry.note && <div style={{ color: 'var(--q-text-body)', marginTop: '0.15rem' }}>{entry.note}</div>}
                </div>
                <span style={{ fontSize: '0.76rem', color: 'var(--q-text-muted)', whiteSpace: 'nowrap' }}>
                  {entry.changedAt ? new Date(entry.changedAt).toLocaleString('en-IN') : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pre-dispatch Direct Cancellation & Product-Wise Return / Refund Selection & History */}
      <div id="quicky-return-section">
        <CustomerReturnAndCancelPanel
          order={order}
          lang={noticeLang}
          openPickerSignal={openReturnPickerSignal}
          onOrderUpdated={(updated) => setOrder(updated)}
        />
      </div>
    </div>
  );
}
