import fs from 'node:fs/promises';
import path from 'node:path';

export interface ReceiptSnapshotItem {
  productName: string;
  variantLabel?: string | undefined;
  sku?: string | undefined;
  hsnCode?: string | undefined;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  gstRate: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
  amountBeforeCommissionPaise?: number | undefined;
  commissionRatePercent?: number | undefined;
  commissionPaise?: number | undefined;
  sellerNetPayablePaise?: number | undefined;
  physicalStoreReturnRefundPaise?: number | undefined;
}

export interface ReceiptSellerSection {
  sellerId: string;
  subOrderId?: string | undefined;
  shopName: string;
  address?: string | undefined;
  phone?: string | undefined;
  hasGst: boolean;
  gstin?: string | undefined;
  enrolmentId?: string | undefined;
  panNumber?: string | undefined;
  taxStatusLabel: string;
  documentNumber?: string | undefined;
  documentType?: string | undefined;
  subtotalPaise: number;
  taxPaise: number;
  totalBeforeCommissionPaise?: number | undefined;
  totalCommissionPaise?: number | undefined;
  totalSellerNetPayablePaise?: number | undefined;
  totalPhysicalStoreReturnRefundPaise?: number | undefined;
  items: ReceiptSnapshotItem[];
}

export interface ReceiptSnapshot {
  documentNumber: string;
  documentType: string;
  documentTitle: string;
  documentSubtitle: string;
  issuedAt: string;
  brand: {
    name: string;
    supportPhone?: string | undefined;
    supportEmail?: string | undefined;
    address?: string | undefined;
  };
  order: {
    orderReference: string;
    placedAt: string;
    customerName: string;
    customerPhone: string;
    deliveryAddress: string;
    fulfilmentMethod: string;
    paymentMethod: string;
    paymentStatus: string;
    orderStatus: string;
  };
  seller?: ReceiptSellerSection | undefined;
  sellers?: ReceiptSellerSection[] | undefined;
  summary: {
    subtotalPaise: number;
    totalBeforeCommissionPaise?: number | undefined;
    totalCommissionPaise?: number | undefined;
    totalSellerNetPayablePaise?: number | undefined;
    totalPhysicalStoreReturnRefundPaise?: number | undefined;
    totalDiscountPaise: number;
    totalTaxPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    deliveryFeePaise: number;
    deliverySlabLabel?: string | undefined;
    otherChargesPaise: number;
    totalPayablePaise: number;
    amountPaidPaise: number;
    outstandingPaise: number;
  };
  payment: {
    methodLabel: string;
    statusLabel: string;
    isConfirmed: boolean;
    transactionReference?: string | undefined;
    paidAt?: string | undefined;
    note: string;
  };
  refund?: {
    type: string;
    reason: string;
    status: string;
    refundAmountPaise: number;
    deductionAmountPaise: number;
    transactionReference?: string | undefined;
    processedAt?: string | undefined;
    affectedItems: ReceiptSnapshotItem[];
  } | undefined;
  disclaimer: string;
  taxComplianceNotes: string[];
}

// A4 dimensions in PDF points (72 dpi)
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 42;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = PAGE_H - 44;
const BOTTOM_Y = 54;

function sanitizeAscii(input: string): string {
  return String(input || '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[—–]/g, '-')
    .replace(/[•·]/g, '|')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfEscape(str: string): string {
  return sanitizeAscii(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function fmtRs(paise: number): string {
  const val = ((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `Rs. ${val}`;
}

function fmtDate(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return ['-'];
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

class SimpleA4PdfBuilder {
  private pages: string[][] = [];
  private current: string[] = [];
  private y = TOP_Y;

  constructor(private headerTitle: string, private docNumber: string) {
    this.startNewPage(true);
  }

  private startNewPage(isFirst: boolean) {
    if (this.current.length > 0) this.pages.push(this.current);
    this.current = [];
    this.y = TOP_Y;

    if (isFirst) {
      // Quicky purple header band
      this.rect(MARGIN_X, PAGE_H - 96, CONTENT_W, 56, [0.357, 0.247, 0.851]);
      this.text('QUICKY', MARGIN_X + 16, PAGE_H - 64, 18, true, [1, 1, 1]);
      this.text('Local Marketplace', MARGIN_X + 16, PAGE_H - 80, 8.5, false, [0.88, 0.85, 0.98]);
      this.textRight(this.headerTitle.toUpperCase(), PAGE_W - MARGIN_X - 16, PAGE_H - 64, 13, true, [1, 1, 1]);
      this.textRight(`Doc #: ${this.docNumber}`, PAGE_W - MARGIN_X - 16, PAGE_H - 80, 8.5, false, [0.92, 0.9, 1]);
      this.y = PAGE_H - 112;
    } else {
      this.text(`QUICKY  |  ${this.headerTitle}`, MARGIN_X, PAGE_H - 36, 9, true, [0.357, 0.247, 0.851]);
      this.textRight(`Doc #: ${this.docNumber}`, PAGE_W - MARGIN_X, PAGE_H - 36, 8.5, false, [0.4, 0.4, 0.45]);
      this.line(MARGIN_X, PAGE_H - 44, PAGE_W - MARGIN_X, PAGE_H - 44, [0.85, 0.85, 0.9], 0.7);
      this.y = PAGE_H - 60;
    }
  }

  ensureSpace(neededHeight: number) {
    if (this.y - neededHeight < BOTTOM_Y) {
      this.startNewPage(false);
    }
  }

  rect(x: number, y: number, w: number, h: number, rgb: [number, number, number]) {
    this.current.push(
      `q ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`,
    );
  }

  line(x1: number, y1: number, x2: number, y2: number, rgb: [number, number, number] = [0.82, 0.84, 0.88], width = 0.6) {
    this.current.push(
      `q ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} RG ${width.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`,
    );
  }

  text(str: string, x: number, y: number, size = 9.5, bold = false, rgb: [number, number, number] = [0.09, 0.11, 0.16]) {
    const font = bold ? '/F2' : '/F1';
    this.current.push(
      `q BT ${font} ${size.toFixed(1)} Tf ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfEscape(str)}) Tj ET Q`,
    );
  }

  textRight(str: string, rightX: number, y: number, size = 9.5, bold = false, rgb: [number, number, number] = [0.09, 0.11, 0.16]) {
    const clean = sanitizeAscii(str);
    const approxWidth = clean.length * size * (bold ? 0.56 : 0.52);
    this.text(clean, Math.max(MARGIN_X, rightX - approxWidth), y, size, bold, rgb);
  }

  sectionHeading(title: string) {
    this.ensureSpace(26);
    this.y -= 6;
    this.rect(MARGIN_X, this.y - 4, CONTENT_W, 18, [0.95, 0.94, 0.99]);
    this.text(title.toUpperCase(), MARGIN_X + 8, this.y + 2, 8.5, true, [0.357, 0.247, 0.851]);
    this.y -= 18;
  }

  kvRow(leftLabel: string, leftVal: string, rightLabel?: string, rightVal?: string) {
    const leftLines = wrapText(leftVal, rightLabel ? 36 : 78);
    const rightLines = rightLabel ? wrapText(rightVal || '-', 34) : [];
    const rows = Math.max(leftLines.length, rightLines.length, 1);
    this.ensureSpace(rows * 13 + 4);
    for (let i = 0; i < rows; i++) {
      if (i === 0) {
        this.text(`${leftLabel}:`, MARGIN_X + 4, this.y, 8.5, true, [0.32, 0.36, 0.44]);
      }
      const leftLine = leftLines[i];
      if (leftLine) {
        this.text(leftLine, MARGIN_X + 104, this.y, 8.8, false, [0.08, 0.1, 0.15]);
      }
      if (rightLabel) {
        if (i === 0) {
          this.text(`${rightLabel}:`, MARGIN_X + 275, this.y, 8.5, true, [0.32, 0.36, 0.44]);
        }
        const rightLine = rightLines[i];
        if (rightLine) {
          this.text(rightLine, MARGIN_X + 368, this.y, 8.8, false, [0.08, 0.1, 0.15]);
        }
      }
      this.y -= 13;
    }
  }

  itemsTable(items: ReceiptSnapshotItem[], showTax: boolean, mode: 'customer' | 'seller' | 'refund' = 'customer') {
    const drawHeader = () => {
      this.ensureSpace(24);
      this.rect(MARGIN_X, this.y - 4, CONTENT_W, 17, [0.93, 0.95, 0.97]);
      if (mode === 'seller') {
        this.text('Item / Variant', MARGIN_X + 6, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.text('Qty', MARGIN_X + 188, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Before Comm.', MARGIN_X + 282, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Rate', MARGIN_X + 332, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Quicky Comm.', MARGIN_X + 418, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Net to Seller', PAGE_W - MARGIN_X - 6, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
      } else if (mode === 'customer') {
        this.text('Item / Variant', MARGIN_X + 6, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.text('Qty', MARGIN_X + 214, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Before Comm.', MARGIN_X + 318, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Quicky Comm.', MARGIN_X + 422, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
        this.textRight('Final Paid', PAGE_W - MARGIN_X - 6, this.y + 1, 7.8, true, [0.15, 0.2, 0.28]);
      } else {
        this.text('Item / Variant', MARGIN_X + 6, this.y + 1, 8, true, [0.15, 0.2, 0.28]);
        this.text('Qty', MARGIN_X + 258, this.y + 1, 8, true, [0.15, 0.2, 0.28]);
        this.textRight('Unit Price', MARGIN_X + 360, this.y + 1, 8, true, [0.15, 0.2, 0.28]);
        if (showTax) {
          this.textRight('Tax', MARGIN_X + 430, this.y + 1, 8, true, [0.15, 0.2, 0.28]);
        }
        this.textRight('Line Total', PAGE_W - MARGIN_X - 6, this.y + 1, 8, true, [0.15, 0.2, 0.28]);
      }
      this.y -= 18;
    };

    drawHeader();

    for (const item of items) {
      const desc = item.variantLabel ? `${item.productName} (${item.variantLabel})` : item.productName;
      const taxPaise = (item.cgstPaise || 0) + (item.sgstPaise || 0) + (item.igstPaise || 0);
      const commPaise = item.commissionPaise ?? 0;
      const beforeCommPaise =
        item.amountBeforeCommissionPaise ?? Math.max(0, item.lineTotalPaise - commPaise);
      const sellerNetPaise =
        item.sellerNetPayablePaise ?? Math.max(0, item.lineTotalPaise - commPaise);
      const commRate = item.commissionRatePercent;
      const physicalStoreRefundPaise =
        item.physicalStoreReturnRefundPaise ?? beforeCommPaise;
      const metaParts = [
        item.sku ? `SKU: ${item.sku}` : '',
        item.hsnCode ? `HSN: ${item.hsnCode}` : '',
        mode === 'seller'
          ? `Customer Paid: ${fmtRs(item.lineTotalPaise)} | Store Return Refund (After Comm.): ${fmtRs(physicalStoreRefundPaise)}`
          : mode === 'customer'
            ? `Store Return Refund (After Quicky Comm.): ${fmtRs(physicalStoreRefundPaise)}`
            : '',
        showTax && item.gstRate > 0 ? `GST: ${item.gstRate}% (${fmtRs(taxPaise)})` : '',
      ].filter(Boolean);
      const wrapCols = mode === 'seller' ? 28 : mode === 'customer' ? 33 : 40;
      const nameLines = wrapText(desc, wrapCols);
      const metaLines = metaParts.length > 0 ? wrapText(metaParts.join(' | '), wrapCols + 6) : [];
      const rowH = nameLines.length * 11 + metaLines.length * 9.5 + 7;

      if (this.y - rowH < BOTTOM_Y) {
        this.startNewPage(false);
        drawHeader();
      }

      const startY = this.y;
      nameLines.forEach((line, idx) => {
        this.text(line, MARGIN_X + 6, startY - idx * 11, 8.3, idx === 0);
      });
      metaLines.forEach((line, idx) => {
        this.text(line, MARGIN_X + 6, startY - nameLines.length * 11 - idx * 9.5, 7.2, false, [0.42, 0.46, 0.54]);
      });

      if (mode === 'seller') {
        this.text(String(item.quantity), MARGIN_X + 192, startY, 8.3, false);
        this.textRight(fmtRs(beforeCommPaise), MARGIN_X + 282, startY, 8.2, false);
        this.textRight(commRate != null ? `${commRate}%` : '-', MARGIN_X + 332, startY, 8.2, false);
        this.textRight(fmtRs(commPaise), MARGIN_X + 418, startY, 8.2, false, [0.68, 0.18, 0.18]);
        this.textRight(fmtRs(sellerNetPaise), PAGE_W - MARGIN_X - 6, startY, 8.4, true, [0.06, 0.45, 0.27]);
      } else if (mode === 'customer') {
        this.text(String(item.quantity), MARGIN_X + 218, startY, 8.3, false);
        this.textRight(fmtRs(beforeCommPaise), MARGIN_X + 318, startY, 8.2, false);
        this.textRight(
          commRate != null ? `${fmtRs(commPaise)} (${commRate}%)` : fmtRs(commPaise),
          MARGIN_X + 422,
          startY,
          8.0,
          false,
          [0.357, 0.247, 0.851],
        );
        this.textRight(fmtRs(item.lineTotalPaise), PAGE_W - MARGIN_X - 6, startY, 8.4, true);
      } else {
        this.text(String(item.quantity), MARGIN_X + 262, startY, 8.5, false);
        this.textRight(fmtRs(item.unitPricePaise), MARGIN_X + 360, startY, 8.5, false);
        if (showTax) {
          this.textRight(item.gstRate > 0 ? `${item.gstRate}% (${fmtRs(taxPaise)})` : '0%', MARGIN_X + 430, startY, 7.8, false);
        }
        this.textRight(fmtRs(item.lineTotalPaise), PAGE_W - MARGIN_X - 6, startY, 8.5, true);
      }

      this.y -= rowH;
      this.line(MARGIN_X, this.y + 3, PAGE_W - MARGIN_X, this.y + 3, [0.9, 0.92, 0.94], 0.4);
    }
    this.y -= 6;
  }

  summaryRow(label: string, value: string, bold = false) {
    this.ensureSpace(15);
    this.text(label, MARGIN_X + 275, this.y, bold ? 9.5 : 8.5, bold, bold ? [0.06, 0.08, 0.12] : [0.28, 0.33, 0.41]);
    this.textRight(value, PAGE_W - MARGIN_X - 6, this.y, bold ? 10 : 8.8, bold, bold ? [0.357, 0.247, 0.851] : [0.08, 0.1, 0.15]);
    this.y -= bold ? 16 : 13;
  }

  paragraph(text: string, size = 8, rgb: [number, number, number] = [0.35, 0.4, 0.48]) {
    const lines = wrapText(text, 94);
    this.ensureSpace(lines.length * (size + 3) + 4);
    for (const line of lines) {
      this.text(line, MARGIN_X + 4, this.y, size, false, rgb);
      this.y -= size + 3;
    }
  }

  build(): Buffer {
    if (this.current.length > 0) this.pages.push(this.current);
    const totalPages = this.pages.length;

    // Add page footers with page numbers to every page
    this.pages.forEach((cmds, idx) => {
      const pageNum = idx + 1;
      cmds.push(
        `q 0.85 0.87 0.90 RG 0.6 w ${MARGIN_X} 38 m ${PAGE_W - MARGIN_X} 38 l S Q`,
        `q BT /F1 8 Tf 0.45 0.48 0.55 rg 1 0 0 1 ${MARGIN_X} 25 Tm (${pdfEscape('Quicky Marketplace | Computer-generated document')}) Tj ET Q`,
        `q BT /F1 8 Tf 0.45 0.48 0.55 rg 1 0 0 1 ${(PAGE_W - MARGIN_X - 62).toFixed(2)} 25 Tm (${pdfEscape(`Page ${pageNum} of ${totalPages}`)}) Tj ET Q`,
      );
    });

    // Assemble PDF 1.4 objects
    const objects: string[] = [];
    const addObj = (body: string) => {
      objects.push(body);
      return objects.length;
    };

    const catalogId = addObj(''); // placeholder 1
    const pagesId = addObj(''); // placeholder 2
    const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

    const pageIds: number[] = [];
    for (const cmds of this.pages) {
      const stream = cmds.join('\n');
      const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
      );
      pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [0];
    objects.forEach((body, idx) => {
      offsets.push(Buffer.byteLength(pdf, 'utf8'));
      pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
    });

    const xrefStart = Buffer.byteLength(pdf, 'utf8');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

    return Buffer.from(pdf, 'utf8');
  }
}

export function generateReceiptPdfBuffer(snapshot: ReceiptSnapshot): Buffer {
  const pdf = new SimpleA4PdfBuilder(snapshot.documentTitle, snapshot.documentNumber);

  // Support contact line
  const supportParts = [
    snapshot.brand.supportPhone ? `Support: ${snapshot.brand.supportPhone}` : '',
    snapshot.brand.supportEmail ? `Email: ${snapshot.brand.supportEmail}` : '',
    snapshot.documentSubtitle,
  ].filter(Boolean);
  if (supportParts.length > 0) {
    pdf.paragraph(supportParts.join('  |  '), 8, [0.36, 0.4, 0.48]);
  }

  // Order Info
  pdf.sectionHeading('Order Information');
  pdf.kvRow('Parent Order ID', snapshot.order.orderReference, 'Issued At', fmtDate(snapshot.issuedAt));
  pdf.kvRow('Order Date & Time', fmtDate(snapshot.order.placedAt), 'Order Status', snapshot.order.orderStatus);
  pdf.kvRow('Customer Name', snapshot.order.customerName, 'Customer Mobile', snapshot.order.customerPhone);
  pdf.kvRow('Payment Method', snapshot.payment.methodLabel, 'Payment Status', snapshot.payment.statusLabel);
  pdf.kvRow('Delivery Address', snapshot.order.deliveryAddress);

  // Seller-wise section(s)
  if (snapshot.seller) {
    const s = snapshot.seller;
    pdf.sectionHeading(`Seller Details - ${s.shopName}`);
    pdf.kvRow('Shop / Seller', s.shopName, 'Tax Status', s.taxStatusLabel);
    if (s.address || s.phone) {
      pdf.kvRow('Seller Address', s.address || '-', 'Seller Phone', s.phone || '-');
    }
    if (s.gstin || s.enrolmentId || s.panNumber) {
      pdf.kvRow(s.gstin ? 'Seller GSTIN' : 'Enrolment ID', s.gstin || s.enrolmentId || '-', 'PAN', s.panNumber || '-');
    }
    pdf.itemsTable(s.items, s.hasGst, 'seller');
  } else if (snapshot.sellers && snapshot.sellers.length > 0) {
    for (const s of snapshot.sellers) {
      pdf.sectionHeading(`Seller: ${s.shopName}${s.documentNumber ? ` (${s.documentNumber})` : ''}`);
      pdf.kvRow('Seller Address', s.address || '-', s.gstin ? 'Seller GSTIN' : 'Tax Status', s.gstin || s.taxStatusLabel);
      pdf.itemsTable(s.items, s.hasGst, 'customer');
    }
  }

  // Refund / Credit Note details
  if (snapshot.refund) {
    pdf.sectionHeading('Cancellation / Return & Refund Adjustment');
    pdf.kvRow('Adjustment Type', snapshot.refund.type, 'Refund Status', snapshot.refund.status);
    pdf.kvRow('Reason', snapshot.refund.reason, 'Refund Reference', snapshot.refund.transactionReference || 'Pending disbursement');
    if (snapshot.refund.affectedItems.length > 0) {
      pdf.itemsTable(snapshot.refund.affectedItems, false, 'refund');
    }
    pdf.summaryRow('Refund Amount:', fmtRs(snapshot.refund.refundAmountPaise), true);
    if (snapshot.refund.deductionAmountPaise > 0) {
      pdf.summaryRow('Deductions:', fmtRs(snapshot.refund.deductionAmountPaise), false);
    }
  }

  // Consolidated Summary
  const hasCommSummary =
    snapshot.summary.totalCommissionPaise != null &&
    snapshot.summary.totalBeforeCommissionPaise != null;

  pdf.sectionHeading(snapshot.seller ? 'Seller Commission & Payout Summary' : 'Payment & Order Summary');
  if (snapshot.seller && hasCommSummary) {
    pdf.summaryRow('Product Amount Before Commission:', fmtRs(snapshot.summary.totalBeforeCommissionPaise!));
    pdf.summaryRow('Quicky Commission Charged:', fmtRs(snapshot.summary.totalCommissionPaise!));
    pdf.summaryRow('Total Actual Amount Paid by Customer:', fmtRs(snapshot.summary.subtotalPaise));
    if (snapshot.summary.totalTaxPaise > 0) {
      pdf.summaryRow('Applicable Taxes (CGST+SGST/IGST):', fmtRs(snapshot.summary.totalTaxPaise));
    }
    pdf.summaryRow(
      'Net to Seller (Physical Store Return Refund):',
      fmtRs(snapshot.summary.totalSellerNetPayablePaise ?? snapshot.summary.totalBeforeCommissionPaise!),
      true,
    );
  } else {
    if (hasCommSummary) {
      pdf.summaryRow('Product Amount Before Quicky Comm.:', fmtRs(snapshot.summary.totalBeforeCommissionPaise!));
      pdf.summaryRow('Quicky Commission (Included):', fmtRs(snapshot.summary.totalCommissionPaise!));
    }
    pdf.summaryRow('Total Product Value (Final Paid):', fmtRs(snapshot.summary.subtotalPaise));
    if (snapshot.summary.totalDiscountPaise > 0) {
      pdf.summaryRow('Discounts:', `-${fmtRs(snapshot.summary.totalDiscountPaise)}`);
    }
    if (snapshot.summary.totalTaxPaise > 0) {
      pdf.summaryRow('Applicable Taxes (CGST+SGST/IGST):', fmtRs(snapshot.summary.totalTaxPaise));
    }
    if (!snapshot.seller) {
      pdf.summaryRow(
        snapshot.summary.deliverySlabLabel ? `Delivery Charges (${snapshot.summary.deliverySlabLabel}):` : 'Delivery Charges:',
        fmtRs(snapshot.summary.deliveryFeePaise),
      );
    }
    if (snapshot.summary.otherChargesPaise > 0) {
      pdf.summaryRow('Other Charges:', fmtRs(snapshot.summary.otherChargesPaise));
    }
    pdf.summaryRow('Final Amount Payable:', fmtRs(snapshot.summary.totalPayablePaise), true);
    pdf.summaryRow('Amount Paid:', fmtRs(snapshot.summary.amountPaidPaise), false);
    if (hasCommSummary) {
      const storeReturnVal =
        snapshot.summary.totalPhysicalStoreReturnRefundPaise ?? snapshot.summary.totalBeforeCommissionPaise!;
      pdf.summaryRow('Physical Store Return Refund (After Comm.):', fmtRs(storeReturnVal), false);
    }
    if (snapshot.summary.outstandingPaise > 0) {
      pdf.summaryRow('Outstanding Balance:', fmtRs(snapshot.summary.outstandingPaise), false);
    }
  }

  // Commission Disclosure & Direct Physical Shop Return Notice
  if (hasCommSummary) {
    const storeReturnVal =
      snapshot.summary.totalPhysicalStoreReturnRefundPaise ?? snapshot.summary.totalBeforeCommissionPaise!;
    pdf.sectionHeading('Commission Transparency & Direct Physical Store Return Policy');
    if (snapshot.seller) {
      pdf.paragraph(
        'Commission Disclosure: Quicky commission is calculated product-wise using the applicable category rate on the discounted selling price and deducted from Seller settlement. Net Amount Payable to Seller equals Product Amount Before Commission.',
        7.8,
        [0.2, 0.25, 0.34],
      );
      pdf.paragraph(
        `Direct Physical Store Return Rule: If the Customer physically visits your store to return a product and you accept it, refund ONLY the amount after deducting Quicky commission (Net Payable to Seller: ${fmtRs(storeReturnVal)}, e.g. Customer paid Rs. 112 with Rs. 12 Quicky commission -> refund Rs. 100). Quicky commission is NOT reversed on physical store returns - Quicky commission is reversed ONLY when the product is returned via the Quicky app.`,
        7.8,
        [0.45, 0.18, 0.12],
      );
    } else {
      pdf.paragraph(
        'Commission Disclosure: Quicky commission is shown separately per product for transparency. It is already included in the Final Amount Paid by the Customer and is NOT an additional charge collected a second time.',
        7.8,
        [0.2, 0.25, 0.34],
      );
      pdf.paragraph(
        `Direct Physical Store Return Notice: If you physically visit the Seller's store to return a product and the Seller accepts it, you will ONLY receive the amount after deducting Quicky commission (${fmtRs(storeReturnVal)}). Quicky commission is NOT refunded on physical store returns - Quicky commission is reversed ONLY when you return the product via the Quicky app.`,
        7.8,
        [0.45, 0.18, 0.12],
      );
    }
  }

  // Payment Confirmation Block
  pdf.sectionHeading('Payment Details');
  pdf.kvRow('Method', snapshot.payment.methodLabel, 'Confirmation', snapshot.payment.isConfirmed ? 'CONFIRMED' : 'NOT YET PAID');
  if (snapshot.payment.transactionReference || snapshot.payment.paidAt) {
    pdf.kvRow('Transaction Ref', snapshot.payment.transactionReference || '-', 'Paid At', fmtDate(snapshot.payment.paidAt));
  }
  pdf.paragraph(snapshot.payment.note, 8.2, [0.22, 0.27, 0.35]);

  // Compliance & Disclaimer
  if (snapshot.disclaimer) {
    pdf.paragraph(`Note: ${snapshot.disclaimer}`, 7.8, [0.38, 0.42, 0.5]);
  }
  for (const note of snapshot.taxComplianceNotes || []) {
    pdf.paragraph(`Tax Info: ${note}`, 7.5, [0.45, 0.45, 0.52]);
  }

  return pdf.build();
}

const RECEIPT_STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'receipts');

export async function ensureStoredReceiptPdf(
  parentOrderReference: string,
  documentNumber: string,
  snapshot: ReceiptSnapshot,
  forceRegenerate = false,
): Promise<{ relativePath: string; buffer: Buffer }> {
  const safeOrderRef = parentOrderReference.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDocNum = documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(RECEIPT_STORAGE_ROOT, safeOrderRef);
  const fullPath = path.join(dir, `${safeDocNum}.pdf`);
  const relativePath = path.join('storage', 'receipts', safeOrderRef, `${safeDocNum}.pdf`);

  if (!forceRegenerate) {
    try {
      const existing = await fs.readFile(fullPath);
      if (existing.length > 100) {
        return { relativePath, buffer: existing };
      }
    } catch {
      // Generate fresh PDF and persist
    }
  }

  const buffer = generateReceiptPdfBuffer(snapshot);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(fullPath, buffer);
  return { relativePath, buffer };
}
