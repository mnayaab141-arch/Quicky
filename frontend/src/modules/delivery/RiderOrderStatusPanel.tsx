import React, { useState } from 'react';
import { api } from '../../api';
import type { Order } from '../../types';

interface RiderOrderStatusPanelProps {
  orders: Order[];
  onRefresh: () => Promise<void> | void;
}

type RiderQuickStatus = 'picked_up' | 'out_for_delivery' | 'delivered';

const STATUS_LABELS: Record<RiderQuickStatus, string> = {
  picked_up: 'Picked Up',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
};

function formatAmount(paise?: number): string {
  return `₹${((paise ?? 0) / 100).toFixed(2)}`;
}

function canClickStatus(current: string, target: RiderQuickStatus): boolean {
  if (target === 'picked_up') {
    return ['delivery_partner_assigned', 'ready_for_pickup', 'preparing', 'out_for_pickup'].includes(current);
  }
  if (target === 'out_for_delivery') {
    return ['picked_up', 'out_for_pickup'].includes(current);
  }
  if (target === 'delivered') {
    return ['out_for_delivery', 'picked_up'].includes(current);
  }
  return false;
}

export const RiderOrderStatusPanel: React.FC<RiderOrderStatusPanelProps> = ({
  orders,
  onRefresh,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [otpByOrder, setOtpByOrder] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const forwardOrders = orders.filter((o) =>
    [
      'delivery_partner_assigned',
      'ready_for_pickup',
      'preparing',
      'out_for_pickup',
      'picked_up',
      'out_for_delivery',
    ].includes(o.fulfilmentStatus),
  );

  const handleStatusAction = async (order: Order, nextStatus: RiderQuickStatus) => {
    const key = `${order._id}:${nextStatus}`;
    setBusyKey(key);
    setFeedback(null);

    try {
      const isPrepaid = order.paymentStatus === 'confirmed' || order.paymentMethod !== 'cash';
      const enteredOtp = (otpByOrder[order._id] || '').trim();

      if (nextStatus === 'delivered' && isPrepaid && order.deliveryOtp && !enteredOtp) {
        setFeedback({
          type: 'error',
          text: `Enter the 6-digit Customer Delivery OTP for ${order.orderReference} before marking Delivered.`,
        });
        setBusyKey(null);
        return;
      }

      await api.updatePartnerOrderStatus(
        order._id,
        nextStatus,
        undefined,
        nextStatus === 'delivered' && !isPrepaid ? true : undefined,
        nextStatus === 'delivered' && isPrepaid && enteredOtp ? enteredOtp : undefined,
        nextStatus === 'delivered' ? (isPrepaid ? 'prepaid_online' : 'cash') : undefined,
      );

      setFeedback({
        type: 'success',
        text: `Order ${order.orderReference} marked as ${STATUS_LABELS[nextStatus]}. Buyer & Seller notified via email.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update order status.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section
      aria-label="Rider Order Status Panel"
      style={{
        display: 'grid',
        gap: '1rem',
      }}
    >
      <div
        style={{
          padding: '1rem 1.15rem',
          borderRadius: '14px',
          border: '1px solid var(--dp-border, var(--q-border))',
          background: 'var(--dp-card, var(--q-surface))',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: 'var(--dp-text, var(--q-text-heading))' }}>
              Rider Order Status Panel
            </h2>
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.82rem', color: 'var(--dp-text-muted, var(--q-text-muted))' }}>
              Update delivery progress in one tap. Every status update saves to the database and emails both Buyer and Seller.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            style={{
              padding: '0.45rem 0.85rem',
              borderRadius: '10px',
              border: '1px solid var(--dp-border, var(--q-border))',
              background: 'transparent',
              color: 'var(--dp-text, var(--q-text-heading))',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Refresh Orders
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            style={{
              marginTop: '0.85rem',
              padding: '0.65rem 0.85rem',
              borderRadius: '10px',
              fontSize: '0.84rem',
              fontWeight: 600,
              background: feedback.type === 'success' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
              color: feedback.type === 'success' ? '#10b981' : '#ef4444',
              border: `1px solid ${feedback.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {forwardOrders.length === 0 ? (
        <div
          style={{
            padding: '2rem 1.25rem',
            borderRadius: '14px',
            border: '1px dashed var(--dp-border, var(--q-border))',
            background: 'var(--dp-card, var(--q-surface))',
            textAlign: 'center',
            color: 'var(--dp-text-muted, var(--q-text-muted))',
            fontSize: '0.9rem',
          }}
        >
          No active assigned deliveries right now. New assignments will appear here automatically.
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '0.9rem' }}>
          {forwardOrders.map((order) => {
            const isPrepaid = order.paymentStatus === 'confirmed' || order.paymentMethod !== 'cash';
            const needsOtp = isPrepaid && Boolean(order.deliveryOtp);
            const isPickedUp = order.fulfilmentStatus === 'picked_up';
            const isOutForDelivery = order.fulfilmentStatus === 'out_for_delivery';

            return (
              <article
                key={order._id}
                style={{
                  padding: '1rem 1.15rem',
                  borderRadius: '14px',
                  border: '1px solid var(--dp-border, var(--q-border))',
                  background: 'var(--dp-card, var(--q-surface))',
                  display: 'grid',
                  gap: '0.8rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--dp-text, var(--q-text-heading))' }}>
                      {order.orderReference}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--dp-text-muted, var(--q-text-muted))', marginTop: '0.15rem' }}>
                      Buyer: <strong style={{ color: 'var(--dp-text, var(--q-text-heading))' }}>{order.customerName}</strong> · {isPrepaid ? 'Prepaid' : 'COD'} · {formatAmount(order.totalPaise)}
                    </div>
                    {order.address && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--dp-text-muted, var(--q-text-muted))', marginTop: '0.2rem' }}>
                        {[order.address.addressLine1, order.address.locality, order.address.city, order.address.postalCode].filter(Boolean).join(', ')}
                      </div>
                    )}
                  </div>
                  <span
                    style={{
                      padding: '0.24rem 0.65rem',
                      borderRadius: '9999px',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      textTransform: 'capitalize',
                      background: 'rgba(99, 102, 241, 0.14)',
                      color: 'var(--dp-accent, #6366f1)',
                    }}
                  >
                    {order.fulfilmentStatus.replaceAll('_', ' ')}
                  </span>
                </div>

                {needsOtp && (isPickedUp || isOutForDelivery) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <label
                      htmlFor={`rider-otp-${order._id}`}
                      style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--dp-text-muted, var(--q-text-muted))' }}
                    >
                      Prepaid Delivery OTP:
                    </label>
                    <input
                      id={`rider-otp-${order._id}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="6-digit OTP"
                      value={otpByOrder[order._id] || ''}
                      onChange={(e) =>
                        setOtpByOrder((prev) => ({
                          ...prev,
                          [order._id]: e.target.value.replace(/\D/g, '').slice(0, 6),
                        }))
                      }
                      style={{
                        width: '130px',
                        padding: '0.4rem 0.6rem',
                        borderRadius: '8px',
                        border: '1px solid var(--dp-border, var(--q-border))',
                        background: 'var(--dp-bg, transparent)',
                        color: 'var(--dp-text, var(--q-text-heading))',
                        fontSize: '0.84rem',
                        letterSpacing: '2px',
                      }}
                    />
                  </div>
                )}

                <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                  {(['picked_up', 'out_for_delivery', 'delivered'] as RiderQuickStatus[]).map((targetStatus) => {
                    const enabled = canClickStatus(order.fulfilmentStatus, targetStatus);
                    const isBusy = busyKey === `${order._id}:${targetStatus}`;
                    const palette: Record<RiderQuickStatus, { bg: string; color: string }> = {
                      picked_up: { bg: '#f59e0b', color: '#111827' },
                      out_for_delivery: { bg: '#2563eb', color: '#ffffff' },
                      delivered: { bg: '#10b981', color: '#ffffff' },
                    };

                    return (
                      <button
                        key={targetStatus}
                        type="button"
                        disabled={!enabled || busyKey !== null}
                        onClick={() => void handleStatusAction(order, targetStatus)}
                        style={{
                          flex: '1 1 130px',
                          padding: '0.62rem 0.9rem',
                          borderRadius: '10px',
                          border: 'none',
                          fontSize: '0.84rem',
                          fontWeight: 800,
                          cursor: enabled && busyKey === null ? 'pointer' : 'not-allowed',
                          opacity: enabled ? 1 : 0.42,
                          background: palette[targetStatus].bg,
                          color: palette[targetStatus].color,
                        }}
                      >
                        {isBusy ? 'Updating…' : STATUS_LABELS[targetStatus]}
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
