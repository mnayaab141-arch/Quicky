import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Home,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Truck,
  Zap,
} from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { AddressBook, formatAddress } from '../../AddressBook';
import type { Address, HydratedCart, HydratedCartQuote, Order, ServiceArea } from '../../types';
import { launchRazorpayPayment } from '../../utils/razorpay';
import { QuickyStatePanel } from './QuickyPrimitives';
import {
  displayQuickyError,
  formatINR,
  getProductId,
  isCustomerProfileComplete,
  normalizePhoneE164,
  type QuickyCartLine,
} from './quickyFormat';

interface QuickyCheckoutPageProps {
  lines: QuickyCartLine[];
  onClearCart: () => void;
}

type PaymentChoice = 'upi' | 'cash' | 'doorstep_upi';

export function QuickyCheckoutPage({ lines, onClearCart }: QuickyCheckoutPageProps) {
  const { user, ready, reloadUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const buyNowLine = useMemo(() => {
    const state = location.state as { buyNow?: QuickyCartLine } | null;
    return state?.buyNow ?? null;
  }, [location.state]);

  const [serviceArea, setServiceArea] = useState<ServiceArea | null>(null);
  const [serverCart, setServerCart] = useState<HydratedCart | null>(null);
  const [quote, setQuote] = useState<HydratedCartQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [quoteRefreshTick, setQuoteRefreshTick] = useState(0);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(null);
  const [addressModalOpen, setAddressModalOpen] = useState(false);

  const [customerName, setCustomerName] = useState(user?.name || '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentChoice>('cash');
  const [codEmail, setCodEmail] = useState(user?.email || '');
  const [codOtp, setCodOtp] = useState('');
  const [codOtpSent, setCodOtpSent] = useState(false);
  const [codOtpBusy, setCodOtpBusy] = useState(false);
  const [codVerificationToken, setCodVerificationToken] = useState<string | null>(null);
  const [codOtpMsg, setCodOtpMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [failedOrder, setFailedOrder] = useState<Order | null>(null);

  useEffect(() => {
    if (user?.name && !customerName) setCustomerName(user.name);
    if (user?.email && !codEmail) setCodEmail(user.email);
  }, [user?.name, user?.email, customerName, codEmail]);

  const handleSendCodOtp = async () => {
    const cleanEmail = codEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address to receive your COD verification OTP.');
      return;
    }
    setError('');
    setCodOtpMsg('');
    setCodOtpBusy(true);
    try {
      const res = await api.sendOtp('', 'email', cleanEmail, 'cod_verification');
      setCodOtpSent(true);
      setCodVerificationToken(null);
      setCodOtpMsg(res.message || `6-digit COD verification OTP sent to ${cleanEmail} (valid for 5 minutes).`);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setCodOtpBusy(false);
    }
  };

  const handleVerifyCodOtp = async () => {
    const cleanEmail = codEmail.trim().toLowerCase();
    const cleanOtp = codOtp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Enter the 6-digit numeric OTP sent to your email.');
      return;
    }
    setError('');
    setCodOtpMsg('');
    setCodOtpBusy(true);
    try {
      const res = await api.verifyOtp('', cleanOtp, 'email', cleanEmail, false, 'cod_verification');
      if (res.verified && res.codVerificationToken) {
        setCodVerificationToken(res.codVerificationToken);
        setCodOtpMsg('COD order verified via Email OTP.');
      } else {
        setError('Could not verify COD OTP. Please try again.');
      }
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setCodOtpBusy(false);
    }
  };

  const loadCheckoutContext = async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const [area, addrList, cartData] = await Promise.all([
        api.serviceArea().catch(() => null),
        api.addresses().catch(() => []),
        buyNowLine ? Promise.resolve(null) : api.getCart().catch(() => null),
      ]);
      setServiceArea(area);
      setAddresses(addrList);
      setServerCart(cartData);
      const preferred = addrList.find((a) => a.isDefault) ?? addrList[0] ?? null;
      setSelectedAddress((prev) => {
        if (prev && addrList.some((a) => (a.id || a._id) === (prev.id || prev._id))) return prev;
        return preferred;
      });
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
    if (user.role === 'customer' && !isCustomerProfileComplete(user)) {
      navigate('/complete-profile', {
        replace: true,
        state: { onboarding: true, requireForPurchase: true, from: '/checkout', checkoutState: location.state },
      });
      return;
    }
    void loadCheckoutContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user?.id, user?.profileCompleted, Boolean(buyNowLine)]);

  const checkoutItems = useMemo(() => {
    const rawItems = buyNowLine
      ? [{
          productId: getProductId(buyNowLine.product),
          variantId: buyNowLine.variantId,
          name: buyNowLine.product.name,
          category: buyNowLine.product.categoryName || buyNowLine.product.category || 'Local Finds',
          shopName: buyNowLine.product.shopName || buyNowLine.product.sellerName || 'Local Quicky Shop',
          quantity: buyNowLine.quantity,
          unitPricePaise: buyNowLine.product.pricePaise,
          lineTotalPaise: buyNowLine.product.pricePaise * buyNowLine.quantity,
        }]
      : serverCart
        ? serverCart.items.map((item) => ({
            productId: item.productId,
            variantId: item.variantId ?? undefined,
            name: item.productName,
            category: item.shopName,
            shopName: item.shopName,
            quantity: item.quantity,
            unitPricePaise: item.currentUnitPricePaise,
            lineTotalPaise: item.lineTotalPaise,
          }))
        : lines.map((line) => ({
            productId: getProductId(line.product),
            variantId: line.variantId,
            name: line.product.name,
            category: line.product.categoryName || line.product.category || 'Local Finds',
            shopName: line.product.shopName || line.product.sellerName || 'Local Quicky Shop',
            quantity: line.quantity,
            unitPricePaise: line.product.pricePaise,
            lineTotalPaise: line.product.pricePaise * line.quantity,
          }));

    const merged = new Map<string, (typeof rawItems)[number]>();
    for (const item of rawItems) {
      const key = `${item.productId}:${item.variantId ?? 'base'}`;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...item, quantity: Math.min(99, item.quantity) });
      } else {
        const nextQty = Math.min(99, existing.quantity + item.quantity);
        merged.set(key, {
          ...existing,
          quantity: nextQty,
          lineTotalPaise: existing.unitPricePaise * nextQty,
        });
      }
    }
    return Array.from(merged.values());
  }, [buyNowLine, serverCart, lines]);

  const checkoutItemsKey = useMemo(
    () => checkoutItems.map((item) => `${item.productId}:${item.variantId ?? 'base'}:${item.quantity}`).join('|'),
    [checkoutItems],
  );

  // Recalculate when returning to the checkout tab (e.g. after delivery config or shop location changes)
  useEffect(() => {
    const onFocus = () => setQuoteRefreshTick((t) => t + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // Fetch authoritative backend delivery quote whenever address, items, or refresh tick changes
  useEffect(() => {
    if (!user || checkoutItems.length === 0) {
      setQuote(null);
      setQuoteError('');
      setQuoteLoading(false);
      return;
    }
    if (!selectedAddress) {
      setQuote(null);
      setQuoteError('Select a delivery address with a valid location pin to calculate delivery charges.');
      setQuoteLoading(false);
      return;
    }
    let active = true;
    setQuoteLoading(true);
    setQuoteError('');
    const useExplicitItems = Boolean(buyNowLine || !serverCart || serverCart.items.length === 0);
    api.quoteCart({
      ...(selectedAddress.addressLine1 ? { addressLine1: selectedAddress.addressLine1 } : {}),
      ...(typeof selectedAddress.latitude === 'number' ? { latitude: selectedAddress.latitude } : {}),
      ...(typeof selectedAddress.longitude === 'number' ? { longitude: selectedAddress.longitude } : {}),
      ...(selectedAddress.locality || selectedAddress.area ? { locality: selectedAddress.locality || selectedAddress.area } : {}),
      ...(selectedAddress.city || selectedAddress.villageOrCity ? { city: selectedAddress.city || selectedAddress.villageOrCity } : {}),
      ...(selectedAddress.state ? { state: selectedAddress.state } : {}),
      ...(selectedAddress.postalCode ? { postalCode: selectedAddress.postalCode } : {}),
      ...(useExplicitItems
        ? {
            items: checkoutItems.map((item) => ({
              productId: item.productId,
              ...(item.variantId ? { variantId: item.variantId } : {}),
              quantity: item.quantity,
            })),
          }
        : {}),
    })
      .then((q) => {
        if (!active) return;
        setQuote(q);
        if (q.deliveryCalculation?.status === 'error') {
          setQuoteError(q.deliveryCalculation.message);
        } else if (q.deliveryFeePaise === null || q.deliveryFeePaise === undefined) {
          setQuoteError('Delivery charge could not be calculated. Please refresh or update your delivery address.');
        } else {
          setQuoteError('');
        }
      })
      .catch((err) => {
        if (!active) return;
        setQuote(null);
        setQuoteError(displayQuickyError(err) || 'Unable to calculate delivery charge right now.');
      })
      .finally(() => {
        if (active) setQuoteLoading(false);
      });
    return () => { active = false; };
  }, [
    user,
    buyNowLine,
    serverCart,
    selectedAddress,
    checkoutItemsKey,
    quoteRefreshTick,
  ]);

  const itemsSubtotalPaise = quote?.itemsSubtotalPaise ?? checkoutItems.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const totalUnitCount = checkoutItems.reduce((sum, item) => sum + item.quantity, 0);

  const deliveryCalcSuccess = quote?.deliveryCalculation?.status === 'calculated' ? quote.deliveryCalculation : null;
  const deliveryFeePaise = deliveryCalcSuccess && typeof quote?.deliveryFeePaise === 'number' ? quote.deliveryFeePaise : null;
  const totalPayablePaise = deliveryFeePaise !== null ? (quote?.totalPaise ?? (itemsSubtotalPaise + deliveryFeePaise)) : null;
  const canPlaceOrder = Boolean(!submitting && !quoteLoading && selectedAddress && deliveryFeePaise !== null && !quoteError);

  // shortcut: online prepaid checkout hidden until PayU gateway credentials are connected; re-enable once PayU is live
  const allowOnline = false;
  const allowCash = serviceArea?.cashEnabled !== false;
  const allowDoorstepUpi = serviceArea?.upiEnabled !== false;

  useEffect(() => {
    if (paymentMethod === 'upi' && !allowOnline) {
      if (allowCash) setPaymentMethod('cash');
      else if (allowDoorstepUpi) setPaymentMethod('doorstep_upi');
    } else if (paymentMethod === 'cash' && !allowCash) {
      if (allowOnline) setPaymentMethod('upi');
      else if (allowDoorstepUpi) setPaymentMethod('doorstep_upi');
    } else if (paymentMethod === 'doorstep_upi' && !allowDoorstepUpi) {
      if (allowOnline) setPaymentMethod('upi');
      else if (allowCash) setPaymentMethod('cash');
    }
  }, [paymentMethod, allowOnline, allowCash, allowDoorstepUpi]);

  const retryOnlinePayment = async (order: Order) => {
    setSubmitting(true);
    setError('');
    await launchRazorpayPayment({
      orderId: order._id,
      orderReference: order.orderReference,
      amountPaise: order.totalPaise,
      customerName: customerName.trim() || user?.name,
      customerPhone: user?.phoneE164 || user?.phone,
      customerEmail: user?.email,
      onSuccess: () => {
        if (!buyNowLine) onClearCart();
        setSubmitting(false);
        navigate(`/orders/${order._id}`, { replace: true, state: { justPlaced: true } });
      },
      onError: (msg) => {
        setFailedOrder(order);
        setError(msg || 'Online payment could not be completed. You can retry below.');
        setSubmitting(false);
      },
      onDismiss: () => {
        setFailedOrder(order);
        setError('Payment window closed before completion. Retry online payment or view your pending order.');
        setSubmitting(false);
      },
    });
  };

  const handlePlaceOrder = async (event: FormEvent) => {
    event.preventDefault();
    setError('');

    if (!user) {
      navigate('/sign-in', { state: { from: '/checkout', checkoutState: location.state } });
      return;
    }
    const isRealName = (val?: string | null) => {
      const t = (val || '').trim();
      return Boolean(t && !/^User \d{4}$/.test(t));
    };
    const effectiveName = (
      [customerName, selectedAddress?.name, user.name].find(isRealName) ||
      customerName ||
      selectedAddress?.name ||
      user.name ||
      ''
    ).trim();
    if (!effectiveName) {
      setError('Please complete your profile name before placing your order.');
      return;
    }
    if (!selectedAddress) {
      setError('Please select or add a delivery address before placing your order.');
      return;
    }
    if ((selectedAddress.postalCode || '').trim() !== '470661') {
      setError('Quicky is not providing services here.');
      return;
    }
    if (checkoutItems.length === 0) {
      setError('Your cart is empty.');
      return;
    }
    if (deliveryFeePaise === null || quoteError) {
      setError(quoteError || 'Delivery charge could not be calculated. Order placement is blocked until delivery calculation succeeds.');
      return;
    }

    setSubmitting(true);
    try {
      if (effectiveName !== (user.name || '').trim()) {
        await api.updateMe({ name: effectiveName }).catch(() => {});
        void reloadUser().catch(() => {});
      }

      const verifiedPhone = normalizePhoneE164(selectedAddress.phone || user.phoneE164 || user.phone || '');

      const customerPhone = normalizePhoneE164(user.phoneE164 || user.phone || selectedAddress.phone || '');

      const created = await api.createOrder({
        idempotencyKey: crypto.randomUUID(),
        customerName: effectiveName,
        customerPhone,
        fulfilmentMethod: 'delivery',
        paymentMethod,
        expectedDeliveryFeePaise: deliveryFeePaise,
        ...(paymentMethod === 'cash' && codVerificationToken ? { codVerificationToken } : {}),
        items: checkoutItems.map((item) => ({
          productId: item.productId,
          ...(item.variantId ? { variantId: item.variantId } : {}),
          quantity: item.quantity,
        })),
        address: {
          name: selectedAddress.name || effectiveName,
          phone: verifiedPhone,
          addressLine1: selectedAddress.addressLine1 || [selectedAddress.houseNumber, selectedAddress.street].filter(Boolean).join(', ') || selectedAddress.formattedAddress || 'Doorstep Address',
          ...(selectedAddress.addressLine2 ? { addressLine2: selectedAddress.addressLine2 } : {}),
          locality: selectedAddress.locality || selectedAddress.area || selectedAddress.city || 'Damoh',
          city: selectedAddress.city || selectedAddress.villageOrCity || 'Damoh',
          state: selectedAddress.state || 'Madhya Pradesh',
          postalCode: selectedAddress.postalCode || '470661',
          ...(selectedAddress.houseNumber ? { houseNumber: selectedAddress.houseNumber } : {}),
          ...(selectedAddress.street ? { street: selectedAddress.street } : {}),
          ...(selectedAddress.area ? { area: selectedAddress.area } : {}),
          ...(selectedAddress.landmark ? { landmark: selectedAddress.landmark } : {}),
          ...(typeof selectedAddress.latitude === 'number' ? { latitude: selectedAddress.latitude } : {}),
          ...(typeof selectedAddress.longitude === 'number' ? { longitude: selectedAddress.longitude } : {}),
          ...(selectedAddress.deliveryInstructions ? { deliveryInstructions: selectedAddress.deliveryInstructions } : {}),
        },
      });

      const order = created.order;

      if (paymentMethod === 'upi') {
        await retryOnlinePayment(order);
        return;
      }

      if (!buyNowLine) onClearCart();
      navigate(`/orders/${order._id}`, { replace: true, state: { justPlaced: true } });
    } catch (err) {
      setError(displayQuickyError(err));
      setQuoteRefreshTick((t) => t + 1);
    } finally {
      setSubmitting(false);
    }
  };

  if (!ready || loading) {
    return (
      <div className="q-page">
        <div className="q-skeleton" style={{ height: 48, width: 320, marginBottom: '1.25rem' }} />
        <div className="q-checkout-grid">
          <div className="q-skeleton" style={{ height: 340 }} />
          <div className="q-skeleton" style={{ height: 340 }} />
          <div className="q-skeleton" style={{ height: 340 }} />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="q-page-narrow">
        <QuickyStatePanel
          variant="empty"
          title="Sign in to complete checkout"
          description="Your delivery address, live order tracking, and payment confirmation are linked to your verified account."
          actionLabel="Sign In Now"
          onAction={() => navigate('/sign-in', { state: { from: '/checkout', checkoutState: location.state } })}
        />
      </div>
    );
  }

  if (checkoutItems.length === 0) {
    return (
      <div className="q-page-narrow">
        <QuickyStatePanel
          variant="empty"
          title="Nothing to check out yet"
          description="Add products from nearby Quicky shops to your cart first."
          actionLabel="Browse Nearby Shops"
          onAction={() => navigate('/shop')}
        />
      </div>
    );
  }

  const verifiedPhoneDisplay = user.phoneE164 || user.phone || '';
  const hasSavedProfileContact = Boolean(
    user.name?.trim() && !/^User \d{4}$/.test(user.name.trim()) && verifiedPhoneDisplay,
  );
  const selectedAddrId = selectedAddress?.id || selectedAddress?._id || '';

  return (
    <form className="q-page" onSubmit={(e) => void handlePlaceOrder(e)}>
      {/* Top Header Row — Exact Match to customer.pdf pp. 7–8 */}
      <div className="q-checkout-header">
        <div>
          <span className="q-eyebrow" style={{ marginBottom: '0.2rem' }}>Quicky Secure Checkout</span>
          <h1 className="q-display-title" style={{ margin: '0 0 0.25rem', fontSize: 'clamp(1.6rem, 2.8vw, 2.2rem)' }}>
            Bringing the local market to your door
          </h1>
          <p style={{ margin: 0, color: 'var(--q-text-body)', fontSize: '0.88rem' }}>
            Directly connecting local shops with customers across your neighborhood.
          </p>
        </div>

        <div className="q-checkout-trust-row">
          <span className="q-checkout-trust-pill">
            <Lock size={12} style={{ color: 'var(--q-pending)' }} />
            <span>256-Bit SSL Encrypted</span>
          </span>
          <span className="q-checkout-trust-pill">
            <CheckCircle2 size={12} style={{ color: 'var(--q-purple)' }} />
            <span>Verified Local Shops</span>
          </span>
          <span className="q-checkout-trust-pill">
            <ShieldCheck size={12} style={{ color: 'var(--q-success)' }} />
            <span>Doorstep Delivery &amp; Inspection</span>
          </span>
        </div>
      </div>

      {error && (
        <div className="q-alert q-alert-error" style={{ marginBottom: '1rem' }} role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>
            <div>{error}</div>
            {failedOrder && (
              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginTop: '0.65rem' }}>
                <button
                  type="button"
                  className="q-btn q-btn-primary q-btn-sm"
                  disabled={submitting}
                  onClick={() => void retryOnlinePayment(failedOrder)}
                >
                  Retry Online Payment
                </button>
                <Link to={`/orders/${failedOrder._id}`} className="q-btn q-btn-secondary q-btn-sm">
                  View Pending Order
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3-Column Desktop / Stacked Mobile Checkout Grid (customer.pdf pp. 7–8) */}
      <div className="q-checkout-grid">
        {/* Column 1: Delivery Banner + Address Selection (Contact form only if empty) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {/* 1. Compact Hyperlocal Doorstep Delivery Banner */}
          <section
            className="q-card"
            style={{
              padding: '0.8rem 1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
              <Truck size={18} style={{ color: 'var(--q-error)', flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--q-text-heading)' }}>
                  Hyperlocal Doorstep Delivery
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--q-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {deliveryCalcSuccess
                    ? `Single combined charge · Farthest shop ${deliveryCalcSuccess.farthestShopDistanceKm} km (${deliveryCalcSuccess.applicableSlabLabel})`
                    : quoteLoading
                      ? 'Calculating delivery charge from configured distance rules…'
                      : 'Delivery charge unavailable until distance & pricing calculation succeeds'}
                </div>
              </div>
            </div>
            <span
              style={{
                padding: '0.24rem 0.68rem',
                borderRadius: 9999,
                background: deliveryFeePaise !== null ? 'var(--q-brand-gradient)' : 'var(--q-surface-muted)',
                color: deliveryFeePaise !== null ? 'var(--q-cta-text)' : 'var(--q-error)',
                fontSize: '0.76rem',
                fontWeight: 800,
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {quoteLoading
                ? 'Calculating…'
                : deliveryFeePaise !== null
                  ? (deliveryFeePaise === 0 ? 'Free' : formatINR(deliveryFeePaise))
                  : 'Unavailable'}
            </span>
          </section>

          {/* 2. Contact Information — Show editable form ONLY if saved profile is empty */}
          {!hasSavedProfileContact && (
            <section className="q-card" style={{ padding: '1rem 1.1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                <h2 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800 }}>Contact Information</h2>
                <span className="q-profile-verified-pill">Verified ✓</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.7rem' }}>
                <div className="q-field">
                  <label className="q-field-label" htmlFor="checkout-name">Your Name *</label>
                  <input
                    id="checkout-name"
                    className="q-profile-compact-input"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Enter receiver full name"
                  />
                </div>
                <div className="q-field">
                  <label className="q-field-label" htmlFor="checkout-phone">Verified Mobile Number</label>
                  <input id="checkout-phone" className="q-profile-compact-input" readOnly value={verifiedPhoneDisplay || 'Not linked'} />
                </div>
              </div>
            </section>
          )}

          {/* 3. Where should we deliver? — Clean 2-Card Grid matching customer.pdf pp. 7–8 */}
          <section className="q-card" style={{ padding: '1.05rem 1.15rem', display: 'flex', flexDirection: 'column', gap: '0.8rem', flex: 1 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                Where should we deliver?
              </h2>
              <p style={{ margin: '0.15rem 0 0', fontSize: '0.76rem', color: 'var(--q-text-muted)' }}>
                Choose your saved address or add a new one
              </p>
            </div>

            {addresses.length === 0 ? (
              <div style={{ padding: '1rem', borderRadius: 12, border: '1px dashed var(--q-border-strong)', textAlign: 'center', fontSize: '0.82rem', color: 'var(--q-text-muted)' }}>
                No delivery address saved yet. Add one below to continue.
              </div>
            ) : (
              <div className="q-checkout-addr-grid">
                {addresses.map((addr) => {
                  const id = addr.id || addr._id || '';
                  const isSelected = id === selectedAddrId;
                  return (
                    <div
                      key={id || addr.addressLine1}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedAddress(addr)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedAddress(addr); }}
                      className={`q-profile-addr-card${isSelected ? ' q-profile-addr-card--current' : ''}`}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', marginBottom: '0.35rem' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.8rem', fontWeight: 700, color: 'var(--q-text-heading)' }}>
                          <Home size={13} style={{ color: isSelected ? 'var(--q-purple)' : 'var(--q-text-muted)' }} />
                          <span>{addr.label || 'Home'}</span>
                        </span>
                        {(isSelected || addr.isDefault) && (
                          <span className="q-profile-current-tag">{isSelected ? 'Current' : 'Default'}</span>
                        )}
                      </div>
                      <p style={{ margin: 0, fontSize: '0.75rem', lineHeight: 1.45, color: 'var(--q-text-body)' }}>
                        {formatAddress(addr)}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              className="q-profile-add-addr-btn"
              onClick={() => setAddressModalOpen(true)}
            >
              <Plus size={14} />
              <span>Add a New Delivery Address</span>
            </button>

            {selectedAddress && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.74rem', color: 'var(--q-success)', fontWeight: 600, marginTop: 'auto' }}>
                <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  Confirmed: {formatAddress(selectedAddress)}
                </span>
              </div>
            )}
          </section>
        </div>

        {/* Column 2: Select Payment Method Card (customer.pdf pp. 7–8) */}
        <section className="q-card" style={{ padding: '1.1rem 1.2rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
              Select Payment Method
            </h2>
            <p style={{ margin: '0.15rem 0 0', fontSize: '0.76rem', color: 'var(--q-text-muted)' }}>
              Choose how you would like to pay for your order
            </p>
          </div>

          <div style={{ display: 'grid', gap: '0.65rem' }}>
            {allowOnline && (
              <label
                className={`q-payment-option ${paymentMethod === 'upi' ? 'selected' : ''}`}
                style={{ padding: '0.85rem 0.95rem', borderRadius: 12 }}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="upi"
                  checked={paymentMethod === 'upi'}
                  onChange={() => setPaymentMethod('upi')}
                  style={{ marginTop: 3 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.88rem' }}>Pay Online</strong>
                    <span className="q-profile-current-tag" style={{ textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      RECOMMENDED
                    </span>
                  </div>
                  <p style={{ margin: '0.2rem 0 0.5rem', fontSize: '0.74rem', color: 'var(--q-text-muted)' }}>
                    Official Razorpay Method · Instant &amp; 100% Secure
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.32rem' }}>
                    <span className="q-checkout-pay-chip">Google Pay</span>
                    <span className="q-checkout-pay-chip">PhonePe</span>
                    <span className="q-checkout-pay-chip">Paytm</span>
                    <span className="q-checkout-pay-chip">Credit/Debit Cards</span>
                    <span className="q-checkout-pay-chip">Net Banking</span>
                    <span className="q-checkout-pay-chip">Wallets</span>
                  </div>
                  <p style={{ margin: '0.45rem 0 0', fontSize: '0.72rem', color: 'var(--q-text-muted)' }}>
                    Clicking Pay opens secure Razorpay screen.
                  </p>
                </div>
              </label>
            )}

            {allowCash && (
              <>
                <label
                  className={`q-payment-option ${paymentMethod === 'cash' ? 'selected' : ''}`}
                  style={{ padding: '0.8rem 0.95rem', borderRadius: 12, alignItems: 'center' }}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="cash"
                    checked={paymentMethod === 'cash'}
                    onChange={() => setPaymentMethod('cash')}
                  />
                  <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.86rem' }}>Cash on Delivery (COD)</strong>
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '0.16rem 0.5rem', borderRadius: 9999, background: 'var(--q-pending-bg)', color: 'var(--q-pending)' }}>
                      No Extra Charge
                    </span>
                  </div>
                </label>

                {paymentMethod === 'cash' && (
                  <div
                    style={{
                      padding: '0.8rem 0.9rem',
                      borderRadius: 12,
                      border: '1px solid var(--q-border)',
                      background: 'var(--q-bg-subtle, rgba(148, 163, 184, 0.08))',
                      display: 'grid',
                      gap: '0.55rem',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.8rem', color: 'var(--q-text-heading)' }}>
                        COD Email OTP Verification
                      </strong>
                      {codVerificationToken && (
                        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#10b981' }}>
                          ✓ Verified
                        </span>
                      )}
                    </div>

                    {!codVerificationToken && (
                      <>
                        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <input
                            type="email"
                            value={codEmail}
                            onChange={(e) => setCodEmail(e.target.value)}
                            placeholder="Enter email for COD OTP"
                            aria-label="Email for COD OTP"
                            style={{
                              flex: '1 1 180px',
                              padding: '0.45rem 0.65rem',
                              borderRadius: 8,
                              border: '1px solid var(--q-border)',
                              background: 'var(--q-surface)',
                              color: 'var(--q-text-heading)',
                              fontSize: '0.82rem',
                            }}
                          />
                          <button
                            type="button"
                            disabled={codOtpBusy}
                            onClick={() => void handleSendCodOtp()}
                            className="q-btn-secondary"
                            style={{ padding: '0.45rem 0.75rem', fontSize: '0.78rem', fontWeight: 700 }}
                          >
                            {codOtpBusy ? 'Sending…' : codOtpSent ? 'Resend OTP' : 'Send OTP'}
                          </button>
                        </div>

                        {codOtpSent && (
                          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={codOtp}
                              onChange={(e) => setCodOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              placeholder="6-digit OTP"
                              aria-label="6-digit COD OTP"
                              style={{
                                flex: '1 1 130px',
                                padding: '0.45rem 0.65rem',
                                borderRadius: 8,
                                border: '1px solid var(--q-border)',
                                background: 'var(--q-surface)',
                                color: 'var(--q-text-heading)',
                                fontSize: '0.84rem',
                                letterSpacing: '3px',
                              }}
                            />
                            <button
                              type="button"
                              disabled={codOtpBusy || codOtp.length !== 6}
                              onClick={() => void handleVerifyCodOtp()}
                              className="q-btn-primary"
                              style={{ padding: '0.45rem 0.8rem', fontSize: '0.78rem', fontWeight: 700 }}
                            >
                              {codOtpBusy ? 'Verifying…' : 'Verify OTP'}
                            </button>
                          </div>
                        )}
                      </>
                    )}

                    {codOtpMsg && (
                      <p style={{ margin: 0, fontSize: '0.75rem', color: codVerificationToken ? '#10b981' : 'var(--q-text-muted)' }}>
                        {codOtpMsg}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            {allowDoorstepUpi && (
              <label
                className={`q-payment-option ${paymentMethod === 'doorstep_upi' ? 'selected' : ''}`}
                style={{ padding: '0.8rem 0.95rem', borderRadius: 12, alignItems: 'center' }}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="doorstep_upi"
                  checked={paymentMethod === 'doorstep_upi'}
                  onChange={() => setPaymentMethod('doorstep_upi')}
                />
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '0.86rem' }}>Doorstep UPI (Pay upon Arrival)</strong>
                  <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '0.16rem 0.5rem', borderRadius: 9999, background: 'var(--q-pending-bg)', color: 'var(--q-pending)' }}>
                    Popular
                  </span>
                </div>
              </label>
            )}

            <p style={{ margin: '0.15rem 0 0', fontSize: '0.73rem', color: 'var(--q-text-muted)' }}>
              Pay at your doorstep via Cash or UPI QR. Online prepaid payment will be enabled once our payment gateway is live.
            </p>
          </div>
        </section>

        {/* Column 3: Order Summary + Quicky Buyer Guarantee (customer.pdf pp. 7–8) */}
        <aside className="q-card q-checkout-summary-col" style={{ padding: '1.15rem 1.25rem', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.85rem' }}>
            <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
              Order Summary
            </h2>
            <span style={{ fontSize: '0.76rem', color: 'var(--q-text-muted)', fontWeight: 600 }}>
              {totalUnitCount} {totalUnitCount === 1 ? 'Item' : 'Items'}
            </span>
          </div>

          <div style={{ display: 'grid', gap: '0.65rem', paddingBottom: '0.85rem', borderBottom: '1px solid var(--q-border)' }}>
            {checkoutItems.map((item) => (
              <div key={`${item.productId}-${item.variantId ?? 'base'}`} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.65rem', fontSize: '0.84rem' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, color: 'var(--q-text-heading)' }}>
                    {item.name}
                  </div>
                  <div style={{ fontSize: '0.73rem', color: 'var(--q-text-muted)' }}>
                    Qty: {item.quantity} • {item.category}
                  </div>
                </div>
                <strong style={{ whiteSpace: 'nowrap', color: 'var(--q-text-heading)' }}>{formatINR(item.lineTotalPaise)}</strong>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gap: '0.5rem', padding: '0.85rem 0', borderBottom: '1px solid var(--q-border)', fontSize: '0.84rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--q-text-body)' }}>Items Subtotal</span>
              <strong>{formatINR(itemsSubtotalPaise)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
              <div>
                <span style={{ color: 'var(--q-text-body)', display: 'block' }}>Delivery Charge</span>
                {deliveryCalcSuccess && (
                  <small style={{ color: 'var(--q-text-muted)', fontSize: '0.72rem' }}>
                    {deliveryCalcSuccess.shopCount > 1
                      ? `1 combined charge for ${deliveryCalcSuccess.shopCount} shops • Farthest: ${deliveryCalcSuccess.farthestShopDistanceKm} km (${deliveryCalcSuccess.applicableSlabLabel})`
                      : `${deliveryCalcSuccess.farthestShopDistanceKm} km • ${deliveryCalcSuccess.applicableSlabLabel}`}
                  </small>
                )}
              </div>
              <strong style={{ color: deliveryFeePaise === null && !quoteLoading ? 'var(--q-error)' : undefined, whiteSpace: 'nowrap' }}>
                {quoteLoading
                  ? 'Calculating…'
                  : deliveryFeePaise !== null
                    ? deliveryFeePaise === 0
                      ? 'Free'
                      : formatINR(deliveryFeePaise)
                    : 'Unavailable'}
              </strong>
            </div>
          </div>

          {quoteError && !quoteLoading && (
            <div className="q-alert q-alert-error" style={{ marginTop: '0.75rem', fontSize: '0.78rem' }} role="alert">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1 }}>
                <div>{quoteError}</div>
                <button
                  type="button"
                  className="q-btn q-btn-secondary q-btn-sm"
                  style={{ marginTop: '0.45rem' }}
                  onClick={() => setQuoteRefreshTick((t) => t + 1)}
                >
                  <RefreshCw size={12} />
                  <span>Recalculate Delivery Charge</span>
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '0.9rem 0' }}>
            <strong style={{ fontSize: '0.94rem' }}>Total Payable</strong>
            <strong style={{ fontSize: '1.25rem', color: 'var(--q-price-accent)' }}>
              {totalPayablePaise !== null ? formatINR(totalPayablePaise) : '—'}
            </strong>
          </div>

          <div style={{ marginTop: 'auto', paddingTop: '0.85rem', borderTop: '1px solid var(--q-border)', display: 'grid', gap: '0.45rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.76rem', color: 'var(--q-text-body)', lineHeight: 1.45 }}>
              <ShieldCheck size={16} style={{ color: 'var(--q-pending)', flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong style={{ color: 'var(--q-text-heading)' }}>Quicky Buyer Guarantee:</strong> Authentic local products from verified neighborhood shops with safe doorstep delivery.
              </div>
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--q-text-muted)', textAlign: 'right' }}>
              <Link to="/cart" style={{ color: 'var(--q-purple)', fontWeight: 700, textDecoration: 'none' }}>
                Edit Cart →
              </Link>
            </div>
          </div>
        </aside>

        {/* Bottom Primary CTA Row — Full-width across Columns 1 & 2 on Desktop, full-width on Mobile */}
        <div className="q-checkout-cta-row">
          <button
            type="submit"
            className="q-btn q-btn-primary q-btn-lg q-btn-full"
            style={{ padding: '0.85rem 1.4rem', fontSize: '0.96rem' }}
            disabled={!canPlaceOrder}
          >
            {submitting || quoteLoading ? <RefreshCw size={17} className="animate-spin" /> : <Zap size={17} />}
            <span>
              {submitting
                ? 'Placing Order…'
                : quoteLoading
                  ? 'Calculating Delivery Charge…'
                  : totalPayablePaise === null
                    ? 'Delivery Charge Required to Place Order'
                    : paymentMethod === 'upi'
                      ? `Pay ${formatINR(totalPayablePaise)} Online`
                      : `Place Order • ${formatINR(totalPayablePaise)}`}
            </span>
          </button>
        </div>
      </div>

      {/* Add / Edit Delivery Address Modal */}
      {addressModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add a New Delivery Address"
          className="q-modal-backdrop"
          onClick={() => setAddressModalOpen(false)}
        >
          <div className="q-modal-panel" onClick={(e) => e.stopPropagation()}>
            <AddressBook
              addresses={addresses}
              serviceLocalities={serviceArea?.serviceableLocalities ?? []}
              customerName={customerName || user.name || ''}
              customerPhone={user.phoneE164 || user.phone || ''}
              selectedAddressId={selectedAddrId}
              initialMode="add"
              embeddedInModal
              onCloseModal={() => setAddressModalOpen(false)}
              onSelect={(addr) => setSelectedAddress(addr)}
              onChanged={async () => {
                const updated = await api.addresses();
                setAddresses(updated);
                if (!selectedAddress && updated[0]) setSelectedAddress(updated[0]);
              }}
            />
          </div>
        </div>
      )}
    </form>
  );
}
