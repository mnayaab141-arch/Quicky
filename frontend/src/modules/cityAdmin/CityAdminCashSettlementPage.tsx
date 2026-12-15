import React, { useCallback, useEffect, useState } from 'react';
import {
  api,
  type CityAdminCashSettlementResponse,
} from '../../api';

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDateTime(value?: string): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStatusLabel(status?: string): string {
  if (!status) return 'Not Started';
  return status.replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function StatusPill({ status }: { status?: string }) {
  let bg = 'var(--ca-surface-subtle)';
  let color = 'var(--ca-muted)';
  let border = 'var(--ca-border)';

  if (status === 'completed' || status === 'verified') {
    bg = 'var(--ca-green-soft)';
    color = 'var(--ca-green-text)';
    border = 'var(--ca-green-border)';
  } else if (status === 'discrepancy_detected' || status === 'rejected' || status === 'failed') {
    bg = 'var(--ca-red-soft)';
    color = 'var(--ca-red-text)';
    border = 'var(--ca-red-border)';
  } else if (status === 'correction_required' || status === 'partially_settled' || status === 'awaiting_bank_deposit') {
    bg = 'var(--ca-amber-soft)';
    color = 'var(--ca-amber-text)';
    border = 'var(--ca-amber-border)';
  } else if (
    status === 'deposit_submitted' ||
    status === 'transfer_submitted' ||
    status === 'under_verification' ||
    status === 'under_super_admin_verification' ||
    status === 'awaiting_quicky_transfer'
  ) {
    bg = 'var(--ca-plum-soft)';
    color = 'var(--ca-plum)';
    border = 'var(--ca-border-strong)';
  }

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '4px 10px',
        borderRadius: 999,
        fontSize: '0.72rem',
        fontWeight: 700,
        background: bg,
        color,
        border: `1px solid ${border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {formatStatusLabel(status)}
    </span>
  );
}

const fieldStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '9px 12px',
  borderRadius: 10,
  border: '1px solid var(--ca-border-strong)',
  background: 'var(--ca-input-bg)',
  color: 'var(--ca-text)',
  fontSize: '0.84rem',
  outline: 'none',
};

const labelStyle: React.CSSProperties = {
  display: 'grid',
  gap: 5,
  fontSize: '0.78rem',
  fontWeight: 700,
  color: 'var(--ca-text-soft)',
};

function readProofFile(file: File, onDone: (dataUrl: string, name: string) => void, onError: (msg: string) => void) {
  if (file.size > 1.5 * 1024 * 1024) {
    onError('Proof file must be under 1.5 MB.');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') onDone(reader.result, file.name);
  };
  reader.onerror = () => onError('Could not read the selected file.');
  reader.readAsDataURL(file);
}

export function CityAdminCashSettlementPage() {
  const [tab, setTab] = useState<'settle' | 'register' | 'history'>('settle');
  const [selectedDate, setSelectedDate] = useState(() => {
    const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return ist.toISOString().slice(0, 10);
  });
  const [data, setData] = useState<CityAdminCashSettlementResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Manual cash entry
  const [showAddEntry, setShowAddEntry] = useState(false);
  const [entryAmount, setEntryAmount] = useState('');
  const [entrySource, setEntrySource] = useState<'hub_cash_other' | 'seller_cash' | 'customer_hub_payment' | 'other_authorized'>('hub_cash_other');
  const [entryOrderRef, setEntryOrderRef] = useState('');
  const [entryParty, setEntryParty] = useState('');
  const [entryNotes, setEntryNotes] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);

  // Step 1: Bank Deposit
  const [depAmount, setDepAmount] = useState('');
  const [depBankAccount, setDepBankAccount] = useState('');
  const [depMethod, setDepMethod] = useState('Cash Deposit Machine (CDM)');
  const [depRef, setDepRef] = useState('');
  const [depProof, setDepProof] = useState('');
  const [depProofName, setDepProofName] = useState('');
  const [depConfirmed, setDepConfirmed] = useState(false);
  const [depDiscrepancyNote, setDepDiscrepancyNote] = useState('');
  const [submittingDeposit, setSubmittingDeposit] = useState(false);

  // Step 2: Quicky Main Account Transfer
  const [trDate, setTrDate] = useState(() => {
    const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return ist.toISOString().slice(0, 10);
  });
  const [trAmount, setTrAmount] = useState('');
  const [trMethod, setTrMethod] = useState('IMPS');
  const [trUtr, setTrUtr] = useState('');
  const [trProof, setTrProof] = useState('');
  const [trProofName, setTrProofName] = useState('');
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

  const [previewProof, setPreviewProof] = useState<{ title: string; url: string } | null>(null);

  const load = useCallback(async (dateStr: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.cityAdminCashSettlement(dateStr);
      setData(res);
      const heldRupees = (res.balances.totalCashHeldPaise / 100).toFixed(2);
      setDepAmount(res.todaySettlement?.deposit?.amountPaise ? (res.todaySettlement.deposit.amountPaise / 100).toFixed(2) : heldRupees);
      setDepBankAccount(res.todaySettlement?.deposit?.bankAccountUsed || '');
      setDepMethod(res.todaySettlement?.deposit?.method || 'Cash Deposit Machine (CDM)');
      setDepRef(res.todaySettlement?.deposit?.referenceNumber || '');
      setDepProof(res.todaySettlement?.deposit?.proofUrl || '');
      setDepProofName(res.todaySettlement?.deposit?.proofUrl ? 'Uploaded receipt' : '');
      setDepDiscrepancyNote(res.todaySettlement?.discrepancyExplanation || '');

      const trBasePaise = res.todaySettlement?.transfer?.amountPaise || res.todaySettlement?.deposit?.amountPaise || res.balances.totalCashHeldPaise;
      setTrAmount((trBasePaise / 100).toFixed(2));
      setTrDate(res.todaySettlement?.transfer?.transferDate || dateStr);
      setTrMethod(res.todaySettlement?.transfer?.method || 'IMPS');
      setTrUtr(res.todaySettlement?.transfer?.utrNumber || '');
      setTrProof(res.todaySettlement?.transfer?.proofUrl || '');
      setTrProofName(res.todaySettlement?.transfer?.proofUrl ? 'Uploaded proof' : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cash settlement ledger.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(selectedDate);
  }, [load, selectedDate]);

  const handleAddCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const amt = Number(entryAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid cash amount greater than ₹0.');
      return;
    }
    setSavingEntry(true);
    try {
      await api.recordCityAdminCashCollection({
        amountRupees: amt,
        source: entrySource,
        relatedOrderRef: entryOrderRef.trim() || undefined,
        relatedPartyName: entryParty.trim() || undefined,
        notes: entryNotes.trim() || undefined,
      });
      setEntryAmount('');
      setEntryOrderRef('');
      setEntryParty('');
      setEntryNotes('');
      setShowAddEntry(false);
      setNotice('Cash entry recorded in the District register.');
      await load(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record cash entry.');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const amt = Number(depAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid deposit amount.');
      return;
    }
    if (!depProof) {
      setError('Upload your bank deposit slip before submitting.');
      return;
    }
    if (!depConfirmed) {
      setError('Tick the confirmation box to verify the amount matches actual cash deposited.');
      return;
    }
    setSubmittingDeposit(true);
    try {
      await api.submitCityAdminBankDeposit({
        depositDate: selectedDate,
        amountRupees: amt,
        bankAccountUsed: depBankAccount.trim(),
        method: depMethod,
        referenceNumber: depRef.trim() || undefined,
        proofUrl: depProof,
        confirmedMatchesCash: true,
        discrepancyExplanation: depDiscrepancyNote.trim() || undefined,
      });
      setNotice('Step 1 Bank Deposit submitted for Super Admin verification.');
      await load(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit bank deposit.');
    } finally {
      setSubmittingDeposit(false);
    }
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const amt = Number(trAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid transfer amount.');
      return;
    }
    if (!trProof) {
      setError('Upload the Quicky Main Account transfer receipt.');
      return;
    }
    setSubmittingTransfer(true);
    try {
      await api.submitCityAdminQuickyTransfer({
        transferDate: trDate,
        settlementDate: selectedDate,
        amountRupees: amt,
        method: trMethod,
        utrNumber: trUtr.trim(),
        proofUrl: trProof,
      });
      setNotice('Step 2 Quicky Main Account Transfer submitted for Super Admin verification.');
      await load(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit Quicky transfer.');
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const balances = data?.balances;
  const todayDoc = data?.todaySettlement;
  const depositVerified = todayDoc?.deposit?.status === 'verified';
  const transferVerified = todayDoc?.transfer?.status === 'verified';
  const depositSubmitted = Boolean(todayDoc?.deposit?.submittedAt);
  const enteredDepPaise = Math.round((Number(depAmount) || 0) * 100);
  const hasDiscrepancy = Boolean(balances) && enteredDepPaise !== (balances?.totalCashHeldPaise || 0);

  return (
    <div className="city-admin-page">
      {/* Header */}
      <div className="city-admin-page-heading">
        <div>
          <p className="city-admin-eyebrow">{data?.city ?? 'DISTRICT'} · DAILY CASH SETTLEMENT</p>
          <h1>Daily Cash &amp; Bank Settlement</h1>
          <p>Deposit Quicky cash into your bank account, then transfer the full balance to the Quicky Main Account.</p>
        </div>
        <div className="city-admin-page-actions" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            style={{ ...fieldStyle, width: 155, padding: '7px 10px' }}
          />
          <StatusPill status={data?.settlementStatus} />
          <button type="button" className="city-admin-secondary-button" onClick={() => void load(selectedDate)} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="city-admin-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div
          style={{
            marginTop: 12,
            padding: '11px 14px',
            borderRadius: 10,
            background: 'var(--ca-green-soft)',
            border: '1px solid var(--ca-green-border)',
            color: 'var(--ca-green-text)',
            fontWeight: 700,
            fontSize: '0.84rem',
          }}
        >
          ✓ {notice}
        </div>
      )}

      {/* Clean 4-Card Summary */}
      <div className="city-admin-metrics" style={{ marginTop: 16 }}>
        <div className="city-admin-metric">
          <div><span>Total Cash Held</span><span>💵</span></div>
          <strong>{loading && !data ? '…' : fmtInr(balances?.totalCashHeldPaise)}</strong>
          <small>Opening {fmtInr(balances?.openingBalancePaise)} + Today {fmtInr(balances?.cashReceivedTodayPaise)}</small>
        </div>
        <div className="city-admin-metric">
          <div><span>Verified Bank Deposit</span><span>🏦</span></div>
          <strong>{loading && !data ? '…' : fmtInr(balances?.verifiedDepositPaise)}</strong>
          <small>{formatStatusLabel(todayDoc?.deposit?.status || 'pending_deposit')}</small>
        </div>
        <div className="city-admin-metric">
          <div><span>Remaining Cash-in-Hand</span><span>⏳</span></div>
          <strong style={{ color: (balances?.remainingCashInHandPaise || 0) > 0 ? 'var(--ca-amber-text)' : undefined }}>
            {loading && !data ? '…' : fmtInr(balances?.remainingCashInHandPaise)}
          </strong>
          <small>Total Held − Verified Deposit</small>
        </div>
        <div className="city-admin-metric">
          <div><span>Due to Quicky Main Account</span><span>🏛️</span></div>
          <strong>{loading && !data ? '…' : fmtInr(balances?.unreconciledPaise)}</strong>
          <small>Verified transfer: {fmtInr(balances?.verifiedTransferPaise)}</small>
        </div>
      </div>

      {/* Tabs */}
      <div className="city-admin-tabs" role="tablist" style={{ marginTop: 18 }}>
        <button type="button" role="tab" aria-selected={tab === 'settle'} className={tab === 'settle' ? 'active' : ''} onClick={() => setTab('settle')}>
          Deposit &amp; Transfer
        </button>
        <button type="button" role="tab" aria-selected={tab === 'register'} className={tab === 'register' ? 'active' : ''} onClick={() => setTab('register')}>
          Cash Register ({data?.register.length ?? 0})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
          History &amp; Audit ({data?.history.length ?? 0})
        </button>
      </div>

      {/* TAB 1: Two-Step Deposit & Transfer */}
      {tab === 'settle' && (
        <div style={{ marginTop: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 18 }}>
          {/* Step 1: Bank Deposit */}
          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Step 1 · Bank Deposit</h2>
                <p>Deposit physical cash into your bank account &amp; upload the slip.</p>
              </div>
              <StatusPill status={todayDoc?.deposit?.status || 'pending_deposit'} />
            </div>

            <form onSubmit={handleSubmitDeposit} style={{ padding: 18, display: 'grid', gap: 12 }}>
              {todayDoc?.deposit?.verificationNote && (
                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--ca-amber-soft)', border: '1px solid var(--ca-amber-border)', color: 'var(--ca-amber-text)', fontSize: '0.8rem' }}>
                  <strong>Super Admin Note:</strong> {todayDoc.deposit.verificationNote}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Deposit Amount (₹) *</span>
                  <input type="number" step="0.01" min="0.01" required disabled={depositVerified} value={depAmount} onChange={(e) => setDepAmount(e.target.value)} style={fieldStyle} />
                </label>
                <label style={labelStyle}>
                  <span>Deposit Method *</span>
                  <select disabled={depositVerified} value={depMethod} onChange={(e) => setDepMethod(e.target.value)} style={fieldStyle}>
                    <option>Cash Deposit Machine (CDM)</option>
                    <option>Bank Branch Counter</option>
                    <option>Business Correspondent / CSP</option>
                  </select>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Bank Account Used *</span>
                  <input type="text" required disabled={depositVerified} placeholder="e.g. SBI ••••4821" value={depBankAccount} onChange={(e) => setDepBankAccount(e.target.value)} style={fieldStyle} />
                </label>
                <label style={labelStyle}>
                  <span>Slip / Ref Number</span>
                  <input type="text" disabled={depositVerified} placeholder="Optional reference" value={depRef} onChange={(e) => setDepRef(e.target.value)} style={fieldStyle} />
                </label>
              </div>

              <div style={labelStyle}>
                <span>Deposit Slip Upload *</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {!depositVerified && (
                    <label className="city-admin-secondary-button" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span>📎 {depProofName ? 'Change Slip' : 'Upload Slip (Image / PDF)'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) readProofFile(file, (url, name) => { setDepProof(url); setDepProofName(name); }, setError);
                        }}
                      />
                    </label>
                  )}
                  {depProof && (
                    <button type="button" className="city-admin-secondary-button" onClick={() => setPreviewProof({ title: 'Bank Deposit Slip', url: depProof })}>
                      View Slip
                    </button>
                  )}
                  {depProofName && <span style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>{depProofName}</span>}
                </div>
              </div>

              {hasDiscrepancy && !depositVerified && (
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--ca-red-soft)', border: '1px solid var(--ca-red-border)', display: 'grid', gap: 6 }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--ca-red-text)' }}>
                    Mismatch of {fmtInr(enteredDepPaise - (balances?.totalCashHeldPaise || 0))} vs Cash Held ({fmtInr(balances?.totalCashHeldPaise)}). Explanation required:
                  </span>
                  <textarea rows={2} required placeholder="Explain exact reason for shortage or excess..." value={depDiscrepancyNote} onChange={(e) => setDepDiscrepancyNote(e.target.value)} style={fieldStyle} />
                </div>
              )}

              {!depositVerified && (
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '0.8rem', color: 'var(--ca-text-soft)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={depConfirmed} onChange={(e) => setDepConfirmed(e.target.checked)} style={{ marginTop: 3 }} />
                  <span>I confirm this amount matches the actual Quicky cash deposited.</span>
                </label>
              )}

              <button type="submit" className="city-admin-gradient-button" disabled={depositVerified || submittingDeposit} style={{ justifySelf: 'start', marginTop: 4 }}>
                {depositVerified ? '✓ Verified by Super Admin' : submittingDeposit ? 'Submitting…' : depositSubmitted ? 'Update Bank Deposit' : 'Submit Bank Deposit'}
              </button>
            </form>
          </section>

          {/* Step 2: Quicky Main Account Transfer */}
          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Step 2 · Quicky Main Transfer</h2>
                <p>Transfer the full deposited amount to Quicky&apos;s official account.</p>
              </div>
              <StatusPill status={todayDoc?.transfer?.status || 'transfer_pending'} />
            </div>

            <form onSubmit={handleSubmitTransfer} style={{ padding: 18, display: 'grid', gap: 12 }}>
              {/* Compact Quicky Beneficiary Card */}
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 12px', fontSize: '0.78rem' }}>
                <div><span style={{ color: 'var(--ca-muted)' }}>Beneficiary:</span> <strong>{data?.quickyMainAccount.accountHolderName || '—'}</strong></div>
                <div><span style={{ color: 'var(--ca-muted)' }}>Bank:</span> <strong>{data?.quickyMainAccount.bankName || '—'}</strong></div>
                <div><span style={{ color: 'var(--ca-muted)' }}>Account:</span> <strong>{data?.quickyMainAccount.accountNumberMasked || '—'}</strong></div>
                <div><span style={{ color: 'var(--ca-muted)' }}>IFSC:</span> <strong>{data?.quickyMainAccount.ifscCode || '—'}</strong></div>
              </div>

              {todayDoc?.transfer?.verificationNote && (
                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--ca-amber-soft)', border: '1px solid var(--ca-amber-border)', color: 'var(--ca-amber-text)', fontSize: '0.8rem' }}>
                  <strong>Super Admin Note:</strong> {todayDoc.transfer.verificationNote}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Transfer Date *</span>
                  <input type="date" required disabled={!depositSubmitted || transferVerified} value={trDate} onChange={(e) => setTrDate(e.target.value)} style={fieldStyle} />
                </label>
                <label style={labelStyle}>
                  <span>Transfer Amount (₹) *</span>
                  <input type="number" step="0.01" min="0.01" required disabled={!depositSubmitted || transferVerified} value={trAmount} onChange={(e) => setTrAmount(e.target.value)} style={fieldStyle} />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Mode *</span>
                  <select disabled={!depositSubmitted || transferVerified} value={trMethod} onChange={(e) => setTrMethod(e.target.value)} style={fieldStyle}>
                    <option value="IMPS">IMPS</option>
                    <option value="NEFT">NEFT</option>
                    <option value="RTGS">RTGS</option>
                    <option value="UPI">UPI</option>
                  </select>
                </label>
                <label style={labelStyle}>
                  <span>UTR / Ref Number *</span>
                  <input type="text" required minLength={6} disabled={!depositSubmitted || transferVerified} placeholder="Bank UTR number" value={trUtr} onChange={(e) => setTrUtr(e.target.value)} style={fieldStyle} />
                </label>
              </div>

              <div style={labelStyle}>
                <span>Transfer Proof Upload *</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {depositSubmitted && !transferVerified && (
                    <label className="city-admin-secondary-button" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span>📎 {trProofName ? 'Change Proof' : 'Upload Receipt (Image / PDF)'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) readProofFile(file, (url, name) => { setTrProof(url); setTrProofName(name); }, setError);
                        }}
                      />
                    </label>
                  )}
                  {trProof && (
                    <button type="button" className="city-admin-secondary-button" onClick={() => setPreviewProof({ title: 'Quicky Transfer Proof', url: trProof })}>
                      View Proof
                    </button>
                  )}
                  {trProofName && <span style={{ fontSize: '0.76rem', color: 'var(--ca-muted)' }}>{trProofName}</span>}
                </div>
              </div>

              <button
                type="submit"
                className={depositSubmitted ? 'city-admin-gradient-button' : 'city-admin-secondary-button'}
                disabled={!depositSubmitted || transferVerified || submittingTransfer}
                style={{ justifySelf: 'start', marginTop: 4 }}
              >
                {transferVerified
                  ? '✓ Verified by Super Admin'
                  : !depositSubmitted
                    ? 'Complete Step 1 First'
                    : submittingTransfer
                      ? 'Submitting…'
                      : 'Submit Quicky Transfer'}
              </button>
            </form>
          </section>
        </div>
      )}

      {/* TAB 2: Cash Collection Register */}
      {tab === 'register' && (
        <section className="city-admin-panel" style={{ marginTop: 18 }}>
          <div className="city-admin-panel-heading">
            <div>
              <h2>Cash Collection Register ({selectedDate})</h2>
              <p>Physical Hub remittances and authorized cash collections (UPI payments excluded).</p>
            </div>
            <button type="button" className="city-admin-gradient-button" onClick={() => setShowAddEntry((v) => !v)}>
              {showAddEntry ? 'Cancel' : '+ Add Cash Entry'}
            </button>
          </div>

          {showAddEntry && (
            <form
              onSubmit={handleAddCollection}
              style={{
                margin: '0 18px 16px',
                padding: 14,
                borderRadius: 12,
                background: 'var(--ca-surface-subtle)',
                border: '1px solid var(--ca-border)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: 10,
                alignItems: 'end',
              }}
            >
              <label style={labelStyle}>
                <span>Amount (₹) *</span>
                <input type="number" step="0.01" min="0.01" required value={entryAmount} onChange={(e) => setEntryAmount(e.target.value)} style={fieldStyle} />
              </label>
              <label style={labelStyle}>
                <span>Source *</span>
                <select value={entrySource} onChange={(e) => setEntrySource(e.target.value as any)} style={fieldStyle}>
                  <option value="hub_cash_other">Hub Cash</option>
                  <option value="seller_cash">Seller Cash</option>
                  <option value="customer_hub_payment">Customer Hub Cash</option>
                  <option value="other_authorized">Other Authorized</option>
                </select>
              </label>
              <label style={labelStyle}>
                <span>Party / Hub</span>
                <input type="text" placeholder="Optional" value={entryParty} onChange={(e) => setEntryParty(e.target.value)} style={fieldStyle} />
              </label>
              <label style={labelStyle}>
                <span>Order Ref</span>
                <input type="text" placeholder="Optional" value={entryOrderRef} onChange={(e) => setEntryOrderRef(e.target.value)} style={fieldStyle} />
              </label>
              <label style={labelStyle}>
                <span>Notes</span>
                <input type="text" placeholder="Optional" value={entryNotes} onChange={(e) => setEntryNotes(e.target.value)} style={fieldStyle} />
              </label>
              <button type="submit" className="city-admin-gradient-button" disabled={savingEntry}>
                {savingEntry ? 'Saving…' : 'Save Entry'}
              </button>
            </form>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table className="city-admin-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Time</th>
                  <th>Source</th>
                  <th>Party / Hub</th>
                  <th>Order Ref</th>
                  <th>Recorded By</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {(data?.register || []).length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 26, color: 'var(--ca-muted)' }}>
                      No physical cash collections recorded on {selectedDate}.
                    </td>
                  </tr>
                ) : (
                  data!.register.map((row) => (
                    <tr key={row.id}>
                      <td style={{ fontWeight: 700, fontFamily: 'monospace' }}>{row.ref}</td>
                      <td>{fmtDateTime(row.collectedAt)}</td>
                      <td style={{ textTransform: 'capitalize' }}>{row.source}</td>
                      <td>{row.relatedPartyName}</td>
                      <td>{row.relatedOrderRef}</td>
                      <td>{row.recordedByName}</td>
                      <td style={{ textAlign: 'right', fontWeight: 800 }}>{fmtInr(row.amountPaise)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: History & Audit */}
      {tab === 'history' && (
        <div style={{ marginTop: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 18 }}>
          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Recent Settlements</h2>
                <p>Click any date to inspect its proofs and balances.</p>
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="city-admin-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Held</th>
                    <th>Deposit</th>
                    <th>Transfer</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.history || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--ca-muted)' }}>
                        No prior settlement records yet.
                      </td>
                    </tr>
                  ) : (
                    data!.history.map((h) => (
                      <tr key={h._id} style={{ cursor: 'pointer' }} onClick={() => { setSelectedDate(h.settlementDate); setTab('settle'); }}>
                        <td style={{ fontWeight: 700 }}>{h.settlementDate}</td>
                        <td>{fmtInr(h.totalCashHeldPaise)}</td>
                        <td>{fmtInr(h.deposit?.amountPaise)}</td>
                        <td>{fmtInr(h.transfer?.amountPaise)}</td>
                        <td><StatusPill status={h.settlementStatus} /></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="city-admin-panel">
            <div className="city-admin-panel-heading">
              <div>
                <h2>Audit Trail ({selectedDate})</h2>
                <p>Immutable log of City Admin submissions &amp; Super Admin verifications.</p>
              </div>
            </div>
            <div style={{ padding: 18, display: 'grid', gap: 10 }}>
              {(todayDoc?.auditTrail || []).length === 0 ? (
                <div className="city-admin-empty">No settlement actions recorded for {selectedDate}.</div>
              ) : (
                [...(todayDoc?.auditTrail || [])].reverse().map((ev, idx) => (
                  <div key={idx} style={{ padding: 12, borderRadius: 10, background: 'var(--ca-surface-subtle)', border: '1px solid var(--ca-border)', fontSize: '0.8rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong>{ev.action.replaceAll('_', ' ')}</strong>
                      <span style={{ color: 'var(--ca-muted)', fontSize: '0.74rem' }}>{fmtDateTime(ev.timestamp)}</span>
                    </div>
                    <div style={{ color: 'var(--ca-muted)', marginTop: 3 }}>
                      {ev.actorName} ({ev.actorRole.replaceAll('_', ' ')})
                      {ev.amountPaise ? ` · ${fmtInr(ev.amountPaise)}` : ''}
                      {ev.referenceNumber ? ` · Ref: ${ev.referenceNumber}` : ''}
                    </div>
                    {ev.note && <div style={{ marginTop: 4 }}>{ev.note}</div>}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* Proof Preview Modal */}
      {previewProof && (
        <div
          onClick={() => setPreviewProof(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 10, 26, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="city-admin-panel"
            style={{ maxWidth: 680, width: '100%', maxHeight: '85vh', overflow: 'auto', padding: 18, display: 'grid', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>{previewProof.title}</h3>
              <button type="button" className="city-admin-secondary-button" onClick={() => setPreviewProof(null)}>Close</button>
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
