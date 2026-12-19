import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type LocalServiceRequestRecord } from '../../api';

const STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'provider_shared', label: 'Provider Shared' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;

const STATUS_STYLE: Record<string, { bg: string; color: string; label: string }> = {
  pending: { bg: 'rgba(245, 158, 11, 0.16)', color: '#b45309', label: 'Pending' },
  contacted: { bg: 'rgba(59, 130, 246, 0.16)', color: '#1d4ed8', label: 'Contacted' },
  provider_shared: { bg: 'rgba(16, 185, 129, 0.16)', color: '#047857', label: 'Provider Shared' },
  completed: { bg: 'rgba(16, 185, 129, 0.2)', color: '#065f46', label: 'Completed' },
  cancelled: { bg: 'rgba(239, 68, 68, 0.15)', color: '#b91c1c', label: 'Cancelled' },
};

export function CityAdminServiceRequestsPage() {
  const [items, setItems] = useState<LocalServiceRequestRecord[]>([]);
  const [city, setCity] = useState('Damoh');
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    contacted: 0,
    provider_shared: 0,
    completed: 0,
    cancelled: 0,
  });
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Selected request for contacting customer & sharing provider details
  const [selected, setSelected] = useState<LocalServiceRequestRecord | null>(null);
  const [nextStatus, setNextStatus] = useState<LocalServiceRequestRecord['status']>('provider_shared');
  const [providerName, setProviderName] = useState('');
  const [providerPhone, setProviderPhone] = useState('');
  const [providerAddress, setProviderAddress] = useState('');
  const [providerNotes, setProviderNotes] = useState('');
  const [cityAdminNotes, setCityAdminNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.cityAdminServiceRequests({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(search.trim() ? { q: search.trim() } : {}),
      });
      setItems(res.items);
      setCounts(res.counts);
      setCity(res.city);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load local service requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openManageModal = (item: LocalServiceRequestRecord) => {
    setSelected(item);
    setNextStatus(item.status === 'pending' ? 'provider_shared' : item.status);
    setProviderName(item.assignedProvider?.name || '');
    setProviderPhone(item.assignedProvider?.phone || '');
    setProviderAddress(item.assignedProvider?.address || '');
    setProviderNotes(item.assignedProvider?.notes || '');
    setCityAdminNotes(item.cityAdminNotes || '');
    setFeedback('');
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      await api.cityAdminUpdateServiceRequest(selected._id, {
        status: nextStatus,
        ...(providerName.trim() ? { providerName: providerName.trim() } : {}),
        ...(providerPhone.trim() ? { providerPhone: providerPhone.trim() } : {}),
        ...(providerAddress.trim() ? { providerAddress: providerAddress.trim() } : {}),
        ...(providerNotes.trim() ? { providerNotes: providerNotes.trim() } : {}),
        ...(cityAdminNotes.trim() ? { cityAdminNotes: cityAdminNotes.trim() } : {}),
      });
      setFeedback(
        `Updated ${selected.requestReference}. Customer notified in-app and via email with provider details.`,
      );
      setSelected(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update service request.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="city-admin-page" style={{ display: 'grid', gap: '1rem' }}>
      <div className="city-admin-page-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0 }}>Local Service Requests</h1>
          <p style={{ margin: '0.25rem 0 0', opacity: 0.78 }}>
            Customer requests for Quicky Local Services in {city}. Contact the customer and share verified service provider details.
          </p>
        </div>
        <button type="button" className="city-admin-secondary-button" onClick={() => void loadData()}>
          Refresh
        </button>
      </div>

      {/* Summary Counts */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
        {[
          { label: 'Pending Action', value: counts.pending, status: 'pending' },
          { label: 'Contacted', value: counts.contacted, status: 'contacted' },
          { label: 'Provider Shared', value: counts.provider_shared, status: 'provider_shared' },
          { label: 'Completed', value: counts.completed, status: 'completed' },
          { label: 'Total Requests', value: counts.total, status: '' },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => setStatusFilter(card.status)}
            className="city-admin-panel"
            style={{
              textAlign: 'left',
              padding: '0.9rem 1rem',
              cursor: 'pointer',
              border: statusFilter === card.status ? '2px solid var(--ca-accent, #2563eb)' : undefined,
            }}
          >
            <div style={{ fontSize: '0.76rem', opacity: 0.75, fontWeight: 700 }}>{card.label}</div>
            <div style={{ fontSize: '1.45rem', fontWeight: 900, marginTop: '0.2rem' }}>{card.value}</div>
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className="city-admin-panel"
          style={{
            padding: '0.75rem 1rem',
            borderColor: 'rgba(16, 185, 129, 0.45)',
            color: '#047857',
            fontWeight: 700,
          }}
        >
          ✓ {feedback}
        </div>
      )}

      {error && (
        <div
          className="city-admin-panel"
          style={{
            padding: '0.75rem 1rem',
            borderColor: 'rgba(239, 68, 68, 0.45)',
            color: '#b91c1c',
            fontWeight: 700,
          }}
        >
          {error}
        </div>
      )}

      {/* Filters */}
      <section className="city-admin-panel" style={{ padding: '0.9rem 1rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by ref, customer name, phone, service, address…"
          style={{ flex: '1 1 240px', padding: '0.55rem 0.8rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={{ padding: '0.55rem 0.8rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </section>

      {/* Requests Table / List */}
      <section className="city-admin-panel" style={{ padding: '1rem', overflowX: 'auto' }}>
        {loading ? (
          <p style={{ margin: 0, opacity: 0.75 }}>Loading local service requests…</p>
        ) : items.length === 0 ? (
          <p style={{ margin: 0, opacity: 0.75 }}>No local service requests found.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--ca-border, #e2e8f0)' }}>
                <th style={{ padding: '0.6rem 0.5rem' }}>Request &amp; Service</th>
                <th style={{ padding: '0.6rem 0.5rem' }}>Customer Contact</th>
                <th style={{ padding: '0.6rem 0.5rem' }}>Location &amp; Notes</th>
                <th style={{ padding: '0.6rem 0.5rem' }}>Provider Shared</th>
                <th style={{ padding: '0.6rem 0.5rem' }}>Status</th>
                <th style={{ padding: '0.6rem 0.5rem' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const badge = STATUS_STYLE[item.status] ?? STATUS_STYLE.pending;
                return (
                  <tr key={item._id} style={{ borderBottom: '1px solid var(--ca-border, #e2e8f0)' }}>
                    <td style={{ padding: '0.75rem 0.5rem', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 800 }}>{item.serviceName}</div>
                      <div style={{ fontSize: '0.75rem', opacity: 0.75 }}>
                        {item.requestReference} · {item.serviceCategory}
                      </div>
                      <div style={{ fontSize: '0.73rem', opacity: 0.7 }}>{item.serviceMode}</div>
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 700 }}>{item.customerName}</div>
                      <div>
                        <a href={`tel:${item.customerPhoneE164}`} style={{ fontWeight: 700, color: '#2563eb' }}>
                          {item.customerPhoneE164}
                        </a>
                      </div>
                      {item.customerEmail && (
                        <div style={{ fontSize: '0.75rem', opacity: 0.75 }}>{item.customerEmail}</div>
                      )}
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', verticalAlign: 'top', maxWidth: 260 }}>
                      <div>{item.address}</div>
                      {item.locality && <div style={{ fontSize: '0.75rem', opacity: 0.75 }}>{item.locality}, {item.city}</div>}
                      {item.preferredDate && (
                        <div style={{ fontSize: '0.75rem', fontWeight: 600, marginTop: '0.2rem' }}>
                          Preferred: {item.preferredDate} {item.preferredTimeSlot || ''}
                        </div>
                      )}
                      {item.notes && (
                        <div style={{ fontSize: '0.75rem', opacity: 0.8, marginTop: '0.2rem' }}>
                          Note: {item.notes}
                        </div>
                      )}
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', verticalAlign: 'top' }}>
                      {item.assignedProvider?.name || item.assignedProvider?.phone ? (
                        <div>
                          <div style={{ fontWeight: 700 }}>{item.assignedProvider.name || 'Provider'}</div>
                          {item.assignedProvider.phone && (
                            <div style={{ fontSize: '0.78rem', color: '#047857', fontWeight: 700 }}>
                              {item.assignedProvider.phone}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ opacity: 0.6, fontSize: '0.78rem' }}>Not shared yet</span>
                      )}
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', verticalAlign: 'top' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '0.22rem 0.6rem',
                          borderRadius: 9999,
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          background: badge.bg,
                          color: badge.color,
                        }}
                      >
                        {badge.label}
                      </span>
                    </td>

                    <td style={{ padding: '0.75rem 0.5rem', verticalAlign: 'top' }}>
                      <button
                        type="button"
                        className="city-admin-primary-button"
                        onClick={() => openManageModal(item)}
                        style={{ whiteSpace: 'nowrap' }}
                      >
                        Contact &amp; Share Provider
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* Share Provider Details Modal */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share Service Provider Details"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
          onClick={() => !saving && setSelected(null)}
        >
          <div
            className="city-admin-panel"
            style={{
              width: '100%',
              maxWidth: 540,
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.35rem 1.45rem',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.85rem' }}>
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 700, opacity: 0.75 }}>
                  {selected.requestReference} · {selected.serviceCategory}
                </div>
                <h2 style={{ margin: '0.15rem 0 0', fontSize: '1.15rem' }}>
                  {selected.serviceName} — {selected.customerName}
                </h2>
                <div style={{ fontSize: '0.84rem', marginTop: '0.25rem' }}>
                  Call Customer:{' '}
                  <a href={`tel:${selected.customerPhoneE164}`} style={{ fontWeight: 800, color: '#2563eb' }}>
                    {selected.customerPhoneE164}
                  </a>
                  {selected.customerEmail ? ` · ${selected.customerEmail}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                style={{ border: 'none', background: 'transparent', fontSize: '1.35rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} style={{ display: 'grid', gap: '0.75rem' }}>
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                Request Status
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as LocalServiceRequestRecord['status'])}
                  style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
                >
                  <option value="pending">Pending</option>
                  <option value="contacted">Contacted Customer</option>
                  <option value="provider_shared">Provider Details Shared</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>

              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                Service Provider Name
                <input
                  type="text"
                  value={providerName}
                  onChange={(e) => setProviderName(e.target.value)}
                  placeholder="e.g., Ramesh Sharma Electricals"
                  style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
                />
              </label>

              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                Service Provider Phone Number
                <input
                  type="tel"
                  value={providerPhone}
                  onChange={(e) => setProviderPhone(e.target.value)}
                  placeholder="e.g., +91 98765 43210"
                  style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
                />
              </label>

              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                Provider Shop / Service Address (optional)
                <input
                  type="text"
                  value={providerAddress}
                  onChange={(e) => setProviderAddress(e.target.value)}
                  placeholder="e.g., Near Station Square, Damoh"
                  style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
                />
              </label>

              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                Instructions / Visiting Charges / Timing for Customer
                <textarea
                  rows={2}
                  value={providerNotes}
                  onChange={(e) => setProviderNotes(e.target.value)}
                  placeholder="e.g., Available today 4 PM – 6 PM. Please call before visit."
                  style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)', resize: 'vertical' }}
                />
              </label>

              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                Internal City Admin Note (optional)
                <input
                  type="text"
                  value={cityAdminNotes}
                  onChange={(e) => setCityAdminNotes(e.target.value)}
                  placeholder="e.g., Spoke with customer on phone at 2:15 PM"
                  style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--ca-border, #cbd5e1)' }}
                />
              </label>

              <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', marginTop: '0.3rem' }}>
                <button
                  type="button"
                  className="city-admin-secondary-button"
                  disabled={saving}
                  onClick={() => setSelected(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="city-admin-primary-button" disabled={saving}>
                  {saving ? 'Saving & Notifying…' : 'Save & Share with Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
