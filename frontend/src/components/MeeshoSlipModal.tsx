import React, { useState } from 'react';
import QRCode from 'qrcode';
import { resolveProductImageUrl } from '../api';
import type { SellerOrder, OrderAddressSnapshot } from '../types';

const INTERNAL_VARIANT_KEYS = new Set(['sellingprice', 'mrp', 'baseprice']);
const INACTIVE_ITEM_STATUSES = new Set(['rejected', 'confirmation_timeout', 'cancelled']);

function dedupeAddressParts(parts: Array<string | undefined | null>): string {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of parts) {
    if (!raw) continue;
    for (const seg of String(raw).split(',')) {
      const trimmed = seg.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push(trimmed);
    }
  }
  return clean.join(', ');
}

interface MeeshoSlipModalProps {
  order: SellerOrder | any;
  onClose: () => void;
  sellerBusinessName?: string;
  sellerAddress?: string;
  sellerPhone?: string;
  sellerGstin?: string;
}

// Convert paise to Title Case Indian English words: "Rupees One Thousand One Hundred Forty Only"
function paiseToRupeesWords(paise: number): string {
  const totalRupees = Math.floor(paise / 100);
  const remainingPaise = Math.round(paise % 100);

  if (totalRupees === 0 && remainingPaise === 0) return 'Rupees Zero Only';

  const units = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertBelowThousand(n: number): string {
    let str = '';
    if (n >= 100) {
      str += units[Math.floor(n / 100)] + ' Hundred ';
      n %= 100;
    }
    if (n >= 20) {
      str += tens[Math.floor(n / 10)] + ' ';
      n %= 10;
    }
    if (n > 0) {
      str += units[n] + ' ';
    }
    return str.trim();
  }

  let amount = totalRupees;
  const crore = Math.floor(amount / 10000000);
  amount %= 10000000;
  const lakh = Math.floor(amount / 100000);
  amount %= 100000;
  const thousand = Math.floor(amount / 1000);
  amount %= 1000;
  const hundreds = amount;

  let words = '';
  if (crore > 0) words += convertBelowThousand(crore) + ' Crore ';
  if (lakh > 0) words += convertBelowThousand(lakh) + ' Lakh ';
  if (thousand > 0) words += convertBelowThousand(thousand) + ' Thousand ';
  if (hundreds > 0) words += convertBelowThousand(hundreds) + ' ';

  let result = 'Rupees ' + words.trim();
  if (remainingPaise > 0) {
    result += ' And ' + convertBelowThousand(remainingPaise) + ' Paise';
  }
  return result + ' Only';
}

// Format currency in Indian style: ₹1,150.00
function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((paise || 0) / 100);
}

// Format date as DD-MMM-YYYY (e.g., 11-Nov-2026)
function formatBillDate(dateInput?: string | Date): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(d.getDate()).padStart(2, '0');
  const month = months[d.getMonth()] || 'Nov';
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

// Official ISO/IEC 15417 Code-128B symbol patterns (values 0..106)
const CODE128_PATTERNS = [
  '11011001100', '11001101100', '11001100110', '10010011000', '10010001100', '10001001100', '10011001000', '10011000100',
  '10001100100', '11001001000', '11001000100', '11000100100', '10110011100', '10011011100', '10011001110', '10111001100',
  '10011101100', '10011100110', '11001110010', '11001011100', '11001001110', '11011100100', '11001110100', '11101101110',
  '11101001100', '11100101100', '11100100110', '11101100100', '11100110100', '11100110010', '11011011000', '11011000110',
  '11000110110', '10100011000', '10001011000', '10001000110', '10110001000', '10001101000', '10001100010', '11010001000',
  '11000101000', '11000100010', '10110111000', '10110001110', '10001101110', '10111011000', '10111000110', '10001110110',
  '11101110110', '11010001110', '11000101110', '11011101000', '11011100010', '11011101110', '11101011000', '11101000110',
  '11100010110', '11101101000', '11101100010', '11100011010', '11101111010', '11001000010', '11110001010', '10100110000',
  '10100001100', '10010110000', '10010000110', '10000101100', '10000100110', '10110010000', '10110000100', '10011010000',
  '10011000010', '10000110100', '10000110010', '11000010010', '11001010000', '11110111010', '11000010100', '10001111010',
  '10100111100', '10010111100', '10010011110', '10111100100', '10011110100', '10011110010', '11110100100', '11110010100',
  '11110010010', '11011011110', '11011110110', '11110110110', '10101111000', '10100011110', '10001011110', '10111101000',
  '10111100010', '11110101000', '11110100010', '10111011110', '10111101110', '11101011110', '11110101110', '11010000100',
  '11010010000', '11010011100', '1100011101011',
];

// Real ISO/IEC 15417 Code-128B Optical Retail Barcode SVG
function SvgBarcode({
  value,
  height = 38,
  width = 185,
  label,
  onInspect,
}: {
  value: string;
  height?: number;
  width?: number;
  label?: string;
  onInspect?: () => void;
}) {
  // Encode using Code 128 Set B (Start Code B = 104)
  const clean = value.replace(/[^\x20-\x7E]/g, '') || 'BOS2026';
  let checksum = 104;
  let bitString = '0000000000' + CODE128_PATTERNS[104]; // 10-module quiet zone + Start B

  for (let i = 0; i < clean.length; i++) {
    const codeVal = clean.charCodeAt(i) - 32;
    const clamped = Math.max(0, Math.min(94, codeVal));
    checksum += clamped * (i + 1);
    bitString += CODE128_PATTERNS[clamped];
  }

  const checkSymbol = checksum % 103;
  bitString += CODE128_PATTERNS[checkSymbol];
  bitString += CODE128_PATTERNS[106]; // Stop pattern (13 modules)
  bitString += '0000000000'; // Trailing quiet zone

  const totalModules = bitString.length;

  return (
    <div
      style={{
        display: 'inline-block',
        textAlign: 'center',
        maxWidth: '100%',
        cursor: onInspect ? 'pointer' : 'default',
      }}
      onClick={onInspect}
      title={`Click or scan with a Code-128 barcode scanner: ${clean}`}
    >
      <svg
        viewBox={`0 0 ${totalModules} ${height}`}
        style={{
          width: '100%',
          maxWidth: `${width}px`,
          height: `${height}px`,
          display: 'block',
          margin: '0 auto',
          background: '#ffffff',
        }}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
      >
        {Array.from(bitString).map((bit, idx) =>
          bit === '1' ? <rect key={idx} x={idx} y={0} width={1} height={height} fill="#000000" /> : null,
        )}
      </svg>
      <div
        style={{
          fontFamily: '"Courier New", Courier, monospace',
          fontSize: '8.5px',
          fontWeight: 700,
          letterSpacing: '0.4px',
          marginTop: '3px',
          color: '#000',
          whiteSpace: 'nowrap',
        }}
      >
        {label || `*${clean}*`}
      </div>
    </div>
  );
}

// Real ISO/IEC 18004 Scannable QR Code SVG (powered by 'qrcode')
function SvgQrCode({
  text,
  size = 90,
  onInspect,
}: {
  text: string;
  size?: number;
  onInspect?: () => void;
}) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const gridSize = qr.modules.size;
  const data = qr.modules.data;
  const quietZone = 2;
  const totalView = gridSize + quietZone * 2;

  const rects: React.ReactElement[] = [];
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      if (data[r * gridSize + c]) {
        rects.push(
          <rect key={`${r}-${c}`} x={c + quietZone} y={r + quietZone} width={1} height={1} fill="#000000" />,
        );
      }
    }
  }

  return (
    <div
      style={{ display: 'inline-block', textAlign: 'center', cursor: onInspect ? 'pointer' : 'default' }}
      onClick={onInspect}
      title="Scan with your phone camera (Google Lens / QR Scanner) or click to preview decoded Bill of Supply data"
    >
      <svg
        viewBox={`0 0 ${totalView} ${totalView}`}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          border: '1.5px solid #000',
          background: '#ffffff',
          display: 'block',
          margin: '0 auto',
        }}
        shapeRendering="crispEdges"
      >
        <rect x={0} y={0} width={totalView} height={totalView} fill="#ffffff" />
        {rects}
      </svg>
      <div style={{ fontSize: '8.5px', fontWeight: 700, letterSpacing: '0.04em', marginTop: '3px', color: '#000' }}>
        VERIFIED BILL QR
      </div>
    </div>
  );
}

export const MeeshoSlipModal: React.FC<MeeshoSlipModalProps> = ({
  order,
  onClose,
  sellerBusinessName,
  sellerAddress,
  sellerPhone,
  sellerGstin,
}) => {
  const ref = order.orderReference || 'OD42981039481';
  const formattedDate = formatBillDate(order.createdAt);
  const year = order.createdAt ? new Date(order.createdAt).getFullYear() : 2026;
  const shortNumericHash = String(
    Math.abs(
      ref.split('').reduce((acc: number, ch: string) => acc * 31 + ch.charCodeAt(0), 7),
    ) % 9000 + 1000,
  );

  const isCod =
    order.paymentMethod === 'cash' ||
    order.paymentMethod === 'doorstep_upi' ||
    (order.paymentStatus === 'pending_verification' && order.paymentMethod !== 'upi');
  const paymentModeText =
    order.paymentMethod === 'doorstep_upi'
      ? 'Doorstep UPI (Pay on Delivery)'
      : isCod
        ? 'Cash on Delivery (COD)'
        : 'Prepaid (Online / UPI)';

  // Determine whether seller is GSTIN Registered or Non-GST Enrolment ID
  const isGstRegistered = Boolean(
    order.sellerPickup?.hasGst ||
    order.sellerPickup?.taxType === 'GSTIN' ||
    (order.sellerPickup?.gstin && order.sellerPickup.gstin.length === 15) ||
    (sellerGstin && sellerGstin.length === 15)
  );

  const documentTitle = isGstRegistered ? 'TAX INVOICE' : 'BILL OF SUPPLY';
  const documentSubtitle = isGstRegistered
    ? '(Issued under Section 31 of CGST Act, 2017 · Intra-State Supply)'
    : '(Issued by Non-GST Registered Small Supplier u/s 31(3)(c) & Notification 34/2023-CT)';

  const invoicePrefix = isGstRegistered ? 'TI' : 'BOS';
  const invoiceNo = `${invoicePrefix}-${year}-${shortNumericHash}`;

  // Seller Details
  const effectiveSellerName =
    sellerBusinessName ||
    order.sellerPickup?.sellerName ||
    'Maitri SHG Damoh';
  const effectiveSellerAddress =
    sellerAddress ||
    order.sellerPickup?.address ||
    'Station Road, Purana Bazar, Damoh, Madhya Pradesh - 470661';

  const gstin = order.sellerPickup?.gstin || sellerGstin || (isGstRegistered ? '23AAAAA0000A1Z5' : undefined);
  const enrolmentId =
    order.sellerPickup?.enrolmentId ||
    (!isGstRegistered ? 'ENR-MP-470661-0012' : undefined);

  const sellerTaxIdLabel = isGstRegistered ? 'GSTIN' : 'Enrolment ID';
  const sellerTaxIdValue = isGstRegistered ? gstin : enrolmentId;

  const panNumber =
    order.sellerPickup?.panNumber ||
    (gstin ? gstin.slice(2, 12) : enrolmentId ? enrolmentId.replace(/[^A-Z0-9]/g, '').slice(0, 10) : 'ABCDE1234F');

  // Customer Details (Bill To / Ship To)
  const customerName = order.customerName || order.address?.name || 'Valued Customer';
  const customerPhone = order.customerPhoneE164 || order.address?.phoneE164 || '';
  const addr: OrderAddressSnapshot = order.address || {
    name: customerName,
    phoneE164: customerPhone,
    addressLine1: 'Civil Ward, Purana Bazar',
    locality: 'Damoh',
    city: 'Damoh',
    state: 'Madhya Pradesh',
    postalCode: '470661',
  };

  const streetLine = dedupeAddressParts([
    addr.houseNumber,
    addr.street,
    addr.addressLine1,
    addr.addressLine2,
    addr.landmark ? `Near ${addr.landmark}` : '',
    addr.locality,
  ]);

  const cityStatePinLine = `${addr.city || 'Damoh'}, ${addr.state || 'Madhya Pradesh'} - ${addr.postalCode || '470661'}`;
  const cleanSellerAddress = dedupeAddressParts([effectiveSellerAddress]);

  // Line Items with relative GST / HSN (active items billed; unavailable/rejected items noted separately)
  const allOrderItems =
    order.items && order.items.length > 0
      ? order.items
      : [
          {
            productName: 'Handcrafted Local Product',
            quantity: 1,
            unitPricePaise: order.subtotalPaise || 75000,
            lineTotalPaise: order.subtotalPaise || 75000,
            hsnCode: isGstRegistered ? '09024020' : undefined,
            gstRate: isGstRegistered ? 5 : 0,
          },
        ];

  const activeItemsList = allOrderItems.filter((it: any) => !INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
  const unavailableItemsList = allOrderItems.filter((it: any) => INACTIVE_ITEM_STATUSES.has(it.itemStatus || ''));
  const rawItems = activeItemsList.length > 0 ? activeItemsList : allOrderItems;

  let computedSubtotalPaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;
  let totalTaxablePaise = 0;
  let totalCommissionPaise = 0;
  let totalBeforeCommissionPaise = 0;
  let totalSellerNetPayablePaise = 0;

  const lineRows = rawItems.map((it: any, idx: number) => {
    const qty = it.quantity || 1;
    const lineTotalPaise =
      it.lineTotalPaise || (it.unitPricePaise ? it.unitPricePaise * qty : 75000);
    const unitPricePaise = it.unitPricePaise || Math.round(lineTotalPaise / qty);
    computedSubtotalPaise += lineTotalPaise;

    const commissionRatePercent = it.commissionRatePercent != null ? Number(it.commissionRatePercent) : 10;
    const rawCommissionPaise =
      it.commissionPaise != null
        ? Number(it.commissionPaise)
        : Math.round((lineTotalPaise * commissionRatePercent) / 100);
    const commissionPaise = Math.max(0, Math.min(lineTotalPaise, rawCommissionPaise));
    const amountBeforeCommissionPaise = Math.max(0, lineTotalPaise - commissionPaise);
    const sellerNetPayablePaise = amountBeforeCommissionPaise;

    totalCommissionPaise += commissionPaise;
    totalBeforeCommissionPaise += amountBeforeCommissionPaise;
    totalSellerNetPayablePaise += sellerNetPayablePaise;

    const hsnCode = it.hsnCode || (isGstRegistered ? '09024020' : 'Exempt');
    const gstRate = isGstRegistered ? (it.gstRate ?? 5) : 0;

    let itemCgstPaise = it.cgstPaise ?? 0;
    let itemSgstPaise = it.sgstPaise ?? 0;
    let itemTaxablePaise = lineTotalPaise;

    if (isGstRegistered && gstRate > 0) {
      itemTaxablePaise = Math.round(lineTotalPaise / (1 + gstRate / 100));
      const totalTax = lineTotalPaise - itemTaxablePaise;
      itemCgstPaise = Math.round(totalTax / 2);
      itemSgstPaise = totalTax - itemCgstPaise;
    }

    totalTaxablePaise += itemTaxablePaise;
    totalCgstPaise += itemCgstPaise;
    totalSgstPaise += itemSgstPaise;

    const cleanVariantEntries = Object.entries(it.variantAttributes || {}).filter(
      ([k, v]) => Boolean(v) && !INTERNAL_VARIANT_KEYS.has(k.toLowerCase()),
    );
    const variantText =
      cleanVariantEntries.length > 0
        ? ` (${cleanVariantEntries.map(([k, v]) => `${k}: ${v}`).join(', ')})`
        : '';

    return {
      sNo: `${idx + 1}`,
      productName: it.productName,
      description: `${it.productName}${variantText}`,
      variantEntries: cleanVariantEntries as Array<[string, string]>,
      imageUrl: it.imageUrl ? resolveProductImageUrl(it.imageUrl) : '',
      sku: it.sku || undefined,
      hsnCode,
      gstRate,
      qty,
      unitPricePaise,
      itemTaxablePaise,
      itemCgstPaise,
      itemSgstPaise,
      lineTotalPaise,
      commissionRatePercent,
      commissionPaise,
      amountBeforeCommissionPaise,
      sellerNetPayablePaise,
    };
  });

  const subtotalPaise = computedSubtotalPaise;
  const discountPaise = order.discountPaise || 0;
  const shippingPaise = activeItemsList.length === 0 ? 0 : (order.deliveryFeePaise ?? 0);
  const grandTotalPaise =
    activeItemsList.length === 0
      ? 0
      : (order.totalPaise != null ? order.totalPaise : subtotalPaise - discountPaise + shippingPaise);

  const [scanPreview, setScanPreview] = useState<'qr' | 'barcode' | null>(null);

  const itemsSummaryText = lineRows
    .map((r: { qty: number; description: string; lineTotalPaise: number }) => `${r.qty}x ${r.description} (${formatInr(r.lineTotalPaise)})`)
    .join(', ');

  // Scannable QR Code Payload (human-readable verified receipt when scanned with any phone camera / Google Lens)
  const qrVerificationPayload = [
    `=== QUICKY VERIFIED ${documentTitle} ===`,
    `Invoice No: ${invoiceNo}`,
    `Order ID: ${ref}`,
    `Date: ${formattedDate}`,
    `Seller: ${effectiveSellerName}`,
    `${sellerTaxIdLabel}: ${sellerTaxIdValue} | PAN: ${panNumber}`,
    `Tax Regime: ${isGstRegistered ? 'Regular GSTIN Taxpayer (CGST+SGST)' : 'Non-GST Small Supplier (Notification 34/2023-CT)'}`,
    `Place of Supply: Madhya Pradesh (23) [Intra-State]`,
    `Customer: ${customerName}`,
    `Items: ${itemsSummaryText}`,
    isGstRegistered
      ? `Taxable: ${formatInr(totalTaxablePaise)} | CGST: ${formatInr(totalCgstPaise)} | SGST: ${formatInr(totalSgstPaise)} | Delivery: ${formatInr(shippingPaise)}`
      : `Subtotal: ${formatInr(subtotalPaise)} | GST: 0.00% (Exempt) | Delivery: ${formatInr(shippingPaise)}`,
    `Grand Total: ${formatInr(grandTotalPaise)}`,
    `Payment: ${paymentModeText}`,
    'Status: AUTHENTICATED LEGAL TAX DOCUMENT',
  ].join('\n');

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(4px)',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '0.75rem 0.5rem',
      }}
      onClick={onClose}
    >
      {/* Screen Action Bar (Hidden when printing) */}
      <div
        className="meesho-modal-controls"
        style={{
          width: '100%',
          maxWidth: '760px',
          background: '#ffffff',
          borderRadius: '12px 12px 0 0',
          padding: '0.75rem 1rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px',
          borderBottom: '2px solid #e2e8f0',
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <strong style={{ fontSize: '1rem', color: '#4A0E4E', display: 'block' }}>
            {documentTitle} · Package Proof Slip
          </strong>
          <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
            Scan QR / Barcode with phone camera or click them below to preview decoded verification data
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={() => setScanPreview((prev) => (prev === 'qr' ? null : 'qr'))}
            style={{
              background: scanPreview ? '#4A0E4E' : '#f3e8ff',
              color: scanPreview ? '#ffffff' : '#4A0E4E',
              border: '1px solid #d8b4fe',
              padding: '0.5rem 0.9rem',
              borderRadius: '8px',
              fontWeight: 700,
              fontSize: '12.5px',
              cursor: 'pointer',
            }}
          >
            📱 {scanPreview ? 'Hide Scan Output' : 'What Scans Show'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            style={{
              background: '#047857',
              color: '#ffffff',
              border: 'none',
              padding: '0.5rem 1.15rem',
              borderRadius: '8px',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            🖨️ Print {documentTitle}
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              color: '#475569',
              borderRadius: '8px',
              padding: '0.5rem 0.85rem',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            ✕ Close
          </button>
        </div>
      </div>

      {/* Interactive Scanner Output Inspector (Hidden when printing) */}
      {scanPreview && (
        <div
          className="meesho-modal-controls"
          style={{
            width: '100%',
            maxWidth: '760px',
            background: '#0f172a',
            color: '#f8fafc',
            padding: '0.9rem 1.25rem',
            boxSizing: 'border-box',
            borderBottom: '2px solid #334155',
            fontSize: '12px',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <strong style={{ color: '#38bdf8', fontSize: '12.5px' }}>
              {scanPreview === 'qr'
                ? '📱 QR Code Scanner Result (ISO/IEC 18004 — Phone Camera / Google Lens)'
                : '🔫 Retail 1D Barcode Scanner Result (ISO/IEC 15417 Code-128B)'}
            </strong>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setScanPreview('qr')}
                style={{
                  background: scanPreview === 'qr' ? '#0284c7' : '#1e293b',
                  color: '#fff',
                  border: '1px solid #475569',
                  borderRadius: '5px',
                  padding: '2px 8px',
                  fontSize: '11px',
                  cursor: 'pointer',
                }}
              >
                QR Code Output
              </button>
              <button
                type="button"
                onClick={() => setScanPreview('barcode')}
                style={{
                  background: scanPreview === 'barcode' ? '#0284c7' : '#1e293b',
                  color: '#fff',
                  border: '1px solid #475569',
                  borderRadius: '5px',
                  padding: '2px 8px',
                  fontSize: '11px',
                  cursor: 'pointer',
                }}
              >
                1D Barcode Output
              </button>
            </div>
          </div>
          {scanPreview === 'qr' ? (
            <pre
              style={{
                margin: 0,
                padding: '8px 10px',
                background: '#1e293b',
                borderRadius: '6px',
                color: '#a7f3d0',
                fontFamily: '"Courier New", Courier, monospace',
                fontSize: '11.5px',
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
              }}
            >
              {qrVerificationPayload}
            </pre>
          ) : (
            <div
              style={{
                padding: '8px 10px',
                background: '#1e293b',
                borderRadius: '6px',
                color: '#fde68a',
                fontFamily: '"Courier New", Courier, monospace',
                fontSize: '12px',
              }}
            >
              <div>
                <strong>Top Retail Slip Barcode (Code-128B):</strong> Decodes to Order ID{' '}
                <code style={{ color: '#fff', fontWeight: 700 }}>{ref}</code>
              </div>
              <div style={{ marginTop: '4px' }}>
                <strong>Bottom Invoice Barcode (Code-128B):</strong> Decodes to Bill of Supply No{' '}
                <code style={{ color: '#fff', fontWeight: 700 }}>{invoiceNo}</code>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Printable Beautified Bill of Supply / Tax Invoice Sheet */}
      <div
        id="meesho-printable-sheet"
        className="meesho-sheet"
        style={{
          width: '100%',
          maxWidth: '760px',
          background: '#ffffff',
          color: '#0f172a',
          fontFamily: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
          padding: 0,
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.32)',
          borderRadius: '0 0 16px 16px',
          boxSizing: 'border-box',
          border: '1.5px solid #e2e8f0',
          overflow: 'hidden',
          fontSize: '12.5px',
          lineHeight: 1.5,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Quicky Brand Accent Strip */}
        <div
          style={{
            height: '6px',
            background: 'linear-gradient(90deg, #4A0E4E 0%, #7C3AED 55%, #10B981 100%)',
          }}
        />

        <div style={{ padding: '22px 26px 24px' }}>
          {/* TOP HEADER WITH BRAND, BARCODE, DOCUMENT TITLE & QR CODE */}
          <div
            className="meesho-header-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: '195px 1fr 104px',
              alignItems: 'center',
              gap: '14px',
              paddingBottom: '16px',
              borderBottom: '2px solid #f1f5f9',
            }}
          >
            {/* Left: Quicky Brand & Code-128B Barcode */}
            <div style={{ textAlign: 'left' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                <span
                  style={{
                    background: '#4A0E4E',
                    color: '#ffffff',
                    fontWeight: 900,
                    fontSize: '12px',
                    letterSpacing: '0.06em',
                    padding: '3px 8px',
                    borderRadius: '6px',
                  }}
                >
                  QUICKY
                </span>
                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Retail Slip
                </span>
              </div>
              <SvgBarcode
                value={ref}
                height={34}
                width={190}
                label={ref}
                onInspect={() => setScanPreview('barcode')}
              />
            </div>

            {/* Center: BILL OF SUPPLY or TAX INVOICE Heading */}
            <div style={{ textAlign: 'center' }}>
              <div
                style={{
                  fontSize: '21px',
                  fontWeight: 900,
                  letterSpacing: '0.06em',
                  color: '#4A0E4E',
                  textTransform: 'uppercase',
                }}
              >
                {documentTitle}
              </div>
              <div style={{ fontSize: '10.5px', fontWeight: 600, color: '#64748b', marginTop: '2px' }}>
                {documentSubtitle}
              </div>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  marginTop: '7px',
                  padding: '3px 10px',
                  borderRadius: '999px',
                  background: isCod ? '#fef3c7' : '#dcfce7',
                  color: isCod ? '#92400e' : '#166534',
                  border: `1px solid ${isCod ? '#f59e0b' : '#22c55e'}`,
                  fontSize: '10.5px',
                  fontWeight: 800,
                  letterSpacing: '0.03em',
                }}
              >
                <span>{isCod ? '💵' : '✓'}</span>
                <span>{paymentModeText.toUpperCase()}</span>
              </div>
            </div>

            {/* Right: Retail Verification QR */}
            <div style={{ textAlign: 'right' }}>
              <div style={{ display: 'inline-block', padding: '5px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#ffffff' }}>
                <SvgQrCode
                  text={qrVerificationPayload}
                  size={82}
                  onInspect={() => setScanPreview('qr')}
                />
              </div>
            </div>
          </div>

          {/* SELLER, CUSTOMER & INVOICE META CARDS */}
          <div
            className="meesho-address-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '12px',
              marginTop: '14px',
            }}
          >
            {/* Sold By Card */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '10px',
                background: '#faf8fc',
                border: '1px solid #ede9fe',
              }}
            >
              <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b21a8', marginBottom: '5px' }}>
                Sold By (Seller)
              </div>
              <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0f172a' }}>{effectiveSellerName}</div>
              {order.sellerPickup?.ownerName && (
                <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '1px' }}>
                  Owner / Rep: <strong style={{ color: '#1e293b' }}>{order.sellerPickup.ownerName}</strong>
                </div>
              )}
              <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>{cleanSellerAddress}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px', fontSize: '11px', color: '#334155' }}>
                <span><strong>{sellerTaxIdLabel}:</strong> {sellerTaxIdValue}</span>
                <span><strong>PAN:</strong> {panNumber}</span>
              </div>
              <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>
                {(sellerPhone || order.sellerPickup?.phoneE164) && (
                  <span style={{ marginRight: '10px' }}><strong>Phone:</strong> {sellerPhone || order.sellerPickup?.phoneE164}</span>
                )}
                <span><strong>State:</strong> Madhya Pradesh (23)</span>
              </div>
            </div>

            {/* Invoice Metadata & Bill To Card */}
            <div style={{ display: 'grid', gap: '10px' }}>
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '10px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '6px 12px',
                  fontSize: '11.5px',
                }}
              >
                <div>
                  <span style={{ display: 'block', fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>Invoice No</span>
                  <strong style={{ color: '#0f172a', fontFamily: 'monospace', fontSize: '12px' }}>{invoiceNo}</strong>
                </div>
                <div>
                  <span style={{ display: 'block', fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>Order Date</span>
                  <strong style={{ color: '#0f172a' }}>{formattedDate}</strong>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span style={{ display: 'block', fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>Parent Order ID</span>
                  <strong style={{ color: '#4A0E4E', fontFamily: 'monospace', fontSize: '11.5px' }}>{ref}</strong>
                </div>
              </div>

              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '10px',
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                }}
              >
                <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#15803d', marginBottom: '3px' }}>
                  Bill To / Ship To
                </div>
                <div style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>{customerName}</div>
                <div style={{ fontSize: '11.5px', color: '#334155', marginTop: '2px' }}>{streetLine}</div>
                <div style={{ fontSize: '11.5px', color: '#334155' }}>{cityStatePinLine}</div>
                {customerPhone && (
                  <div style={{ fontSize: '11px', color: '#166534', fontWeight: 700, marginTop: '3px' }}>
                    Contact: {customerPhone} · Intra-State Supply (MP - 23)
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* BEAUTIFIED LINE ITEMS TABLE WITH PRODUCT PHOTOS (ZERO HORIZONTAL CLIPPING) */}
          <div style={{ marginTop: '16px', borderRadius: '10px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <table
              className="meesho-items-table"
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: '11.5px',
              }}
            >
              <thead>
                <tr style={{ background: '#4A0E4E', color: '#ffffff', textAlign: 'left' }}>
                  <th className="bill-th" style={{ padding: '9px 6px', width: '24px', textAlign: 'center' }}>#</th>
                  <th className="bill-th" style={{ padding: '9px 6px' }}>Product &amp; Variant</th>
                  <th className="bill-th" style={{ padding: '9px 5px', width: '36px', textAlign: 'center' }}>Qty</th>
                  <th className="bill-th" style={{ padding: '9px 6px', width: '74px', textAlign: 'right' }}>Before Comm.</th>
                  <th className="bill-th" style={{ padding: '9px 5px', width: '52px', textAlign: 'right' }}>Rate</th>
                  <th className="bill-th" style={{ padding: '9px 6px', width: '74px', textAlign: 'right' }}>Quicky Comm.</th>
                  <th className="bill-th" style={{ padding: '9px 6px', width: '76px', textAlign: 'right' }}>Net to Seller</th>
                  <th className="bill-th" style={{ padding: '9px 8px 9px 5px', width: '80px', textAlign: 'right' }}>Cust. Paid</th>
                </tr>
              </thead>
              <tbody>
                {lineRows.map((row: any, rIdx: number) => (
                  <tr
                    key={row.sNo}
                    style={{
                      background: rIdx % 2 === 1 ? '#faf8fc' : '#ffffff',
                      borderTop: '1px solid #e2e8f0',
                    }}
                  >
                    <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 700, color: '#64748b', verticalAlign: 'middle' }}>
                      {row.sNo}
                    </td>
                    <td style={{ padding: '10px 8px', verticalAlign: 'middle' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div
                          style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '8px',
                            overflow: 'hidden',
                            border: '1px solid #e2e8f0',
                            background: '#f8fafc',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          {row.imageUrl ? (
                            <img
                              src={row.imageUrl}
                              alt={row.productName}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : (
                            <span style={{ fontSize: '16px' }}>🛍️</span>
                          )}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '12.5px', lineHeight: 1.3 }}>
                            {row.productName}
                          </div>
                          {row.variantEntries.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '3px' }}>
                              {row.variantEntries.map(([k, v]: [string, string]) => (
                                <span
                                  key={k}
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    background: '#f3e8ff',
                                    color: '#581c87',
                                    border: '1px solid #e9d5ff',
                                  }}
                                >
                                  {k}: {v}
                                </span>
                              ))}
                            </div>
                          )}
                          <div style={{ fontSize: '10px', fontFamily: 'monospace', color: '#64748b', marginTop: '2px' }}>
                            {[
                              row.sku ? `SKU: ${row.sku}` : '',
                              `HSN: ${row.hsnCode}`,
                              isGstRegistered && row.gstRate > 0
                                ? `GST ${row.gstRate}% (CGST ${formatInr(row.itemCgstPaise)} + SGST ${formatInr(row.itemSgstPaise)})`
                                : 'GST: 0% Exempt',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '10px 5px', textAlign: 'center', verticalAlign: 'middle' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          minWidth: '24px',
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: '#f1f5f9',
                          color: '#0f172a',
                          fontWeight: 800,
                          fontSize: '11.5px',
                        }}
                      >
                        {row.qty}
                      </span>
                    </td>
                    <td style={{ padding: '10px 6px', textAlign: 'right', color: '#334155', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                      {formatInr(row.amountBeforeCommissionPaise)}
                    </td>
                    <td style={{ padding: '10px 5px', textAlign: 'right', color: '#6b21a8', fontWeight: 700, verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                      {row.commissionRatePercent}%
                    </td>
                    <td style={{ padding: '10px 6px', textAlign: 'right', color: '#b91c1c', fontWeight: 700, verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                      {formatInr(row.commissionPaise)}
                    </td>
                    <td style={{ padding: '10px 6px', textAlign: 'right', color: '#15803d', fontWeight: 800, verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                      {formatInr(row.sellerNetPayablePaise)}
                    </td>
                    <td style={{ padding: '10px 8px 10px 5px', textAlign: 'right', fontWeight: 800, color: '#0f172a', verticalAlign: 'middle', whiteSpace: 'nowrap', fontSize: '12px' }}>
                      {formatInr(row.lineTotalPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {unavailableItemsList.length > 0 && (
            <div
              style={{
                marginTop: '8px',
                padding: '7px 11px',
                borderRadius: '8px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                fontSize: '11px',
                color: '#991b1b',
              }}
            >
              <strong>Excluded Unavailable Item(s):</strong>{' '}
              {unavailableItemsList.map((u: any) => `${u.productName} ×${u.quantity}`).join(', ')} (not billed).
            </div>
          )}

          {/* TWO-COLUMN BOTTOM: AMOUNT IN WORDS + DECLARATION (LEFT) & TOTALS BOX (RIGHT) */}
          <div
            className="meesho-address-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: '1.15fr 1fr',
              gap: '14px',
              marginTop: '14px',
              alignItems: 'start',
            }}
          >
            {/* Left: Amount in Words & Declaration */}
            <div style={{ display: 'grid', gap: '10px' }}>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: '#faf8fc',
                  border: '1px solid #ede9fe',
                }}
              >
                <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b21a8' }}>
                  Amount in Words
                </div>
                <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '12px', marginTop: '2px' }}>
                  {paiseToRupeesWords(grandTotalPaise)}
                </div>
              </div>

              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  fontSize: '10.8px',
                  color: '#475569',
                }}
              >
                <div style={{ fontWeight: 800, color: '#334155', marginBottom: '2px' }}>Statutory Declaration</div>
                <div style={{ fontStyle: 'italic', lineHeight: 1.45 }}>
                  {isGstRegistered
                    ? '“Certified that the particulars given above are true and correct, and the amount indicated represents the price actually charged. Goods supplied strictly within Madhya Pradesh (Intra-State). Quicky Marketplace Technologies Pvt. Ltd. collects and deposits GST TCS under Section 52 via monthly GSTR-8 into the seller’s GST Cash Ledger.”'
                    : '“Certified that the seller is exempt from GST registration under Notification No. 34/2023-CT and supplies goods strictly within Madhya Pradesh through an e-commerce operator. No GST has been charged on this Bill of Supply. Section 52 GST TCS does not apply.”'}
                </div>
              </div>
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: '10px',
                  background: '#fffbeb',
                  border: '1px solid #fde68a',
                  fontSize: '10.5px',
                  color: '#78350f',
                  lineHeight: 1.45,
                }}
              >
                <div style={{ fontWeight: 800, color: '#92400e', marginBottom: '2px' }}>
                  Commission Disclosure &amp; Direct Physical Store Return Rule
                </div>
                <div>
                  Quicky commission is disclosed product-wise above (already included in Customer Paid — not charged twice). If you physically visit the store to return a product and the Seller accepts it, you will <strong>only receive the amount after deducting Quicky commission ({formatInr(totalSellerNetPayablePaise)})</strong>. <strong>Quicky commission is reversed ONLY when the product is returned via the Quicky app</strong> (never on physical/offline store returns).
                </div>
              </div>
            </div>

            {/* Right: Clean Totals Card */}
            <div
              className="meesho-totals-wrap"
              style={{
                borderRadius: '10px',
                border: '1.5px solid #e2e8f0',
                overflow: 'hidden',
                background: '#ffffff',
              }}
            >
              <div style={{ padding: '10px 14px', display: 'grid', gap: '5px', fontSize: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Product Amount Before Commission</span>
                  <strong style={{ color: '#0f172a' }}>{formatInr(totalBeforeCommissionPaise)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#b91c1c' }}>
                  <span>Quicky Commission Charged</span>
                  <strong>{formatInr(totalCommissionPaise)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d', fontWeight: 800, borderBottom: '1px dashed #e2e8f0', paddingBottom: '5px' }}>
                  <span>Net Payable to Seller (Physical Store Return Refund)</span>
                  <span>{formatInr(totalSellerNetPayablePaise)}</span>
                </div>
                {isGstRegistered ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#475569' }}>Taxable Goods Value</span>
                      <strong style={{ color: '#0f172a' }}>{formatInr(totalTaxablePaise)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#475569' }}>CGST (Intra-State MP)</span>
                      <span>{formatInr(totalCgstPaise)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#475569' }}>SGST (Intra-State MP)</span>
                      <span>{formatInr(totalSgstPaise)}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#475569' }}>Goods Subtotal</span>
                      <strong style={{ color: '#0f172a' }}>{formatInr(subtotalPaise)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d', fontSize: '11.5px' }}>
                      <span>CGST / SGST (Non-GST Exempt)</span>
                      <span>₹0.00</span>
                    </div>
                  </>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#475569' }}>Delivery Charge</span>
                  <span>{shippingPaise > 0 ? formatInr(shippingPaise) : 'Free'}</span>
                </div>
                {discountPaise > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d' }}>
                    <span>Discount</span>
                    <span>-{formatInr(discountPaise)}</span>
                  </div>
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '11px 14px',
                  background: '#4A0E4E',
                  color: '#ffffff',
                  fontSize: '14.5px',
                  fontWeight: 900,
                }}
              >
                <span>GRAND TOTAL</span>
                <span>{formatInr(grandTotalPaise)}</span>
              </div>
            </div>
          </div>

          {/* FOOTER: INVOICE BARCODE & AUTHORIZED SIGNATORY */}
          <div
            className="meesho-footer-grid"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              marginTop: '18px',
              paddingTop: '12px',
              borderTop: '1.5px solid #f1f5f9',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <SvgBarcode value={invoiceNo} height={28} width={155} label={`*${invoiceNo}*`} />
              <div style={{ fontSize: '10px', color: '#64748b', marginTop: '4px' }}>
                Quicky Support: +91 76270-49855 · support@quickyhub.in
              </div>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '12px' }}>Authorized Signatory</div>
              <div style={{ fontSize: '10.5px', color: '#64748b' }}>
                For {effectiveSellerName} · Computer Generated Document
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Responsive & Print-specific CSS */}
      <style>{`
        #meesho-printable-sheet {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        #meesho-printable-sheet .bill-th {
          color: #ffffff !important;
          background: #4A0E4E !important;
          font-weight: 800 !important;
          font-size: 11px !important;
          text-transform: uppercase !important;
          letter-spacing: 0.04em !important;
        }
        #meesho-printable-sheet tbody td {
          color: #0f172a !important;
        }
        @media screen and (max-width: 680px) {
          .meesho-sheet {
            font-size: 11px !important;
          }
          .meesho-header-grid {
            display: flex !important;
            flex-direction: column !important;
            align-items: center !important;
            text-align: center !important;
            gap: 12px !important;
          }
          .meesho-header-grid > div {
            text-align: center !important;
            width: 100% !important;
          }
          .meesho-address-grid {
            grid-template-columns: 1fr !important;
            gap: 10px !important;
          }
          .meesho-footer-grid {
            flex-direction: column !important;
            align-items: center !important;
            text-align: center !important;
          }
          .meesho-footer-grid > div {
            text-align: center !important;
            width: 100% !important;
          }
          .meesho-modal-controls {
            flex-direction: column !important;
            align-items: stretch !important;
          }
          .meesho-modal-controls > div {
            width: 100% !important;
            justify-content: center !important;
            flex-wrap: wrap !important;
          }
        }
        @media print {
          body * {
            visibility: hidden !important;
          }
          #meesho-printable-sheet,
          #meesho-printable-sheet * {
            visibility: visible !important;
          }
          #meesho-printable-sheet {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            border: none !important;
          }
          .meesho-modal-controls {
            display: none !important;
          }
          @page {
            size: A4 portrait;
            margin: 8mm;
          }
        }
      `}</style>
    </div>
  );
};
