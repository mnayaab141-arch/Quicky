import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';

type RemunerationData = Awaited<ReturnType<typeof api.cityAdminRemuneration>>;

export const CityAdminRemunerationPage: React.FC = () => {
  const [data, setData] = useState<RemunerationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.cityAdminRemuneration());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to load remuneration details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="city-admin-page">
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">PRIVATE · ACCOUNT OWNER &amp; SUPER ADMIN ONLY</p>
          <h1>My Performance &amp; Remuneration</h1>
          <p>Fixed ₹100/day base remuneration, joining-date anniversary monthly cycle, and 1–5★ performance incentive.</p>
        </div>
        <button type="button" className="city-admin-secondary-button" onClick={() => void load()}>
          Refresh ⟳
        </button>
      </div>

      {error && (
        <div className="city-admin-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void load()}>Retry</button>
        </div>
      )}

      {loading ? (
        <div className="city-admin-empty">Loading private remuneration ledger…</div>
      ) : data ? (
        <div style={{ display: 'grid', gap: 18 }}>
          <div style={{ padding: '14px 18px', borderRadius: 12, background: 'var(--ca-blue-soft)', border: '1px solid var(--ca-blue-border)', color: 'var(--ca-blue-text)', fontSize: '0.82rem' }}>
            🔒 <strong>Private Record:</strong> Visible only to <strong>{data.adminName}</strong> and authorized Super Admins. Super Admin approves and executes remuneration payouts; finalized ratings are locked.
          </div>

          <div className="city-admin-metrics">
            <div className="city-admin-metric">
              <div><span>Pending Payable Balance</span><span>💳</span></div>
              <strong style={{ color: data.pendingRupees === 0 ? 'var(--ca-green-text)' : 'var(--ca-plum)' }}>
                ₹{data.pendingRupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
              <small style={{ fontWeight: 700, color: data.pendingRupees === 0 ? 'var(--ca-green-text)' : undefined }}>
                {data.pendingRupees === 0 ? '✓ All Settled by Super Admin' : 'Awaiting Super Admin Payout'}
              </small>
            </div>
            <div className="city-admin-metric">
              <div><span>Already Paid</span><span>✅</span></div>
              <strong>
                ₹{Math.max(0, data.totalApprovedRupees - data.pendingRupees).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
              <small>{data.payoutHistory.length} payout record(s) received</small>
            </div>
            <div className="city-admin-metric">
              <div><span>Monthly Base (₹{data.dailyRateRupees}/day)</span><span>📅</span></div>
              <strong>₹{data.fixedMonthlyRupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              <small>{data.eligibleDays} eligible day(s) · Total Approved ₹{data.totalApprovedRupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>
            </div>
            <div className="city-admin-metric">
              <div><span>Performance Rating &amp; Bonus</span><span>⭐</span></div>
              <strong>{data.ratingStars ? `${data.ratingStars} / 5 ★ (+₹${data.incentiveRupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : 'Pending'}</strong>
              <small>{data.ratingLocked ? `Finalized & Locked (${data.incentivePercent}%)` : '1–2★ 0% · 3★ 2% · 4★ 4% · 5★ 5%'}</small>
            </div>
          </div>

          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Current Monthly Cycle &amp; Activity</h2>
                <p>
                  Joining Date: {new Date(data.joiningDate).toLocaleDateString('en-IN')} · Cycle:{' '}
                  {new Date(data.cycleStart).toLocaleDateString('en-IN')} – {new Date(data.cycleEnd).toLocaleDateString('en-IN')}
                </p>
              </div>
              <span className="city-admin-period">{data.city}</span>
            </div>
            <div style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: 10, padding: 14 }}>
                <small style={{ color: 'var(--ca-muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem' }}>Daily Closing Reports Submitted</small>
                <strong style={{ display: 'block', fontSize: '1.35rem', color: 'var(--ca-text)', marginTop: 4 }}>{data.performance.dailyReportsSubmitted}</strong>
              </div>
              <div style={{ background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', borderRadius: 10, padding: 14 }}>
                <small style={{ color: 'var(--ca-muted)', fontWeight: 700, textTransform: 'uppercase', fontSize: '0.7rem' }}>Audited Operational Actions</small>
                <strong style={{ display: 'block', fontSize: '1.35rem', color: 'var(--ca-text)', marginTop: 4 }}>{data.performance.operationalActionsLogged}</strong>
              </div>
            </div>
          </section>

          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Remuneration Payment History</h2>
                <p>Payouts approved and executed by Super Admin.</p>
              </div>
            </div>
            {data.payoutHistory.length ? (
              <div className="city-admin-table-wrap">
                <table className="city-admin-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Amount</th>
                      <th>Method</th>
                      <th>Transaction Reference</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.payoutHistory.map((p) => (
                      <tr key={p._id}>
                        <td>{new Date(p.paidAt).toLocaleDateString('en-IN')}</td>
                        <td><strong>₹{(p.amountPaise / 100).toFixed(2)}</strong></td>
                        <td>{p.paymentMethod.toUpperCase()}</td>
                        <td><code>{p.transactionReference}</code></td>
                        <td><span className="status-pill status-approved">{p.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="city-admin-empty">No remuneration disbursements recorded yet.</div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
};
