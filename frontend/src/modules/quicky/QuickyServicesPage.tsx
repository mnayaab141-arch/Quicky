import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type LocalServiceRequestRecord } from '../../api';
import { useAuth } from '../../AuthContext';

interface LocalServiceItem {
  sno: number;
  slug: string;
  category: string;
  categorySlug: string;
  name: string;
  subServices: string;
  serviceMode: string;
}

interface LocalServiceCategory {
  slug: string;
  name: string;
  count: number;
}

const STATUS_BADGES: Record<string, { label: string; bg: string; color: string }> = {
  pending: { label: 'Pending City Admin Review', bg: 'rgba(245, 158, 11, 0.14)', color: '#d97706' },
  contacted: { label: 'City Admin Contacted', bg: 'rgba(59, 130, 246, 0.14)', color: '#2563eb' },
  provider_shared: { label: 'Provider Details Shared', bg: 'rgba(16, 185, 129, 0.16)', color: '#059669' },
  completed: { label: 'Completed', bg: 'rgba(16, 185, 129, 0.14)', color: '#047857' },
  cancelled: { label: 'Cancelled', bg: 'rgba(239, 68, 68, 0.14)', color: '#dc2626' },
};

export function QuickyServicesPage() {
  const { user } = useAuth();
  const [services, setServices] = useState<LocalServiceItem[]>([]);
  const [categories, setCategories] = useState<LocalServiceCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'browse' | 'mine'>('browse');

  // My requests (signed-in customer)
  const [myRequests, setMyRequests] = useState<LocalServiceRequestRecord[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  // Request modal state
  const [activeService, setActiveService] = useState<LocalServiceItem | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [locality, setLocality] = useState('');
  const [address, setAddress] = useState('');
  const [preferredDate, setPreferredDate] = useState('');
  const [preferredTimeSlot, setPreferredTimeSlot] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedRequest, setSubmittedRequest] = useState<LocalServiceRequestRecord | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api
      .localServices()
      .then((res) => {
        if (!mounted) return;
        setServices(res.services);
        setCategories(res.categories);
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err instanceof Error ? err.message : 'Unable to load local services.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const loadMyRequests = async () => {
    if (!user) return;
    setLoadingMine(true);
    try {
      const list = await api.myServiceRequests();
      setMyRequests(list);
    } catch {
      // non-blocking
    } finally {
      setLoadingMine(false);
    }
  };

  useEffect(() => {
    if (user) {
      void loadMyRequests();
    } else {
      setMyRequests([]);
    }
  }, [user]);

  const openRequestModal = (svc: LocalServiceItem) => {
    const defaultAddr =
      user?.savedAddresses?.find((a) => a.isDefault) || user?.savedAddresses?.[0];
    setActiveService(svc);
    setCustomerName(user?.name && !/^User \d{4}$/.test(user.name) ? user.name : '');
    setCustomerPhone(user?.phoneE164 || user?.phone || defaultAddr?.phone || '');
    setCustomerEmail(user?.email || '');
    setLocality(defaultAddr?.locality || defaultAddr?.area || '');
    setAddress(
      defaultAddr?.formattedAddress ||
        [defaultAddr?.addressLine1, defaultAddr?.locality, defaultAddr?.city].filter(Boolean).join(', ') ||
        '',
    );
    setPreferredDate('');
    setPreferredTimeSlot('');
    setNotes('');
    setSubmitError('');
    setSubmittedRequest(null);
  };

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return services.filter((svc) => {
      if (selectedCategory !== 'all' && svc.categorySlug !== selectedCategory) return false;
      if (!q) return true;
      return (
        svc.name.toLowerCase().includes(q) ||
        svc.category.toLowerCase().includes(q) ||
        svc.subServices.toLowerCase().includes(q) ||
        svc.serviceMode.toLowerCase().includes(q)
      );
    });
  }, [services, selectedCategory, searchQuery]);

  const handleSubmitRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeService) return;
    setSubmitError('');
    setSubmitting(true);
    try {
      const created = await api.createServiceRequest({
        serviceSlug: activeService.slug,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        ...(customerEmail.trim() ? { customerEmail: customerEmail.trim() } : {}),
        city: 'Damoh',
        ...(locality.trim() ? { locality: locality.trim() } : {}),
        address: address.trim(),
        ...(preferredDate.trim() ? { preferredDate: preferredDate.trim() } : {}),
        ...(preferredTimeSlot.trim() ? { preferredTimeSlot: preferredTimeSlot.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setSubmittedRequest(created);
      if (user) {
        void loadMyRequests();
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit service request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="q-page" style={{ paddingBottom: '3rem' }}>
      <div className="q-container" style={{ maxWidth: 1180, margin: '0 auto', padding: '1.25rem 1rem' }}>
        {/* Hero Banner */}
        <section
          className="q-card"
          style={{
            padding: '1.4rem 1.5rem',
            marginBottom: '1.25rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
          }}
        >
          <div style={{ maxWidth: 680 }}>
            <span
              style={{
                display: 'inline-block',
                fontSize: '0.72rem',
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                padding: '0.2rem 0.65rem',
                borderRadius: 9999,
                background: 'var(--q-pending-bg, rgba(99,102,241,0.12))',
                color: 'var(--q-accent, #4f46e5)',
                marginBottom: '0.5rem',
              }}
            >
              Quicky Local Services · 31 Services · 7 Categories
            </span>
            <h1 style={{ margin: '0 0 0.35rem', fontSize: '1.55rem', fontWeight: 900, color: 'var(--q-text-heading)' }}>
              Book Verified Local Services in Your City
            </h1>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--q-text-muted)', lineHeight: 1.55 }}>
              Select any service below and submit your request. Our City Admin will contact you directly and provide the verified local service provider&apos;s contact details.
            </p>
          </div>

          {user && (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setViewMode('browse')}
                className={viewMode === 'browse' ? 'q-btn-primary' : 'q-btn-secondary'}
                style={{ padding: '0.55rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
              >
                Browse Services ({services.length || 31})
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('mine');
                  void loadMyRequests();
                }}
                className={viewMode === 'mine' ? 'q-btn-primary' : 'q-btn-secondary'}
                style={{ padding: '0.55rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
              >
                My Requests ({myRequests.length})
              </button>
            </div>
          )}
        </section>

        {viewMode === 'mine' && user ? (
          <section style={{ display: 'grid', gap: '0.9rem' }}>
            {loadingMine ? (
              <div className="q-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--q-text-muted)' }}>
                Loading your service requests…
              </div>
            ) : myRequests.length === 0 ? (
              <div className="q-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--q-text-muted)' }}>
                You haven&apos;t submitted any local service requests yet.
                <div style={{ marginTop: '0.9rem' }}>
                  <button type="button" className="q-btn-primary" onClick={() => setViewMode('browse')}>
                    Browse Local Services
                  </button>
                </div>
              </div>
            ) : (
              myRequests.map((req) => {
                const badge = STATUS_BADGES[req.status] ?? STATUS_BADGES.pending;
                return (
                  <article
                    key={req._id}
                    className="q-card"
                    style={{ padding: '1.1rem 1.25rem', display: 'grid', gap: '0.65rem' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--q-text-muted)' }}>
                          {req.requestReference} · {req.serviceCategory}
                        </div>
                        <h3 style={{ margin: '0.15rem 0 0', fontSize: '1.05rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                          {req.serviceName}
                        </h3>
                      </div>
                      <span
                        style={{
                          padding: '0.25rem 0.7rem',
                          borderRadius: 9999,
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          background: badge.bg,
                          color: badge.color,
                        }}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>
                      Location: <strong style={{ color: 'var(--q-text-heading)' }}>{req.address}</strong>
                      {req.preferredDate ? ` · Preferred: ${req.preferredDate}${req.preferredTimeSlot ? ` (${req.preferredTimeSlot})` : ''}` : ''}
                    </div>

                    {req.notes && (
                      <div style={{ fontSize: '0.83rem', color: 'var(--q-text-muted)' }}>
                        Your note: {req.notes}
                      </div>
                    )}

                    {(req.assignedProvider?.name || req.assignedProvider?.phone) && (
                      <div
                        style={{
                          padding: '0.85rem 1rem',
                          borderRadius: 12,
                          border: '1px solid rgba(16, 185, 129, 0.35)',
                          background: 'rgba(16, 185, 129, 0.08)',
                          display: 'grid',
                          gap: '0.3rem',
                        }}
                      >
                        <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#059669', textTransform: 'uppercase' }}>
                          Verified Service Provider Details (Shared by City Admin)
                        </div>
                        {req.assignedProvider.name && (
                          <div style={{ fontSize: '0.9rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                            {req.assignedProvider.name}
                          </div>
                        )}
                        {req.assignedProvider.phone && (
                          <div style={{ fontSize: '0.86rem' }}>
                            Phone:{' '}
                            <a href={`tel:${req.assignedProvider.phone}`} style={{ fontWeight: 800, color: '#059669' }}>
                              {req.assignedProvider.phone}
                            </a>
                          </div>
                        )}
                        {req.assignedProvider.address && (
                          <div style={{ fontSize: '0.83rem', color: 'var(--q-text-muted)' }}>
                            Address: {req.assignedProvider.address}
                          </div>
                        )}
                        {req.assignedProvider.notes && (
                          <div style={{ fontSize: '0.83rem', color: 'var(--q-text-muted)' }}>
                            Instructions: {req.assignedProvider.notes}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </section>
        ) : (
          <>
            {/* Search & Category Filters */}
            <div style={{ display: 'grid', gap: '0.85rem', marginBottom: '1.25rem' }}>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search services (e.g., Electrician, Plumber, Tiffin, Printing, Makeup, AC Repair…)"
                aria-label="Search local services"
                style={{
                  width: '100%',
                  padding: '0.75rem 1rem',
                  borderRadius: 12,
                  border: '1px solid var(--q-border)',
                  background: 'var(--q-surface)',
                  color: 'var(--q-text-heading)',
                  fontSize: '0.92rem',
                }}
              />

              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className={selectedCategory === 'all' ? 'q-btn-primary' : 'q-btn-secondary'}
                  style={{ padding: '0.42rem 0.85rem', fontSize: '0.8rem', fontWeight: 700, borderRadius: 9999 }}
                >
                  All Services ({services.length || 31})
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.slug}
                    type="button"
                    onClick={() => setSelectedCategory(cat.slug)}
                    className={selectedCategory === cat.slug ? 'q-btn-primary' : 'q-btn-secondary'}
                    style={{ padding: '0.42rem 0.85rem', fontSize: '0.8rem', fontWeight: 700, borderRadius: 9999 }}
                  >
                    {cat.name} ({cat.count})
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="q-card" style={{ padding: '1rem', color: '#dc2626', marginBottom: '1rem' }}>
                {error}
              </div>
            )}

            {loading ? (
              <div className="q-card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--q-text-muted)' }}>
                Loading Quicky Local Services…
              </div>
            ) : filteredServices.length === 0 ? (
              <div className="q-card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--q-text-muted)' }}>
                No services matched &ldquo;{searchQuery}&rdquo;. Try another keyword or clear filters.
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                  gap: '1rem',
                }}
              >
                {filteredServices.map((svc) => (
                  <article
                    key={svc.slug}
                    className="q-card"
                    style={{
                      padding: '1.15rem 1.2rem',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '0.85rem',
                    }}
                  >
                    <div style={{ display: 'grid', gap: '0.45rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            padding: '0.18rem 0.55rem',
                            borderRadius: 9999,
                            background: 'var(--q-pending-bg, rgba(99,102,241,0.12))',
                            color: 'var(--q-accent, #4f46e5)',
                          }}
                        >
                          {svc.category}
                        </span>
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 700,
                            padding: '0.18rem 0.55rem',
                            borderRadius: 9999,
                            border: '1px solid var(--q-border)',
                            color: 'var(--q-text-muted)',
                          }}
                        >
                          {svc.serviceMode}
                        </span>
                      </div>

                      <h2 style={{ margin: '0.15rem 0 0', fontSize: '1.05rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                        {svc.sno}. {svc.name}
                      </h2>

                      <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--q-text-muted)', lineHeight: 1.5 }}>
                        {svc.subServices}
                      </p>
                    </div>

                    <button
                      type="button"
                      className="q-btn-primary"
                      onClick={() => openRequestModal(svc)}
                      style={{ width: '100%', padding: '0.62rem 1rem', fontSize: '0.86rem', fontWeight: 800 }}
                    >
                      Request Service →
                    </button>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Request Service Modal */}
      {activeService && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Request ${activeService.name}`}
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
          onClick={() => !submitting && setActiveService(null)}
        >
          <div
            className="q-card"
            style={{
              width: '100%',
              maxWidth: 520,
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.35rem 1.45rem',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.9rem' }}>
              <div>
                <div style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--q-accent, #4f46e5)' }}>
                  {activeService.category} · {activeService.serviceMode}
                </div>
                <h2 style={{ margin: '0.15rem 0 0', fontSize: '1.2rem', fontWeight: 900, color: 'var(--q-text-heading)' }}>
                  Request {activeService.name}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setActiveService(null)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--q-text-muted)',
                  fontSize: '1.3rem',
                  cursor: 'pointer',
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </div>

            {submittedRequest ? (
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                <div
                  style={{
                    padding: '1rem',
                    borderRadius: 12,
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                    background: 'rgba(16, 185, 129, 0.1)',
                    color: '#059669',
                    fontWeight: 700,
                    fontSize: '0.9rem',
                  }}
                >
                  ✓ Request Submitted! Reference: <strong>{submittedRequest.requestReference}</strong>
                </div>
                <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--q-text-muted)', lineHeight: 1.55 }}>
                  Your request for <strong>{submittedRequest.serviceName}</strong> has been sent to the{' '}
                  <strong>{submittedRequest.city} City Admin</strong>. They will contact you on{' '}
                  <strong>{submittedRequest.customerPhoneE164}</strong> and share the verified local service provider&apos;s details.
                </p>
                <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {user && (
                    <button
                      type="button"
                      className="q-btn-secondary"
                      onClick={() => {
                        setActiveService(null);
                        setViewMode('mine');
                      }}
                    >
                      View My Requests
                    </button>
                  )}
                  <button type="button" className="q-btn-primary" onClick={() => setActiveService(null)}>
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitRequest(e)} style={{ display: 'grid', gap: '0.8rem' }}>
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--q-text-muted)' }}>
                  Scope: {activeService.subServices}
                </p>

                {submitError && (
                  <div style={{ padding: '0.6rem 0.8rem', borderRadius: 10, background: 'rgba(239,68,68,0.12)', color: '#dc2626', fontSize: '0.82rem', fontWeight: 600 }}>
                    {submitError}
                  </div>
                )}

                <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                  Your Name *
                  <input
                    required
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Enter your full name"
                    style={{ padding: '0.58rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)' }}
                  />
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                  <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                    Mobile Number *
                    <input
                      required
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="10-digit mobile"
                      style={{ padding: '0.58rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)' }}
                    />
                  </label>

                  <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                    Email (for provider details)
                    <input
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="you@example.com"
                      style={{ padding: '0.58rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)' }}
                    />
                  </label>
                </div>

                <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                  Locality / Area
                  <input
                    type="text"
                    value={locality}
                    onChange={(e) => setLocality(e.target.value)}
                    placeholder="e.g., Civil Lines, Station Road, Damoh"
                    style={{ padding: '0.58rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)' }}
                  />
                </label>

                <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                  Full Address *
                  <textarea
                    required
                    rows={2}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="House/shop number, street, landmark"
                    style={{ padding: '0.58rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)', resize: 'vertical' }}
                  />
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                  <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                    Preferred Date
                    <input
                      type="date"
                      value={preferredDate}
                      onChange={(e) => setPreferredDate(e.target.value)}
                      style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)' }}
                    />
                  </label>

                  <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                    Preferred Time
                    <select
                      value={preferredTimeSlot}
                      onChange={(e) => setPreferredTimeSlot(e.target.value)}
                      style={{ padding: '0.55rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)' }}
                    >
                      <option value="">Anytime</option>
                      <option value="Morning (9 AM - 12 PM)">Morning (9 AM - 12 PM)</option>
                      <option value="Afternoon (12 PM - 4 PM)">Afternoon (12 PM - 4 PM)</option>
                      <option value="Evening (4 PM - 8 PM)">Evening (4 PM - 8 PM)</option>
                    </select>
                  </label>
                </div>

                <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 700 }}>
                  Requirement Details
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Describe what work you need (optional)"
                    style={{ padding: '0.58rem 0.75rem', borderRadius: 10, border: '1px solid var(--q-border)', background: 'var(--q-surface)', color: 'var(--q-text-heading)', resize: 'vertical' }}
                  />
                </label>

                <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', marginTop: '0.25rem' }}>
                  <button
                    type="button"
                    className="q-btn-secondary"
                    disabled={submitting}
                    onClick={() => setActiveService(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="q-btn-primary" disabled={submitting}>
                    {submitting ? 'Submitting…' : 'Submit Service Request'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
