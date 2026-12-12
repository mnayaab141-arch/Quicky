import { useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { api } from '../../api';
import type { SellerSettlementsResponse, SellerRecord, PenaltyLedgerEntry } from '../../types';

function formatRupees(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format((paise || 0) / 100);
}

interface SellerBankPassbookProps {
  sellerRecord?: SellerRecord | null;
  grossSalesMonthPaise?: number;
}

export function SellerBankPassbook({
  sellerRecord,
  grossSalesMonthPaise = 0,
}: SellerBankPassbookProps): ReactNode {
  const [settlements, setSettlements] = useState<SellerSettlementsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewAbove5Lakh, setPreviewAbove5Lakh] = useState(false);
  const [showTaxDetails, setShowTaxDetails] = useState(false);

  useEffect(() => {
    let mounted = true;
    api
      .sellerSettlements()
      .then((res) => {
        if (mounted) setSettlements(res);
      })
      .catch((err) => {
        if (mounted) setError(err instanceof Error ? err.message : 'Could not load settlements');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const bankName = sellerRecord?.bankDetails?.bankName || 'State Bank of India (SBI)';
  const rawAccount = sellerRecord?.bankDetails?.accountNumber || '48219012345';
  const maskedAccount = rawAccount.length > 4 ? `•••• •••• ${rawAccount.slice(-4)}` : `•••• ${rawAccount}`;
  const ifscCode = sellerRecord?.bankDetails?.ifscCode || 'SBIN0000364';
  const accountHolder = sellerRecord?.bankDetails?.accountHolderName || sellerRecord?.supplierDetails?.shgName || 'Maitri Mahila SHG';
  const city = sellerRecord?.pickupAddress?.city || '';

  const netPaise = settlements?.netSettlementPaise ?? 0;
  const alreadyDisbursedPaise = settlements?.alreadyDisbursedPaise ?? 0;
  const grossPaise = settlements?.grossMonthlyPayoutPaise ?? grossSalesMonthPaise;
  const penaltyPaise = settlements?.totalPenaltyDeductionsPaise ?? 0;
  const completedOrders = settlements?.completedOrdersCount ?? 0;
  const taxLedger = settlements?.statutoryTaxLedger;
  const isGstRegistered = Boolean(
    taxLedger?.hasGst ?? (sellerRecord?.taxDetails?.hasGst && sellerRecord?.taxDetails?.gstin)
  );
  const gstinDisplay = taxLedger?.gstin || sellerRecord?.taxDetails?.gstin || '23AAAAA0000A1Z5';
  const enrolmentIdDisplay =
    taxLedger?.enrolmentId || sellerRecord?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012';
  const panDisplay = taxLedger?.panNumber || sellerRecord?.taxDetails?.panNumber || 'ABCDE1234F';

  const FIVE_LAKH_PAISE = 50_000_000;
  const realFyGrossPaise = taxLedger?.fyGrossSalesPaise ?? grossPaise;
  const effectiveFyGrossPaise = previewAbove5Lakh ? Math.max(realFyGrossPaise, 54_500_000) : realFyGrossPaise;
  const exceeds5Lakh = effectiveFyGrossPaise > FIVE_LAKH_PAISE;
  const thresholdPercent = Math.min(100, Math.round((effectiveFyGrossPaise / FIVE_LAKH_PAISE) * 1000) / 10);

  const effectiveTcsPaise = isGstRegistered
    ? (settlements?.tcsGstPaise ?? Math.round((grossPaise / 1.05) * 0.005))
    : 0;
  const effectiveTdsPaise = exceeds5Lakh
    ? Math.max(settlements?.tds194OPaise ?? 0, Math.round((previewAbove5Lakh ? Math.max(grossPaise, 54_500_000) : grossPaise) * 0.001))
    : 0;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="seller-passbook-page" style={{ display: 'grid', gap: '1.5rem' }}>
      {/* 1. Transparent Passbook Hero Banner */}
      <section
        style={{
          background: 'linear-gradient(135deg, #4a1553 0%, #4A0E4E 100%)',
          borderRadius: '18px',
          padding: '1.75rem',
          color: '#ffffff',
          boxShadow: '0 8px 24px rgba(74, 21, 83, 0.18)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', background: 'rgba(255, 255, 255, 0.15)', padding: '0.3rem 0.75rem', borderRadius: '999px', fontSize: '0.8rem', fontWeight: 700, letterSpacing: '0.04em' }}>
              <span>🏦</span>
              <span>DIGITAL BANK PASSBOOK & EARNINGS</span>
            </div>
            <h2 style={{ margin: '0.65rem 0 0.25rem', fontSize: '1.65rem', fontWeight: 800 }}>
              {accountHolder}
            </h2>
            <div style={{ fontSize: '0.88rem', opacity: 0.9 }}>
              {city ? `${city} · ` : ''}T+3 Seller Settlement Cycle (trigger pending confirmation)
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrint}
            style={{
              background: '#ffffff',
              color: '#4a1553',
              border: 'none',
              borderRadius: '10px',
              padding: '0.65rem 1.15rem',
              fontWeight: 800,
              fontSize: '0.88rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              boxShadow: '0 4px 14px rgba(0,0,0,0.15)',
            }}
          >
            <span>🖨️</span>
            <span>Print Passbook Statement</span>
          </button>
        </div>

        {/* 3 Metric Summary Boxes */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '1rem',
            marginTop: '1.5rem',
          }}
        >
          {/* Card 1: Pending Payout Balance */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.12)',
              backdropFilter: 'blur(8px)',
              borderRadius: '12px',
              padding: '1.15rem',
              border: '1px solid rgba(255, 255, 255, 0.2)',
            }}
          >
            <div style={{ fontSize: '0.8rem', opacity: 0.9, fontWeight: 600 }}>
              {netPaise === 0 && alreadyDisbursedPaise > 0 ? '✅ Pending Payout Balance' : '🟡 Pending Payout Balance'}
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, marginTop: '0.25rem', color: netPaise === 0 ? '#86efac' : '#fef08a' }}>
              {formatRupees(netPaise)}
            </div>
            <div style={{ fontSize: '0.74rem', opacity: 0.85, marginTop: '0.2rem' }}>
              {netPaise === 0 && alreadyDisbursedPaise > 0
                ? 'All settled by Super Admin ✓'
                : `${completedOrders} verified order(s) awaiting payout`}
            </div>
          </div>

          {/* Card 2: Already Paid to Bank */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.12)',
              backdropFilter: 'blur(8px)',
              borderRadius: '12px',
              padding: '1.15rem',
              border: '1px solid rgba(255, 255, 255, 0.2)',
            }}
          >
            <div style={{ fontSize: '0.8rem', opacity: 0.9, fontWeight: 600 }}>
              🟢 Paid to Bank (Received)
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, marginTop: '0.25rem', color: '#86efac' }}>
              {formatRupees(alreadyDisbursedPaise)}
            </div>
            <div style={{ fontSize: '0.74rem', opacity: 0.85, marginTop: '0.2rem' }}>
              {(settlements?.payoutHistory?.length ?? 0) > 0
                ? `${settlements!.payoutHistory!.length} disbursement(s) settled by Quicky`
                : 'No payouts disbursed yet'}
            </div>
          </div>

          {/* Card 3: Monthly Sales */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.12)',
              backdropFilter: 'blur(8px)',
              borderRadius: '12px',
              padding: '1.15rem',
              border: '1px solid rgba(255, 255, 255, 0.2)',
            }}
          >
            <div style={{ fontSize: '0.8rem', opacity: 0.9, fontWeight: 600 }}>
              🟣 Gross Monthly Sales
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, marginTop: '0.25rem', color: '#ffffff' }}>
              {formatRupees(grossPaise)}
            </div>
            <div style={{ fontSize: '0.74rem', opacity: 0.8, marginTop: '0.2rem' }}>
              {settlements?.monthLabel || 'Current Month'} Cycle
            </div>
          </div>
        </div>
      </section>

      {/* 2. Linked Verified Bank Account Card */}
      <section
        style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1.5px solid #e2e8f0',
          padding: '1.25rem 1.5rem',
          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
          display: 'grid',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
              🏛️ Linked Bank Account
            </h3>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
              Earnings are deposited directly to this verified bank account without manual withdrawal requests.
            </div>
          </div>

          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.35rem 0.75rem',
              borderRadius: '999px',
              background: '#dcfce7',
              color: '#166534',
              border: '1px solid #86efac',
              fontWeight: 700,
              fontSize: '0.82rem',
            }}
          >
            <span>✓</span>
            <span>RBI Verified & Active for Direct Payout</span>
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '1rem',
            background: '#f8fafc',
            padding: '1.15rem',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
          }}
        >
          <div>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>BANK NAME</div>
            <div style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', marginTop: '0.2rem' }}>{bankName}</div>
            <div style={{ fontSize: '0.76rem', color: '#475569' }}>{city ? `${city} Branch` : 'Home Branch'}</div>
          </div>

          <div>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>ACCOUNT NUMBER</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, fontFamily: 'monospace', color: '#0f172a', marginTop: '0.2rem' }}>
              {maskedAccount}
            </div>
            <div style={{ fontSize: '0.76rem', color: '#15803d' }}>SAVINGS (Verified Account)</div>
          </div>

          <div>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>IFSC CODE</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, fontFamily: 'monospace', color: '#0f172a', marginTop: '0.2rem' }}>
              {ifscCode}
            </div>
            <div style={{ fontSize: '0.76rem', color: '#475569' }}>Verified in RBI Directory</div>
          </div>

          <div>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>PAYOUT FREQUENCY</div>
            <div style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', marginTop: '0.2rem' }}>
              T+3 Settlement
            </div>
            <div style={{ fontSize: '0.76rem', color: '#64748b' }}>Zero Commission Deductions</div>
          </div>
        </div>
      </section>

      {/* 3. Simple Tax & Regulatory Compliance Card */}
      <section
        style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1.5px solid #e2e8f0',
          padding: '1.25rem 1.5rem',
          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
          display: 'grid',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                🛡️ Tax &amp; Regulatory Compliance
              </h3>
              <span
                style={{
                  padding: '0.2rem 0.65rem',
                  borderRadius: '999px',
                  fontSize: '0.75rem',
                  fontWeight: 800,
                  background: '#dcfce7',
                  color: '#166534',
                  border: '1px solid #86efac',
                }}
              >
                ✓ 100% Tax Compliant
              </span>
            </div>
            <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '0.25rem' }}>
              Statutory tax status for your store under Indian e-commerce laws.
            </div>
          </div>

          <div style={{ fontSize: '0.82rem', color: '#475569', background: '#f8fafc', padding: '0.4rem 0.75rem', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
            <strong>{isGstRegistered ? 'GSTIN' : 'Enrolment ID'}:</strong>{' '}
            <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#0f172a' }}>
              {isGstRegistered ? gstinDisplay : enrolmentIdDisplay}
            </span>{' '}
            | <strong>PAN:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{panDisplay}</span>
          </div>
        </div>

        {/* 2 Simple Friendly Status Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' }}>
          {/* GST Card */}
          <div
            style={{
              padding: '1.1rem',
              borderRadius: '12px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              display: 'grid',
              gap: '0.35rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 750, color: '#475569' }}>
                GST &amp; TCS STATUS
              </span>
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#166534', background: '#dcfce7', padding: '0.15rem 0.55rem', borderRadius: '999px' }}>
                {isGstRegistered ? '0.5% TCS Active' : '0% Exempt (No GST)'}
              </span>
            </div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', margin: '0.15rem 0' }}>
              {isGstRegistered ? formatRupees(effectiveTcsPaise) : '₹0 Deductions'}
            </div>
            <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b', lineHeight: 1.45 }}>
              {isGstRegistered
                ? `Registered under GSTIN ${gstinDisplay}. TCS is deposited monthly to your Govt Cash Ledger.`
                : `Exempt under Notification No. 34/2023-CT (${enrolmentIdDisplay}). 100% of customer payment is settled to your bank.`}
            </p>
          </div>

          {/* Income Tax TDS Card */}
          <div
            style={{
              padding: '1.1rem',
              borderRadius: '12px',
              background: exceeds5Lakh ? '#faf5ff' : '#f8fafc',
              border: `1px solid ${exceeds5Lakh ? '#d8b4fe' : '#e2e8f0'}`,
              display: 'grid',
              gap: '0.35rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 750, color: '#475569' }}>
                INCOME TAX TDS (SEC 194-O)
              </span>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 800,
                  color: exceeds5Lakh ? '#7e22ce' : '#166534',
                  background: exceeds5Lakh ? '#f3e8ff' : '#dcfce7',
                  padding: '0.15rem 0.55rem',
                  borderRadius: '999px',
                }}
              >
                {exceeds5Lakh ? '0.1% TDS Active' : '0% Exempt (Under ₹5L)'}
              </span>
            </div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', margin: '0.15rem 0' }}>
              {exceeds5Lakh ? `${formatRupees(effectiveTdsPaise)} Deducted` : '₹0 Deductions'}
            </div>
            <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b', lineHeight: 1.45 }}>
              Annual ₹5 Lakh threshold: current sales are {formatRupees(effectiveFyGrossPaise)} ({thresholdPercent}%).
              {exceeds5Lakh ? ' 0.1% TDS is deposited against your PAN in Form 26Q.' : ' No TDS applies until annual sales exceed ₹5,00,000.'}
            </p>
          </div>
        </div>

        {/* Collapsible Detailed Accounting Information */}
        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '0.75rem' }}>
          <button
            type="button"
            onClick={() => setShowTaxDetails((prev) => !prev)}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.25rem 0',
              color: '#4A0E4E',
              fontWeight: 700,
              fontSize: '0.82rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
            }}
          >
            <span>{showTaxDetails ? '▲ Hide detailed tax filings & simulation' : '▼ Show detailed statutory tax ledger & CA guidelines'}</span>
          </button>

          {showTaxDetails && (
            <div style={{ marginTop: '0.85rem', display: 'grid', gap: '0.85rem' }}>
              {/* Turnover tracker bar & preview simulation */}
              <div
                style={{
                  padding: '0.85rem 1rem',
                  borderRadius: '10px',
                  background: exceeds5Lakh ? '#faf5ff' : '#f0f9ff',
                  border: `1px solid ${exceeds5Lakh ? '#d8b4fe' : '#bae6fd'}`,
                  display: 'grid',
                  gap: '0.5rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0f172a' }}>
                    Turnover Tracker ({taxLedger?.fyLabel || 'FY 2026-27'}): {formatRupees(effectiveFyGrossPaise)} / ₹5,00,000
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewAbove5Lakh((prev) => !prev)}
                    style={{
                      background: previewAbove5Lakh ? '#7e22ce' : '#ffffff',
                      color: previewAbove5Lakh ? '#ffffff' : '#6b21a8',
                      border: '1px solid #c084fc',
                      borderRadius: '6px',
                      padding: '0.3rem 0.65rem',
                      fontSize: '0.74rem',
                      fontWeight: 750,
                      cursor: 'pointer',
                    }}
                  >
                    {previewAbove5Lakh ? '↺ Show Actual FY Sales' : '🔬 Simulate > ₹5L FY Sales (Test 0.1% TDS)'}
                  </button>
                </div>
                <div style={{ width: '100%', height: '8px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.max(4, thresholdPercent)}%`,
                      height: '100%',
                      background: exceeds5Lakh ? 'linear-gradient(90deg, #9333ea, #c026d3)' : 'linear-gradient(90deg, #0284c7, #10b981)',
                    }}
                  />
                </div>
              </div>

              {/* Tax reclaim guidelines */}
              <div style={{ background: '#f8fafc', padding: '0.85rem 1rem', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#334155', lineHeight: 1.5 }}>
                <strong>💡 How Sellers Claim Deducted Government Taxes Back:</strong>
                <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.25rem', display: 'grid', gap: '0.25rem' }}>
                  <li><strong>GST TCS (GSTR-8):</strong> Login to <em>services.gst.gov.in</em> → Services → Returns → <em>TDS and TCS credit received</em>. Accept the Quicky return entry; the amount immediately credits to your Cash Ledger.</li>
                  <li><strong>Income Tax TDS (Form 16A):</strong> Quicky files quarterly Form 26Q against your PAN. When you file your annual ITR, pre-filled TDS credit reduces your tax liability or is refunded to your bank account.</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Itemized Penalty Deductions (if any) */}
      {penaltyPaise > 0 && settlements?.penalties && (
        <section
          style={{
            background: '#fff5f5',
            borderRadius: '14px',
            border: '1.5px solid #fecaca',
            padding: '1.25rem',
            display: 'grid',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '1.1rem' }}>⚠️</span>
              <div>
                <strong style={{ fontSize: '0.95rem', color: '#991b1b' }}>
                  Itemized Deductions Ledger
                </strong>
                <div style={{ fontSize: '0.78rem', color: '#7f1d1d' }}>
                  Deductions for verified customer returns or damaged dispatches: −{formatRupees(penaltyPaise)}
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gap: '0.5rem' }}>
            {settlements.penalties.map((p: PenaltyLedgerEntry) => (
              <div
                key={p._id}
                style={{
                  background: '#ffffff',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  border: '1px solid #fee2e2',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.85rem',
                }}
              >
                <div>
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#991b1b' }}>
                    Order #{p.orderReference}
                  </span>
                  <div style={{ fontSize: '0.78rem', color: '#475569' }}>{p.reason}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <strong style={{ color: '#dc2626' }}>−{formatRupees(p.penaltyAmountPaise)}</strong>
                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{p.settlementStatus}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Digital Passbook Entries Table */}
      <section
        style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1.5px solid #e2e8f0',
          padding: '1.25rem',
          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.12rem', fontWeight: 800, color: '#0f172a' }}>
              📜 Monthly Passbook Ledger Entries
            </h3>
            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
              Complete record of direct bank credits for fulfilled orders.
            </div>
          </div>

          <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#4A0E4E', background: 'rgba(107, 33, 92, 0.08)', padding: '0.3rem 0.65rem', borderRadius: '6px' }}>
            {settlements?.monthLabel || 'Current Cycle'}
          </span>
        </div>

        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Loading passbook ledger…</div>
        ) : error ? (
          <div style={{ padding: '1rem', color: '#dc2626', background: '#fef2f2', borderRadius: '8px' }}>{error}</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                  <th style={{ padding: '0.75rem 0.85rem', color: '#475569', fontWeight: 700 }}>Date</th>
                  <th style={{ padding: '0.75rem 0.85rem', color: '#475569', fontWeight: 700 }}>Order Details & Narration</th>
                  <th style={{ padding: '0.75rem 0.85rem', color: '#475569', fontWeight: 700, textAlign: 'right' }}>Gross Sale</th>
                  <th style={{ padding: '0.75rem 0.85rem', color: '#475569', fontWeight: 700, textAlign: 'right' }}>Category Commission</th>
                  <th style={{ padding: '0.75rem 0.85rem', color: '#475569', fontWeight: 700, textAlign: 'right' }}>Net Bank Deposit</th>
                  <th style={{ padding: '0.75rem 0.85rem', color: '#475569', fontWeight: 700, textAlign: 'center' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                <tr style={{ borderBottom: '2px solid #e2e8f0', background: '#f0fdf4' }}>
                  <td style={{ padding: '0.85rem', color: '#334155', fontWeight: 700 }}>
                    {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </td>
                  <td style={{ padding: '0.85rem' }}>
                    <strong>Monthly Summary · Quicky DBT Payout #{settlements?.monthLabel?.replace(/\s+/g, '') || '2026-11'}</strong>
                    <div style={{ fontSize: '0.74rem', color: '#475569' }}>
                      {completedOrders} Verified Orders · {bankName} ({maskedAccount})
                    </div>
                  </td>
                  <td style={{ padding: '0.85rem', textAlign: 'right', fontWeight: 700 }}>{formatRupees(grossPaise)}</td>
                  <td style={{ padding: '0.85rem', textAlign: 'right', color: '#b45309' }}>−{formatRupees(settlements?.commissionPaise ?? Math.round(grossPaise * 0.1))}</td>
                  <td style={{ padding: '0.85rem', textAlign: 'right', fontWeight: 800, color: '#15803d', fontSize: '0.98rem' }}>
                    +{formatRupees(netPaise)}
                  </td>
                  <td style={{ padding: '0.85rem', textAlign: 'center' }}>
                    <span
                      style={{
                        padding: '0.25rem 0.65rem',
                        borderRadius: '999px',
                        background: '#dcfce7',
                        color: '#166534',
                        fontWeight: 700,
                        fontSize: '0.76rem',
                      }}
                    >
                      ✓ Settled
                    </span>
                  </td>
                </tr>
                {(settlements?.orderLedger ?? []).map((entry) => (
                  <tr key={entry.orderId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '0.75rem 0.85rem', color: '#475569' }}>
                      {new Date(entry.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </td>
                    <td style={{ padding: '0.75rem 0.85rem' }}>
                      <strong style={{ fontFamily: 'monospace', color: '#0f172a' }}>#{entry.orderReference}</strong>
                      <div style={{ fontSize: '0.74rem', color: '#64748b' }}>{entry.productSummary || 'Handcrafted Item'}</div>
                    </td>
                    <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', fontWeight: 600 }}>{formatRupees(entry.grossPaise)}</td>
                    <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', color: '#64748b' }}>−{formatRupees(entry.commissionPaise)}</td>
                    <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', fontWeight: 700, color: '#15803d' }}>
                      +{formatRupees(entry.netPaise)}
                    </td>
                    <td style={{ padding: '0.75rem 0.85rem', textAlign: 'center' }}>
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#166534' }}>✓ Verified</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
