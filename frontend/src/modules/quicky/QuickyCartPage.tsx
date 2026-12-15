import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShoppingBag,
  Store,
  Trash2,
} from 'lucide-react';
import { api, resolveProductImageUrl } from '../../api';
import { useAuth } from '../../AuthContext';
import type { HydratedCart, HydratedCartLine } from '../../types';
import { QuickyStatePanel, QuickyStatusBadge } from './QuickyPrimitives';
import {
  cartLineKey,
  displayQuickyError,
  formatINR,
  getProductId,
  isCustomerProfileComplete,
  type QuickyCartLine,
} from './quickyFormat';

interface QuickyCartPageProps {
  lines: QuickyCartLine[];
  onSetQuantity: (key: string, quantity: number) => void;
  onRemove: (key: string) => void;
  onClear: () => void;
  onSyncServerCart?: (cart: HydratedCart) => void;
}

export function QuickyCartPage({
  lines,
  onSetQuantity,
  onRemove,
  onClear,
  onSyncServerCart,
}: QuickyCartPageProps) {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [serverCart, setServerCart] = useState<HydratedCart | null>(null);
  const [loading, setLoading] = useState(Boolean(user));
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');

  const syncServerCart = async (showSpinner = false) => {
    if (!user) return;
    if (showSpinner) setLoading(true);
    setError('');
    try {
      const data = await api.getCart();
      setServerCart(data);
      onSyncServerCart?.(data);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setServerCart(null);
      setLoading(false);
      return;
    }
    void syncServerCart(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Signed-in users always use their own server cart (never fall back to another user's local cart)
  const useServerLines = Boolean(user && serverCart);

  const displayLines: HydratedCartLine[] = useMemo(() => {
    if (useServerLines && serverCart) return serverCart.items;
    return lines.map((line) => {
      const variant = line.product.variants?.find((item) => item._id === line.variantId);
      const unit = variant?.pricePaise ?? line.product.pricePaise;
      const total = unit * line.quantity;
      const minQty = unit > 0 && unit < 3000 ? Math.ceil(3000 / unit) : 1;
      const isShopOpen = line.product.isShopOpen !== false;
      const stock = variant?.stock ?? line.product.stock ?? 0;
      const isOutOfStock = stock <= 0 || stock < line.quantity;
      let blockerReason: string | null = null;
      if (!isShopOpen) blockerReason = `${line.product.shopName || 'Shop'} is currently closed.`;
      else if (isOutOfStock) blockerReason = stock <= 0 ? 'Out of stock.' : `Only ${stock} available.`;
      else if (total < 3000) blockerReason = `Minimum ₹30 per product line (add at least ${minQty} units).`;

      return {
        productId: getProductId(line.product),
        variantId: line.variantId ?? null,
        variantSku: variant?.sku ?? null,
        variantAttributes: variant?.attributes ?? {},
        sellerId: line.product.sellerId ?? null,
        shopName: line.product.shopName || line.product.sellerName || 'Local Quicky Shop',
        productName: line.product.name,
        slug: line.product.slug,
        imageUrl: variant?.imageUrls?.[0] ?? line.product.imageUrls?.[0] ?? null,
        quantity: line.quantity,
        addedUnitPricePaise: unit,
        currentUnitPricePaise: unit,
        lineTotalPaise: total,
        priceChanged: false,
        priceIncreased: false,
        priceDeltaPaise: 0,
        availableStock: stock,
        isOutOfStock,
        isUnavailable: Boolean(line.unavailable),
        isShopOpen,
        nextOpenTime: line.product.nextOpenTime ?? null,
        effectiveMinQuantity: minQty,
        meetsMinSubtotal: total >= 3000,
        shopLatitude: null,
        shopLongitude: null,
        blockerReason,
      };
    });
  }, [useServerLines, serverCart, lines]);

  // Group items by Shop (Multi-seller single-cart transparency per Spec §5)
  const groupedByShop = useMemo(() => {
    const map = new Map<string, { shopName: string; sellerId: string | null; isShopOpen: boolean; nextOpenTime: string | null; items: HydratedCartLine[] }>();
    for (const item of displayLines) {
      const key = item.sellerId || item.shopName;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(key, {
          shopName: item.shopName,
          sellerId: item.sellerId,
          isShopOpen: item.isShopOpen,
          nextOpenTime: item.nextOpenTime,
          items: [item],
        });
      }
    }
    return [...map.values()];
  }, [displayLines]);

  const subtotalPaise = displayLines.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const hasPriceIncrease = Boolean(useServerLines && serverCart?.hasPriceIncrease);
  const blockers = useMemo(() => {
    if (useServerLines && serverCart) return serverCart.blockers;
    return displayLines
      .filter((l) => Boolean(l.blockerReason))
      .map((l) => ({ productId: l.productId, productName: l.productName, code: 'BLOCKER', message: l.blockerReason! }));
  }, [useServerLines, serverCart, displayLines]);

  const canProceed = displayLines.length > 0 && blockers.length === 0 && !hasPriceIncrease;

  const handleQtyChange = async (line: HydratedCartLine, nextQty: number) => {
    const key = `${line.productId}:${line.variantId ?? 'base'}`;
    const safeQty = Math.max(1, Math.min(99, nextQty));
    setBusyKey(key);
    setError('');
    try {
      if (user) {
        const updated = await api.updateCartItem({
          productId: line.productId,
          ...(line.variantId ? { variantId: line.variantId } : {}),
          quantity: safeQty,
        });
        setServerCart(updated);
        onSyncServerCart?.(updated);
      } else if (lines.some((l) => cartLineKey(l) === key)) {
        onSetQuantity(key, safeQty);
      }
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setBusyKey('');
    }
  };

  const handleRemoveLine = async (line: HydratedCartLine) => {
    const key = `${line.productId}:${line.variantId ?? 'base'}`;
    setBusyKey(key);
    setError('');
    try {
      if (user) {
        const updated = await api.removeCartItem(line.productId, line.variantId ?? undefined);
        setServerCart(updated);
        onSyncServerCart?.(updated);
      } else {
        onRemove(key);
      }
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setBusyKey('');
    }
  };

  const handleAcknowledgePrices = async () => {
    setBusyKey('ack-prices');
    setError('');
    try {
      const updated = await api.acknowledgeCartPrices();
      setServerCart(updated);
      onSyncServerCart?.(updated);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setBusyKey('');
    }
  };

  const handleClearAll = async () => {
    setBusyKey('clear');
    setError('');
    try {
      if (user) {
        const updated = await api.clearCart();
        setServerCart(updated);
        onSyncServerCart?.(updated);
      } else {
        onClear();
      }
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setBusyKey('');
    }
  };

  const handleCheckout = () => {
    if (!canProceed) return;
    if (!user) {
      navigate('/sign-in', { state: { from: '/checkout' } });
      return;
    }
    if (!isCustomerProfileComplete(user)) {
      navigate('/complete-profile', { state: { onboarding: true, requireForPurchase: true, from: '/checkout' } });
      return;
    }
    navigate('/checkout');
  };

  if (loading) {
    return (
      <div className="q-page">
        <div className="q-skeleton" style={{ height: 42, width: 220, marginBottom: '1.25rem' }} />
        <div className="q-two-col">
          <div className="q-skeleton" style={{ height: 280 }} />
          <div className="q-skeleton" style={{ height: 220 }} />
        </div>
      </div>
    );
  }

  return (
    <div className="q-page">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <span className="q-eyebrow">Quicky Multi-Shop Cart</span>
          <h1 className="q-display-title" style={{ margin: 0, fontSize: 'clamp(1.65rem, 3vw, 2.25rem)' }}>
            Your Shopping Cart
          </h1>
          <p style={{ margin: '0.3rem 0 0', fontSize: '0.9rem', color: 'var(--q-text-body)' }}>
            {displayLines.length === 0
              ? 'Add products from nearby local shops to begin.'
              : `${displayLines.reduce((s, l) => s + l.quantity, 0)} items from ${groupedByShop.length} local ${groupedByShop.length === 1 ? 'shop' : 'shops'} • Delivered together`}
          </p>
        </div>

        {displayLines.length > 0 && (
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            {user && (
              <button
                type="button"
                className="q-btn q-btn-secondary q-btn-sm"
                onClick={() => void syncServerCart(false)}
              >
                <RefreshCw size={14} />
                <span>Refresh Live Stock</span>
              </button>
            )}
            <button
              type="button"
              className="q-btn q-btn-danger q-btn-sm"
              disabled={busyKey === 'clear'}
              onClick={() => void handleClearAll()}
            >
              <Trash2 size={14} />
              <span>Clear Cart</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="q-alert q-alert-error" style={{ marginBottom: '1.25rem' }} role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {/* Explicit Price-Increase Disclosure Banner (Spec §5) */}
      {hasPriceIncrease && (
        <div className="q-alert q-alert-warning" style={{ marginBottom: '1.25rem', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', flex: '1 1 300px' }}>
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Price updated by a local shop:</strong> One or more items in your cart increased in price since you added them. Review the updated prices below before continuing.
            </div>
          </div>
          <button
            type="button"
            className="q-btn q-btn-primary q-btn-sm"
            disabled={busyKey === 'ack-prices'}
            onClick={() => void handleAcknowledgePrices()}
          >
            <CheckCircle2 size={14} />
            <span>Accept Updated Prices</span>
          </button>
        </div>
      )}

      {displayLines.length === 0 ? (
        <QuickyStatePanel
          variant="empty"
          title="Your Quicky cart is empty"
          description="Explore nearby neighborhood shops across Groceries, Fashion, Electronics, Home & Living, and more."
          actionLabel="Explore Nearby Shops"
          onAction={() => navigate('/shop')}
        />
      ) : (
        <div className="q-two-col">
          {/* Left: Shop-grouped Cart Items */}
          <div style={{ display: 'grid', gap: '1.25rem' }}>
            {groupedByShop.map((group) => (
              <section key={group.sellerId || group.shopName} className="q-card" style={{ padding: '1.15rem 1.25rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', paddingBottom: '0.8rem', borderBottom: '1px solid var(--q-border)', marginBottom: '0.9rem', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <Store size={16} style={{ color: 'var(--q-purple)' }} />
                    <strong style={{ fontSize: '0.96rem' }}>{group.shopName}</strong>
                  </div>
                  <QuickyStatusBadge
                    variant={group.isShopOpen ? 'success' : 'closed'}
                    label={group.isShopOpen ? 'Open for Orders' : group.nextOpenTime ? `Closed • Opens ${group.nextOpenTime}` : 'Shop Closed'}
                  />
                </div>

                <div style={{ display: 'grid', gap: '1rem' }}>
                  {group.items.map((item) => {
                    const key = `${item.productId}:${item.variantId ?? 'base'}`;
                    const isBusy = busyKey === key;
                    return (
                      <div
                        key={key}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '76px minmax(0, 1fr)',
                          gap: '0.95rem',
                          paddingBottom: '0.95rem',
                          borderBottom: '1px solid var(--q-border)',
                        }}
                      >
                        <Link
                          to={item.slug ? `/products/${item.slug}` : '/shop'}
                          style={{
                            width: 76,
                            height: 76,
                            borderRadius: 12,
                            overflow: 'hidden',
                            background: 'var(--q-surface-muted)',
                            border: '1px solid var(--q-border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {item.imageUrl ? (
                            <img
                              src={resolveProductImageUrl(item.imageUrl)}
                              alt={item.productName}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <ShoppingBag size={22} style={{ color: 'var(--q-text-muted)' }} />
                          )}
                        </Link>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', minWidth: 0 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                            <Link
                              to={item.slug ? `/products/${item.slug}` : '/shop'}
                              style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--q-text-heading)', textDecoration: 'none' }}
                            >
                              {item.productName}
                            </Link>
                            <strong style={{ color: 'var(--q-price-accent)', fontSize: '1rem', whiteSpace: 'nowrap' }}>
                              {formatINR(item.lineTotalPaise)}
                            </strong>
                          </div>

                          <div style={{ fontSize: '0.8rem', color: 'var(--q-text-muted)', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                            {Object.entries(item.variantAttributes || {}).length > 0 && (
                              <span>
                                {Object.entries(item.variantAttributes || {})
                                  .filter(([key]) => !['SellingPrice', 'MRP'].includes(key))
                                  .map(([key, value]) => `${key}: ${value}`)
                                  .join(' · ')}
                              </span>
                            )}
                            <span>Unit: {formatINR(item.currentUnitPricePaise)}</span>
                            {item.priceIncreased && (
                              <span style={{ color: 'var(--q-pending)', fontWeight: 700 }}>
                                Increased from {formatINR(item.addedUnitPricePaise)}
                              </span>
                            )}
                            {item.isShopOpen && !item.isOutOfStock && (
                              <span style={{ color: 'var(--q-success)' }}>In Stock ({item.availableStock})</span>
                            )}
                          </div>

                          {item.blockerReason && (
                            <div className="q-alert q-alert-error" style={{ padding: '0.5rem 0.75rem', fontSize: '0.8rem' }}>
                              <Clock size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                              <span>{item.blockerReason}</span>
                            </div>
                          )}

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.2rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <div className="q-stepper" style={{ height: 34 }}>
                                <button
                                  type="button"
                                  aria-label="Decrease quantity"
                                  disabled={isBusy || item.quantity <= 1}
                                  onClick={() => void handleQtyChange(item, item.quantity - 1)}
                                  style={{ width: 30 }}
                                >
                                  −
                                </button>
                                <span style={{ minWidth: 28, fontSize: '0.84rem' }}>{item.quantity}</span>
                                <button
                                  type="button"
                                  aria-label="Increase quantity"
                                  disabled={isBusy || item.isOutOfStock || item.quantity >= Math.min(99, item.availableStock)}
                                  onClick={() => void handleQtyChange(item, item.quantity + 1)}
                                  style={{ width: 30 }}
                                >
                                  +
                                </button>
                              </div>

                              {!item.meetsMinSubtotal && item.isShopOpen && !item.isOutOfStock && (
                                <button
                                  type="button"
                                  className="q-btn q-btn-secondary q-btn-sm"
                                  disabled={isBusy}
                                  onClick={() => void handleQtyChange(item, item.effectiveMinQuantity)}
                                >
                                  Set to {item.effectiveMinQuantity} (₹30 min)
                                </button>
                              )}
                            </div>

                            <button
                              type="button"
                              className="q-btn q-btn-ghost q-btn-sm"
                              style={{ color: 'var(--q-error)' }}
                              disabled={isBusy}
                              onClick={() => void handleRemoveLine(item)}
                            >
                              <Trash2 size={14} />
                              <span>Remove</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          {/* Right: Sticky Summary Card */}
          <aside className="q-card q-sticky-summary" style={{ padding: '1.35rem' }}>
            <h2 className="q-display-title" style={{ margin: '0 0 1rem', fontSize: '1.35rem' }}>
              Order Summary
            </h2>

            <div style={{ display: 'grid', gap: '0.65rem', fontSize: '0.9rem', paddingBottom: '1rem', borderBottom: '1px solid var(--q-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--q-text-body)' }}>Items Subtotal</span>
                <strong>{formatINR(subtotalPaise)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--q-text-body)' }}>Shops Included</span>
                <strong>{groupedByShop.length} {groupedByShop.length === 1 ? 'shop' : 'shops'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--q-text-body)' }}>Combined Delivery Fee</span>
                <span style={{ color: 'var(--q-text-muted)', fontSize: '0.84rem' }}>Calculated at checkout</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '1rem 0' }}>
              <strong style={{ fontSize: '1rem' }}>Estimated Subtotal</strong>
              <strong style={{ fontSize: '1.35rem', color: 'var(--q-price-accent)' }}>
                {formatINR(subtotalPaise)}
              </strong>
            </div>

            {blockers.length > 0 && (
              <div className="q-alert q-alert-error" style={{ marginBottom: '1rem', fontSize: '0.82rem' }}>
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Resolve before checkout:</strong>
                  <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
                    {blockers.map((b, i) => (
                      <li key={`${b.productId}-${i}`}>{b.message}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <button
              type="button"
              className="q-btn q-btn-primary q-btn-lg q-btn-full"
              disabled={!canProceed}
              onClick={handleCheckout}
            >
              <span>{user ? 'Proceed to Secure Checkout' : 'Sign In to Checkout'}</span>
              <ArrowRight size={17} />
            </button>

            <Link
              to="/shop"
              className="q-btn q-btn-secondary q-btn-full"
              style={{ marginTop: '0.7rem' }}
            >
              Continue Shopping
            </Link>
          </aside>
        </div>
      )}
    </div>
  );
}
