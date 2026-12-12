import { useCallback, useEffect, useState } from 'react';
import {
  api,
  type CityAdminDailySettlementRecord,
  type SuperAdminCashSettlementsResponse,
} from '../../api';

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatLabel(val?: string): string {
  if (!val) return 'Pending';
  return val.replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function StatusTag({ status }: { status?: string }) {
  const palette: Record<string, { bg: string; color: string; border: string }> = {
    completed: { bg: 'var(--sa-green-soft, #dcfce7)', color: 'var(--sa-green-text, #15803d)', border: 'var(--sa-green-border, #a7f3d0)' },
    verified: { bg: 'var(--sa-green-soft, #dcfce7)', color: 'var(--sa-green-text, #15803d)', border: 'var(--sa-green-border, #a7f3d0)' },
    discrepancy_detected: { bg: 'var(--sa-red-soft, #fee2e2)', color: 'var(--sa-red-text, #b91c1c)', border: 'var(--sa-red-border, #fecaca)' },
    rejected: { bg: 'var(--sa-red-soft, #fee2e2)', color: 'var(--sa-red-text, #b91c1c)', border: 'var(--sa-red-border, #fecaca)' },
    failed: { bg: 'var(--sa-red-soft, #fee2e2)', color: 'var(--sa-red-text, #b91c1c)', border: 'var(--sa-red-border, #fecaca)' },
    correction_required: { bg: 'var(--sa-amber-soft, #fef3c7)', color: 'var(--sa-amber-text, #b45309)', border: 'var(--sa-amber-border, #fde68a)' },
    partially_settled: { bg: 'var(--sa-amber-soft, #fef3c7)', color: 'var(--sa-amber-text, #b45309)', border: 'var(--sa-amber-border, #fde68a)' },
    deposit_submitted: { bg: 'var(--sa-plum-soft, #ede9fe)', color: 'var(--sa-plum, #6d28d9)', border: 'var(--sa-border-strong, #cbd5e1)' },
    transfer_submitted: { bg: 'var(--sa-plum-soft, #ede9fe)', color: 'var(--sa-plum, #6d28d9)', border: 'var(--sa-border-strong, #cbd5e1)' },
    under_super_admin_verification: { bg: 'var(--sa-blue-soft, #e0f2fe)', color: 'var(--sa-blue-text, #0369a1)', border: 'var(--sa-blue-border, #bfdbfe)' },
    awaiting_quicky_transfer: { bg: 'var(--sa-blue-soft, #e0f2fe)', color: 'var(--sa-blue-text, #0369a1)', border: 'var(--sa-blue-border, #bfdbfe)' },
  };
  const cfg = palette[status || ''] || {
    bg: 'var(--sa-surface-subtle, #f1f5f9)',
    color: 'var(--sa-muted, #475569)',
    border: 'var(--sa-border-strong, #cbd5e1)',
  };
  return (
    <span
      style={{
        display: 'inline-flex',
        padding: '3px 9px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 700,
        backgroundColor: cfg.bg,
        color: cfg.color,
        border: `1px solid ${cfg.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {formatLabel(status)}
    </span>
  );
}

export function SuperAdminCashSettlementsPanel() {
  const [data, setData] = useState<SuperAdminCashSettlementsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [busyId, setBusyId] = useState('');
  const [previewProof, setPreviewProof] = useState<{ title: string; url: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.superAdminCashSettlements({
        city: cityFilter.trim() || undefined,
        status: statusFilter || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load City Admin cash settlements.');
    } finally {
      setLoading(false);
    }
  }, [cityFilter, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecision = async (
    row: CityAdminDailySettlementRecord,
    target: 'deposit' | 'transfer',
    decision: 'verified' | 'rejected' | 'correction_required',
  ) => {
    setError('');
    setNotice('');
    let note = '';
    if (decision !== 'verified') {
      const prompted = window.prompt(
        `Enter mandatory reason to mark ${row.city} (${row.settlementDate}) ${target} as "${formatLabel(decision)}":`,
      );
      if (!prompted?.trim()) return;
      note = prompted.trim();
    } else {
      const optional = window.prompt(
        `Optional verification note for ${row.city} (${row.settlementDate}) ${target} (leave blank to proceed):`,
      );
      if (optional === null) return;
      note = optional.trim();
    }

    setBusyId(`${row._id}:${target}`);
    try {
      await api.verifySuperAdminCashSettlement(row._id, {
        target,
        decision,
        note: note || undefined,
      });
      setNotice(`Updated ${row.city} (${row.settlementDate}) ${target} → ${formatLabel(decision)}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification action failed.');
    } finally {
      setBusyId('');
    }
  };

  const summary = data?.summary;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        className="super-admin-panel"
        style={{
          padding: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--sa-plum, #7c3aed)' }}>
            City Admin Cash Handover &amp; Bank Reconciliation
          </div>
          <h2 style={{ margin: '4px 0', fontSize: 19, fontWeight: 800, color: 'var(--sa-text, #0f172a)' }}>
            City Admin Cash Deposits &amp; Quicky Main Account Transfers
          </h2>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--sa-muted, #475569)' }}>
            Verify Step 1 (Bank Deposit slips) and Step 2 (UTR transfers into Quicky Main Bank Account).
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Filter District..."
            value={cityFilter}
            onChange={(e) => setCityFilter(e.target.value)}
            style={{ padding: '8px 12px', borderRadius: 10, fontSize: 13 }}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{ padding: '8px 12px', borderRadius: 10, fontSize: 13 }}
          >
            <option value="">All Statuses</option>
            <option value="deposit_submitted">Deposit Submitted</option>
            <option value="awaiting_quicky_transfer">Awaiting Quicky Transfer</option>
            <option value="under_super_admin_verification">Under Verification</option>
            <option value="discrepancy_detected">Discrepancy Detected</option>
            <option value="partially_settled">Partially Settled</option>
            <option value="completed">Completed</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="sa-btn-outline"
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding: '12px 16px', borderRadius: 12, background: 'var(--sa-red-soft, #fee2e2)', border: '1px solid var(--sa-red-border, #fecaca)', color: 'var(--sa-red-text, #991b1b)', fontSize: 13, fontWeight: 600 }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ padding: '12px 16px', borderRadius: 12, background: 'var(--sa-green-soft, #dcfce7)', border: '1px solid var(--sa-green-border, #a7f3d0)', color: 'var(--sa-green-text, #166534)', fontSize: 13, fontWeight: 600 }}>
          {notice}
        </div>
      )}

      {/* KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 12 }}>
        {[
          { label: 'Cash Awaiting Settlement', value: fmtInr(summary?.totalCashAwaitingPaise), color: 'var(--sa-plum, #7c3aed)' },
          { label: 'Deposits to Verify', value: String(summary?.depositsAwaitingVerification ?? 0), color: 'var(--sa-blue-text, #0369a1)' },
          { label: 'Transfers to Verify', value: String(summary?.transfersAwaitingVerification ?? 0), color: 'var(--sa-amber-text, #b45309)' },
          { label: 'Completed Settlements', value: String(summary?.completedSettlements ?? 0), color: 'var(--sa-green-text, #15803d)' },
          { label: 'Discrepancies Flagged', value: String(summary?.discrepanciesCount ?? 0), color: 'var(--sa-red-text, #b91c1c)' },
        ].map((kpi) => (
          <div key={kpi.label} className="super-admin-metric">
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--sa-muted, #64748b)' }}>{kpi.label}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: kpi.color, marginTop: 6 }}>{loading && !data ? '…' : kpi.value}</div>
          </div>
        ))}
      </div>

      {/* District-wise Settlement Verification Table */}
      <div className="super-admin-panel" style={{ overflowX: 'auto' }}>
        <table className="super-admin-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th>District / Date</th>
              <th>Cash Held</th>
              <th>Step 1: Bank Deposit</th>
              <th>Step 2: Quicky Transfer</th>
              <th>Discrepancy</th>
              <th>Overall Status</th>
              <th>Super Admin Actions</th>
            </tr>
          </thead>
          <tbody>
            {(data?.settlements || []).length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 32, textAlign: 'center', color: 'var(--sa-muted, #64748b)' }}>
                  No City Admin daily cash settlement submissions found.
                </td>
              </tr>
            ) : (
              data!.settlements.map((row) => {
                const dep = row.deposit;
                const tr = row.transfer;
                const depBusy = busyId === `${row._id}:deposit`;
                const trBusy = busyId === `${row._id}:transfer`;
                return (
                  <tr key={row._id} style={{ verticalAlign: 'top' }}>
                    <td>
                      <div style={{ fontWeight: 800, color: 'var(--sa-text, #0f172a)' }}>{row.city}</div>
                      <div style={{ fontSize: 12, color: 'var(--sa-muted, #64748b)' }}>{row.settlementDate}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--sa-muted, #64748b)' }}>By {row.cityAdminName}</div>
                    </td>
                    <td style={{ fontWeight: 800 }}>
                      {fmtInr(row.totalCashHeldPaise)}
                      <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--sa-muted, #64748b)' }}>
                        Open: {fmtInr(row.openingBalancePaise)} | New: {fmtInr(row.cashCollectedPaise)}
                      </div>
                    </td>
                    <td>
                      {dep?.submittedAt ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div style={{ fontWeight: 700 }}>{fmtInr(dep.amountPaise)} • {dep.method}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--sa-muted, #475569)' }}>{dep.bankAccountUsed} {dep.referenceNumber ? `(${dep.referenceNumber})` : ''}</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <StatusTag status={dep.status} />
                            {dep.proofUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewProof({ title: `${row.city} Deposit Slip (${row.settlementDate})`, url: dep.proofUrl! })}
                                style={{ fontSize: 11.5, color: 'var(--sa-plum, #7c3aed)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, padding: 0 }}
                              >
                                View Slip
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--sa-muted, #94a3b8)' }}>Not submitted</span>
                      )}
                    </td>
                    <td>
                      {tr?.submittedAt ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div style={{ fontWeight: 700 }}>{fmtInr(tr.amountPaise)} • {tr.method}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--sa-muted, #475569)', fontFamily: 'monospace' }}>UTR: {tr.utrNumber}</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <StatusTag status={tr.status} />
                            {tr.proofUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewProof({ title: `${row.city} Quicky Transfer Proof (${row.settlementDate})`, url: tr.proofUrl! })}
                                style={{ fontSize: 11.5, color: 'var(--sa-plum, #7c3aed)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, padding: 0 }}
                              >
                                View Receipt
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--sa-muted, #94a3b8)' }}>Not submitted</span>
                      )}
                    </td>
                    <td>
                      {(row.discrepancyPaise ?? 0) !== 0 ? (
                        <div>
                          <div style={{ fontWeight: 800, color: 'var(--sa-red-text, #b91c1c)' }}>{fmtInr(row.discrepancyPaise)}</div>
                          {row.discrepancyExplanation && (
                            <div style={{ fontSize: 11.5, color: 'var(--sa-red-text, #7f1d1d)', maxWidth: 200 }}>{row.discrepancyExplanation}</div>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--sa-green-text, #15803d)', fontWeight: 700 }}>Matched</span>
                      )}
                    </td>
                    <td>
                      <StatusTag status={row.settlementStatus} />
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {dep?.submittedAt && dep.status !== 'verified' && (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              disabled={depBusy}
                              onClick={() => void handleDecision(row, 'deposit', 'verified')}
                              style={{ padding: '4px 8px', borderRadius: 7, border: 'none', background: '#16a34a', color: '#fff', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Verify Deposit
                            </button>
                            <button
                              type="button"
                              disabled={depBusy}
                              onClick={() => void handleDecision(row, 'deposit', 'correction_required')}
                              style={{ padding: '4px 8px', borderRadius: 7, border: '1px solid var(--sa-amber-border, #f59e0b)', background: 'var(--sa-amber-soft, #fffbeb)', color: 'var(--sa-amber-text, #b45309)', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Correction
                            </button>
                            <button
                              type="button"
                              disabled={depBusy}
                              onClick={() => void handleDecision(row, 'deposit', 'rejected')}
                              style={{ padding: '4px 8px', borderRadius: 7, border: '1px solid var(--sa-red-border, #ef4444)', background: 'var(--sa-red-soft, #fef2f2)', color: 'var(--sa-red-text, #b91c1c)', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                        {tr?.submittedAt && tr.status !== 'verified' && (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              disabled={trBusy || dep?.status !== 'verified'}
                              title={dep?.status !== 'verified' ? 'Verify Step 1 Deposit first' : 'Verify transfer into Quicky Main Account'}
                              onClick={() => void handleDecision(row, 'transfer', 'verified')}
                              style={{
                                padding: '4px 8px',
                                borderRadius: 7,
                                border: 'none',
                                background: dep?.status === 'verified' ? '#7c3aed' : 'var(--sa-surface-subtle, #cbd5e1)',
                                color: dep?.status === 'verified' ? '#fff' : 'var(--sa-muted, #64748b)',
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: dep?.status === 'verified' ? 'pointer' : 'not-allowed',
                              }}
                            >
                              Verify Transfer
                            </button>
                            <button
                              type="button"
                              disabled={trBusy}
                              onClick={() => void handleDecision(row, 'transfer', 'correction_required')}
                              style={{ padding: '4px 8px', borderRadius: 7, border: '1px solid var(--sa-amber-border, #f59e0b)', background: 'var(--sa-amber-soft, #fffbeb)', color: 'var(--sa-amber-text, #b45309)', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Correction
                            </button>
                            <button
                              type="button"
                              disabled={trBusy}
                              onClick={() => void handleDecision(row, 'transfer', 'rejected')}
                              style={{ padding: '4px 8px', borderRadius: 7, border: '1px solid var(--sa-red-border, #ef4444)', background: 'var(--sa-red-soft, #fef2f2)', color: 'var(--sa-red-text, #b91c1c)', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                        {row.settlementStatus === 'completed' && (
                          <span style={{ fontSize: 11.5, color: 'var(--sa-green-text, #15803d)', fontWeight: 700 }}>✓ Fully Reconciled</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {previewProof && (
        <div
          onClick={() => setPreviewProof(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(10, 7, 20, 0.76)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: 'var(--sa-surface, #fff)', color: 'var(--sa-text, #0f172a)', border: '1px solid var(--sa-border-strong, #cbd5e1)', borderRadius: 16, padding: 20, maxWidth: 680, width: '100%', maxHeight: '85vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--sa-text, #0f172a)' }}>{previewProof.title}</h3>
              <button
                type="button"
                onClick={() => setPreviewProof(null)}
                className="sa-btn-outline"
              >
                Close ✕
              </button>
            </div>
            {previewProof.url.startsWith('data:application/pdf') ? (
              <iframe title={previewProof.title} src={previewProof.url} style={{ width: '100%', height: 500, border: 'none', borderRadius: 10 }} />
            ) : (
              <img src={previewProof.url} alt={previewProof.title} style={{ width: '100%', borderRadius: 10, objectFit: 'contain', maxHeight: 540 }} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
