import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { api, resolveProductImageUrl } from '../../api';
import type { Order, User, PartnerProfile } from '../../types';
import { SwipeToConfirmSlider } from './SwipeToConfirmSlider';
import { DynamicUpiQrModal } from './DynamicUpiQrModal';
import { HubRemittanceModal } from './HubRemittanceModal';
import { RiderOrderStatusPanel } from './RiderOrderStatusPanel';
import { DeliveryFailureReportModal } from '../../DeliveryEscalationSystem';
import { DeliveryPartnerPaySlipPanel } from '../../ReturnDisputeSystem';
import { QuickyLogo } from '../quicky/QuickyLogo';
import { QuickyThemeToggle } from '../quicky/QuickyPrimitives';
import './deliveryDashboard.css';

function resolveTripPayoutRupees(order: Order | null | undefined): string {
  if (!order) return '15.00';
  const paise =
    typeof order.deliveryPartnerPayoutPaise === 'number' && order.deliveryPartnerPayoutPaise > 0
      ? order.deliveryPartnerPayoutPaise
      : Math.max(1500, (order.deliveryFeePaise || 2000) - 500);
  return (paise / 100).toFixed(2);
}

interface DeliveryPartnerCockpitProps {
  user: User;
  onSignOut: () => void | Promise<void>;
  initialTab?: 'focus' | 'status' | 'all' | 'history' | 'payslip';
}

export const DeliveryPartnerCockpit: React.FC<DeliveryPartnerCockpitProps> = ({
  user,
  onSignOut,
  initialTab = 'focus',
}) => {
  const [activeTab, setActiveTab] = useState<'focus' | 'status' | 'all' | 'history' | 'payslip'>(initialTab);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [historyOrders, setHistoryOrders] = useState<Order[]>([]);
  const [profile, setProfile] = useState<PartnerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [updatingDuty, setUpdatingDuty] = useState(false);

  // Active delivery state & modals
  const [deliveryOtpInput, setDeliveryOtpInput] = useState('');
  const [selectedPaymentMode, setSelectedPaymentMode] = useState<'cash' | 'upi_qr'>('cash');
  const [cashConfirmed, setCashConfirmed] = useState(false);
  const [showUpiModal, setShowUpiModal] = useState(false);
  const [reportingIssueOrder, setReportingIssueOrder] = useState<Order | null>(null);
  const [showRemittanceModal, setShowRemittanceModal] = useState(false);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [citySupportPhone, setCitySupportPhone] = useState('');
  const [completedStopIndexes, setCompletedStopIndexes] = useState<number[]>([]);

  // Theme state synced with global Quicky light/dark theme
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme || localStorage.getItem('quicky-theme') || 'dark');
  const handleSetTheme = useCallback((next: string) => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('quicky-theme', next);
    } catch {
      // ignore storage errors
    }
  }, []);

  // GPS Telemetry stream
  const [gpsStreamState, setGpsStreamState] = useState<'GPS_STREAM_ACTIVE' | 'GPS_STREAM_INACTIVE' | 'GPS_PERMISSION_DENIED'>('GPS_STREAM_INACTIVE');
  const [gpsLastSyncedAt, setGpsLastSyncedAt] = useState<string>('');
  const [actionBusy, setActionBusy] = useState(false);
  const [emergencyNote, setEmergencyNote] = useState('');
  const watchIdRef = useRef<number | null>(null);
  const isExecutingTransitionRef = useRef(false);

  // Load partner data
  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [assigned, history, prof, area] = await Promise.all([
        api.partnerOrders(),
        api.partnerOrderHistory(),
        api.partnerProfile(),
        api.serviceArea().catch(() => null),
      ]);
      setOrders(assigned);
      setHistoryOrders(history);
      setProfile(prof);
      if (area?.phone) setCitySupportPhone(area.phone);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to load delivery assignments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Auto-dismiss transient success banners
  useEffect(() => {
    if (!successMsg) return;
    const t = window.setTimeout(() => setSuccessMsg(''), 4000);
    return () => window.clearTimeout(t);
  }, [successMsg]);

  const activeDeliveries = useMemo(
    () =>
      orders.filter((o) => {
        const rr = o.activeReturnRequest || o.returnRequest;
        const receiptConfirmedInHistory = (o.statusHistory ?? []).some(
          (h) =>
            h.status === 'return_delivered_to_seller' &&
            typeof h.note === 'string' &&
            /confirmed physical receipt|pressed received|seller received/i.test(h.note),
        );
        if (
          [
            'delivery_partner_assigned',
            'out_for_pickup',
            'picked_up',
            'out_for_delivery',
            'return_partner_assigned',
            'return_picked_up',
            'return_seller_refused',
          ].includes(o.fulfilmentStatus)
        ) {
          return true;
        }
        if (o.fulfilmentStatus === 'return_delivered_to_seller') {
          return (
            !rr?.sellerReceiptConfirmed &&
            !o.returnRequest?.sellerReceiptConfirmed &&
            !(o as any).rtoSellerReceiptConfirmed &&
            !receiptConfirmedInHistory
          );
        }
        return false;
      }),
    [orders],
  );

  // Current primary active delivery (strictly from activeDeliveries — never re-shows completed/finished tasks)
  const activeDelivery = useMemo(() => {
    if (selectedOrderId) {
      const picked = activeDeliveries.find(
        (o) => (o.taskKey || o._id) === selectedOrderId || o._id === selectedOrderId,
      );
      if (picked) return picked;
    }
    return activeDeliveries[0];
  }, [activeDeliveries, selectedOrderId]);

  const INACTIVE_ITEM_STATUSES = useMemo(
    () => new Set(['rejected', 'confirmation_timeout', 'cancelled']),
    [],
  );

  // Active parcel items only (strictly excludes rejected, timed-out, or cancelled items on forward deliveries;
  // reverse pickups are already scoped to the exact returned product on the backend)
  const activeParcelItems = useMemo(() => {
    if (!activeDelivery) return [];
    if (activeDelivery.fulfilmentStatus?.startsWith('return_')) {
      return activeDelivery.items ?? [];
    }
    const cancelledSellerIds = new Set(
      (activeDelivery.subOrders ?? [])
        .filter((s) => s.prepStatus === 'cancelled' && s.sellerId)
        .map((s) => String(s.sellerId)),
    );
    return (activeDelivery.items ?? []).filter((item) => {
      const status = (item as { itemStatus?: string }).itemStatus || '';
      if (INACTIVE_ITEM_STATUSES.has(status)) return false;
      if (item.sellerId && cancelledSellerIds.has(String(item.sellerId))) return false;
      return true;
    });
  }, [activeDelivery, INACTIVE_ITEM_STATUSES]);

  const excludedParcelItems = useMemo(() => {
    if (!activeDelivery || activeDelivery.fulfilmentStatus?.startsWith('return_')) return [];
    const activeSet = new Set(activeParcelItems);
    return (activeDelivery.items ?? []).filter((item) => !activeSet.has(item));
  }, [activeDelivery, activeParcelItems]);

  // Derived multi-stop pickup manifest for current delivery (strictly excludes cancelled sellers & rejected items)
  const effectivePickupStops = useMemo(() => {
    if (!activeDelivery) return [];
    const cancelledSellerIds = new Set(
      (activeDelivery.subOrders ?? [])
        .filter((s) => s.prepStatus === 'cancelled' && s.sellerId)
        .map((s) => String(s.sellerId)),
    );
    const activeProductKeys = new Set(
      activeParcelItems.map((it) => `${it.sellerId ? String(it.sellerId) : ''}:${it.productName}`),
    );
    if (activeDelivery.pickupStops && activeDelivery.pickupStops.length > 0) {
      return activeDelivery.pickupStops
        .filter((stop) => !(stop.sellerId && cancelledSellerIds.has(String(stop.sellerId))))
        .map((stop) => {
          if (!Array.isArray(stop.items) || activeParcelItems.length === 0) return stop;
          const filteredItems = stop.items.filter((it) =>
            activeProductKeys.has(`${stop.sellerId ? String(stop.sellerId) : ''}:${it.productName}`) ||
            activeProductKeys.has(`:${it.productName}`),
          );
          return { ...stop, items: filteredItems };
        })
        .filter((stop) => !Array.isArray(stop.items) || stop.items.length > 0);
    }
    if (activeDelivery.sellerPickup) {
      return [
        {
          stopIndex: 1,
          sellerName: activeDelivery.sellerPickup.sellerName || 'Primary Seller',
          address: activeDelivery.sellerPickup.address || 'Seller Workshop',
          city: activeDelivery.sellerPickup.city || 'Damoh',
          phoneE164: activeDelivery.sellerPickup.phoneE164,
          latitude: activeDelivery.sellerPickup.latitude ?? 23.8388,
          longitude: activeDelivery.sellerPickup.longitude ?? 79.4422,
          items: activeParcelItems.map((it) => ({ productName: it.productName, quantity: it.quantity })),
          pickedUp: false,
        },
      ];
    }
    return [];
  }, [activeDelivery, activeParcelItems]);

  // GPS Battery-Optimized Broadcast
  useEffect(() => {
    const activeId = activeDelivery?._id;
    const status = activeDelivery?.fulfilmentStatus;
    const isTransitActive = Boolean(
      activeId &&
        [
          'delivery_partner_assigned',
          'out_for_pickup',
          'picked_up',
          'out_for_delivery',
          'return_partner_assigned',
          'return_picked_up',
        ].includes(status || ''),
    );

    if (!isTransitActive || !activeId) {
      setGpsStreamState('GPS_STREAM_INACTIVE');
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    setGpsStreamState('GPS_STREAM_ACTIVE');
    let cancelled = false;
    let lastPingTime = 0;

    const throttledPing = async (lat: number, lng: number) => {
      const now = Date.now();
      if (cancelled || now - lastPingTime < 10000) return; // Adaptive 10s battery throttle
      lastPingTime = now;
      try {
        await api.broadcastPartnerOrderLocation(activeId, lat, lng);
        if (!cancelled) {
          setGpsStreamState('GPS_STREAM_ACTIVE');
          setGpsLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        }
      } catch {
        // Ignore transient mobile network drops
      }
    };

    if (navigator.geolocation) {
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => void throttledPing(pos.coords.latitude, pos.coords.longitude),
        (err) => {
          if (!cancelled && err.code === err.PERMISSION_DENIED) {
            setGpsStreamState('GPS_PERMISSION_DENIED');
          }
        },
        { enableHighAccuracy: false, maximumAge: 10000, timeout: 8000 },
      );
    } else {
      setGpsStreamState('GPS_PERMISSION_DENIED');
    }

    return () => {
      cancelled = true;
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [activeDelivery?._id, activeDelivery?.fulfilmentStatus]);

  // Shift & Cash Ledger Totals
  const shiftMetrics = useMemo(() => {
    const todayStr = new Date().toDateString();
    const completedToday = historyOrders.filter((o) => {
      const deliveredTime = [...(o.statusHistory ?? [])].reverse().find((h) => ['delivered', 'completed'].includes(h.status))?.changedAt;
      return deliveredTime ? new Date(deliveredTime).toDateString() === todayStr : false;
    });

    let cashInHandPaise = 0;
    let doorstepUpiPaise = 0;
    let todayEarningsPaise = 0;

    for (const o of completedToday) {
      const tripPayout =
        o.deliveryPartnerPayoutPaise ??
        Math.max(1500, (o.deliveryFeePaise || 2000) - 500);
      todayEarningsPaise += tripPayout;
      if (o.doorstepPayment?.remittedToCityAdmin === true) {
        continue; // Already settled with City Admin!
      }
      if (o.paymentMethod === 'cash' || o.doorstepPayment?.mode === 'cash') {
        cashInHandPaise += o.totalPaise || 0;
      } else if (o.doorstepPayment?.mode === 'upi_qr') {
        doorstepUpiPaise += o.totalPaise || 0;
      }
    }

    const authoritativeCashInHandPaise =
      typeof profile?.unremittedCashPaise === 'number' ? profile.unremittedCashPaise : cashInHandPaise;

    return {
      completedCount: completedToday.length,
      todayEarningsRupees: (todayEarningsPaise / 100).toFixed(2),
      cashInHandRupees: (authoritativeCashInHandPaise / 100).toFixed(2),
      doorstepUpiRupees: (doorstepUpiPaise / 100).toFixed(2),
    };
  }, [historyOrders, profile?.unremittedCashPaise]);

  // Poll live order updates every 6s when waiting on Seller receipt or active tasks so completed tasks clear immediately
  useEffect(() => {
    if (activeDeliveries.length === 0) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !isExecutingTransitionRef.current) {
        void loadData();
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [activeDeliveries.length, loadData]);

  // Poll live settlement status while Hub Remittance Modal is open so desk settlement reflects immediately
  useEffect(() => {
    if (!showRemittanceModal) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [showRemittanceModal, loadData]);

  // Duty Toggle (Online / Offline)
  const toggleDuty = async (nextOnline: boolean) => {
    if (!nextOnline && activeDeliveries.length > 0) {
      setError(
        `🔒 Cannot Go Offline: You have ${activeDeliveries.length} active ${activeDeliveries.length === 1 ? 'delivery' : 'deliveries'} in progress. Complete your delivery first so live GPS tracking stays active.`,
      );
      return;
    }
    if (!nextOnline && parseFloat(shiftMetrics.cashInHandRupees) > 0) {
      // Re-verify live server cash balance first in case City Admin just settled cash at the Hub desk
      const latestProfile = await api.partnerProfile().catch(() => null);
      if (latestProfile) setProfile(latestProfile);
      const liveUnremittedPaise = latestProfile?.unremittedCashPaise ?? Math.round(parseFloat(shiftMetrics.cashInHandRupees) * 100);
      if (liveUnremittedPaise > 0) {
        setError(`🔒 Cannot Go Offline: You currently hold ₹${(liveUnremittedPaise / 100).toFixed(2)} in unremitted cash in hand. Per Quicky Hub protocol, all cash must be deposited at the City Admin Hub (using your Handshake PIN) or remitted via UPI before ending your shift.`);
        setShowRemittanceModal(true);
        return;
      }
    }
    setUpdatingDuty(true);
    setError('');
    setSuccessMsg('');
    try {
      await api.updatePartnerAvailability({
        isOnline: nextOnline,
        availabilityStatus: nextOnline ? 'available' : 'offline',
      });
      setSuccessMsg(nextOnline ? '🟢 You are now ONLINE & AVAILABLE for assignments.' : '🔴 You are now OFFLINE.');
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change online status.');
    } finally {
      setUpdatingDuty(false);
    }
  };

  // Status transitions
  const executeStatusTransition = async (
    targetStatus:
      | 'out_for_pickup'
      | 'picked_up'
      | 'out_for_delivery'
      | 'delivered'
      | 'return_picked_up'
      | 'return_delivered_to_seller',
    extraParams?: {
      deliveryOtp?: string;
      paymentMode?: 'cash' | 'upi_qr' | 'prepaid_online';
      upiUtr?: string;
      note?: string;
    },
  ) => {
    if (!activeDelivery || isExecutingTransitionRef.current) return;
    isExecutingTransitionRef.current = true;
    setError('');
    setSuccessMsg('');
    try {
      const activeRr = activeDelivery.activeReturnRequest || activeDelivery.returnRequest;
      const activeReturnId =
        targetStatus === 'return_picked_up' || targetStatus === 'return_delivered_to_seller'
          ? (activeRr?._id || activeRr?.returnRequestId)
          : undefined;
      await api.updatePartnerOrderStatus(
        activeDelivery._id,
        targetStatus,
        extraParams?.note,
        true,
        extraParams?.deliveryOtp,
        extraParams?.paymentMode,
        extraParams?.upiUtr,
        activeReturnId,
      );

      setDeliveryOtpInput('');
      setCashConfirmed(false);

      if (targetStatus === 'delivered') {
        setSelectedOrderId('');
        setSuccessMsg(`✓ Order #${activeDelivery.orderReference} DELIVERED & payment settled successfully! Moved to History.`);
      } else if (targetStatus === 'return_delivered_to_seller') {
        setSelectedOrderId('');
        setSuccessMsg(`✓ Return ${activeRr?.returnRequestId || `#${activeDelivery.orderReference}`} handed over to Seller! Waiting for Seller to press Received.`);
      } else {
        setSuccessMsg(`✓ Order updated to ${targetStatus.replaceAll('_', ' ').toUpperCase()}`);
      }

      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update order status.');
    } finally {
      isExecutingTransitionRef.current = false;
    }
  };

  const handleUnassignActive = async () => {
    if (!activeDelivery || actionBusy) return;
    const confirmed = window.confirm(
      `Release assignment #${activeDelivery.orderReference} ("Unassign Me")?\n\n` +
        '• This does NOT cancel the customer order.\n' +
        '• Your active assignment will be removed and Quicky will automatically search for another available nearby Delivery Partner (or alert City Admin if none is available).\n' +
        '• For post-pickup emergencies, use the Emergency button instead.',
    );
    if (!confirmed) return;
    setActionBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await api.unassignPartnerOrder(activeDelivery._id, 'Partner selected Unassign Me before pickup');
      setSelectedOrderId('');
      setSuccessMsg(res.message);
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not unassign order.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReportPickupFailure = async (shopName?: string) => {
    if (!activeDelivery || actionBusy) return;
    setActionBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await api.reportPartnerPickupFailure(activeDelivery._id, {
        reason: 'Seller unable to hand over confirmed product.',
        ...(shopName ? { affectedShopName: shopName } : {}),
      });
      setSuccessMsg(res.message);
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not report pickup failure.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendEmergencyAlert = async () => {
    if (!activeDelivery || actionBusy) return;
    setActionBusy(true);
    setError('');
    try {
      const res = await api.reportPartnerEmergency(
        activeDelivery._id,
        emergencyNote.trim() || 'Delivery partner triggered SOS emergency escalation.',
      );
      setSuccessMsg(res.message);
      setEmergencyNote('');
      setShowEmergencyModal(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to send emergency alert.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleManualGpsSync = () => {
    if (activeDelivery && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            await api.broadcastPartnerOrderLocation(activeDelivery._id, pos.coords.latitude, pos.coords.longitude);
            setGpsStreamState('GPS_STREAM_ACTIVE');
            setGpsLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
          } catch {
            // handled by loadData
          }
        },
        () => setGpsStreamState('GPS_PERMISSION_DENIED'),
        { enableHighAccuracy: false, timeout: 8000 },
      );
    }
    void loadData();
  };

  const isOnline = profile?.isOnline ?? true;

  function activeOrdersCount(_items: Order[]): number {
    return activeDeliveries.length;
  }

  const isReverseOrder = activeDelivery?.fulfilmentStatus?.startsWith('return_');
  const isPrepaid = Boolean(activeDelivery?.paymentStatus === 'confirmed' && activeDelivery?.paymentMethod !== 'cash');
  const amountToCollect = isPrepaid ? 0 : ((activeDelivery?.totalPaise || 0) / 100);

  // Active step calculation
  const isPickupStage = activeDelivery && ['delivery_partner_assigned', 'out_for_pickup'].includes(activeDelivery.fulfilmentStatus);
  const isDropStage = activeDelivery && ['picked_up', 'out_for_delivery'].includes(activeDelivery.fulfilmentStatus);

  return (
    <div className="dp-shell">
      {/* Quicky Delivery Partner Header (Dual Light/Dark Theme) */}
      <header className="dp-header">
        <div className="dp-header-inner">
          <div className="dp-brand-group">
            <div className="dp-logo-stack">
              <QuickyLogo theme={theme} height={26} />
              <span className="dp-logo-sub">DELIVERY PARTNER</span>
            </div>
            <div
              className="dp-partner-meta"
              onClick={() => setShowProfileModal(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setShowProfileModal(true); }}
              style={{ cursor: 'pointer' }}
              title="View your verified Delivery Partner profile (read-only)"
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '0.92rem', letterSpacing: '-0.01em', color: 'var(--dp-header-text)' }}>
                  {profile?.name || user.name || 'Delivery Partner'}
                </strong>
                <span style={{ fontSize: '0.73rem', color: 'var(--dp-header-muted)', fontWeight: 600 }}>
                  ({user.phone || user.phoneE164 || profile?.phoneE164})
                </span>
                <span
                  style={{
                    fontSize: '0.66rem',
                    backgroundColor: '#16a34a',
                    color: '#ffffff',
                    fontWeight: 800,
                    padding: '0.12rem 0.48rem',
                    borderRadius: '999px',
                  }}
                >
                  ✓ Fleet
                </span>
              </div>
              <small style={{ fontSize: '0.72rem', color: 'var(--dp-header-muted)', fontWeight: 600 }}>
                {profile?.assignedCity || 'Damoh'} Operations Hub
              </small>
            </div>
          </div>

          <div className="dp-header-actions">
            <QuickyThemeToggle theme={theme} onChange={handleSetTheme} />
            {/* Emergency Escalation Button (PRD §10 — Direct City Admin Contact) */}
            <button
              type="button"
              onClick={() => setShowEmergencyModal(true)}
              style={{
                padding: '0.36rem 0.65rem',
                borderRadius: '999px',
                border: '1px solid rgba(254, 202, 202, 0.7)',
                backgroundColor: '#dc2626',
                color: '#ffffff',
                fontSize: '0.72rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.28rem',
                boxShadow: '0 2px 8px rgba(220, 38, 38, 0.35)',
              }}
              title="Emergency — Contact City Admin immediately"
            >
              <span>🚨</span>
              <span>SOS</span>
            </button>

            {/* Duty Switch Button with Beacon */}
            <button
              type="button"
              disabled={updatingDuty}
              onClick={() => void toggleDuty(!isOnline)}
              title={
                isOnline && activeDeliveries.length > 0
                  ? 'Locked online while an active delivery is in progress (keeps GPS tracking live)'
                  : isOnline
                    ? 'Switch to Offline'
                    : 'Switch to Online'
              }
              style={{
                padding: '0.38rem 0.85rem',
                borderRadius: '999px',
                border: 'none',
                backgroundColor: isOnline ? '#16a34a' : '#475569',
                color: '#ffffff',
                fontSize: '0.74rem',
                fontWeight: 800,
                cursor: updatingDuty ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.42rem',
                boxShadow: isOnline ? '0 0 12px rgba(22, 163, 74, 0.45)' : 'none',
                transition: 'all 0.25s ease',
              }}
            >
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: isOnline ? '#bbf7d0' : '#cbd5e1',
                  boxShadow: isOnline ? '0 0 6px #86efac' : 'none',
                  display: 'inline-block',
                }}
              />
              {isOnline ? (activeDeliveries.length > 0 ? 'ONLINE · ON TRIP' : 'ONLINE') : 'OFFLINE'}
            </button>

            <button
              type="button"
              onClick={() => void onSignOut()}
              className="dp-exit-btn"
              title="Sign out"
            >
              Exit
            </button>
          </div>
        </div>
      </header>

      {loading && (
        <div style={{ textAlign: 'center', padding: '0.85rem', color: 'var(--dp-accent)', fontWeight: 800, fontSize: '0.86rem', background: 'var(--dp-section)', borderBottom: '1px solid var(--dp-border)' }}>
          ⚡ Syncing live Quicky dispatch &amp; GPS telemetry…
        </div>
      )}

      {/* Main Container */}
      <main className="dp-main">
        {showEmergencyModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Emergency City Admin Escalation"
            onClick={() => setShowEmergencyModal(false)}
            className="dp-modal-backdrop"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="dp-modal-panel"
              style={{ borderColor: '#ef4444', display: 'grid', gap: '0.85rem' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: '1.05rem', color: '#ef4444' }}>🚨 Emergency — City Admin Escalation</strong>
                <button
                  type="button"
                  onClick={() => setShowEmergencyModal(false)}
                  className="dp-btn-outline"
                  style={{ minHeight: 32, padding: '0.2rem 0.55rem' }}
                >
                  ✕
                </button>
              </div>
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--dp-text-muted)', lineHeight: 1.55 }}>
                Use Emergency escalation for vehicle breakdown, safety issues, or urgent exceptions. Only City Admin can perform emergency reassignment after acceptance.
              </p>
              {activeDelivery && (
                <>
                  <div style={{ fontSize: '0.8rem', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '10px', padding: '0.65rem 0.8rem' }}>
                    Active Assignment: <strong>#{activeDelivery.orderReference}</strong>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Briefly describe the emergency for City Admin..."
                    value={emergencyNote}
                    onChange={(e) => setEmergencyNote(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.6rem 0.75rem',
                      borderRadius: '10px',
                      border: '1px solid var(--dp-border-strong)',
                      background: 'var(--dp-section)',
                      color: 'var(--dp-text)',
                      fontSize: '0.84rem',
                      boxSizing: 'border-box',
                    }}
                  />
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleSendEmergencyAlert()}
                    style={{
                      background: '#dc2626',
                      color: '#ffffff',
                      border: 'none',
                      padding: '0.7rem 1rem',
                      borderRadius: '10px',
                      fontWeight: 800,
                      fontSize: '0.85rem',
                      cursor: actionBusy ? 'wait' : 'pointer',
                    }}
                  >
                    {actionBusy ? 'Sending Alert…' : '🚨 Send Emergency Alert to City Admin'}
                  </button>
                </>
              )}
              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                {citySupportPhone ? (
                  <a
                    href={`tel:${citySupportPhone}`}
                    style={{
                      flex: 1,
                      textAlign: 'center',
                      textDecoration: 'none',
                      background: 'var(--dp-gradient)',
                      color: '#171027',
                      padding: '0.7rem 1rem',
                      borderRadius: '10px',
                      fontWeight: 800,
                      fontSize: '0.85rem',
                    }}
                  >
                    📞 Call City Admin ({citySupportPhone})
                  </a>
                ) : (
                  <div style={{ fontSize: '0.8rem', color: '#ef4444', fontWeight: 700 }}>
                    City Admin helpline number is not configured yet in Service Area settings.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Alerts Banner */}
        {error && (
          <div style={{ padding: '0.75rem 1rem', background: 'var(--dp-surface-red)', border: '1px solid var(--dp-surface-red-border)', borderRadius: '12px', color: 'var(--dp-surface-red-text)', fontSize: '0.84rem', marginBottom: '0.9rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>⚠️</span>
              <span>{error}</span>
            </div>
            <button type="button" onClick={() => setError('')} aria-label="Dismiss error" style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 800, padding: '0 0.25rem' }}>✕</button>
          </div>
        )}
        {successMsg && (
          <div style={{ padding: '0.75rem 1rem', background: 'var(--dp-surface-green)', border: '1px solid var(--dp-surface-green-border)', borderRadius: '12px', color: 'var(--dp-surface-green-text)', fontSize: '0.84rem', marginBottom: '0.9rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>✓</span>
              <span>{successMsg}</span>
            </div>
            <button type="button" onClick={() => setSuccessMsg('')} aria-label="Dismiss notice" style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 800, padding: '0 0.25rem' }}>✕</button>
          </div>
        )}

        {/* Floating COD Guardrail Warning Banner (> ₹2,000) */}
        {parseFloat(shiftMetrics.cashInHandRupees) > 2000 && (
          <div
            style={{
              background: 'linear-gradient(135deg, #fef2f2 0%, #fee2e2 100%)',
              border: '2px solid #ef4444',
              borderRadius: '16px',
              padding: '1.15rem',
              marginBottom: '1.25rem',
              boxShadow: '0 8px 20px rgba(239, 68, 68, 0.18)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#991b1b', fontWeight: 900 }}>
              <span style={{ fontSize: '1.4rem' }}>🚨</span>
              <span style={{ fontSize: '1rem', letterSpacing: '0.01em' }}>
                COD LIMIT EXCEEDED (&gt; ₹2,000): ₹{shiftMetrics.cashInHandRupees} DUE
              </span>
            </div>
            <p style={{ margin: '0.45rem 0 0.85rem', fontSize: '0.82rem', color: '#7f1d1d', lineHeight: 1.5 }}>
              Safety Protocol: Unremitted cash has reached <strong>₹{shiftMetrics.cashInHandRupees}</strong>. New COD dispatches are paused until remitted. Deposit banknotes at the Damoh Hub desk (using your 60-second Auto-Rotating PIN) or remit online via instant UPI.
            </p>
            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowRemittanceModal(true)}
                style={{
                  background: '#dc2626',
                  color: '#ffffff',
                  border: 'none',
                  padding: '0.6rem 1.15rem',
                  borderRadius: '10px',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  boxShadow: '0 3px 8px rgba(220, 38, 38, 0.35)',
                }}
              >
                🏢 Deposit at Damoh Hub Desk
              </button>
              <button
                type="button"
                onClick={() => setShowRemittanceModal(true)}
                style={{
                  background: '#ffffff',
                  color: '#dc2626',
                  border: '1.5px solid #f87171',
                  padding: '0.6rem 1.15rem',
                  borderRadius: '10px',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                📲 Remit via Instant UPI
              </button>
            </div>
          </div>
        )}

        {/* Shift Metrics Strip - Dual-Theme Quicky Summary Cards */}
        <section className="dp-summary-grid">
          {/* Card 1: Pending Payout Balance (syncs to ₹0.00 when Super Admin marks paid) */}
          <div
            onClick={() => setActiveTab('payslip')}
            className="dp-card dp-card-mint dp-kpi-card dp-kpi-earnings"
            style={{ cursor: 'pointer' }}
          >
            <span style={{ fontSize: '1.1rem', display: 'block', marginBottom: '0.15rem' }}>💰</span>
            <small style={{ fontSize: '0.66rem', color: 'var(--dp-text-muted)', fontWeight: 800, display: 'block', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Pending Payout
            </small>
            <strong style={{ fontSize: '1.5rem', color: '#16a34a', fontWeight: 900, lineHeight: 1.2 }}>
              ₹{(((profile?.pendingPayoutPaise ?? Math.round(parseFloat(shiftMetrics.todayEarningsRupees) * 100)) || 0) / 100).toFixed(2)}
            </strong>
            <small style={{ display: 'block', fontSize: '0.64rem', color: '#16a34a', fontWeight: 700, marginTop: '0.1rem' }}>
              {(profile?.pendingPayoutPaise ?? 0) === 0 && (profile?.alreadyDisbursedPaise ?? 0) > 0
                ? `Paid ✓ (₹${((profile?.alreadyDisbursedPaise ?? 0) / 100).toFixed(2)} received)`
                : `Today: ₹${shiftMetrics.todayEarningsRupees} · Guaranteed Pay ✓`}
            </small>
          </div>

          {/* Card 2: Completed Orders */}
          <div className="dp-card dp-kpi-card">
            <span style={{ fontSize: '1.1rem', display: 'block', marginBottom: '0.15rem' }}>📦</span>
            <small style={{ fontSize: '0.66rem', color: 'var(--dp-text-muted)', fontWeight: 800, display: 'block', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Completed Today
            </small>
            <strong style={{ fontSize: '1.5rem', color: 'var(--dp-text)', fontWeight: 900, lineHeight: 1.2 }}>
              {shiftMetrics.completedCount}
            </strong>
            <small style={{ display: 'block', fontSize: '0.64rem', color: 'var(--dp-text-muted)', fontWeight: 600, marginTop: '0.1rem' }}>
              Trips Delivered
            </small>
          </div>

          {/* Card 3: Cash in Hand (Interactive Remit Trigger) */}
          <div
            onClick={() => setShowRemittanceModal(true)}
            className={`dp-card dp-kpi-card ${parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? '' : 'dp-card-mint'}`}
            style={{
              cursor: 'pointer',
              borderColor: parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? '#ef4444' : undefined,
            }}
          >
            <span style={{ fontSize: '1.1rem', display: 'block', marginBottom: '0.15rem' }}>💵</span>
            <small style={{ fontSize: '0.66rem', color: parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? '#ef4444' : 'var(--dp-text-muted)', fontWeight: 800, display: 'block', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Cash in Hand ↗
            </small>
            <div className="dp-kpi-value-row">
              <strong style={{ fontSize: '1.45rem', color: parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? '#ef4444' : 'var(--dp-text)', fontWeight: 900, lineHeight: 1.2 }}>
                ₹{shiftMetrics.cashInHandRupees}
              </strong>
              <span
                style={{
                  display: 'inline-block',
                  fontSize: '0.62rem',
                  color: parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? '#ffffff' : '#16a34a',
                  background: parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? '#dc2626' : 'rgba(22, 163, 74, 0.14)',
                  border: parseFloat(shiftMetrics.cashInHandRupees) > 2000 ? 'none' : '1px solid rgba(22, 163, 74, 0.3)',
                  padding: '0.12rem 0.45rem',
                  borderRadius: '999px',
                  fontWeight: 800,
                }}
              >
                {parseFloat(shiftMetrics.cashInHandRupees) > 0 ? 'Settle at Hub ↗' : 'All Clear ✓'}
              </span>
            </div>
          </div>
        </section>

        {/* GPS Stream Status Indicator */}
        <div className="dp-gps-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor:
                  gpsStreamState === 'GPS_STREAM_ACTIVE'
                    ? '#22c55e'
                    : gpsStreamState === 'GPS_PERMISSION_DENIED'
                      ? '#ef4444'
                      : '#94a3b8',
                display: 'inline-block',
                boxShadow: gpsStreamState === 'GPS_STREAM_ACTIVE' ? '0 0 8px #22c55e' : 'none',
              }}
            />
            <span style={{ fontWeight: 700, color: 'var(--dp-text)' }}>
              {gpsStreamState === 'GPS_STREAM_ACTIVE'
                ? `Active Transit GPS Broadcast${gpsLastSyncedAt ? ` · Last synced ${gpsLastSyncedAt}` : ''}`
                : gpsStreamState === 'GPS_PERMISSION_DENIED'
                  ? 'Location Permission Denied — Enable GPS in browser settings'
                  : 'GPS Broadcast Standby (Inactive Transit)'}
            </span>
          </div>
          <button
            type="button"
            onClick={handleManualGpsSync}
            className="dp-btn-outline"
            style={{ minHeight: 28, padding: '0.22rem 0.65rem', fontSize: '0.73rem' }}
          >
            Sync ⟳
          </button>
        </div>

        {/* Tab Switcher - Quicky Dual-Theme Pill Control */}
        <div className="dp-tabs" role="tablist" aria-label="Delivery partner sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'focus'}
            onClick={() => setActiveTab('focus')}
            className={`dp-tab ${activeTab === 'focus' ? 'active' : ''}`}
          >
            <span>⚡</span>
            <span>Active Task</span>
            <span className="dp-tab-count">{activeOrdersCount(orders)}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'status'}
            onClick={() => setActiveTab('status')}
            className={`dp-tab ${activeTab === 'status' ? 'active' : ''}`}
          >
            <span>📦</span>
            <span>Quick Status</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'all'}
            onClick={() => setActiveTab('all')}
            className={`dp-tab ${activeTab === 'all' ? 'active' : ''}`}
          >
            <span>📋</span>
            <span>All Orders</span>
            <span className="dp-tab-count">{orders.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={`dp-tab ${activeTab === 'history' ? 'active' : ''}`}
          >
            <span>📜</span>
            <span>History</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'payslip'}
            onClick={() => setActiveTab('payslip')}
            className={`dp-tab ${activeTab === 'payslip' ? 'active' : ''}`}
          >
            <span>💰</span>
            <span>Earnings &amp; Payout</span>
          </button>
        </div>

        {/* QUICK RIDER STATUS PANEL (3 ACTION BUTTONS: PICKED UP, OUT FOR DELIVERY, DELIVERED) */}
        {activeTab === 'status' && (
          <RiderOrderStatusPanel orders={orders} onRefresh={loadData} />
        )}

        {/* TAB 1: FOCUS MODE (ACTIVE DELIVERY) */}
        {activeTab === 'focus' && (
          <div>
            {!activeDelivery ? (
              <div className="dp-empty">
                <div style={{ fontSize: '2.5rem', marginBottom: '0.55rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <span aria-hidden="true">☕</span>
                  <span aria-hidden="true">🛵</span>
                </div>
                <h3 style={{ fontSize: '1.18rem', fontWeight: 900, color: 'var(--dp-text)', margin: '0.3rem 0' }}>
                  No Active Deliveries Right Now
                </h3>
                <p style={{ fontSize: '0.84rem', color: 'var(--dp-text-muted)', maxWidth: '410px', margin: '0.45rem auto 1rem', lineHeight: 1.55 }}>
                  You are currently <strong style={{ color: 'var(--dp-text)' }}>{isOnline ? 'ONLINE & READY FOR DISPATCH' : 'OFFLINE'}</strong> in {profile?.assignedCity || 'Damoh'}. When a seller marks an order ready, it will instantly alert your phone.
                </p>
                <div className="dp-signed-in-pill">
                  Signed in as: <strong style={{ color: 'var(--dp-text)' }}>{profile?.name || user.name || 'Delivery Partner'}</strong> · <strong style={{ color: 'var(--dp-text)' }}>{user.phone || user.phoneE164 || profile?.phoneE164}</strong>
                </div>
                {!isOnline && (
                  <div style={{ marginTop: '1.15rem' }}>
                    <button
                      type="button"
                      onClick={() => void toggleDuty(true)}
                      className="dp-btn-gradient"
                    >
                      Go Online Now
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div>
                {/* Multi-Order Quick Switcher when 2+ active deliveries are assigned */}
                {activeDeliveries.length > 1 && (
                  <div style={{ display: 'flex', gap: '0.45rem', overflowX: 'auto', marginBottom: '0.85rem', paddingBottom: '2px' }}>
                    {activeDeliveries.map((order, idx) => {
                      const orderKey = order.taskKey || order._id;
                      const isSelected = orderKey === (activeDelivery.taskKey || activeDelivery._id);
                      const shortRef = order.activeReturnRequest?.returnRequestId || `…${order.orderReference.slice(-6)}`;
                      return (
                        <button
                          key={orderKey}
                          type="button"
                          onClick={() => {
                            setSelectedOrderId(orderKey);
                            setDeliveryOtpInput('');
                            setCashConfirmed(false);
                          }}
                          style={{
                            flex: '0 0 auto',
                            padding: '0.45rem 0.8rem',
                            borderRadius: '10px',
                            border: isSelected ? '1.5px solid var(--dp-accent)' : '1px solid var(--dp-border)',
                            background: isSelected ? 'var(--dp-tab-active-bg)' : 'var(--dp-card)',
                            color: isSelected ? '#ffffff' : 'var(--dp-text)',
                            fontSize: '0.76rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                          }}
                        >
                          <span>#{idx + 1}</span>
                          <span style={{ opacity: 0.85, fontFamily: 'monospace' }}>{shortRef}</span>
                          <span style={{ opacity: 0.9 }}>· {order.customerName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <article
                  className="dp-card"
                  style={{
                    border: isReverseOrder ? '2px solid #ea580c' : '1.5px solid var(--dp-border-strong)',
                    padding: '1.15rem',
                    position: 'relative',
                  }}
                >
                {/* Header Tag, Payout Pill & Order Reference */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        backgroundColor: isReverseOrder ? 'var(--dp-surface-amber)' : 'var(--dp-surface-purple)',
                        color: isReverseOrder ? 'var(--dp-surface-amber-text)' : 'var(--dp-surface-purple-text)',
                        border: `1px solid ${isReverseOrder ? 'var(--dp-surface-amber-border)' : 'var(--dp-surface-purple-border)'}`,
                        padding: '0.24rem 0.6rem',
                        borderRadius: '6px',
                        fontSize: '0.72rem',
                        fontWeight: 800,
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                      }}
                    >
                      {isReverseOrder ? '🔄 RETURN PICKUP' : '📦 FORWARD DELIVERY'}
                    </span>
                    <span
                      style={{
                        backgroundColor: 'var(--dp-surface-green)',
                        color: 'var(--dp-surface-green-text)',
                        border: '1px solid var(--dp-surface-green-border)',
                        padding: '0.24rem 0.6rem',
                        borderRadius: '6px',
                        fontSize: '0.74rem',
                        fontWeight: 900,
                      }}
                    >
                      💰 +₹{resolveTripPayoutRupees(activeDelivery)} Payout
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--dp-text-muted)', fontFamily: 'monospace' }}>
                      #{activeDelivery.orderReference}
                    </span>
                    {isPickupStage && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleUnassignActive()}
                        className="dp-btn-outline"
                        title="Release this assignment for automatic reassignment (does not cancel the order)"
                        style={{ minHeight: 28, padding: '0.2rem 0.6rem', fontSize: '0.72rem', fontWeight: 700 }}
                      >
                        Unassign Me
                      </button>
                    )}
                  </div>
                </div>

                {/* 2-Step Stage Progress Indicator */}
                {!isReverseOrder && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '0.5rem',
                      marginBottom: '0.95rem',
                      background: 'var(--dp-card-subtle)',
                      padding: '0.45rem',
                      borderRadius: '12px',
                      border: '1px solid var(--dp-border)',
                    }}
                  >
                    <div
                      style={{
                        padding: '0.45rem',
                        borderRadius: '8px',
                        textAlign: 'center',
                        background: isPickupStage ? 'var(--dp-surface-purple)' : 'var(--dp-card)',
                        border: isPickupStage ? '1.5px solid var(--dp-surface-purple-border)' : '1px solid var(--dp-border)',
                        color: isPickupStage ? 'var(--dp-surface-purple-text)' : 'var(--dp-text-muted)',
                      }}
                    >
                      <span style={{ fontSize: '0.72rem', fontWeight: 800, display: 'block', textTransform: 'uppercase' }}>
                        1. Seller Pickup
                      </span>
                      <small style={{ fontSize: '0.68rem', fontWeight: isPickupStage ? 800 : 600 }}>
                        {isPickupStage ? '● CURRENT STEP' : '✓ Picked Up'}
                      </small>
                    </div>

                    <div
                      style={{
                        padding: '0.45rem',
                        borderRadius: '8px',
                        textAlign: 'center',
                        background: isDropStage ? 'var(--dp-surface-green)' : 'var(--dp-card)',
                        border: isDropStage ? '1.5px solid var(--dp-surface-green-border)' : '1px solid var(--dp-border)',
                        color: isDropStage ? 'var(--dp-surface-green-text)' : 'var(--dp-text-muted)',
                      }}
                    >
                      <span style={{ fontSize: '0.72rem', fontWeight: 800, display: 'block', textTransform: 'uppercase' }}>
                        2. Customer Drop
                      </span>
                      <small style={{ fontSize: '0.68rem', fontWeight: isDropStage ? 800 : 600 }}>
                        {isDropStage
                          ? activeDelivery.fulfilmentStatus === 'out_for_delivery'
                            ? '● OUT FOR DELIVERY'
                            : '● READY TO DELIVER'
                          : 'Pending Pickup'}
                      </small>
                    </div>
                  </div>
                )}

                {/* VISUAL PAYMENT BANNER HERO */}
                {!isReverseOrder && (
                  <div style={{ marginBottom: '1.25rem' }}>
                    {isPrepaid ? (
                      // BLUE PREPAID BANNER
                      <div
                        style={{
                          background: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%)',
                          color: '#ffffff',
                          padding: '1.1rem 1.25rem',
                          borderRadius: '14px',
                          boxShadow: '0 6px 18px rgba(37, 99, 235, 0.25)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.35rem' }}>
                          <span style={{ fontSize: '1.35rem' }}>💳</span>
                          <strong style={{ fontSize: '1.12rem', letterSpacing: '0.01em' }}>
                            PREPAID ONLINE · ZERO CASH DUE (₹0.00)
                          </strong>
                        </div>
                        <p style={{ margin: 0, fontSize: '0.84rem', color: '#dbeafe', lineHeight: 1.4 }}>
                          Customer already paid online. <strong>Do not collect any cash.</strong> Ask for customer's 6-digit Delivery OTP.
                        </p>
                      </div>
                    ) : (
                      // GREEN COD BANNER WITH CASH VS UPI TOGGLE
                      <div
                        style={{
                          background: 'linear-gradient(135deg, #065f46 0%, #059669 100%)',
                          color: '#ffffff',
                          padding: '1.15rem 1.25rem',
                          borderRadius: '14px',
                          boxShadow: '0 6px 18px rgba(5, 150, 105, 0.25)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <span style={{ fontSize: '1.35rem' }}>💵</span>
                            <strong style={{ fontSize: '1.12rem' }}>CASH ON DELIVERY DUE</strong>
                          </div>
                          <span style={{ fontSize: '1.5rem', fontWeight: 900, letterSpacing: '-0.02em' }}>
                            ₹{amountToCollect.toFixed(2)}
                          </span>
                        </div>

                        {/* Payment Method Selector at Doorstep */}
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: '0.5rem',
                            marginTop: '0.65rem',
                            backgroundColor: 'rgba(0, 0, 0, 0.18)',
                            padding: '4px',
                            borderRadius: '10px',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPaymentMode('cash')}
                            style={{
                              padding: '0.55rem',
                              border: 'none',
                              borderRadius: '8px',
                              backgroundColor: selectedPaymentMode === 'cash' ? '#ffffff' : 'transparent',
                              color: selectedPaymentMode === 'cash' ? '#065f46' : '#ffffff',
                              fontWeight: 800,
                              fontSize: '0.8rem',
                              cursor: 'pointer',
                              boxShadow: selectedPaymentMode === 'cash' ? '0 2px 6px rgba(0,0,0,0.1)' : 'none',
                            }}
                          >
                            💵 Collect Paper Cash
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPaymentMode('upi_qr');
                              setShowUpiModal(true);
                            }}
                            style={{
                              padding: '0.55rem',
                              border: 'none',
                              borderRadius: '8px',
                              backgroundColor: selectedPaymentMode === 'upi_qr' ? '#4A0E4E' : 'transparent',
                              color: '#ffffff',
                              fontWeight: 800,
                              fontSize: '0.8rem',
                              cursor: 'pointer',
                              boxShadow: selectedPaymentMode === 'upi_qr' ? '0 2px 6px rgba(0,0,0,0.2)' : 'none',
                            }}
                          >
                            📲 Scan Customer UPI QR
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* MANDATORY CONSOLIDATED ORDER ACCEPTANCE GATE (One Parent Order = Bulk Accept All Sellers) */}
                {activeDelivery.fulfilmentStatus === 'delivery_partner_assigned' && (
                  <section
                    style={{
                      marginBottom: '1.25rem',
                      padding: '1.15rem',
                      borderRadius: '14px',
                      background: 'var(--dp-surface-purple)',
                      border: '2px solid #7c3aed',
                      display: 'grid',
                      gap: '0.75rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.88rem', color: 'var(--dp-surface-purple-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        ⚡ Mandatory Order Acceptance · {effectivePickupStops.length > 1 ? `${effectivePickupStops.length} Sellers → 1 Customer` : '1 Seller → 1 Customer'}
                      </strong>
                      <span style={{ fontSize: '0.74rem', fontWeight: 800, background: '#5B3FD9', color: '#ffffff', padding: '0.2rem 0.6rem', borderRadius: '999px' }}>
                        {activeDelivery.items
                          .filter((i) => !['rejected', 'confirmation_timeout', 'cancelled'].includes((i as { itemStatus?: string }).itemStatus || ''))
                          .reduce((sum, i) => sum + (i.quantity || 1), 0)} Active Items
                      </span>
                    </div>

                    <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--dp-text-muted)', lineHeight: 1.45 }}>
                      {effectivePickupStops.length > 1
                        ? `This Parent Order (${activeDelivery.orderReference}) combines ${effectivePickupStops.length} participating shops for ${activeDelivery.customerName}. You must accept the complete consolidated order in bulk before starting pickups.`
                        : `Accept assigned order ${activeDelivery.orderReference} for ${activeDelivery.customerName} to unlock shop pickup & navigation.`}
                    </p>

                    <div style={{ display: 'grid', gap: '0.45rem' }}>
                      {effectivePickupStops.map((stop, idx) => (
                        <div
                          key={idx}
                          style={{
                            padding: '0.6rem 0.75rem',
                            borderRadius: '10px',
                            background: 'var(--dp-card)',
                            border: '1px solid var(--dp-border)',
                            fontSize: '0.8rem',
                          }}
                        >
                          <div style={{ fontWeight: 800, color: 'var(--dp-text)' }}>
                            Stop {idx + 1}: {stop.sellerName}
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--dp-text-muted)' }}>
                            {stop.address}{stop.city ? `, ${stop.city}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void executeStatusTransition('out_for_pickup')}
                      style={{
                        width: '100%',
                        padding: '0.9rem 1rem',
                        borderRadius: '12px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #5B3FD9 0%, #7C5CE6 100%)',
                        color: '#ffffff',
                        fontWeight: 900,
                        fontSize: '0.92rem',
                        cursor: actionBusy ? 'not-allowed' : 'pointer',
                        boxShadow: '0 4px 14px rgba(91, 63, 217, 0.35)',
                      }}
                    >
                      {actionBusy
                        ? 'Accepting Order…'
                        : effectivePickupStops.length > 1
                          ? `✓ Accept Complete Order (All ${effectivePickupStops.length} Sellers in Bulk)`
                          : '✓ Accept Assigned Order'}
                    </button>
                  </section>
                )}

                {/* STAGE A: ROUTE TO SELLER(S) (MULTI-STOP PICKUP MANIFEST — UNLOCKED AFTER ACCEPTANCE) */}
                {isPickupStage && activeDelivery.fulfilmentStatus !== 'delivery_partner_assigned' && (
                  <div style={{ marginBottom: '1.25rem' }}>
                    {effectivePickupStops.length > 1 ? (
                      /* MULTI-SELLER PICKUP ROUTE */
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                        <div style={{ background: 'var(--dp-surface-purple)', padding: '0.85rem 1rem', borderRadius: '12px', border: '1.5px solid var(--dp-surface-purple-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                          <div>
                            <strong style={{ fontSize: '0.85rem', color: 'var(--dp-surface-purple-text)', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block' }}>
                              📍 Multi-Store Route · {effectivePickupStops.length} Pickups{activeDelivery.riderPickupRoute ? ` (${activeDelivery.riderPickupRoute.totalRouteDistanceKm} km route)` : ''}
                            </strong>
                            <small style={{ color: 'var(--dp-text-muted)', fontSize: '0.78rem' }}>
                              Nearest-shop pickup sequence from your current location before delivering to customer
                            </small>
                          </div>
                          <span style={{ fontSize: '0.75rem', fontWeight: 800, background: '#5B3FD9', color: '#ffffff', padding: '0.25rem 0.65rem', borderRadius: '999px', whiteSpace: 'nowrap' }}>
                            {completedStopIndexes.length} / {effectivePickupStops.length} Done
                          </span>
                        </div>

                        {effectivePickupStops.map((stop, sIdx) => {
                          const isStopDone = completedStopIndexes.includes(stop.stopIndex) || Boolean(stop.pickedUp);
                          return (
                            <section
                              key={sIdx}
                              style={{
                                background: isStopDone ? 'var(--dp-surface-green)' : 'var(--dp-section)',
                                padding: '1.1rem',
                                borderRadius: '14px',
                                border: isStopDone ? '1.5px solid var(--dp-surface-green-border)' : '1.5px solid var(--dp-border-strong)',
                                transition: 'all 0.2s ease',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                <strong style={{ fontSize: '0.8rem', color: isStopDone ? 'var(--dp-surface-green-text)' : 'var(--dp-surface-purple-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                  {isStopDone ? '✓ PICKUP COMPLETED' : `STOP ${sIdx + 1} OF ${effectivePickupStops.length} · SELLER PICKUP`}
                                </strong>
                                <span style={{ fontSize: '0.72rem', background: isStopDone ? 'var(--dp-surface-green)' : 'var(--dp-surface-purple)', padding: '0.15rem 0.55rem', borderRadius: '999px', color: isStopDone ? 'var(--dp-surface-green-text)' : 'var(--dp-surface-purple-text)', fontWeight: 800 }}>
                                  {stop.city || 'Local Store'}
                                </span>
                              </div>

                              <h4 style={{ fontSize: '1.05rem', fontWeight: 900, color: 'var(--dp-text)', margin: '0.2rem 0' }}>
                                {stop.sellerName}
                              </h4>
                              <p style={{ fontSize: '0.84rem', color: 'var(--dp-text-muted)', margin: '0.15rem 0 0.65rem', lineHeight: 1.4 }}>
                                {stop.address}, {stop.city || 'Damoh'}
                              </p>

                              {/* Items to collect from this seller */}
                              <div style={{ background: 'var(--dp-card-subtle)', padding: '0.6rem 0.75rem', borderRadius: '10px', border: '1px solid var(--dp-border)', marginBottom: '0.85rem' }}>
                                <small style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--dp-text-muted)', textTransform: 'uppercase', display: 'block', marginBottom: '0.25rem' }}>
                                  Items to collect from {stop.sellerName}:
                                </small>
                                {stop.items && stop.items.length > 0 ? (
                                  stop.items.map((it, itIdx) => (
                                    <div key={itIdx} style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--dp-text)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                      <span>•</span>
                                      <span>{it.productName}</span>
                                      <span style={{ color: 'var(--dp-text-muted)', fontWeight: 600 }}>× {it.quantity}</span>
                                    </div>
                                  ))
                                ) : (
                                  <div style={{ fontSize: '0.8rem', color: 'var(--dp-text-muted)' }}>Assigned store parcel</div>
                                )}
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.85rem' }}>
                                {stop.phoneE164 && (
                                  <a
                                    href={`tel:${stop.phoneE164}`}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: '0.35rem',
                                      padding: '0.6rem',
                                      background: 'var(--dp-card)',
                                      border: '1.5px solid var(--dp-border-strong)',
                                      borderRadius: '9px',
                                      color: 'var(--dp-text)',
                                      fontWeight: 800,
                                      fontSize: '0.8rem',
                                      textDecoration: 'none',
                                    }}
                                  >
                                    📞 Call Store
                                  </a>
                                )}
                                <a
                                  href={`https://www.google.com/maps/dir/?api=1&destination=${stop.latitude ?? 23.8388},${stop.longitude ?? 79.4422}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.35rem',
                                    padding: '0.6rem',
                                    background: isStopDone ? '#166534' : '#4A0E4E',
                                    color: '#ffffff',
                                    borderRadius: '9px',
                                    fontWeight: 800,
                                    fontSize: '0.8rem',
                                    textDecoration: 'none',
                                  }}
                                >
                                  🧭 Open Maps ↗
                                </a>
                              </div>

                              {isStopDone ? (
                                <div style={{ background: 'var(--dp-surface-green)', color: 'var(--dp-surface-green-text)', padding: '0.6rem', borderRadius: '10px', textAlign: 'center', fontSize: '0.82rem', fontWeight: 800, border: '1px solid var(--dp-surface-green-border)' }}>
                                  ✓ Parcel Collected from this Store
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...completedStopIndexes, stop.stopIndex];
                                    setCompletedStopIndexes(next);
                                    if (next.length >= effectivePickupStops.length) {
                                      void executeStatusTransition('picked_up');
                                    }
                                  }}
                                  style={{
                                    width: '100%',
                                    padding: '0.75rem',
                                    borderRadius: '10px',
                                    background: '#4A0E4E',
                                    color: '#ffffff',
                                    border: 'none',
                                    fontWeight: 800,
                                    fontSize: '0.84rem',
                                    cursor: 'pointer',
                                    boxShadow: '0 2px 6px rgba(74, 14, 78, 0.25)',
                                  }}
                                >
                                  ✓ Confirm Collected from {stop.sellerName}
                                </button>
                              )}
                            </section>
                          );
                        })}
                      </div>
                    ) : (
                      /* SINGLE SELLER PICKUP */
                      <section style={{ background: 'var(--dp-surface-purple)', padding: '1.15rem', borderRadius: '14px', border: '1.5px solid var(--dp-surface-purple-border)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.84rem', color: 'var(--dp-surface-purple-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            📍 STEP 1 · PICK UP FROM SELLER
                          </strong>
                          <span style={{ fontSize: '0.76rem', background: 'var(--dp-card)', padding: '0.2rem 0.6rem', borderRadius: '999px', color: 'var(--dp-surface-purple-text)', fontWeight: 800, border: '1px solid var(--dp-surface-purple-border)' }}>
                            {activeDelivery.deliveryPartner?.distanceKm ? `${activeDelivery.deliveryPartner.distanceKm} km away` : 'Damoh Fleet Hub'}
                          </span>
                        </div>

                        <h4 style={{ fontSize: '1.1rem', fontWeight: 900, color: 'var(--dp-text)', margin: '0.25rem 0' }}>
                          {activeDelivery.sellerPickup?.sellerName || 'Quicky Seller'}
                        </h4>
                        <p style={{ fontSize: '0.86rem', color: 'var(--dp-text-muted)', margin: '0.2rem 0 0.85rem', lineHeight: 1.45 }}>
                          {activeDelivery.sellerPickup?.address}, {activeDelivery.sellerPickup?.city || 'Damoh'}
                        </p>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem', marginBottom: '1.1rem' }}>
                          {activeDelivery.sellerPickup?.phoneE164 && (
                            <a
                              href={`tel:${activeDelivery.sellerPickup.phoneE164}`}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.4rem',
                                padding: '0.7rem',
                                background: 'var(--dp-card)',
                                border: '1.5px solid var(--dp-border-strong)',
                                borderRadius: '10px',
                                color: 'var(--dp-text)',
                                fontWeight: 800,
                                fontSize: '0.84rem',
                                textDecoration: 'none',
                              }}
                            >
                              📞 Call Seller
                            </a>
                          )}
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${activeDelivery.sellerPickup?.latitude ?? 23.8388},${activeDelivery.sellerPickup?.longitude ?? 79.4422}`}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.4rem',
                              padding: '0.7rem',
                              background: '#4A0E4E',
                              color: '#ffffff',
                              borderRadius: '10px',
                              fontWeight: 800,
                              fontSize: '0.84rem',
                              textDecoration: 'none',
                              boxShadow: '0 2px 8px rgba(107, 33, 92, 0.25)',
                            }}
                          >
                            🧭 Open Maps ↗
                          </a>
                        </div>

                        <SwipeToConfirmSlider
                          label="Swipe: Confirmed Picked Up from Seller"
                          confirmLabel="Package Picked Up!"
                          themeColor="#5B3FD9"
                          onConfirm={() => executeStatusTransition('picked_up')}
                        />
                      </section>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleReportPickupFailure(activeDelivery.sellerPickup?.sellerName)}
                        style={{
                          background: 'transparent',
                          color: 'var(--dp-surface-red-text)',
                          border: '1px solid var(--dp-surface-red-border)',
                          borderRadius: '8px',
                          padding: '0.32rem 0.65rem',
                          fontSize: '0.73rem',
                          fontWeight: 700,
                          cursor: actionBusy ? 'wait' : 'pointer',
                        }}
                      >
                        ⚠️ Report Pickup Issue
                      </button>
                    </div>
                  </div>
                )}

                {/* STAGE B: ROUTE TO CUSTOMER (DELIVERY AT DOORSTEP) */}
                {isDropStage && (
                  <section style={{ background: 'var(--dp-surface-green)', padding: '1.15rem', borderRadius: '14px', border: '1.5px solid var(--dp-surface-green-border)', marginBottom: '1.25rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.84rem', color: 'var(--dp-surface-green-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        🏁 {effectivePickupStops.length > 1 ? `FINAL STEP ${effectivePickupStops.length + 1}` : 'STEP 2'} · DELIVER TO CUSTOMER
                      </strong>
                      <span style={{ fontSize: '0.76rem', background: 'var(--dp-card)', padding: '0.2rem 0.6rem', borderRadius: '999px', color: 'var(--dp-surface-green-text)', fontWeight: 800, border: '1px solid var(--dp-surface-green-border)' }}>
                        {activeDelivery.address?.locality || 'Damoh'}
                      </span>
                    </div>

                    {/* Multi-Seller Consolidated Bag Checklist */}
                    {effectivePickupStops.length > 1 && (
                      <div style={{ background: 'var(--dp-card)', padding: '0.75rem 0.9rem', borderRadius: '10px', border: '1px solid var(--dp-surface-green-border)', margin: '0.5rem 0 0.85rem' }}>
                        <small style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--dp-surface-green-text)', textTransform: 'uppercase', display: 'block', marginBottom: '0.35rem' }}>
                          📦 All {effectivePickupStops.length} Store Parcels in Hand:
                        </small>
                        {effectivePickupStops.map((stop, i) => (
                          <div key={i} style={{ fontSize: '0.8rem', color: 'var(--dp-text)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.15rem 0' }}>
                            <span style={{ color: '#22c55e' }}>✓</span>
                            <span>{stop.sellerName}:</span>
                            <span style={{ color: 'var(--dp-text-muted)', fontWeight: 500 }}>
                              {stop.items?.map((it) => `${it.productName} ×${it.quantity}`).join(', ') || 'Assigned Items'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <h4 style={{ fontSize: '1.1rem', fontWeight: 900, color: 'var(--dp-text)', margin: '0.25rem 0' }}>
                      {activeDelivery.address?.name || activeDelivery.customerName}
                    </h4>
                    <p style={{ fontSize: '0.86rem', color: 'var(--dp-text-muted)', margin: '0.2rem 0 0.85rem', lineHeight: 1.45 }}>
                      {activeDelivery.address?.formattedAddress || [activeDelivery.address?.addressLine1, activeDelivery.address?.locality, activeDelivery.address?.city, activeDelivery.address?.postalCode].filter(Boolean).join(', ')}
                    </p>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem', marginBottom: '1.1rem' }}>
                      {activeDelivery.address?.phoneE164 && (
                        <a
                          href={`tel:${activeDelivery.address.phoneE164}`}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.35rem',
                            padding: '0.65rem',
                            background: 'var(--dp-card)',
                            border: '1.5px solid var(--dp-border-strong)',
                            borderRadius: '10px',
                            color: 'var(--dp-text)',
                            fontWeight: 800,
                            fontSize: '0.8rem',
                            textDecoration: 'none',
                          }}
                        >
                          📞 Call
                        </a>
                      )}
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${activeDelivery.address?.latitude ?? 23.8342},${activeDelivery.address?.longitude ?? 79.4385}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.35rem',
                          padding: '0.65rem',
                          background: '#16a34a',
                          color: '#ffffff',
                          borderRadius: '10px',
                          fontWeight: 800,
                          fontSize: '0.8rem',
                          textDecoration: 'none',
                          boxShadow: '0 2px 8px rgba(22, 163, 74, 0.25)',
                        }}
                      >
                        🧭 Maps ↗
                      </a>
                      <button
                        type="button"
                        onClick={() => setReportingIssueOrder(activeDelivery)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.35rem',
                          padding: '0.65rem',
                          background: 'var(--dp-surface-red)',
                          color: 'var(--dp-surface-red-text)',
                          border: '1.5px solid var(--dp-surface-red-border)',
                          borderRadius: '10px',
                          fontWeight: 800,
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        ⚠️ Issue
                      </button>
                    </div>

                    {/* PREPAID DELIVERY OTP BOX */}
                    {isPrepaid && (
                      <div
                        style={{
                          background: 'var(--dp-surface-blue)',
                          border: '1.5px solid var(--dp-surface-blue-border)',
                          padding: '1rem',
                          borderRadius: '14px',
                          marginBottom: '1rem',
                        }}
                      >
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: 'var(--dp-surface-blue-text)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
                          Enter Customer's Delivery OTP:
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="• • • •"
                          value={deliveryOtpInput}
                          onChange={(e) => setDeliveryOtpInput(e.target.value.replace(/\D/g, ''))}
                          style={{
                            width: '100%',
                            padding: '0.75rem',
                            borderRadius: '10px',
                            background: 'var(--dp-input-bg)',
                            border: '1.5px solid var(--dp-surface-blue-border)',
                            fontSize: '1.4rem',
                            fontWeight: 900,
                            letterSpacing: '0.35em',
                            textAlign: 'center',
                            color: 'var(--dp-text)',
                            fontFamily: 'monospace',
                            boxSizing: 'border-box',
                          }}
                        />
                        <small style={{ display: 'block', fontSize: '0.74rem', color: 'var(--dp-text-muted)', marginTop: '0.35rem', textAlign: 'center' }}>
                          Ask the customer for the Delivery OTP shown on their order screen.
                        </small>
                      </div>
                    )}

                    {/* CASH CONFIRMATION CHECKBOX FOR COD */}
                    {!isPrepaid && selectedPaymentMode === 'cash' && (
                      <div
                        style={{
                          background: cashConfirmed ? 'var(--dp-surface-green)' : 'var(--dp-surface-amber)',
                          border: `1.5px solid ${cashConfirmed ? 'var(--dp-surface-green-border)' : 'var(--dp-surface-amber-border)'}`,
                          padding: '0.85rem 1rem',
                          borderRadius: '12px',
                          marginBottom: '1rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.75rem',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                        }}
                        onClick={() => setCashConfirmed(!cashConfirmed)}
                      >
                        <input
                          type="checkbox"
                          checked={cashConfirmed}
                          onChange={(e) => setCashConfirmed(e.target.checked)}
                          style={{ width: '22px', height: '22px', accentColor: '#16a34a', cursor: 'pointer' }}
                        />
                        <span style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--dp-text)' }}>
                          I physically counted and collected ₹{amountToCollect.toFixed(2)} in banknotes.
                        </span>
                      </div>
                    )}

                    {/* Swipe to Confirm Delivered */}
                    <SwipeToConfirmSlider
                      label={
                        isPrepaid
                          ? 'Swipe to Verify OTP & Deliver'
                          : selectedPaymentMode === 'cash'
                            ? `Swipe: Confirm ₹${amountToCollect} Cash & Deliver`
                            : 'Swipe: Confirm Delivered'
                      }
                      confirmLabel="Order Delivered!"
                      themeColor="#16a34a"
                      disabled={
                        (isPrepaid && deliveryOtpInput.length < 4) ||
                        (!isPrepaid && selectedPaymentMode === 'cash' && !cashConfirmed)
                      }
                      onConfirm={() =>
                        executeStatusTransition('delivered', {
                          deliveryOtp: isPrepaid ? deliveryOtpInput.trim() : undefined,
                          paymentMode: isPrepaid ? 'prepaid_online' : selectedPaymentMode,
                        })
                      }
                    />
                  </section>
                )}

                {/* REVERSE LOGISTICS (CUSTOMER RETURN PICKUP — PRD STEPS 4–7 & SECTION 10) */}
                {isReverseOrder && (() => {
                  const activeRr = activeDelivery.activeReturnRequest || activeDelivery.returnRequest;
                  const variantAttrs = activeRr?.variantAttributes || activeParcelItems[0]?.variantAttributes;
                  const variantDesc = variantAttrs
                    ? Object.entries(variantAttrs)
                        .filter(([k, v]) => Boolean(v) && !['sellingprice', 'mrp', 'baseprice'].includes(k.toLowerCase()))
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')
                    : '';
                  const customerName = activeDelivery.address?.name || activeDelivery.customerName || 'Customer';
                  const customerPhone = activeDelivery.address?.phoneE164 || activeDelivery.customerPhoneE164;
                  const customerFullAddress =
                    activeDelivery.address?.formattedAddress ||
                    [
                      activeDelivery.address?.addressLine1,
                      activeDelivery.address?.locality,
                      activeDelivery.address?.city,
                      activeDelivery.address?.postalCode,
                    ]
                      .filter(Boolean)
                      .join(', ') ||
                    'Customer Pickup Address';
                  const customerLat = activeDelivery.address?.latitude;
                  const customerLng = activeDelivery.address?.longitude;
                  const customerMapUrl =
                    customerLat != null && customerLng != null
                      ? `https://www.google.com/maps/dir/?api=1&destination=${customerLat},${customerLng}`
                      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(customerFullAddress)}`;

                  const sellerName = activeRr?.sellerName || activeDelivery.sellerPickup?.sellerName || 'Quicky Seller';
                  const sellerPhone = activeDelivery.sellerPickup?.phoneE164;
                  const sellerFullAddress =
                    [activeDelivery.sellerPickup?.address, activeDelivery.sellerPickup?.city]
                      .filter((part, idx, arr) => Boolean(part) && (idx === 0 || !String(arr[0] || '').toLowerCase().includes(String(part).toLowerCase())))
                      .join(', ') || 'Seller Return Shop Address';
                  const sellerLat = activeDelivery.sellerPickup?.latitude;
                  const sellerLng = activeDelivery.sellerPickup?.longitude;
                  const sellerMapUrl =
                    sellerLat != null && sellerLng != null
                      ? `https://www.google.com/maps/dir/?api=1&destination=${sellerLat},${sellerLng}`
                      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(sellerFullAddress)}`;

                  const fullRouteMapUrl =
                    customerLat != null && customerLng != null && sellerLat != null && sellerLng != null
                      ? `https://www.google.com/maps/dir/?api=1&origin=${customerLat},${customerLng}&destination=${sellerLat},${sellerLng}`
                      : `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(customerFullAddress)}&destination=${encodeURIComponent(sellerFullAddress)}`;

                  const isStep1CustomerPickup = activeDelivery.fulfilmentStatus === 'return_partner_assigned';
                  const isStep2SellerHandover = activeDelivery.fulfilmentStatus === 'return_picked_up';
                  const isSellerRefused = activeDelivery.fulfilmentStatus === 'return_seller_refused';

                  return (
                  <section style={{ background: 'var(--dp-surface-amber)', padding: '1.15rem', borderRadius: '14px', border: '1.5px solid var(--dp-surface-amber-border)', marginBottom: '1.25rem' }}>
                    {/* Independent Return Request Header Banner */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem', marginBottom: '0.75rem', paddingBottom: '0.55rem', borderBottom: '1px dashed var(--dp-surface-amber-border)' }}>
                      <span style={{ fontFamily: 'monospace', fontSize: '0.8rem', fontWeight: 900, color: 'var(--dp-text)' }}>
                        {activeRr?.returnRequestId || 'RETURN PICKUP'} · Parent #{activeDelivery.orderReference}
                      </span>
                      <span style={{ fontSize: '0.76rem', fontWeight: 800, color: 'var(--dp-surface-amber-text)' }}>
                        {activeRr?.productName || activeParcelItems[0]?.productName || 'Returned Product'}
                        {variantDesc ? ` (${variantDesc})` : ''} · Full Qty: {activeRr?.quantity ?? activeParcelItems.reduce((s, i) => s + i.quantity, 0)}
                      </span>
                    </div>

                    {/* 2-Step Return Progress Indicator */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '0.5rem',
                        marginBottom: '0.9rem',
                        background: 'var(--dp-card-subtle)',
                        padding: '0.4rem',
                        borderRadius: '12px',
                        border: '1px solid var(--dp-border)',
                      }}
                    >
                      <div
                        style={{
                          padding: '0.45rem',
                          borderRadius: '8px',
                          textAlign: 'center',
                          background: isStep1CustomerPickup ? 'var(--dp-surface-amber)' : 'var(--dp-card)',
                          border: isStep1CustomerPickup ? '1.5px solid var(--dp-surface-amber-border)' : '1px solid var(--dp-border)',
                          color: isStep1CustomerPickup ? 'var(--dp-surface-amber-text)' : 'var(--dp-surface-green-text)',
                        }}
                      >
                        <span style={{ fontSize: '0.72rem', fontWeight: 800, display: 'block', textTransform: 'uppercase' }}>
                          1. Customer Pickup
                        </span>
                        <small style={{ fontSize: '0.68rem', fontWeight: 700 }}>
                          {isStep1CustomerPickup ? '● CURRENT STEP' : '✓ Collected'}
                        </small>
                      </div>
                      <div
                        style={{
                          padding: '0.45rem',
                          borderRadius: '8px',
                          textAlign: 'center',
                          background: isStep2SellerHandover ? 'var(--dp-surface-green)' : 'var(--dp-card)',
                          border: isStep2SellerHandover ? '1.5px solid var(--dp-surface-green-border)' : '1px solid var(--dp-border)',
                          color: isStep2SellerHandover ? 'var(--dp-surface-green-text)' : 'var(--dp-text-muted)',
                        }}
                      >
                        <span style={{ fontSize: '0.72rem', fontWeight: 800, display: 'block', textTransform: 'uppercase' }}>
                          2. Seller Return Drop
                        </span>
                        <small style={{ fontSize: '0.68rem', fontWeight: 700 }}>
                          {isStep2SellerHandover
                            ? '● CURRENT STEP'
                            : isStep1CustomerPickup
                              ? 'Next Stop'
                              : isSellerRefused
                                ? '🚨 Seller Refused'
                                : '⏳ Awaiting Received'}
                        </small>
                      </div>
                    </div>

                    {/* BOTH LOCATIONS: Customer Pickup Location & Seller Return Drop Location */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem', marginBottom: '0.9rem' }}>
                      {/* Customer Location Card */}
                      <div
                        style={{
                          padding: '0.85rem',
                          borderRadius: '12px',
                          background: 'var(--dp-card)',
                          border: isStep1CustomerPickup ? '1.5px solid #ea580c' : '1px solid var(--dp-border-strong)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: '0.55rem',
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                            <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--dp-surface-amber-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              📍 Pickup From Customer
                            </span>
                            <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '0.12rem 0.45rem', borderRadius: 999, background: isStep1CustomerPickup ? 'var(--dp-surface-amber)' : 'var(--dp-surface-green)', color: isStep1CustomerPickup ? 'var(--dp-surface-amber-text)' : 'var(--dp-surface-green-text)' }}>
                              {isStep1CustomerPickup ? 'Current Stop' : '✓ Picked Up'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.96rem', fontWeight: 900, color: 'var(--dp-text)' }}>{customerName}</div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--dp-text-muted)', marginTop: '0.2rem', lineHeight: 1.45 }}>
                            {customerFullAddress}
                          </div>
                          {customerLat != null && customerLng != null && (
                            <div style={{ fontSize: '0.7rem', fontFamily: 'monospace', color: 'var(--dp-text-muted)', marginTop: '0.25rem' }}>
                              GPS: {customerLat.toFixed(4)}, {customerLng.toFixed(4)}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: customerPhone ? '1fr 1fr' : '1fr', gap: '0.45rem' }}>
                          {customerPhone && (
                            <a
                              href={`tel:${customerPhone}`}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.3rem',
                                padding: '0.52rem',
                                background: 'var(--dp-section)',
                                border: '1px solid var(--dp-border-strong)',
                                borderRadius: '9px',
                                color: 'var(--dp-text)',
                                fontWeight: 800,
                                fontSize: '0.76rem',
                                textDecoration: 'none',
                              }}
                            >
                              📞 Call Customer
                            </a>
                          )}
                          <a
                            href={customerMapUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.3rem',
                              padding: '0.52rem',
                              background: '#ea580c',
                              color: '#ffffff',
                              borderRadius: '9px',
                              fontWeight: 800,
                              fontSize: '0.76rem',
                              textDecoration: 'none',
                            }}
                          >
                            🧭 Customer Maps ↗
                          </a>
                        </div>
                      </div>

                      {/* Seller Location Card */}
                      <div
                        style={{
                          padding: '0.85rem',
                          borderRadius: '12px',
                          background: 'var(--dp-card)',
                          border: isStep2SellerHandover ? '1.5px solid #16a34a' : '1px solid var(--dp-border-strong)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: '0.55rem',
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                            <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--dp-surface-green-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              🏪 Drop Off To Seller
                            </span>
                            <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '0.12rem 0.45rem', borderRadius: 999, background: isStep2SellerHandover ? 'var(--dp-surface-green)' : 'var(--dp-section)', color: isStep2SellerHandover ? 'var(--dp-surface-green-text)' : 'var(--dp-text-muted)' }}>
                              {isStep2SellerHandover ? 'Current Stop' : isStep1CustomerPickup ? 'Next Stop' : 'Handed Over'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.96rem', fontWeight: 900, color: 'var(--dp-text)' }}>{sellerName}</div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--dp-text-muted)', marginTop: '0.2rem', lineHeight: 1.45 }}>
                            {sellerFullAddress}
                          </div>
                          {sellerLat != null && sellerLng != null && (
                            <div style={{ fontSize: '0.7rem', fontFamily: 'monospace', color: 'var(--dp-text-muted)', marginTop: '0.25rem' }}>
                              GPS: {sellerLat.toFixed(4)}, {sellerLng.toFixed(4)}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: sellerPhone ? '1fr 1fr' : '1fr', gap: '0.45rem' }}>
                          {sellerPhone && (
                            <a
                              href={`tel:${sellerPhone}`}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.3rem',
                                padding: '0.52rem',
                                background: 'var(--dp-section)',
                                border: '1px solid var(--dp-border-strong)',
                                borderRadius: '9px',
                                color: 'var(--dp-text)',
                                fontWeight: 800,
                                fontSize: '0.76rem',
                                textDecoration: 'none',
                              }}
                            >
                              📞 Call Seller
                            </a>
                          )}
                          <a
                            href={sellerMapUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.3rem',
                              padding: '0.52rem',
                              background: '#16a34a',
                              color: '#ffffff',
                              borderRadius: '9px',
                              fontWeight: 800,
                              fontSize: '0.76rem',
                              textDecoration: 'none',
                            }}
                          >
                            🧭 Seller Maps ↗
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* Full Route Link (Customer -> Seller) */}
                    <div style={{ marginBottom: '0.9rem' }}>
                      <a
                        href={fullRouteMapUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.4rem',
                          width: '100%',
                          padding: '0.55rem 0.85rem',
                          borderRadius: '10px',
                          background: 'var(--dp-card)',
                          border: '1px solid var(--dp-border-strong)',
                          color: 'var(--dp-text)',
                          fontSize: '0.78rem',
                          fontWeight: 800,
                          textDecoration: 'none',
                          boxSizing: 'border-box',
                        }}
                      >
                        🗺️ Open Complete Return Route (Customer → Seller) in Google Maps ↗
                      </a>
                    </div>

                    {isStep1CustomerPickup ? (
                      <>
                        {/* PRD Step 5: Partner Verification Checklist */}
                        <div style={{ background: 'var(--dp-card)', border: '1px solid var(--dp-border-strong)', borderRadius: '10px', padding: '0.75rem', marginBottom: '0.85rem' }}>
                          <div style={{ fontSize: '0.76rem', fontWeight: 800, color: 'var(--dp-text)', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '0.4rem' }}>
                            Verify Before Collecting Return
                          </div>
                          <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem', color: 'var(--dp-text-muted)', lineHeight: 1.5 }}>
                            <li>Product identity: <strong>{activeRr?.productName || activeParcelItems[0]?.productName || 'Matches request'}</strong></li>
                            <li>Full purchased quantity returned together: <strong>{activeRr?.quantity ?? activeParcelItems.reduce((s, i) => s + i.quantity, 0)} unit(s)</strong></li>
                            <li>Variant, size, or model{variantDesc ? ` (${variantDesc})` : ''} matches</li>
                            <li>Product condition checked against Seller dispatch photos</li>
                            <li>Packaging, tags, and accessories intact</li>
                          </ul>
                          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--dp-surface-amber-text)', marginTop: '0.5rem' }}>
                            Separate Return Pickup for this product · No additional return pickup photo is required.
                          </div>
                        </div>

                        {/* Original Seller Dispatch Photos for Comparison */}
                        {Boolean(activeDelivery.preDispatchInspection?.imageUrls?.length) && (
                          <div style={{ marginBottom: '0.9rem' }}>
                            <div style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--dp-text)', textTransform: 'uppercase', marginBottom: '0.4rem' }}>
                              Original Seller Dispatch Photos (Compare Here)
                            </div>
                            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                              {activeDelivery.preDispatchInspection!.imageUrls.map((url, idx) => (
                                <a key={idx} href={resolveProductImageUrl(url)} target="_blank" rel="noreferrer">
                                  <img
                                    src={resolveProductImageUrl(url)}
                                    alt={`Seller dispatch photo ${idx + 1}`}
                                    style={{ width: 62, height: 62, objectFit: 'cover', borderRadius: 8, border: '1.5px solid var(--dp-border-strong)' }}
                                  />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        <SwipeToConfirmSlider
                          label="Swipe: Verified & Return Collected"
                          confirmLabel="Return Picked Up!"
                          themeColor="#ea580c"
                          onConfirm={() => executeStatusTransition('return_picked_up')}
                        />
                      </>
                    ) : isStep2SellerHandover ? (
                      <>
                        <small style={{ display: 'block', color: 'var(--dp-surface-amber-text)', fontWeight: 700, marginBottom: '0.85rem', lineHeight: 1.45 }}>
                          Hand over the parcel to <strong>{sellerName}</strong> and ask them to press <strong>Received</strong> in their Seller dashboard. No additional handover photo is required. Your duty remains active until Seller confirms receipt.
                        </small>
                        <SwipeToConfirmSlider
                          label="Swipe: Handed Over to Seller"
                          confirmLabel="Delivered to Seller!"
                          themeColor="#16a34a"
                          onConfirm={() => executeStatusTransition('return_delivered_to_seller')}
                        />
                      </>
                    ) : isSellerRefused ? (
                      <>
                        <strong style={{ fontSize: '0.84rem', color: '#dc2626', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', marginBottom: '0.4rem' }}>
                          🚨 SELLER REFUSED RETURN PARCEL · DUTY ACTIVE
                        </strong>
                        <p style={{ fontSize: '0.84rem', color: 'var(--dp-text-muted)', margin: '0.2rem 0 0.7rem', lineHeight: 1.45 }}>
                          {activeRr?.sellerRefusalReason
                            ? `Seller reason: "${activeRr.sellerRefusalReason}". `
                            : ''}
                          Refund is on hold and your duty remains active until City Admin resolves the issue with {sellerName}.
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowEmergencyModal(true)}
                          style={{ padding: '0.6rem 0.9rem', borderRadius: 10, background: '#dc2626', border: 'none', color: '#ffffff', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer' }}
                        >
                          🚨 Contact City Admin
                        </button>
                      </>
                    ) : (
                      <>
                        <strong style={{ fontSize: '0.84rem', color: 'var(--dp-surface-amber-text)', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', marginBottom: '0.4rem' }}>
                          ⏳ STEP 3 · AWAITING SELLER &ldquo;RECEIVED&rdquo; CONFIRMATION
                        </strong>
                        <p style={{ fontSize: '0.84rem', color: 'var(--dp-text-muted)', margin: '0.2rem 0 0.7rem', lineHeight: 1.45 }}>
                          Ask <strong>{sellerName}</strong> to check the returned parcel and press <strong>Received</strong> in their Seller dashboard. Your duty remains active until Seller confirms receipt (or City Admin resolves any refusal).
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowEmergencyModal(true)}
                          style={{ padding: '0.6rem 0.9rem', borderRadius: 10, background: '#b45309', border: 'none', color: '#ffffff', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer' }}
                        >
                          ⚠️ Alert City Admin
                        </button>
                      </>
                    )}
                  </section>
                  );
                })()}

                {/* Items in Parcel (Active confirmed items only; cancelled/rejected items excluded) */}
                <div style={{ marginTop: '1.15rem', borderTop: '1px solid var(--dp-border)', paddingTop: '0.85rem' }}>
                  <small style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--dp-text-muted)', textTransform: 'uppercase' }}>
                    Items in Parcel ({activeParcelItems.length})
                  </small>
                  <div style={{ marginTop: '0.4rem' }}>
                    {activeParcelItems.map((item, idx) => (
                      <div key={idx} style={{ fontSize: '0.86rem', color: 'var(--dp-text)', display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.2rem 0' }}>
                        <span>•</span>
                        <strong>{item.productName}</strong>
                        <span style={{ color: 'var(--dp-text-muted)' }}>× {item.quantity}</span>
                      </div>
                    ))}
                  </div>
                  {excludedParcelItems.length > 0 && (
                    <div style={{ marginTop: '0.55rem', paddingTop: '0.45rem', borderTop: '1px dashed var(--dp-border)', fontSize: '0.76rem', color: 'var(--dp-text-muted)' }}>
                      <span>Excluded (cancelled / rejected — do not pick up or deliver): </span>
                      <span style={{ textDecoration: 'line-through' }}>
                        {excludedParcelItems.map((it) => `${it.productName} × ${it.quantity}`).join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              </article>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: ALL ASSIGNED ORDERS */}
        {activeTab === 'all' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0, color: 'var(--dp-text)' }}>
                All Current Assigned Deliveries ({orders.length})
              </h3>
            </div>
            {orders.length === 0 ? (
              <div className="dp-empty" style={{ padding: '2.5rem' }}>
                <p style={{ color: 'var(--dp-text-muted)', fontSize: '0.9rem', margin: 0 }}>No orders assigned currently.</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                {orders.map((o) => {
                  const cancelledSellers = new Set(
                    (o.subOrders ?? []).filter((s) => s.prepStatus === 'cancelled' && s.sellerId).map((s) => String(s.sellerId)),
                  );
                  const activeOrderItems = (o.items ?? []).filter((it) => {
                    const st = (it as { itemStatus?: string }).itemStatus || '';
                    if (INACTIVE_ITEM_STATUSES.has(st)) return false;
                    if (it.sellerId && cancelledSellers.has(String(it.sellerId))) return false;
                    return true;
                  });
                  const activeStops = (o.pickupStops ?? []).filter((s) => !(s.sellerId && cancelledSellers.has(String(s.sellerId))));
                  const stopCount = activeStops.length || 1;
                  const sellerLabel =
                    stopCount > 1
                      ? `${stopCount} Sellers`
                      : activeStops[0]?.sellerName || o.sellerPickup?.sellerName || 'Local Seller';
                  const taskId = o.taskKey || o._id;
                  const activeTaskId = activeDelivery?.taskKey || activeDelivery?._id;
                  const rrTag = o.activeReturnRequest?.returnRequestId || (o.fulfilmentStatus.startsWith('return_') ? o.returnRequest?.returnRequestId : undefined);
                  return (
                    <div
                      key={taskId}
                      className="dp-card"
                      onClick={() => {
                        setSelectedOrderId(taskId);
                        setDeliveryOtpInput('');
                        setCashConfirmed(false);
                        setActiveTab('focus');
                      }}
                      style={{
                        padding: '1.1rem',
                        cursor: 'pointer',
                        borderColor: taskId === activeTaskId ? 'var(--dp-accent)' : undefined,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.95rem', fontFamily: 'monospace', color: 'var(--dp-text)' }}>
                          {rrTag ? `${rrTag} · ` : ''}#{o.orderReference}
                        </strong>
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--dp-surface-green-text)', backgroundColor: 'var(--dp-surface-green)', border: '1px solid var(--dp-surface-green-border)', padding: '0.2rem 0.55rem', borderRadius: '6px' }}>
                            💰 +₹{resolveTripPayoutRupees(o)}
                          </span>
                          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--dp-surface-blue-text)', backgroundColor: 'var(--dp-surface-blue)', border: '1px solid var(--dp-surface-blue-border)', padding: '0.2rem 0.55rem', borderRadius: '999px' }}>
                            {o.fulfilmentStatus.replaceAll('_', ' ').toUpperCase()}
                          </span>
                        </div>
                      </div>
                      <p style={{ fontSize: '0.84rem', color: 'var(--dp-text-muted)', margin: '0 0 0.45rem' }}>
                        Customer: <strong style={{ color: 'var(--dp-text)' }}>{o.customerName}</strong> · {o.address?.locality || 'Damoh'} · Seller: <strong style={{ color: 'var(--dp-text)' }}>{sellerLabel}</strong>
                      </p>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px dashed var(--dp-border)' }}>
                        <span style={{ fontSize: '0.78rem', color: 'var(--dp-text-muted)' }}>
                          {activeOrderItems.length} item(s) · {o.paymentMethod === 'cod' || o.paymentMethod === 'cash' ? '💵 COD' : '💳 Prepaid'} · <strong style={{ color: 'var(--dp-accent)' }}>Open Task →</strong>
                        </span>
                        <div style={{ textAlign: 'right' }}>
                          <small style={{ display: 'block', fontSize: '0.68rem', color: 'var(--dp-text-muted)' }}>Order Bill</small>
                          <strong style={{ fontSize: '0.95rem', color: 'var(--dp-text)' }}>
                            ₹{((o.totalPaise || 0) / 100).toFixed(2)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: HISTORY */}
        {activeTab === 'history' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0, color: 'var(--dp-text)' }}>
                Delivery Shift History ({historyOrders.length})
              </h3>
            </div>
            {historyOrders.length === 0 ? (
              <div className="dp-empty" style={{ padding: '2.5rem' }}>
                <p style={{ color: 'var(--dp-text-muted)', fontSize: '0.9rem', margin: 0 }}>No completed orders in history yet.</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                {historyOrders.slice(0, 20).map((o) => (
                    <div key={o._id} className="dp-card" style={{ padding: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', fontFamily: 'monospace' }}>#{o.orderReference}</strong>
                        <small style={{ display: 'block', color: 'var(--dp-text-muted)', fontSize: '0.76rem', marginTop: '0.15rem' }}>
                          {o.customerName} · {o.address?.locality || 'Damoh'}
                        </small>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ display: 'inline-block', fontSize: '0.86rem', fontWeight: 900, color: '#16a34a', backgroundColor: 'rgba(22, 163, 74, 0.12)', border: '1px solid rgba(22, 163, 74, 0.3)', padding: '0.25rem 0.65rem', borderRadius: '8px' }}>
                          +₹{resolveTripPayoutRupees(o)} Earned
                        </span>
                        <small style={{ display: 'block', fontSize: '0.68rem', color: 'var(--dp-text-muted)', marginTop: '0.1rem' }}>
                          Order: ₹{((o.totalPaise || 0) / 100).toFixed(2)}
                        </small>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: EARNINGS & PAYSLIP */}
        {activeTab === 'payslip' && (
          <div style={{ marginTop: '0.5rem' }}>
            <DeliveryPartnerPaySlipPanel />
          </div>
        )}
      </main>

      <footer className="dp-footer">
        Fast {profile?.assignedCity || 'Damoh'} delivery · Doorstep inspection on delivery &amp; returns
      </footer>

      {/* Read-Only Verified Rider Profile Modal (City Admin Controlled) */}
      {showProfileModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Verified Delivery Partner Profile"
          onClick={() => setShowProfileModal(false)}
          className="dp-modal-backdrop"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="dp-modal-panel"
            style={{ maxWidth: 520, maxHeight: '88vh', overflowY: 'auto', display: 'grid', gap: '0.85rem' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                {profile?.onboardingDetails?.selfieUrl ? (
                  <img
                    src={profile.onboardingDetails.selfieUrl}
                    alt={profile?.name || 'Partner'}
                    style={{ width: 52, height: 52, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--dp-accent)', flexShrink: 0 }}
                  />
                ) : (
                  <span style={{ width: 52, height: 52, borderRadius: '50%', background: 'var(--dp-accent-soft)', color: 'var(--dp-accent)', display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: '1.15rem', flexShrink: 0 }}>
                    {(profile?.name || user.name || 'D').slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div>
                  <strong style={{ fontSize: '1.05rem', color: 'var(--dp-text)', display: 'block' }}>
                    {profile?.name || user.name || 'Delivery Partner'}
                  </strong>
                  <small style={{ color: 'var(--dp-text-muted)', fontSize: '0.74rem' }}>
                    {profile?.assignedCity || 'Damoh'} Operations Hub · {profile?.onboardingDetails?.verificationStatus?.toUpperCase() || 'ACTIVE'}
                  </small>
                </div>
              </div>
              <button type="button" className="dp-btn-outline" style={{ minHeight: 30, padding: '0.2rem 0.55rem' }} onClick={() => setShowProfileModal(false)}>
                ✕
              </button>
            </div>

            <div style={{ padding: '0.65rem 0.85rem', borderRadius: 10, background: 'var(--dp-surface-blue)', border: '1px solid var(--dp-surface-blue-border)', color: 'var(--dp-surface-blue-text)', fontSize: '0.76rem', fontWeight: 600 }}>
              🔒 Read-Only Profile: Only your City Admin can update personal, identity, vehicle, or bank details.
            </div>

            <div style={{ background: 'var(--dp-card-subtle)', border: '1px solid var(--dp-border)', borderRadius: 12, padding: '0.85rem', display: 'grid', gap: '0.55rem', fontSize: '0.8rem' }}>
              <strong style={{ fontSize: '0.74rem', textTransform: 'uppercase', color: 'var(--dp-accent)' }}>Personal &amp; Contact</strong>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Name:</span> <strong>{profile?.name || user.name || '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Mobile:</span> <strong>{profile?.phoneE164 || user.phoneE164 || user.phone || '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Email:</span> <strong>{profile?.email || user.email || '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>DOB / Gender:</span> <strong>{[profile?.onboardingDetails?.dateOfBirth, profile?.onboardingDetails?.gender].filter(Boolean).join(' · ') || '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Address:</span> <strong>{[profile?.onboardingDetails?.residentialAddress, profile?.assignedCity, profile?.onboardingDetails?.state, profile?.onboardingDetails?.pincode].filter(Boolean).join(', ') || '—'}</strong></div>
            </div>

            <div style={{ background: 'var(--dp-card-subtle)', border: '1px solid var(--dp-border)', borderRadius: 12, padding: '0.85rem', display: 'grid', gap: '0.55rem', fontSize: '0.8rem' }}>
              <strong style={{ fontSize: '0.74rem', textTransform: 'uppercase', color: 'var(--dp-accent)' }}>Identity &amp; Vehicle</strong>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Identity Doc:</span> <strong>{profile?.onboardingDetails?.identityDocType ? `${profile.onboardingDetails.identityDocType} (${profile.onboardingDetails.identityDocNumberMasked || 'Verified'})` : '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Vehicle Type:</span> <strong>{profile?.onboardingDetails?.vehicleType === 'E_RICKSHAW' ? 'E-Rickshaw' : (profile?.onboardingDetails?.vehicleType || '—')}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>RC Number:</span> <strong>{profile?.onboardingDetails?.vehicleRcNumber || '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Driving Licence:</span> <strong>{profile?.onboardingDetails?.dlNumber || '—'}{profile?.onboardingDetails?.dlExpiryDate ? ` (Valid till ${profile.onboardingDetails.dlExpiryDate})` : ''}</strong></div>
            </div>

            <div style={{ background: 'var(--dp-card-subtle)', border: '1px solid var(--dp-border)', borderRadius: 12, padding: '0.85rem', display: 'grid', gap: '0.55rem', fontSize: '0.8rem' }}>
              <strong style={{ fontSize: '0.74rem', textTransform: 'uppercase', color: 'var(--dp-accent)' }}>Bank &amp; Emergency Contact</strong>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Bank:</span> <strong>{profile?.onboardingDetails?.bankDetails?.bankName || '—'} {profile?.onboardingDetails?.bankDetails?.accountNumberMasked ? `(${profile.onboardingDetails.bankDetails.accountNumberMasked})` : ''}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>IFSC:</span> <strong>{profile?.onboardingDetails?.bankDetails?.ifscCode || '—'}</strong></div>
              <div><span style={{ color: 'var(--dp-text-muted)' }}>Emergency Contact:</span> <strong>{profile?.onboardingDetails?.emergencyContactName ? `${profile.onboardingDetails.emergencyContactName} (${profile.onboardingDetails.emergencyContactRel || 'Contact'}) · ${profile.onboardingDetails.emergencyContactPhone || ''}` : '—'}</strong></div>
            </div>
          </div>
        </div>
      )}

      {/* Hub Remittance & Handshake Modal (with Auto-Refreshing TOTP PIN) */}
      {showRemittanceModal && (
        <HubRemittanceModal
          cashInHandRupees={shiftMetrics.cashInHandRupees}
          remittancePin={profile?.remittancePin || '8392'}
          assignedCity={profile?.assignedCity || 'Damoh'}
          onClose={() => {
            setShowRemittanceModal(false);
            void loadData();
          }}
          onSettled={async () => {
            await loadData();
          }}
        />
      )}

      {/* Dynamic UPI QR Modal */}
      {showUpiModal && activeDelivery && (
        <DynamicUpiQrModal
          orderReference={activeDelivery.orderReference}
          amountRupees={amountToCollect}
          customerName={activeDelivery.customerName}
          onClose={() => setShowUpiModal(false)}
          onConfirmPayment={(utr) => {
            void executeStatusTransition('delivered', {
              paymentMode: 'upi_qr',
              upiUtr: utr,
            });
          }}
          onFallbackCash={() => {
            setSelectedPaymentMode('cash');
            setCashConfirmed(false);
          }}
        />
      )}

      {/* Road Failure / Exception Reporting Modal */}
      {reportingIssueOrder && (
        <DeliveryFailureReportModal
          order={reportingIssueOrder}
          onClose={() => setReportingIssueOrder(null)}
          onSuccess={(msg) => {
            setSuccessMsg(msg);
            setReportingIssueOrder(null);
            void loadData();
          }}
        />
      )}
    </div>
  );
};
