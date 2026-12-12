import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  api,
  resolveProductImageUrl,
  type CityAdminProductChangeItem,
  type CityAdminSellerActivityItem,
} from '../../api';

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDateTime(value?: string | Date): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtStatus(val?: string): string {
  if (!val) return 'Pending';
  return val.replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function StatusChip({ status }: { status?: string }) {
  const s = (status || '').toLowerCase();
  let bg = 'var(--ca-surface-subtle)';
  let color = 'var(--ca-text-soft)';
  let border = 'var(--ca-border)';

  if (['ready_for_pickup', 'picked_up', 'delivered', 'completed', 'approved', 'open', 'confirmed'].includes(s)) {
    bg = 'var(--ca-green-soft)';
    color = 'var(--ca-green-text)';
    border = 'var(--ca-green-border)';
  } else if (['cancelled', 'rejected', 'delivery_failed', 'closed'].includes(s)) {
    bg = 'var(--ca-red-soft)';
    color = 'var(--ca-red-text)';
    border = 'var(--ca-red-border)';
  } else if (['preparing', 'pending', 'waiting_for_all_sellers', 'placed'].includes(s)) {
    bg = 'var(--ca-amber-soft)';
    color = 'var(--ca-amber-text)';
    border = 'var(--ca-amber-border)';
  } else {
    bg = 'var(--ca-plum-soft)';
    color = 'var(--ca-plum)';
    border = 'var(--ca-border-strong)';
  }

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 9px',
        borderRadius: 999,
        fontSize: '0.72rem',
        fontWeight: 700,
        background: bg,
        color,
        border: `1px solid ${border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {fmtStatus(status)}
    </span>
  );
}

/* ==========================================================================
   1. COMPLETE PARENT ORDER & MULTI-SELLER BREAKDOWN + TIMELINE
   ========================================================================== */
export const CityAdminParentOrderBreakdown: React.FC<{ order: any }> = ({ order }) => {
  const breakdown: any[] = Array.isArray(order.sellerBreakdown) && order.sellerBreakdown.length > 0
    ? order.sellerBreakdown
    : [];
  const timeline: any[] = Array.isArray(order.activityTimeline) ? order.activityTimeline : [];
  const totalSellers = breakdown.length || (Array.isArray(order.subOrders) && order.subOrders.length > 0 ? order.subOrders.length : 1);
  const readySellers = breakdown.length
    ? breakdown.filter((b) => b.prepStatus === 'ready_for_pickup' || b.prepStatus === 'picked_up').length
    : 0;
  const isCombined = totalSellers > 1;
  const totalUnits = (order.items || []).reduce((sum: number, it: any) => sum + (it.quantity || 1), 0);
  const orderReturns: any[] =
    Array.isArray(order.returnRequests) && order.returnRequests.length > 0
      ? order.returnRequests
      : order.returnRequest?.status
        ? [order.returnRequest]
        : [];
  const findItemReturn = (it: any) =>
    orderReturns.find(
      (rr: any) =>
        (rr.orderItemId && it._id && String(rr.orderItemId) === String(it._id)) ||
        (rr.productId &&
          it.productId &&
          String(rr.productId) === String(it.productId) &&
          (!rr.variantId || !it.variantId || String(rr.variantId) === String(it.variantId))),
    );

  const [expandedSellers, setExpandedSellers] = useState<Record<string, boolean>>({});
  const isExpanded = (key: string) => expandedSellers[key] ?? true;

  return (
    <div style={{ display: 'grid', gap: 16, marginBottom: 18 }}>
      {/* Consolidated Order Type & Live Readiness Strip */}
      <section className="city-admin-panel">
        <div className="city-admin-panel-heading">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span
              style={{
                padding: '4px 11px',
                borderRadius: 999,
                fontSize: '0.72rem',
                fontWeight: 800,
                letterSpacing: '0.04em',
                background: isCombined ? 'var(--ca-active-nav)' : 'var(--ca-surface-subtle)',
                color: isCombined ? '#ffffff' : 'var(--ca-text)',
                border: isCombined ? 'none' : '1px solid var(--ca-border-strong)',
              }}
            >
              {isCombined ? `COMBINED ORDER · ${totalSellers} SELLERS` : 'SINGLE-SELLER ORDER'}
            </span>
            <h2 style={{ margin: 0 }}>
              Parent Order #{order.orderReference}
            </h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--ca-muted)' }}>
              {readySellers} of {totalSellers} Seller{totalSellers > 1 ? 's' : ''} Ready
            </span>
            <StatusChip
              status={
                order.deliveryPartner?.name
                  ? 'partner_assigned'
                  : readySellers === totalSellers
                    ? 'ready_for_assignment'
                    : 'waiting_for_all_sellers'
              }
            />
          </div>
        </div>

        {/* Consolidated Order Summary Bar */}
        <div
          style={{
            padding: '14px 18px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12,
            borderBottom: '1px solid var(--ca-border)',
            background: 'var(--ca-surface-subtle)',
          }}
        >
          <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ca-muted)', textTransform: 'uppercase' }}>Customer</div>
            <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>{order.customerName}</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>{order.customerPhoneE164 || '—'}</div>
          </div>
          <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ca-muted)', textTransform: 'uppercase' }}>Shops &amp; Products</div>
            <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>
              {totalSellers} Shop{totalSellers > 1 ? 's' : ''} · {(order.items || []).length} Line{(order.items || []).length !== 1 ? 's' : ''} ({totalUnits} units)
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>
              {isCombined ? 'Combined single checkout' : 'Single shop checkout'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ca-muted)', textTransform: 'uppercase' }}>Product Value + Delivery</div>
            <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>
              {fmtInr(order.subtotalPaise)} + {fmtInr(order.deliveryFeePaise)}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>Single consolidated delivery fee</div>
          </div>
          <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ca-muted)', textTransform: 'uppercase' }}>Final Payable</div>
            <div style={{ fontWeight: 900, fontSize: '1rem', color: 'var(--ca-plum)' }}>{fmtInr(order.totalPaise)}</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>
              {(order.paymentMethod || '').toUpperCase()} · {fmtStatus(order.paymentStatus)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ca-muted)', textTransform: 'uppercase' }}>Delivery Partner</div>
            <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>
              {order.deliveryPartner?.name || (readySellers < totalSellers ? 'Waiting for All Sellers' : 'Not Assigned')}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>
              {order.deliveryPartner?.phoneE164 || '1 Partner collects all shops'}
            </div>
          </div>
        </div>

        {/* Seller-wise Expandable Sub-Order Breakdown */}
        <div style={{ padding: 18, display: 'grid', gap: 12 }}>
          <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ca-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Seller-wise Sub-Order &amp; Product Breakdown
          </div>

          {breakdown.map((sub, idx) => {
            const key = String(sub.subOrderId || idx);
            const open = isExpanded(key);
            return (
              <div
                key={key}
                style={{
                  border: '1px solid var(--ca-border-strong)',
                  borderRadius: 12,
                  overflow: 'hidden',
                  background: 'var(--ca-surface)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setExpandedSellers((prev) => ({ ...prev, [key]: !open }))}
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    background: 'var(--ca-surface-subtle)',
                    border: 'none',
                    borderBottom: open ? '1px solid var(--ca-border)' : 'none',
                    color: 'var(--ca-text)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>
                      Shop {idx + 1}: {sub.shopName}
                      <span style={{ marginLeft: 8, fontSize: '0.74rem', fontFamily: 'monospace', color: 'var(--ca-muted)' }}>
                        Sub-ID #{String(sub.subOrderId).slice(-6).toUpperCase()}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--ca-muted)', marginTop: 2 }}>
                      {[sub.sellerOwnerName, sub.phoneE164, sub.shopAddress].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.88rem' }}>{fmtInr(sub.subtotalPaise)}</strong>
                    <StatusChip status={sub.prepStatus} />
                    <StatusChip status={sub.pickedUp ? 'picked_up' : 'pickup_pending'} />
                    <span style={{ fontSize: '0.8rem', color: 'var(--ca-muted)' }}>{open ? '▾' : '▸'}</span>
                  </div>
                </button>

                {open && (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="city-admin-table" style={{ width: '100%', margin: 0 }}>
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Variant / SKU</th>
                          <th>Qty</th>
                          <th>Unit Price</th>
                          {orderReturns.length > 0 && <th>Return Status</th>}
                          <th style={{ textAlign: 'right' }}>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(sub.items || []).map((it: any, i: number) => {
                          const variantEntries =
                            it.variantAttributes && typeof it.variantAttributes === 'object'
                              ? Object.entries(it.variantAttributes).filter(
                                  ([k, v]) => Boolean(v) && !['sellingprice', 'mrp', 'baseprice'].includes(k.toLowerCase()),
                                )
                              : [];
                          const matchedReturn = findItemReturn(it);
                          return (
                            <tr
                              key={i}
                              style={
                                matchedReturn
                                  ? { background: 'var(--ca-amber-soft)' }
                                  : undefined
                              }
                            >
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  {it.imageUrl ? (
                                    <img
                                      src={resolveProductImageUrl(it.imageUrl)}
                                      alt={it.productName}
                                      style={{ width: 38, height: 38, borderRadius: 8, objectFit: 'cover', border: '1px solid var(--ca-border)' }}
                                    />
                                  ) : (
                                    <div style={{ width: 38, height: 38, borderRadius: 8, background: 'var(--ca-surface-subtle)', display: 'grid', placeItems: 'center', fontSize: 14 }}>
                                      📦
                                    </div>
                                  )}
                                  <strong>{it.productName}</strong>
                                </div>
                              </td>
                              <td style={{ fontSize: '0.78rem', color: 'var(--ca-muted)' }}>
                                {[
                                  variantEntries.map(([k, v]) => `${k}: ${String(v)}`).join(', '),
                                  it.sku ? `SKU: ${it.sku}` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || 'Standard'}
                              </td>
                              <td><strong>×{it.quantity}</strong></td>
                              <td>{fmtInr(it.unitPricePaise)}</td>
                              {orderReturns.length > 0 && (
                                <td>
                                  {matchedReturn ? (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                        padding: '3px 9px',
                                        borderRadius: 999,
                                        fontSize: '0.72rem',
                                        fontWeight: 800,
                                        background: 'var(--ca-amber-soft)',
                                        color: 'var(--ca-amber-text)',
                                        border: '1px solid var(--ca-amber-border)',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {matchedReturn.returnRequestId ? `${matchedReturn.returnRequestId} · ` : ''}
                                      {fmtStatus(matchedReturn.status)}
                                    </span>
                                  ) : (
                                    <span style={{ fontSize: '0.74rem', color: 'var(--ca-muted)' }}>No Return</span>
                                  )}
                                </td>
                              )}
                              <td style={{ textAlign: 'right', fontWeight: 800 }}>{fmtInr(it.lineTotalPaise)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Complete Chronological Order Activity Timeline */}
      {timeline.length > 0 && (
        <section className="city-admin-panel">
          <div className="city-admin-panel-heading">
            <div>
              <h2>Complete Order Activity Timeline ({timeline.length})</h2>
              <p>Live chronological record of Customer, Seller, Dispatch, and Delivery Partner actions.</p>
            </div>
          </div>
          <div style={{ padding: '14px 18px', display: 'grid', gap: 10 }}>
            {[...timeline].reverse().map((ev) => (
              <div
                key={ev.index}
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'var(--ca-surface-subtle)',
                  border: '1px solid var(--ca-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'grid', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.84rem' }}>{ev.actorName}</strong>
                    <span style={{ fontSize: '0.72rem', color: 'var(--ca-muted)' }}>({fmtStatus(ev.actorRole)})</span>
                    {ev.previousStatus && ev.previousStatus !== 'none' && (
                      <span style={{ fontSize: '0.74rem', color: 'var(--ca-muted)' }}>
                        {fmtStatus(ev.previousStatus)} →
                      </span>
                    )}
                    <StatusChip status={ev.newStatus} />
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ca-text-soft)' }}>{ev.note}</div>
                </div>
                <span style={{ fontSize: '0.75rem', color: 'var(--ca-muted)', whiteSpace: 'nowrap' }}>
                  {fmtDateTime(ev.changedAt)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

/* ==========================================================================
   2. PRODUCT ACTIVITY & CHANGE HISTORY PANEL
   ========================================================================== */
export const CityAdminProductChangesPanel: React.FC<{ sellers?: Array<{ _id: string; name?: string; phoneE164?: string }> }> = ({
  sellers = [],
}) => {
  const [rows, setRows] = useState<CityAdminProductChangeItem[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [field, setField] = useState('all');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (q.trim()) params.set('q', q.trim());
      if (sellerId) params.set('sellerId', sellerId);
      if (field !== 'all') params.set('field', field);
      const res = await api.cityAdminProductChanges(params);
      setRows(res.data || []);
      setTotalPages(res.pagination?.totalPages || 1);
    } finally {
      setLoading(false);
    }
  }, [page, q, sellerId, field]);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(false);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <section className="city-admin-panel city-admin-order-directory">
      <div className="city-admin-order-tools">
        <label className="city-admin-search-field">
          <span aria-hidden="true">⌕</span>
          <input
            placeholder="Search product name, ID, or shop…"
            value={q}
            onChange={(e) => { setPage(1); setQ(e.target.value); }}
          />
        </label>
        <select value={field} onChange={(e) => { setPage(1); setField(e.target.value); }}>
          <option value="all">All changed fields</option>
          <option value="Price">Price changes</option>
          <option value="Stock">Stock changes</option>
          <option value="New Listing">New submissions</option>
          <option value="Moderation">Approval / Moderation</option>
        </select>
        <select value={sellerId} onChange={(e) => { setPage(1); setSellerId(e.target.value); }}>
          <option value="">All District sellers</option>
          {sellers.map((s) => (
            <option key={s._id} value={s._id}>{s.name || s.phoneE164}</option>
          ))}
        </select>
        <button type="button" className="city-admin-secondary-button" onClick={() => void load(true)}>
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="city-admin-empty">Loading product change history…</div>
      ) : rows.length === 0 ? (
        <div className="city-admin-empty">No product updates recorded matching these filters.</div>
      ) : (
        <div className="city-admin-table-wrap">
          <table className="city-admin-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Seller / Shop</th>
                <th>Updated Field</th>
                <th>Previous → New Value</th>
                <th>Updated By</th>
                <th>Approval</th>
                <th>Date &amp; Time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {r.productImage ? (
                        <img
                          src={resolveProductImageUrl(r.productImage)}
                          alt={r.productName}
                          style={{ width: 34, height: 34, borderRadius: 8, objectFit: 'cover' }}
                        />
                      ) : null}
                      <div>
                        <strong>{r.productName}</strong>
                        <small style={{ display: 'block', fontFamily: 'monospace' }}>#{r.productId.slice(-8)}</small>
                      </div>
                    </div>
                  </td>
                  <td>{r.sellerName}</td>
                  <td><strong>{r.field}</strong></td>
                  <td>
                    <span style={{ color: 'var(--ca-muted)', textDecoration: r.previousValue !== '—' ? 'line-through' : 'none' }}>
                      {r.previousValue}
                    </span>
                    <span style={{ margin: '0 6px', color: 'var(--ca-muted)' }}>→</span>
                    <strong style={{ color: 'var(--ca-plum)' }}>{r.newValue}</strong>
                  </td>
                  <td>{r.updatedBy}</td>
                  <td><StatusChip status={r.approvalStatus} /></td>
                  <td>{fmtDateTime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ padding: 14, display: 'flex', justifyContent: 'center', gap: 8 }}>
          <button type="button" className="city-admin-secondary-button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span style={{ padding: '6px 12px', fontSize: '0.82rem' }}>Page {page} of {totalPages}</span>
          <button type="button" className="city-admin-secondary-button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      )}
    </section>
  );
};

/* ==========================================================================
   3. DEDICATED SELLER ACTIVITY MONITOR PANEL
   ========================================================================== */
export const CityAdminSellerActivityPanel: React.FC = () => {
  const [rows, setRows] = useState<CityAdminSellerActivityItem[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('all');
  const [from, setFrom] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (q.trim()) params.set('q', q.trim());
      if (category !== 'all') params.set('category', category);
      if (from) params.set('from', from);
      const res = await api.cityAdminSellerActivity(params);
      setRows(res.data || []);
      setTotalPages(res.pagination?.totalPages || 1);
    } finally {
      setLoading(false);
    }
  }, [page, q, category, from]);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(false);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <section className="city-admin-panel city-admin-order-directory">
      <div className="city-admin-order-tools">
        <label className="city-admin-search-field">
          <span aria-hidden="true">⌕</span>
          <input
            placeholder="Search seller, shop, order #, or product…"
            value={q}
            onChange={(e) => { setPage(1); setQ(e.target.value); }}
          />
        </label>
        <select value={category} onChange={(e) => { setPage(1); setCategory(e.target.value); }}>
          <option value="all">All seller activities</option>
          <option value="orders">Order confirmations &amp; readiness</option>
          <option value="products">Products, price &amp; stock</option>
          <option value="shop">Shop open / close</option>
          <option value="onboarding">Onboarding &amp; approvals</option>
        </select>
        <label className="city-admin-date-filter">
          <span>From</span>
          <input type="date" value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} />
        </label>
        <button type="button" className="city-admin-secondary-button" onClick={() => void load(true)}>
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="city-admin-empty">Loading live seller activity…</div>
      ) : rows.length === 0 ? (
        <div className="city-admin-empty">No seller activity recorded matching these filters.</div>
      ) : (
        <div className="city-admin-table-wrap">
          <table className="city-admin-table">
            <thead>
              <tr>
                <th>Seller / Shop</th>
                <th>Category</th>
                <th>Activity</th>
                <th>Order / Product Ref</th>
                <th>Previous → New</th>
                <th>Status</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ev) => (
                <tr key={ev.id}>
                  <td><strong>{ev.sellerName}</strong></td>
                  <td style={{ textTransform: 'capitalize' }}>{ev.category}</td>
                  <td>{ev.description}</td>
                  <td>
                    {ev.relatedRef.startsWith('QKY-') || ev.relatedRef.startsWith('ES-') ? (
                      <Link to={`/city-admin/orders?q=${encodeURIComponent(ev.relatedRef)}`} style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                        #{ev.relatedRef}
                      </Link>
                    ) : (
                      <span style={{ fontFamily: 'monospace' }}>{ev.relatedRef}</span>
                    )}
                  </td>
                  <td>
                    <span style={{ color: 'var(--ca-muted)' }}>{fmtStatus(ev.previousValue)}</span>
                    <span style={{ margin: '0 6px', color: 'var(--ca-muted)' }}>→</span>
                    <strong>{fmtStatus(ev.newValue)}</strong>
                  </td>
                  <td><StatusChip status={ev.status} /></td>
                  <td>{fmtDateTime(ev.timestamp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ padding: 14, display: 'flex', justifyContent: 'center', gap: 8 }}>
          <button type="button" className="city-admin-secondary-button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span style={{ padding: '6px 12px', fontSize: '0.82rem' }}>Page {page} of {totalPages}</span>
          <button type="button" className="city-admin-secondary-button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      )}
    </section>
  );
};
