import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';

type NotificationsResponse = Awaited<ReturnType<typeof api.cityAdminNotifications>>;

type WorkCategoryFilter =
  | 'all'
  | 'rider_assignment'
  | 'delivery_failure'
  | 'product_activation'
  | 'seller_activation'
  | 'partner_activation'
  | 'return_refund'
  | 'payment_cash'
  | 'support_ticket';

export const CityAdminNotificationsPage: React.FC = () => {
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'critical' | 'high' | 'medium'>('all');
  const [categoryFilter, setCategoryFilter] = useState<WorkCategoryFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError('');
    try {
      setData(await api.cityAdminNotifications());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to load notifications.');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    const refresh = () => {
      if (!document.hidden) void load(false);
    };
    const timer = window.setInterval(refresh, 25_000);
    window.addEventListener('city-admin-order-updated', refresh);
    window.addEventListener('city-admin-work-updated', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('city-admin-order-updated', refresh);
      window.removeEventListener('city-admin-work-updated', refresh);
    };
  }, [load]);

  const counts = data?.countsByCategory;
  const totalPending = data?.totalUnread ?? 0;

  const items = (data?.items ?? []).filter((item) => {
    const matchesPriority = priorityFilter === 'all' || item.priority === priorityFilter;
    const matchesCategory = categoryFilter === 'all' || item.categoryKey === categoryFilter;
    return matchesPriority && matchesCategory;
  });

  const badgeColors = (priority: 'critical' | 'high' | 'medium') =>
    priority === 'critical'
      ? { bg: 'var(--ca-red-soft)', border: 'var(--ca-red-border)', text: 'var(--ca-red-text)' }
      : priority === 'high'
        ? { bg: 'var(--ca-amber-soft)', border: 'var(--ca-amber-border)', text: 'var(--ca-amber-text)' }
        : { bg: 'var(--ca-blue-soft)', border: 'var(--ca-blue-border)', text: 'var(--ca-blue-text)' };

  const workCategoryPills: Array<{ id: WorkCategoryFilter; label: string; count: number; emoji: string }> = [
    { id: 'all', label: 'All Pending Work', count: totalPending, emoji: '📋' },
    { id: 'rider_assignment', label: 'Rider Assignment / Auto-Dispatch Failed', count: counts?.rider_assignment ?? 0, emoji: '🛵' },
    { id: 'delivery_failure', label: 'Delivery Failures & SLA Breaches', count: counts?.delivery_failure ?? 0, emoji: '🚨' },
    { id: 'product_activation', label: 'Product Activation', count: counts?.product_activation ?? 0, emoji: '📦' },
    { id: 'seller_activation', label: 'Seller Activation', count: counts?.seller_activation ?? 0, emoji: '🏪' },
    { id: 'partner_activation', label: 'Delivery Partner Activation', count: counts?.partner_activation ?? 0, emoji: '🪪' },
    { id: 'return_refund', label: 'Returns & Refunds', count: counts?.return_refund ?? 0, emoji: '↩️' },
    { id: 'payment_cash', label: 'Payments & Cash Remittance', count: counts?.payment_cash ?? 0, emoji: '💵' },
    { id: 'support_ticket', label: 'Complaints & Tickets', count: counts?.support_ticket ?? 0, emoji: '🎫' },
  ];

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">{data?.city ?? 'DISTRICT'} PENDING WORK QUEUE</p>
          <h1>Notifications &amp; Pending Work ({totalPending})</h1>
          <p>
            Every task requiring City Admin action stays here until completed. The sidebar badge count reduces automatically as you finish each item.
          </p>
        </div>
        <button type="button" className="city-admin-secondary-button" onClick={() => void load(true)}>
          Refresh ⟳
        </button>
      </div>

      {/* Live Status Banner */}
      <div
        role="status"
        style={{
          marginBottom: 16,
          padding: '12px 16px',
          borderRadius: 12,
          background: totalPending > 0 ? 'var(--ca-amber-soft)' : 'var(--ca-green-soft)',
          border: `1px solid ${totalPending > 0 ? 'var(--ca-amber-border)' : 'var(--ca-green-border)'}`,
          color: totalPending > 0 ? 'var(--ca-amber-text)' : 'var(--ca-green-text)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          fontSize: '0.84rem',
          fontWeight: 700,
        }}
      >
        <span>
          {totalPending > 0
            ? `🎯 Target: Keep at 0 — You have ${totalPending} pending task${totalPending === 1 ? '' : 's'} to complete.`
            : '✓ All Clear! Zero pending City Admin work items right now.'}
        </span>
        <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>
          Auto-clears as soon as work is completed
        </span>
      </div>

      {/* Work Category Filter Pills with Live Counts */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 14,
        }}
      >
        {workCategoryPills.map((cat) => {
          const active = categoryFilter === cat.id;
          const hasWork = cat.count > 0;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryFilter(cat.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '6px 12px',
                borderRadius: 999,
                fontSize: '0.76rem',
                fontWeight: 700,
                cursor: 'pointer',
                border: active
                  ? '1.5px solid var(--ca-plum)'
                  : `1px solid ${hasWork ? 'var(--ca-amber-border)' : 'var(--ca-border)'}`,
                background: active
                  ? 'var(--ca-active-nav)'
                  : hasWork
                    ? 'var(--ca-surface)'
                    : 'var(--ca-surface-subtle)',
                color: active ? '#FFFFFF' : 'var(--ca-text)',
                boxShadow: active ? '0 3px 10px rgba(91, 63, 217, 0.28)' : 'none',
              }}
            >
              <span aria-hidden="true">{cat.emoji}</span>
              <span>{cat.label}</span>
              <span
                style={{
                  minWidth: 20,
                  height: 20,
                  padding: '0 6px',
                  borderRadius: 999,
                  fontSize: '0.7rem',
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: active
                    ? 'rgba(255,255,255,0.22)'
                    : hasWork
                      ? '#EF4444'
                      : 'var(--ca-green-soft)',
                  color: active
                    ? '#FFFFFF'
                    : hasWork
                      ? '#FFFFFF'
                      : 'var(--ca-green-text)',
                }}
              >
                {cat.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Priority Tabs */}
      <div className="city-admin-tabs" role="tablist">
        {(['all', 'critical', 'high', 'medium'] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={priorityFilter === p}
            className={priorityFilter === p ? 'active' : ''}
            onClick={() => setPriorityFilter(p)}
            style={{ textTransform: 'capitalize' }}
          >
            {p === 'all' ? `All Priorities (${items.length})` : p}
          </button>
        ))}
      </div>

      {error && (
        <div className="city-admin-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void load(true)}>Retry</button>
        </div>
      )}

      <section className="city-admin-panel" style={{ marginTop: 16 }}>
        {loading ? (
          <div className="city-admin-empty">Checking live District pending work…</div>
        ) : items.length ? (
          <div style={{ display: 'grid' }}>
            {items.map((item) => {
              const c = badgeColors(item.priority);
              return (
                <div
                  key={item.id}
                  style={{
                    padding: '14px 18px',
                    borderBottom: '1px solid var(--ca-border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 14,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'grid', gap: 4, minWidth: 0, flex: '1 1 320px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          background: c.bg,
                          border: `1px solid ${c.border}`,
                          color: c.text,
                        }}
                      >
                        {item.priority}
                      </span>
                      <span style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--ca-plum)' }}>{item.category}</span>
                      <small style={{ color: 'var(--ca-muted)', fontSize: '0.72rem' }}>
                        · {new Date(item.createdAt).toLocaleString('en-IN')}
                      </small>
                    </div>
                    <strong style={{ fontSize: '0.92rem', color: 'var(--ca-text)' }}>{item.title}</strong>
                    <span style={{ fontSize: '0.8rem', color: 'var(--ca-muted)' }}>{item.detail}</span>
                  </div>
                  <Link
                    to={item.link}
                    className="city-admin-primary-button"
                    style={{ minHeight: 34, padding: '0 14px', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none', whiteSpace: 'nowrap' }}
                  >
                    {item.actionLabel || 'Open'} →
                  </Link>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="city-admin-empty">
            ✓ All clear — no pending work items match this filter.
          </div>
        )}
      </section>
    </div>
  );
};
