import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../../api';
import type { Product } from '../../types';
import { SellerStockStepper } from './SellerStockStepper';

const cardStyle: React.CSSProperties = {
  background: 'var(--surface, #ffffff)',
  border: '1px solid var(--border, #e2e8f0)',
  borderRadius: '16px',
  padding: '1.25rem',
};

const formatRupees = (paise = 0) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------------------
// 1. CATEGORIES VIEW
// ---------------------------------------------------------------------------
export function SellerCategoriesView({
  products,
  onSelectCategory,
  onAddProduct,
}: {
  products: Product[];
  onSelectCategory: (categoryId: string) => void;
  onAddProduct: () => void;
}): ReactNode {
  const [categories, setCategories] = useState<Array<{ categoryId: string; categoryName: string; subcategories?: Array<{ subcategoryId: string; subcategoryName: string }> }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    api
      .categories()
      .then((res) => setCategories(Array.isArray(res) ? res : []))
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load categories.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div style={cardStyle}>Loading Quicky categories…</div>;
  if (error) return <div style={{ ...cardStyle, color: '#b91c1c' }}>{error}</div>;

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>Product Categories</h2>
          <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
            Browse Quicky marketplace categories and see your active listings in each category.
          </p>
        </div>
        <button type="button" className="button" onClick={onAddProduct}>
          + Add Product
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))', gap: '1rem' }}>
        {categories.map((cat) => {
          const count = products.filter((p) => p.categoryId === cat.categoryId || p.category === cat.categoryName).length;
          return (
            <div key={cat.categoryId} style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <strong style={{ fontSize: '1.05rem' }}>{cat.categoryName}</strong>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, padding: '0.2rem 0.6rem', borderRadius: '999px', background: '#f3e8ff', color: '#581c87' }}>
                  {count} listed
                </span>
              </div>
              {cat.subcategories && cat.subcategories.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.75rem' }}>
                  {cat.subcategories.slice(0, 6).map((sub) => (
                    <span key={sub.subcategoryId} style={{ fontSize: '0.75rem', padding: '0.18rem 0.5rem', borderRadius: '6px', background: 'var(--qs-surface-soft, #f1f5f9)', color: 'var(--qs-text-muted, #475569)', border: '1px solid var(--qs-border, transparent)' }}>
                      {sub.subcategoryName}
                    </span>
                  ))}
                </div>
              )}
              <div style={{ marginTop: '1rem', display: 'flex', gap: '0.5rem' }}>
                <button type="button" className="button button-outline" style={{ fontSize: '0.82rem', padding: '0.4rem 0.75rem' }} onClick={() => onSelectCategory(cat.categoryId)}>
                  View My Products
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. INVENTORY VIEW (Per-variant stock steppers + stock adjustment history)
// ---------------------------------------------------------------------------
export function SellerInventoryView(): ReactNode {
  const [filter, setFilter] = useState<'all' | 'low_stock' | 'out_of_stock' | 'in_stock'>('all');
  const [q, setQ] = useState('');
  const [data, setData] = useState<{
    summary: { totalProducts: number; outOfStock: number; lowStock: number; healthyStock: number };
    items: Array<Product & { statusLabel?: string }>;
    recentHistory: Array<{ _id: string; quantityChange: number; reason: string; createdAt: string; newStock?: number }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getSellerInventory(filter, q);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }, [filter, q]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>Inventory & Stock Control</h2>
          <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
            Atomic stock updates per product and variant. Zero-stock items automatically become Out of Stock.
          </p>
        </div>
        <button type="button" className="button button-outline" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {data && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem' }}>
          {[
            { label: 'Total Products', value: data.summary.totalProducts, key: 'all' as const },
            { label: 'Healthy Stock', value: data.summary.healthyStock, key: 'in_stock' as const },
            { label: 'Low Stock', value: data.summary.lowStock, key: 'low_stock' as const },
            { label: 'Out of Stock', value: data.summary.outOfStock, key: 'out_of_stock' as const },
          ].map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setFilter(s.key)}
              style={{
                ...cardStyle,
                textAlign: 'left',
                cursor: 'pointer',
                borderColor: filter === s.key ? '#4A0E4E' : 'var(--border, #e2e8f0)',
              }}
            >
              <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>{s.label}</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800, marginTop: '0.25rem' }}>{s.value}</div>
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search product name or SKU…"
          style={{ flex: '1 1 240px', padding: '0.6rem 0.85rem', borderRadius: '10px', border: '1px solid var(--border, #cbd5e1)' }}
        />
      </div>

      {error && <div style={{ ...cardStyle, color: '#b91c1c' }}>{error}</div>}
      {loading && <div style={cardStyle}>Loading inventory…</div>}

      {!loading && data && data.items.length === 0 && (
        <div style={{ ...cardStyle, textAlign: 'center', color: '#64748b' }}>No products match this stock filter.</div>
      )}

      {!loading && data && data.items.length > 0 && (
        <div style={{ display: 'grid', gap: '0.85rem' }}>
          {data.items.map((product) => (
            <div key={product._id} style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                  <strong>{product.name}</strong>
                  <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '0.15rem' }}>
                    SKU: {product.masterSku || '—'} · Total Stock: <strong>{product.stock}</strong> · Low Threshold: {product.lowStockThreshold} · Status: <strong>{product.statusLabel || product.approvalStatus}</strong>
                  </div>
                </div>
                {(!product.variants || product.variants.length === 0) && (
                  <SellerStockStepper
                    productId={product._id}
                    productName={product.name}
                    currentStock={product.stock}
                    lowStockThreshold={product.lowStockThreshold}
                    onStockUpdated={() => void load()}
                  />
                )}
              </div>

              {product.variants && product.variants.length > 0 && (
                <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.5rem' }}>
                  {product.variants.map((v: any, idx: number) => (
                    <div
                      key={v._id || idx}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.5rem',
                        padding: '0.6rem 0.75rem',
                        borderRadius: '10px',
                        background: 'var(--qs-surface-soft, #f8fafc)',
                        color: 'var(--qs-text, #0f172a)',
                        border: '1px solid var(--qs-border, #e2e8f0)',
                      }}
                    >
                      <div style={{ fontSize: '0.85rem' }}>
                        <strong>Variant #{idx + 1}</strong> {v.sku ? `(${v.sku})` : ''}{' '}
                        {v.attributes && Object.keys(v.attributes).length > 0 && (
                          <span style={{ color: '#64748b' }}>
                            · {Object.entries(v.attributes).map(([k, val]) => `${k}: ${val}`).join(', ')}
                          </span>
                        )}
                      </div>
                      <SellerStockStepper
                        productId={product._id}
                        productName={`${product.name} (${v.sku || `Variant ${idx + 1}`})`}
                        variantId={v._id}
                        currentStock={v.stock}
                        lowStockThreshold={product.lowStockThreshold}
                        onStockUpdated={() => void load()}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {data && data.recentHistory.length > 0 && (
        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 0.75rem', fontSize: '1rem', fontWeight: 700 }}>Recent Stock History</h3>
          <div style={{ display: 'grid', gap: '0.4rem', fontSize: '0.85rem' }}>
            {data.recentHistory.slice(0, 12).map((h) => (
              <div key={h._id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', borderBottom: '1px solid var(--border, #f1f5f9)', paddingBottom: '0.35rem' }}>
                <span>
                  <strong style={{ color: h.quantityChange >= 0 ? '#15803d' : '#b91c1c' }}>
                    {h.quantityChange >= 0 ? `+${h.quantityChange}` : h.quantityChange}
                  </strong>{' '}
                  — {h.reason}
                </span>
                <span style={{ color: '#64748b', whiteSpace: 'nowrap' }}>{new Date(h.createdAt).toLocaleString('en-IN')}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. RETURNS COORDINATION VIEW
// ---------------------------------------------------------------------------
export function SellerReturnsView(): ReactNode {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [refuseOrderId, setRefuseOrderId] = useState('');
  const [refuseReason, setRefuseReason] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.listSellerReturns();
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load returns.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReceived = async (orderId: string) => {
    setBusyId(orderId);
    setMessage('');
    setError('');
    try {
      await api.confirmSellerReturnReceived(orderId);
      setMessage('Return receipt confirmed. City Admin has been notified for final verification and refund approval.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm receipt.');
    } finally {
      setBusyId('');
    }
  };

  const handleRefuse = async (e: FormEvent) => {
    e.preventDefault();
    if (!refuseOrderId || refuseReason.trim().length < 5) return;
    setBusyId(refuseOrderId);
    setMessage('');
    setError('');
    try {
      await api.refuseSellerReturnReceipt(refuseOrderId, refuseReason.trim());
      setMessage('Return issue reported to City Admin. Refund is held pending City Admin review.');
      setRefuseOrderId('');
      setRefuseReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit refusal.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>Returns & Refund Coordination</h2>
        <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
          Confirm receipt when a delivery partner returns a product to your shop. City Admin performs final verification and approves refunds; Super Admin executes refunds.
        </p>
      </div>

      {message && <div style={{ ...cardStyle, borderColor: '#16a34a', color: '#166534' }}>{message}</div>}
      {error && <div style={{ ...cardStyle, borderColor: '#dc2626', color: '#991b1b' }}>{error}</div>}
      {loading && <div style={cardStyle}>Loading return requests…</div>}

      {!loading && items.length === 0 && (
        <div style={{ ...cardStyle, textAlign: 'center', color: '#64748b' }}>No return requests for your shop right now.</div>
      )}

      {items.map((ret) => {
        const canConfirm = ['return_picked_up', 'return_delivered_to_seller', 'return_partner_assigned', 'return_accepted'].includes(ret.fulfilmentStatus) && !ret.returnReceivedAt;
        return (
          <div key={ret.orderId} style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <strong>Order #{ret.orderReference}</strong>
                <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
                  Status: <strong>{String(ret.fulfilmentStatus).replace(/_/g, ' ')}</strong> · Refund/Payment: {ret.paymentStatus} · Subtotal: {formatRupees(ret.sellerSubtotalPaise)}
                </div>
              </div>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{new Date(ret.updatedAt).toLocaleString('en-IN')}</span>
            </div>

            <div style={{ marginTop: '0.6rem', fontSize: '0.88rem' }}>
              {(ret.items || []).map((it: any, idx: number) => (
                <div key={idx}>• {it.productName} × {it.quantity} ({formatRupees(it.lineTotalPaise)})</div>
              ))}
              {ret.returnRequest?.reasonCode && (
                <div style={{ marginTop: '0.4rem', color: '#475569' }}>
                  Return reason: <strong>{ret.returnRequest.reasonCode}</strong> {ret.returnRequest.customerNote ? `— ${ret.returnRequest.customerNote}` : ''}
                </div>
              )}
              {ret.returnReceivedAt && (
                <div style={{ marginTop: '0.4rem', color: '#15803d', fontWeight: 600 }}>
                  ✓ Received by Seller on {new Date(ret.returnReceivedAt).toLocaleString('en-IN')}
                </div>
              )}
              {ret.returnRefusedAt && (
                <div style={{ marginTop: '0.4rem', color: '#b45309', fontWeight: 600 }}>
                  ⚠ Issue flagged to City Admin: {ret.returnRefusalReason}
                </div>
              )}
            </div>

            {canConfirm && (
              <div style={{ marginTop: '0.85rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                <button type="button" className="button" disabled={busyId === ret.orderId} onClick={() => void handleReceived(ret.orderId)}>
                  {busyId === ret.orderId ? 'Confirming…' : 'Confirm Received'}
                </button>
                <button type="button" className="button button-outline" onClick={() => setRefuseOrderId(ret.orderId)}>
                  Refuse / Flag Issue to City Admin
                </button>
              </div>
            )}

            {refuseOrderId === ret.orderId && (
              <form onSubmit={handleRefuse} style={{ marginTop: '0.75rem', display: 'grid', gap: '0.5rem' }}>
                <textarea
                  required
                  minLength={5}
                  value={refuseReason}
                  onChange={(e) => setRefuseReason(e.target.value)}
                  placeholder="Describe why you cannot accept this return (e.g. wrong/damaged item)…"
                  rows={2}
                  style={{ width: '100%', padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
                />
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button type="submit" className="button" disabled={busyId === ret.orderId}>Submit Issue</button>
                  <button type="button" className="button button-outline" onClick={() => setRefuseOrderId('')}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. NOTIFICATIONS CENTRE VIEW (3-day recent + full history)
// ---------------------------------------------------------------------------
export function SellerNotificationsView({ onUnreadChange }: { onUnreadChange?: (count: number) => void }): ReactNode {
  const [scope, setScope] = useState<'recent' | 'all'>('recent');
  const [items, setItems] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listSellerNotifications(scope);
      setItems(res.items || []);
      setUnreadCount(res.unreadCount || 0);
      onUnreadChange?.(res.unreadCount || 0);
    } finally {
      setLoading(false);
    }
  }, [scope, onUnreadChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (id: string) => {
    await api.markSellerNotificationRead(id);
    await load();
  };

  const markAll = async () => {
    await api.markAllSellerNotificationsRead();
    await load();
  };

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>Seller Notifications</h2>
          <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
            Essential order, approval, stock, return, settlement, and security alerts ({unreadCount} unread).
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button type="button" className={scope === 'recent' ? 'button' : 'button button-outline'} onClick={() => setScope('recent')}>
            Recent (3 Days)
          </button>
          <button type="button" className={scope === 'all' ? 'button' : 'button button-outline'} onClick={() => setScope('all')}>
            Full History
          </button>
          {unreadCount > 0 && (
            <button type="button" className="button button-outline" onClick={() => void markAll()}>
              Mark All Read
            </button>
          )}
        </div>
      </div>

      {loading && <div style={cardStyle}>Loading notifications…</div>}
      {!loading && items.length === 0 && (
        <div style={{ ...cardStyle, textAlign: 'center', color: '#64748b' }}>No notifications in this window.</div>
      )}

      {items.map((n) => (
        <div
          key={n._id}
          style={{
            ...cardStyle,
            borderLeft: n.readAt ? '4px solid var(--border, #cbd5e1)' : '4px solid #4A0E4E',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', color: '#64748b', fontWeight: 700 }}>
                {String(n.category || 'update').replace(/_/g, ' ')}
              </div>
              <strong style={{ display: 'block', marginTop: '0.15rem' }}>{n.title}</strong>
              <p style={{ margin: '0.3rem 0 0', fontSize: '0.88rem', color: '#475569' }}>{n.body}</p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{new Date(n.createdAt).toLocaleString('en-IN')}</div>
              {!n.readAt && (
                <button type="button" className="button button-outline" style={{ marginTop: '0.4rem', fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => void markRead(n._id)}>
                  Mark Read
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. SELLER SUPPORT TICKETS VIEW (Connected to existing SupportTicket DB)
// ---------------------------------------------------------------------------
export function SellerSupportView(): ReactNode {
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('seller_dispute');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [replyByTicket, setReplyByTicket] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listSellerSupportTickets();
      setTickets(res.tickets || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load support tickets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (file: File) => {
    try {
      const res = await api.uploadSellerDocument(file);
      if (res.url) setAttachments((prev) => [...prev, res.url]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attachment upload failed.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setFeedback('');
    try {
      await api.createSellerSupportTicket({
        category,
        subject: subject.trim(),
        description: description.trim(),
        ...(orderRef.trim() ? { relatedOrderReference: orderRef.trim() } : {}),
        attachments,
      });
      setSubject('');
      setDescription('');
      setOrderRef('');
      setAttachments([]);
      setFeedback('Support ticket submitted to City Admin.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (ticketId: string) => {
    const msg = (replyByTicket[ticketId] || '').trim();
    if (msg.length < 2) return;
    await api.replySellerSupportTicket(ticketId, msg);
    setReplyByTicket((prev) => ({ ...prev, [ticketId]: '' }));
    await load();
  };

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>Seller Support & Disputes</h2>
        <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
          Submit support requests directly to Quicky City Admin and track resolution history.
        </p>
      </div>

      {feedback && <div style={{ ...cardStyle, borderColor: '#16a34a', color: '#166534' }}>{feedback}</div>}
      {error && <div style={{ ...cardStyle, borderColor: '#dc2626', color: '#991b1b' }}>{error}</div>}

      <form onSubmit={handleSubmit} style={{ ...cardStyle, display: 'grid', gap: '0.75rem' }}>
        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>New Support Request</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
          <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}>
            <option value="seller_dispute">Order / Shop Issue</option>
            <option value="delivery_dispute">Delivery Partner Handover Issue</option>
            <option value="payout_query">Earnings & Settlement Query</option>
            <option value="policy_help">Product Approval / Policy Help</option>
            <option value="other">Other</option>
          </select>
          <input
            value={orderRef}
            onChange={(e) => setOrderRef(e.target.value)}
            placeholder="Order Reference (optional)"
            style={{ padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
          />
        </div>
        <input
          required
          minLength={4}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Short subject…"
          style={{ padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
        />
        <textarea
          required
          minLength={10}
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe your issue clearly…"
          style={{ padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <label style={{ fontSize: '0.84rem', color: '#475569' }}>
            Attach image (optional):{' '}
            <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && void handleUpload(e.target.files[0])} />
            {attachments.length > 0 && <span> ({attachments.length} attached)</span>}
          </label>
          <button type="submit" className="button" disabled={submitting}>
            {submitting ? 'Submitting…' : 'Submit Support Ticket'}
          </button>
        </div>
      </form>

      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {loading && <div style={cardStyle}>Loading tickets…</div>}
        {!loading && tickets.length === 0 && <div style={{ ...cardStyle, color: '#64748b' }}>No support tickets submitted yet.</div>}
        {tickets.map((t) => (
          <div key={t._id} style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <strong>{t.ticketReference} — {t.subject}</strong>
              <span style={{ fontSize: '0.78rem', fontWeight: 700, padding: '0.2rem 0.6rem', borderRadius: '999px', background: '#f1f5f9', color: '#334155' }}>
                {String(t.status).replace(/_/g, ' ').toUpperCase()}
              </span>
            </div>
            <div style={{ marginTop: '0.5rem', display: 'grid', gap: '0.35rem', fontSize: '0.86rem' }}>
              {(t.timeline || []).map((msg: any, i: number) => (
                <div key={i} style={{ padding: '0.45rem 0.65rem', borderRadius: '8px', background: 'var(--qs-surface-soft, #f8fafc)', color: 'var(--qs-text, #0f172a)', border: '1px solid var(--qs-border, #e2e8f0)' }}>
                  <strong>{msg.senderName} ({msg.senderRole})</strong>: {msg.message}
                </div>
              ))}
            </div>
            {t.status !== 'closed' && (
              <div style={{ marginTop: '0.6rem', display: 'flex', gap: '0.5rem' }}>
                <input
                  value={replyByTicket[t._id] || ''}
                  onChange={(e) => setReplyByTicket((prev) => ({ ...prev, [t._id]: e.target.value }))}
                  placeholder="Write a reply…"
                  style={{ flex: 1, padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
                />
                <button type="button" className="button button-outline" onClick={() => void handleReply(t._id)}>
                  Reply
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. ACCOUNT & SECURITY SETTINGS VIEW
// ---------------------------------------------------------------------------
export function SellerAccountSettingsView({ userPhone, userEmail }: { userPhone?: string; userEmail?: string }): ReactNode {
  const [newEmail, setNewEmail] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [tempAccess, setTempAccess] = useState<any>(null);
  const [tempOtp, setTempOtp] = useState('');
  const [tempHours, setTempHours] = useState(3);
  const [delReason, setDelReason] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadTempAccess = useCallback(async () => {
    try {
      const res = await api.getSellerTempAccessStatus();
      setTempAccess(res.temporaryAdminAccess);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadTempAccess();
  }, [loadTempAccess]);

  const sendEmailOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.requestSellerEmailChange(newEmail.trim());
      setEmailOtpSent(true);
      setNotice(`Verification code sent to ${newEmail.trim()}.${res.devOtpHint ? ` (Dev OTP: ${res.devOtpHint})` : ''}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send email verification code.');
    }
  };

  const confirmEmailOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.verifySellerEmailChange(emailOtp.trim());
      setEmailOtpSent(false);
      setEmailOtp('');
      setNewEmail('');
      setNotice(`Registered email updated to ${res.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const authorizeTemp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.authorizeSellerTempAccess(tempOtp.trim(), tempHours);
      setTempOtp('');
      setNotice(`Authorized temporary City Admin access for ${tempHours} hour(s).`);
      await loadTempAccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authorization failed.');
    }
  };

  const revokeTemp = async () => {
    await api.revokeSellerTempAccess();
    setNotice('Temporary City Admin access revoked immediately.');
    await loadTempAccess();
  };

  const submitDeletion = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.requestSellerAccountDeletion(delReason.trim());
      setDelReason('');
      setNotice('Account deactivation request sent to City Admin. All order, payment, and settlement history is preserved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit request.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>Account & Security Settings</h2>
        <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
          Manage OTP security, verified email updates, temporary City Admin access, and account requests.
        </p>
      </div>

      {notice && <div style={{ ...cardStyle, borderColor: '#16a34a', color: '#166534' }}>{notice}</div>}
      {error && <div style={{ ...cardStyle, borderColor: '#dc2626', color: '#991b1b' }}>{error}</div>}

      <div style={cardStyle}>
        <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem', fontWeight: 700 }}>Registered Mobile Number</h3>
        <p style={{ margin: 0, fontSize: '0.9rem' }}>
          Primary account identifier: <strong>{userPhone || 'Not set'}</strong> (Mobile OTP login only; no passwords).
        </p>
        <p style={{ margin: '0.35rem 0 0', fontSize: '0.84rem', color: '#64748b' }}>
          For account security, registered mobile number changes can only be initiated by City Admin with OTP verification on your existing mobile or registered email.
        </p>
      </div>

      <div style={cardStyle}>
        <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem', fontWeight: 700 }}>Registered Email Address</h3>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.88rem', color: '#475569' }}>
          Current registered email: <strong>{userEmail || 'Not configured'}</strong>
        </p>
        {!emailOtpSent ? (
          <form onSubmit={sendEmailOtp} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="Enter new email address…"
              style={{ flex: '1 1 220px', padding: '0.55rem 0.75rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
            />
            <button type="submit" className="button">Send Verification Code</button>
          </form>
        ) : (
          <form onSubmit={confirmEmailOtp} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <input
              required
              pattern="\d{6}"
              value={emailOtp}
              onChange={(e) => setEmailOtp(e.target.value)}
              placeholder="Enter 6-digit OTP…"
              style={{ flex: '1 1 180px', padding: '0.55rem 0.75rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
            />
            <button type="submit" className="button">Verify & Update Email</button>
            <button type="button" className="button button-outline" onClick={() => setEmailOtpSent(false)}>Cancel</button>
          </form>
        )}
      </div>

      <div style={cardStyle}>
        <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem', fontWeight: 700 }}>Temporary City Admin Access</h3>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.86rem', color: '#64748b' }}>
          Status: <strong>{tempAccess?.status || 'none'}</strong>
          {tempAccess?.expiresAt && tempAccess?.status === 'active' ? ` (expires ${new Date(tempAccess.expiresAt).toLocaleString('en-IN')})` : ''}
        </p>
        {tempAccess?.status === 'requested' && (
          <form onSubmit={authorizeTemp} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              required
              pattern="\d{6}"
              value={tempOtp}
              onChange={(e) => setTempOtp(e.target.value)}
              placeholder="6-digit authorization OTP/PIN"
              style={{ padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
            />
            <select value={tempHours} onChange={(e) => setTempHours(Number(e.target.value))} style={{ padding: '0.5rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}>
              <option value={3}>3 hours</option>
              <option value={4}>4 hours</option>
              <option value={12}>12 hours</option>
              <option value={24}>24 hours (max)</option>
            </select>
            <button type="submit" className="button">Authorize Access</button>
          </form>
        )}
        {tempAccess?.status === 'active' && (
          <button type="button" className="button button-outline" onClick={() => void revokeTemp()}>
            Revoke Access Immediately
          </button>
        )}
      </div>

      <form onSubmit={submitDeletion} style={{ ...cardStyle, display: 'grid', gap: '0.6rem' }}>
        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>Request Account Deactivation / Deletion</h3>
        <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
          Sellers cannot directly delete accounts. Submit a request to City Admin; existing order, payment, and settlement history is always preserved.
        </p>
        <textarea
          required
          minLength={5}
          rows={2}
          value={delReason}
          onChange={(e) => setDelReason(e.target.value)}
          placeholder="Reason for deactivation request…"
          style={{ padding: '0.55rem', borderRadius: '8px', border: '1px solid var(--border, #cbd5e1)' }}
        />
        <div>
          <button type="submit" className="button button-outline">Submit Request to City Admin</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 7. ORDER HANDOVER PIN & VERIFICATION PANEL
// ---------------------------------------------------------------------------
export function SellerHandoverPanel({
  orderId,
  onUpdated,
  onPartnerResolved,
}: {
  orderId: string;
  onUpdated: () => void;
  onPartnerResolved?: (partner: { name: string; phoneE164: string } | null) => void;
}): ReactNode {
  const [pinData, setPinData] = useState<{ handoverPin: string; expiresInSeconds: number; verifiedAt: string | null; deliveryPartner: { name: string; phoneE164: string } | null } | null>(null);
  const [inputPin, setInputPin] = useState('');
  const [failReason, setFailReason] = useState('');
  const [showFail, setShowFail] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadPin = useCallback(async () => {
    setErr('');
    try {
      const res = await api.getSellerHandoverPin(orderId);
      setPinData(res);
      if (res.deliveryPartner) {
        onPartnerResolved?.(res.deliveryPartner);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Handover PIN not available yet.');
    }
  }, [orderId, onPartnerResolved]);

  useEffect(() => {
    void loadPin();
  }, [loadPin]);

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    const cleanedPin = inputPin.replace(/\D/g, '').slice(0, 6);
    if (cleanedPin.length !== 6) {
      setErr('Enter the exact 6-digit numeric handover PIN.');
      return;
    }
    try {
      await api.verifySellerHandover(orderId, cleanedPin);
      setMsg('Handover verified and recorded!');
      setInputPin('');
      await loadPin();
      onUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'PIN verification failed.');
    }
  };

  const reportFail = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await api.reportSellerHandoverFailure(orderId, failReason.trim());
      setMsg('Handover failure recorded and City Admin notified.');
      setShowFail(false);
      setFailReason('');
      onUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not record failure.');
    }
  };

  return (
    <div className="seller-handover-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <strong style={{ fontSize: '0.9rem', color: 'var(--qs-text, #0f172a)' }}>Delivery Partner Handover Verification</strong>
        <button type="button" className="button button-outline" style={{ fontSize: '0.75rem', padding: '0.25rem 0.65rem' }} onClick={() => void loadPin()}>
          Refresh PIN
        </button>
      </div>
      {msg && <div className="seller-handover-msg">{msg}</div>}
      {err && <div className="seller-handover-err">{err}</div>}
      {pinData && (
        <div style={{ marginTop: '0.55rem', fontSize: '0.85rem', color: 'var(--qs-text-body, #334155)' }}>
          {pinData.deliveryPartner && (
            <div style={{ marginBottom: '0.3rem' }}>
              Assigned Partner: <strong style={{ color: 'var(--qs-text, #0f172a)' }}>{pinData.deliveryPartner.name}</strong>{' '}
              <span style={{ color: 'var(--qs-text-muted, #64748b)' }}>({pinData.deliveryPartner.phoneE164})</span>
            </div>
          )}
          {pinData.verifiedAt ? (
            <div className="seller-handover-msg">
              ✓ Handover verified on {new Date(pinData.verifiedAt).toLocaleString('en-IN')}
            </div>
          ) : (
            <>
              <div style={{ marginTop: '0.35rem', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span>Rotating Handshake PIN:</span>
                <code className="seller-handover-pin-code">{pinData.handoverPin}</code>
                <span style={{ color: 'var(--qs-text-muted, #64748b)', fontSize: '0.78rem' }}>(rotates in ~{pinData.expiresInSeconds}s)</span>
              </div>
              <form onSubmit={verify} className="seller-handover-form" style={{ marginTop: '0.6rem' }}>
                <input
                  required
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="\d{6}"
                  value={inputPin}
                  onChange={(e) => setInputPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit handover PIN"
                  className="seller-handover-input"
                  style={{ padding: '0.5rem 0.7rem', borderRadius: '8px', fontSize: '0.88rem', fontFamily: 'monospace', letterSpacing: '0.08em' }}
                />
                <div className="seller-handover-actions">
                  <button type="submit" className="button" style={{ fontSize: '0.82rem', padding: '0.45rem 0.75rem' }}>
                    Confirm Handover
                  </button>
                  <button type="button" className="button button-outline" style={{ fontSize: '0.82rem', padding: '0.45rem 0.75rem' }} onClick={() => setShowFail((s) => !s)}>
                    Cannot Fulfil
                  </button>
                </div>
              </form>
              {showFail && (
                <form onSubmit={reportFail} style={{ marginTop: '0.55rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <input
                    required
                    minLength={5}
                    value={failReason}
                    onChange={(e) => setFailReason(e.target.value)}
                    placeholder="Reason item cannot be handed over (50% penalty applies)…"
                    className="seller-handover-input"
                    style={{ flex: 1, padding: '0.45rem 0.65rem', borderRadius: '8px', fontSize: '0.84rem' }}
                  />
                  <button type="submit" className="button button-outline seller-handover-danger-btn">
                    Record Failure
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
