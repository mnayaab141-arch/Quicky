import React, { useEffect, useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import {
  api,
  type OrderDocumentRecord,
  type OrderDocumentsBundle,
  type OrderDocumentSellerSnapshot,
} from '../api';
import { QuickyLogo } from '../modules/quicky/QuickyLogo';

interface OrderReceiptsModalProps {
  orderId: string;
  scope?: 'customer' | 'city_admin' | 'super_admin';
  onClose: () => void;
}

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function docTabLabel(doc: OrderDocumentRecord): string {
  switch (doc.documentType) {
    case 'ORDER_RECEIPT':
      return 'Quicky Order Receipt';
    case 'PAYMENT_RECEIPT':
      return 'Payment Receipt';
    case 'SELLER_TAX_INVOICE':
      return `Tax Invoice · ${doc.snapshot.seller?.shopName || 'Seller'}`;
    case 'SELLER_BILL_OF_SUPPLY':
      return `Bill of Supply · ${doc.snapshot.seller?.shopName || 'Seller'}`;
    case 'CREDIT_NOTE_REFUND':
      return 'Credit Note / Refund';
    default:
      return doc.documentTitle;
  }
}

export const OrderReceiptsModal: React.FC<OrderReceiptsModalProps> = ({
  orderId,
  scope = 'customer',
  onClose,
}) => {
  const [bundle, setBundle] = useState<OrderDocumentsBundle | null>(null);
  const [selectedDocId, setSelectedDocId] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api
      .orderDocuments(orderId, scope)
      .then((res) => {
        if (!active) return;
        setBundle(res);
        const primary =
          res.documents.find((d) => d.documentType === 'ORDER_RECEIPT') ||
          res.documents[0];
        if (primary) setSelectedDocId(primary._id);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load order receipts.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [orderId, scope]);

  const activeDoc = bundle?.documents.find((d) => d._id === selectedDocId) || bundle?.documents[0] || null;
  const snap = activeDoc?.snapshot;

  const handleDownloadPdf = async () => {
    if (!activeDoc) return;
    setDownloading(true);
    setError('');
    try {
      await api.downloadOrderDocumentPdf(orderId, activeDoc._id, activeDoc.documentNumber, scope, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF download failed.');
    } finally {
      setDownloading(false);
    }
  };

  const renderSellerSection = (seller: OrderDocumentSellerSnapshot, idx: number, mode: 'customer' | 'seller') => {
    const isSellerBill = mode === 'seller';
    return (
      <div
        key={`${seller.sellerId}-${idx}`}
        style={{
          border: '1px solid #e2e8f0',
          borderRadius: 10,
          marginBottom: 14,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            background: '#f8fafc',
            padding: '10px 14px',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div>
            <div style={{ fontWeight: 800, fontSize: 13.5, color: '#0f172a' }}>{seller.shopName}</div>
            <div style={{ fontSize: 11.5, color: '#475569' }}>
              {[seller.address, seller.phone].filter(Boolean).join(' · ') || 'Seller details on file'}
            </div>
          </div>
          <div style={{ textAlign: 'right', fontSize: 11.5 }}>
            <div style={{ fontWeight: 700, color: '#5b3fd9' }}>{seller.taxStatusLabel}</div>
            {seller.documentNumber && (
              <div style={{ fontFamily: 'monospace', color: '#475569' }}>Doc #: {seller.documentNumber}</div>
            )}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: '#0f172a' }}>
            <thead>
              <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                <th style={{ padding: '8px 10px', color: '#334155' }}>Product &amp; Variant</th>
                <th style={{ padding: '8px 8px', textAlign: 'center', color: '#334155' }}>Qty</th>
                <th style={{ padding: '8px 8px', textAlign: 'right', color: '#334155' }}>Before Comm.</th>
                {isSellerBill ? (
                  <>
                    <th style={{ padding: '8px 8px', textAlign: 'right', color: '#334155' }}>Comm. Rate</th>
                    <th style={{ padding: '8px 8px', textAlign: 'right', color: '#334155' }}>Quicky Comm.</th>
                    {seller.hasGst && <th style={{ padding: '8px 8px', textAlign: 'right', color: '#334155' }}>Tax</th>}
                    <th style={{ padding: '8px 10px', textAlign: 'right', color: '#334155' }}>Net to Seller</th>
                  </>
                ) : (
                  <>
                    <th style={{ padding: '8px 8px', textAlign: 'right', color: '#334155' }}>Quicky Comm.</th>
                    {seller.hasGst && <th style={{ padding: '8px 8px', textAlign: 'right', color: '#334155' }}>Tax</th>}
                    <th style={{ padding: '8px 10px', textAlign: 'right', color: '#334155' }}>Final Paid</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {seller.items.map((item, i) => {
                const taxPaise = (item.cgstPaise || 0) + (item.sgstPaise || 0) + (item.igstPaise || 0);
                const commPaise = item.commissionPaise ?? 0;
                const beforeCommPaise =
                  item.amountBeforeCommissionPaise ?? Math.max(0, item.lineTotalPaise - commPaise);
                const sellerNetPaise =
                  item.sellerNetPayablePaise ?? Math.max(0, item.lineTotalPaise - commPaise);
                const physicalStoreRefundPaise =
                  item.physicalStoreReturnRefundPaise ?? beforeCommPaise;
                const commRate = item.commissionRatePercent;
                return (
                  <tr key={i} style={{ borderTop: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '8px 10px' }}>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{item.productName}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        {[item.variantLabel, item.sku ? `SKU: ${item.sku}` : '', item.hsnCode ? `HSN: ${item.hsnCode}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {isSellerBill ? (
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: '#5b3fd9', marginTop: 2 }}>
                          Customer Paid: {fmtInr(item.lineTotalPaise)} · Physical Store Return Refund (After Comm.): {fmtInr(physicalStoreRefundPaise)}
                        </div>
                      ) : (
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: '#92400e', marginTop: 2 }}>
                          Physical Store Return Refund (After Quicky Comm.): {fmtInr(physicalStoreRefundPaise)}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center', fontWeight: 700 }}>{item.quantity}</td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {fmtInr(beforeCommPaise)}
                    </td>
                    {isSellerBill ? (
                      <>
                        <td style={{ padding: '8px 8px', textAlign: 'right', whiteSpace: 'nowrap', color: '#5b3fd9', fontWeight: 700 }}>
                          {commRate != null ? `${commRate}%` : '—'}
                        </td>
                        <td style={{ padding: '8px 8px', textAlign: 'right', whiteSpace: 'nowrap', color: '#b91c1c', fontWeight: 700 }}>
                          {fmtInr(commPaise)}
                        </td>
                        {seller.hasGst && (
                          <td style={{ padding: '8px 8px', textAlign: 'right', fontSize: 11 }}>
                            {item.gstRate > 0 ? `${item.gstRate}% (${fmtInr(taxPaise)})` : '0%'}
                          </td>
                        )}
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#15803d', whiteSpace: 'nowrap' }}>
                          {fmtInr(sellerNetPaise)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td style={{ padding: '8px 8px', textAlign: 'right', whiteSpace: 'nowrap', color: '#5b3fd9', fontWeight: 600 }}>
                          {fmtInr(commPaise)}
                          {commRate != null ? (
                            <span style={{ fontSize: 10.5, color: '#64748b', marginLeft: 3 }}>({commRate}%)</span>
                          ) : null}
                        </td>
                        {seller.hasGst && (
                          <td style={{ padding: '8px 8px', textAlign: 'right', fontSize: 11 }}>
                            {item.gstRate > 0 ? `${item.gstRate}% (${fmtInr(taxPaise)})` : '0%'}
                          </td>
                        )}
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap' }}>
                          {fmtInr(item.lineTotalPaise)}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1300,
        background: 'rgba(15, 10, 26, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        overflowY: 'auto',
        padding: '18px 12px 32px',
      }}
    >
      {/* Top Toolbar */}
      <div
        className="q-receipt-toolbar"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 820,
          background: '#171027',
          color: '#ffffff',
          padding: '12px 16px',
          borderRadius: '14px 14px 0 0',
          border: '1px solid rgba(167, 146, 232, 0.25)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FileText size={18} color="#a78bfa" />
          <div>
            <div style={{ fontWeight: 800, fontSize: 14 }}>Quicky Order Receipts &amp; Tax Documents</div>
            <div style={{ fontSize: 11.5, color: '#cbd5e1' }}>
              {bundle?.orderReference ? `Parent Order: ${bundle.orderReference}` : 'Loading immutable snapshot…'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!activeDoc || downloading}
            onClick={() => void handleDownloadPdf()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 14px',
              borderRadius: 9,
              border: 'none',
              background: 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)',
              color: '#0f172a',
              fontWeight: 800,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <Download size={14} />
            <span>{downloading ? 'Preparing PDF…' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            disabled={!activeDoc}
            onClick={() => window.print()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 9,
              border: '1px solid rgba(167,146,232,0.35)',
              background: '#24183a',
              color: '#fff',
              fontWeight: 700,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <Printer size={14} />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: 7,
              borderRadius: 9,
              border: '1px solid rgba(167,146,232,0.3)',
              background: 'transparent',
              color: '#e2e8f0',
              cursor: 'pointer',
            }}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Document Switcher Tabs */}
      {bundle && bundle.documents.length > 0 && (
        <div
          className="q-receipt-toolbar"
          onClick={(e) => e.stopPropagation()}
          style={{
            width: '100%',
            maxWidth: 820,
            background: '#24183a',
            padding: '10px 16px',
            borderLeft: '1px solid rgba(167, 146, 232, 0.25)',
            borderRight: '1px solid rgba(167, 146, 232, 0.25)',
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          {bundle.documents.map((doc) => {
            const active = doc._id === activeDoc?._id;
            return (
              <button
                key={doc._id}
                type="button"
                onClick={() => setSelectedDocId(doc._id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: active ? '1px solid #8b6ff0' : '1px solid rgba(167,146,232,0.28)',
                  background: active ? '#5b3fd9' : 'rgba(255,255,255,0.06)',
                  color: '#ffffff',
                }}
              >
                {docTabLabel(doc)}
              </button>
            );
          })}
          {!bundle.paymentReceiptEligible && (
            <span
              style={{
                fontSize: 11.5,
                color: '#fcd34d',
                background: 'rgba(245,158,11,0.16)',
                border: '1px solid rgba(251,191,36,0.35)',
                padding: '4px 10px',
                borderRadius: 999,
              }}
            >
              Payment Receipt pending confirmation
            </span>
          )}
        </div>
      )}

      {/* Printable A4 White Sheet */}
      <div
        id="quicky-printable-receipt"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 820,
          background: '#ffffff',
          color: '#0f172a',
          padding: '26px 28px',
          borderRadius: '0 0 14px 14px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.45)',
          boxSizing: 'border-box',
        }}
      >
        {loading && <div style={{ padding: 36, textAlign: 'center', color: '#475569' }}>Generating &amp; loading receipt documents…</div>}
        {error && (
          <div style={{ padding: 14, borderRadius: 10, background: '#fee2e2', color: '#991b1b', fontWeight: 600, fontSize: 13 }}>
            {error}
          </div>
        )}

        {!loading && snap && (
          <>
            {/* Brand Header */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: 14,
                paddingBottom: 16,
                borderBottom: '2px solid #5b3fd9',
                marginBottom: 16,
              }}
            >
              <div>
                <QuickyLogo height={32} />
                <div style={{ fontSize: 11.5, color: '#475569', marginTop: 6 }}>
                  {[snap.brand.supportPhone ? `Support: ${snap.brand.supportPhone}` : '', snap.brand.supportEmail || '']
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 19, fontWeight: 900, color: '#5b3fd9', letterSpacing: '0.02em' }}>
                  {snap.documentTitle}
                </div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>{snap.documentSubtitle}</div>
                <div style={{ fontSize: 12, fontWeight: 700, fontFamily: 'monospace', marginTop: 4, color: '#0f172a' }}>
                  Document #: {snap.documentNumber}
                </div>
              </div>
            </div>

            {/* Prominent Order Info Grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 12,
                padding: 14,
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                marginBottom: 16,
                fontSize: 12.5,
              }}
            >
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>Parent Order ID</div>
                <div style={{ fontWeight: 900, fontSize: 14, fontFamily: 'monospace', color: '#0f172a' }}>{snap.order.orderReference}</div>
                <div style={{ color: '#475569', marginTop: 4 }}>Placed: {fmtDate(snap.order.placedAt)}</div>
                <div style={{ color: '#475569' }}>Issued: {fmtDate(snap.issuedAt)}</div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>Customer &amp; Delivery</div>
                <div style={{ fontWeight: 800, color: '#0f172a' }}>{snap.order.customerName}</div>
                <div style={{ color: '#475569' }}>{snap.order.customerPhone}</div>
                <div style={{ color: '#334155', marginTop: 2 }}>{snap.order.deliveryAddress}</div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>Payment &amp; Order Status</div>
                <div style={{ fontWeight: 800, color: snap.payment.isConfirmed ? '#15803d' : '#b45309' }}>
                  {snap.payment.statusLabel}
                </div>
                <div style={{ color: '#475569' }}>Method: {snap.payment.methodLabel}</div>
                <div style={{ color: '#475569' }}>Order Status: {snap.order.orderStatus.replaceAll('_', ' ')}</div>
              </div>
            </div>

            {/* Seller-wise sections */}
            {snap.seller && renderSellerSection(snap.seller, 0, 'seller')}
            {snap.sellers && snap.sellers.map((s, idx) => renderSellerSection(s, idx, 'customer'))}

            {/* Refund / Credit Note section */}
            {snap.refund && (
              <div
                style={{
                  border: '1px solid #fecaca',
                  background: '#fef2f2',
                  borderRadius: 10,
                  padding: 14,
                  marginBottom: 16,
                  fontSize: 12.5,
                }}
              >
                <div style={{ fontWeight: 800, color: '#991b1b', marginBottom: 6 }}>
                  {snap.refund.type} · {snap.refund.status}
                </div>
                <div style={{ color: '#7f1d1d' }}>Reason: {snap.refund.reason}</div>
                <div style={{ marginTop: 6, display: 'flex', gap: 18, flexWrap: 'wrap', fontWeight: 700 }}>
                  <span>Refund Amount: {fmtInr(snap.refund.refundAmountPaise)}</span>
                  {snap.refund.deductionAmountPaise > 0 && <span>Deductions: {fmtInr(snap.refund.deductionAmountPaise)}</span>}
                  {snap.refund.transactionReference && <span>Ref: {snap.refund.transactionReference}</span>}
                </div>
              </div>
            )}

            {/* Payment & Summary Footer Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 16, marginTop: 12 }}>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 14, fontSize: 12.5 }}>
                <div style={{ fontWeight: 800, marginBottom: 6, color: '#0f172a' }}>Payment Verification</div>
                <div style={{ color: '#334155' }}>{snap.payment.note}</div>
                {snap.payment.transactionReference && (
                  <div style={{ marginTop: 6, fontFamily: 'monospace', fontSize: 12, color: '#0f172a' }}>
                    Txn / UTR Ref: <strong>{snap.payment.transactionReference}</strong>
                  </div>
                )}
                {snap.payment.paidAt && (
                  <div style={{ marginTop: 3, fontSize: 11.5, color: '#64748b' }}>Confirmed At: {fmtDate(snap.payment.paidAt)}</div>
                )}
              </div>

              <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 14, fontSize: 12.5 }}>
                {snap.summary.totalBeforeCommissionPaise != null && snap.summary.totalCommissionPaise != null && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                      <span style={{ color: '#475569' }}>Product Amount Before Commission</span>
                      <span>{fmtInr(snap.summary.totalBeforeCommissionPaise)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: snap.seller ? '#b91c1c' : '#5b3fd9' }}>
                      <span>
                        {snap.seller ? 'Quicky Commission Charged' : 'Quicky Commission (Included)'}
                      </span>
                      <strong>{fmtInr(snap.summary.totalCommissionPaise)}</strong>
                    </div>
                  </>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                  <span style={{ color: '#475569' }}>
                    {snap.seller ? 'Total Paid by Customer (Goods)' : 'Total Product Value (Final Paid)'}
                  </span>
                  <strong>{fmtInr(snap.summary.subtotalPaise)}</strong>
                </div>
                {snap.summary.totalDiscountPaise > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: '#15803d' }}>
                    <span>Discounts</span>
                    <span>-{fmtInr(snap.summary.totalDiscountPaise)}</span>
                  </div>
                )}
                {snap.summary.totalTaxPaise > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                    <span style={{ color: '#475569' }}>Applicable Taxes</span>
                    <span>{fmtInr(snap.summary.totalTaxPaise)}</span>
                  </div>
                )}
                {!snap.seller && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                    <span style={{ color: '#475569' }}>
                      Delivery Charge {snap.summary.deliverySlabLabel ? `(${snap.summary.deliverySlabLabel})` : ''}
                    </span>
                    <span>{fmtInr(snap.summary.deliveryFeePaise)}</span>
                  </div>
                )}
                <div style={{ borderTop: '1px dashed #cbd5e1', margin: '8px 0' }} />
                {snap.seller && snap.summary.totalSellerNetPayablePaise != null ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 900, color: '#15803d' }}>
                      <span>Net Payable to Seller (Store Return Refund)</span>
                      <span>{fmtInr(snap.summary.totalSellerNetPayablePaise)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0 0', fontSize: 12 }}>
                      <span style={{ color: '#475569' }}>Total Paid by Customer (incl. Quicky Commission)</span>
                      <strong style={{ color: '#5b3fd9' }}>{fmtInr(snap.summary.subtotalPaise)}</strong>
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 900, color: '#5b3fd9' }}>
                      <span>Final Amount Payable</span>
                      <span>{fmtInr(snap.summary.totalPayablePaise)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0 0', fontSize: 12 }}>
                      <span style={{ color: '#475569' }}>Amount Paid</span>
                      <strong style={{ color: snap.payment.isConfirmed ? '#15803d' : '#64748b' }}>
                        {fmtInr(snap.summary.amountPaidPaise)}
                      </strong>
                    </div>
                    {snap.summary.totalBeforeCommissionPaise != null && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0 0', fontSize: 12, color: '#92400e', fontWeight: 700 }}>
                        <span>Physical Store Return Refund (After Quicky Comm.)</span>
                        <span>
                          {fmtInr(
                            snap.summary.totalPhysicalStoreReturnRefundPaise ??
                              snap.summary.totalBeforeCommissionPaise,
                          )}
                        </span>
                      </div>
                    )}
                    {snap.summary.outstandingPaise > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0 0', fontSize: 12, color: '#b45309', fontWeight: 700 }}>
                        <span>Outstanding Balance</span>
                        <span>{fmtInr(snap.summary.outstandingPaise)}</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Commission Transparency & Direct Physical Shop Return Policy Notice */}
            {snap.summary.totalCommissionPaise != null && (
              <div
                style={{
                  marginTop: 14,
                  padding: '11px 14px',
                  borderRadius: 10,
                  background: '#fffbeb',
                  border: '1px solid #fde68a',
                  fontSize: 11.5,
                  color: '#334155',
                  lineHeight: 1.55,
                }}
              >
                <div style={{ fontWeight: 800, color: '#92400e', marginBottom: 4 }}>
                  {snap.seller
                    ? 'Seller Commission Disclosure & Direct Physical Store Return Rule'
                    : 'Commission Transparency & Direct Physical Store Return Notice'}
                </div>
                {snap.seller ? (
                  <>
                    <div>
                      • Quicky commission is calculated product-wise on the discounted selling price using the applicable category rate and deducted from Seller settlement.
                    </div>
                    <div>
                      • <strong>Direct Physical Store Return:</strong> If the Customer physically visits your store to return a product and you accept it, refund <strong>only the amount after deducting Quicky commission</strong> (Net Payable to Seller:{' '}
                      <strong>
                        {fmtInr(
                          snap.summary.totalPhysicalStoreReturnRefundPaise ??
                            snap.summary.totalSellerNetPayablePaise ??
                            snap.summary.totalBeforeCommissionPaise ??
                            0,
                        )}
                      </strong>
                      ). <strong>Quicky commission is reversed ONLY when the product is returned via the Quicky app</strong> — never for physical/offline store returns.
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      • <strong>Commission Disclosure:</strong> Quicky commission is shown separately per product for transparency. It is <strong>already included</strong> in the Final Amount Paid by you and is <strong>not charged a second time</strong>.
                    </div>
                    <div>
                      • <strong>Direct Physical Store Return:</strong> If you physically visit the Seller&apos;s store to return a product and the Seller accepts it, you will <strong>only receive the amount after deducting Quicky commission</strong> (
                      <strong>
                        {fmtInr(
                          snap.summary.totalPhysicalStoreReturnRefundPaise ??
                            snap.summary.totalBeforeCommissionPaise ??
                            0,
                        )}
                      </strong>
                      ). <strong>Quicky commission is reversed ONLY when you return the product via the Quicky app.</strong>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Legal Disclaimer & Tax Compliance Notes */}
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid #e2e8f0', fontSize: 11.5, color: '#64748b', lineHeight: 1.5 }}>
              <div>{snap.disclaimer}</div>
              {(snap.taxComplianceNotes || []).map((n, idx) => (
                <div key={idx} style={{ marginTop: 4, color: '#475569' }}>
                  • {n}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <style>{`
        #quicky-printable-receipt th,
        #quicky-printable-receipt td {
          color: #0f172a !important;
        }
        @media print {
          body * {
            visibility: hidden !important;
          }
          #quicky-printable-receipt,
          #quicky-printable-receipt * {
            visibility: visible !important;
          }
          #quicky-printable-receipt {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            box-shadow: none !important;
            padding: 10mm !important;
          }
          .q-receipt-toolbar {
            display: none !important;
          }
          @page {
            size: A4 portrait;
            margin: 10mm;
          }
        }
      `}</style>
    </div>
  );
};
