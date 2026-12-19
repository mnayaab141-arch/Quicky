import { randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { Settings } from '../settings/settings.model.js';
import { Seller } from '../../models/Seller.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { Product } from '../catalog/product.model.js';
import { resolveCategoryCommissionRate } from '../catalog/commissionRates.js';
import { Order } from './order.model.js';
import { computeDirectPhysicalShopReturnRefund } from './returnPolicy.js';
import { OrderDocument, type OrderDocumentType } from './orderReceipt.model.js';
import {
  ensureStoredReceiptPdf,
  type ReceiptSellerSection,
  type ReceiptSnapshot,
  type ReceiptSnapshotItem,
} from './receiptPdf.service.js';

export interface ReceiptActor {
  id: string;
  role: string;
  assignedCity?: string | null;
}

function makeDocNumber(prefix: string, orderRef: string): string {
  const year = new Date().getFullYear();
  const tail = orderRef.replace(/[^A-Z0-9]/gi, '').slice(-4).toUpperCase() || '0000';
  return `${prefix}-${year}-${tail}-${randomInt(1000, 9999)}`;
}

function isRealGstin(val?: string | null): boolean {
  if (!val) return false;
  const clean = val.trim().toUpperCase();
  if (clean === '23AAAAA0000A1Z5') return false; // Never treat placeholder GSTIN as verified
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean);
}

function isRealPan(val?: string | null): boolean {
  if (!val) return false;
  const clean = val.trim().toUpperCase();
  if (clean === 'AAAAA0000A') return false;
  return /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(clean);
}

function formatAddressSnapshot(order: any): string {
  if (order.fulfilmentMethod === 'pickup') return 'Self Pickup at Shop';
  const a = order.address;
  if (!a) return 'Address on file';
  if (a.formattedAddress) return a.formattedAddress;
  return [
    a.houseNumber,
    a.street,
    a.area,
    a.addressLine1,
    a.addressLine2,
    a.locality,
    a.city,
    a.state,
    a.postalCode ? `PIN ${a.postalCode}` : '',
  ]
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join(', ');
}

function formatPaymentMethodLabel(method?: string): string {
  switch (method) {
    case 'cash':
      return 'Cash on Delivery (COD)';
    case 'doorstep_upi':
      return 'UPI at Doorstep';
    case 'razorpay':
      return 'Online Payment (Razorpay)';
    case 'upi':
      return 'Prepaid UPI';
    case 'card':
      return 'Card';
    case 'netbanking':
      return 'Net Banking';
    default:
      return (method || 'Payment').toUpperCase();
  }
}

function evaluatePaymentConfirmation(order: any): {
  isConfirmed: boolean;
  amountPaidPaise: number;
  outstandingPaise: number;
  statusLabel: string;
  transactionReference?: string | undefined;
  paidAt?: string | undefined;
  note: string;
} {
  const total = order.totalPaise || 0;
  const method = order.paymentMethod;
  const status = order.paymentStatus;
  const doorstep = order.doorstepPayment;

  if (status === 'rejected') {
    return {
      isConfirmed: false,
      amountPaidPaise: 0,
      outstandingPaise: total,
      statusLabel: 'Payment Failed / Rejected',
      note: 'Payment was rejected or failed. No payment receipt can be issued.',
    };
  }

  if (status === 'refunded') {
    return {
      isConfirmed: true,
      amountPaidPaise: total,
      outstandingPaise: 0,
      statusLabel: 'Refunded',
      transactionReference: order.razorpay?.paymentId || doorstep?.upiUtr || undefined,
      paidAt: doorstep?.collectedAt ? new Date(doorstep.collectedAt).toISOString() : undefined,
      note: 'Original payment was confirmed and subsequently refunded. See Credit Note / Refund Record for details.',
    };
  }

  if (method === 'cash') {
    const codConfirmed = Boolean(doorstep?.collectedAt) || status === 'confirmed';
    if (!codConfirmed) {
      return {
        isConfirmed: false,
        amountPaidPaise: 0,
        outstandingPaise: total,
        statusLabel: 'Cash on Delivery — Payable at Doorstep',
        note: 'Cash on Delivery order. Amount is NOT paid yet; Quicky Payment Receipt is issued only after Delivery Partner confirms cash collection.',
      };
    }
    const collected = doorstep?.collectedAmountPaise ?? total;
    return {
      isConfirmed: true,
      amountPaidPaise: collected,
      outstandingPaise: Math.max(0, total - collected),
      statusLabel: 'Paid (Cash Collected at Doorstep)',
      transactionReference: doorstep?.remittedReceiptNumber || undefined,
      paidAt: doorstep?.collectedAt ? new Date(doorstep.collectedAt).toISOString() : new Date(order.updatedAt || Date.now()).toISOString(),
      note: 'Cash payment confirmed as collected by the Delivery Partner.',
    };
  }

  if (method === 'doorstep_upi') {
    const upiConfirmed = status === 'confirmed' && Boolean(doorstep?.upiUtr || doorstep?.collectedAt);
    if (!upiConfirmed) {
      return {
        isConfirmed: false,
        amountPaidPaise: 0,
        outstandingPaise: total,
        statusLabel: 'UPI at Doorstep — Pending Verification',
        note: 'Doorstep UPI payment is pending verified confirmation. Payment Receipt will be issued once confirmed.',
      };
    }
    return {
      isConfirmed: true,
      amountPaidPaise: doorstep?.collectedAmountPaise ?? total,
      outstandingPaise: 0,
      statusLabel: 'Paid (Doorstep UPI Verified)',
      transactionReference: doorstep?.upiUtr || undefined,
      paidAt: doorstep?.collectedAt ? new Date(doorstep.collectedAt).toISOString() : new Date(order.updatedAt || Date.now()).toISOString(),
      note: 'Doorstep UPI payment verified and confirmed.',
    };
  }

  // Prepaid (razorpay / upi / card / netbanking)
  const prepaidConfirmed = status === 'confirmed' || Boolean(order.razorpay?.paymentId);
  if (!prepaidConfirmed) {
    return {
      isConfirmed: false,
      amountPaidPaise: 0,
      outstandingPaise: total,
      statusLabel: 'Payment Pending Verification',
      note: 'Prepaid payment is not yet confirmed. Payment Receipt will be generated once payment succeeds.',
    };
  }
  return {
    isConfirmed: true,
    amountPaidPaise: total,
    outstandingPaise: 0,
    statusLabel: 'Paid (Prepaid Confirmed)',
    transactionReference: order.razorpay?.paymentId || order.razorpay?.orderId || undefined,
    paidAt: new Date(order.createdAt || Date.now()).toISOString(),
    note: 'Prepaid online payment confirmed.',
  };
}

function mapVariantLabel(attrs: unknown): string | undefined {
  if (!attrs || typeof attrs !== 'object') return undefined;
  const entries = attrs instanceof Map ? Array.from(attrs.entries()) : Object.entries(attrs as Record<string, unknown>);
  const parts = entries.filter(([, v]) => Boolean(v)).map(([k, v]) => `${k}: ${String(v)}`);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

async function resolveSellerGroups(order: any): Promise<{
  groups: ReceiptSellerSection[];
  taxComplianceNotes: string[];
}> {
  const complianceNotes = new Set<string>();
  const itemsBySeller = new Map<string, any[]>();
  const primarySellerId = order.sellerPickup?.sellerId ? String(order.sellerPickup.sellerId) : 'primary';

  for (const item of order.items || []) {
    const sid = item.sellerId ? String(item.sellerId) : primarySellerId;
    const list = itemsBySeller.get(sid) || [];
    list.push(item);
    itemsBySeller.set(sid, list);
  }

  const subOrderBySeller = new Map<string, any>();
  for (const sub of order.subOrders || []) {
    if (sub.sellerId) subOrderBySeller.set(String(sub.sellerId), sub);
  }

  const realSellerIds = Array.from(itemsBySeller.keys()).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const missingCommProductIds = Array.from(
    new Set(
      (order.items || [])
        .filter((it: any) => it.commissionRatePercent == null || it.commissionPaise == null)
        .map((it: any) => (it.productId ? String(it.productId) : ''))
        .filter((id: string) => mongoose.Types.ObjectId.isValid(id)),
    ),
  );
  const [sellerProfiles, sellerApps, sellerUsers, fallbackProducts] = await Promise.all([
    realSellerIds.length ? Seller.find({ userId: { $in: realSellerIds } }).lean() : Promise.resolve([]),
    realSellerIds.length
      ? SellerApplication.find({ sellerId: { $in: realSellerIds }, status: 'approved' }).sort({ reviewedAt: -1 }).lean()
      : Promise.resolve([]),
    realSellerIds.length
      ? User.find({ _id: { $in: realSellerIds } }).select('name phoneE164 assignedCity').lean()
      : Promise.resolve([]),
    missingCommProductIds.length
      ? Product.find({ _id: { $in: missingCommProductIds } }).select('categoryId subcategoryId').lean()
      : Promise.resolve([]),
  ]);

  const productCatMap = new Map<string, { categoryId?: string; subcategoryId?: string }>();
  for (const prod of fallbackProducts as any[]) {
    productCatMap.set(String(prod._id), { categoryId: prod.categoryId, subcategoryId: prod.subcategoryId });
  }

  const profileMap = new Map<string, any>();
  for (const sp of sellerProfiles as any[]) {
    if (sp.userId) profileMap.set(String(sp.userId), sp);
  }
  const appMap = new Map<string, any>();
  for (const app of sellerApps as any[]) {
    const sid = app.sellerId ? String(app.sellerId) : '';
    if (sid && !appMap.has(sid)) appMap.set(sid, app);
  }
  const userMap = new Map<string, any>();
  for (const u of sellerUsers as any[]) {
    userMap.set(String(u._id), u);
  }

  const groups: ReceiptSellerSection[] = [];
  for (const [sid, rawItems] of itemsBySeller.entries()) {
    const sub = subOrderBySeller.get(sid);
    const sp = profileMap.get(sid);
    const app = appMap.get(sid);
    const u = userMap.get(sid);
    const pickupMatch = order.sellerPickup && String(order.sellerPickup.sellerId || '') === sid ? order.sellerPickup : null;

    const shopName =
      sub?.sellerName ||
      sp?.shgName ||
      app?.shgName ||
      pickupMatch?.sellerName ||
      u?.name ||
      'Quicky Local Seller';

    const address =
      sub?.shopAddress ||
      sp?.registeredAddress ||
      app?.pickupAddress ||
      pickupMatch?.address ||
      undefined;

    const phone = pickupMatch?.phoneE164 || app?.phoneE164 || u?.phoneE164 || undefined;

    const rawGstin = sp?.taxDetails?.gstin || pickupMatch?.gstin;
    const verifiedGstin = isRealGstin(rawGstin) ? String(rawGstin).trim().toUpperCase() : undefined;
    const hasGst = Boolean(verifiedGstin && (sp?.taxDetails?.hasGst || pickupMatch?.hasGst));

    const rawEnrolment = sp?.taxDetails?.enrolmentId || pickupMatch?.enrolmentId;
    const enrolmentId = rawEnrolment && rawEnrolment !== 'ENR-MP-470661-0012' ? String(rawEnrolment).trim() : undefined;

    const rawPan = sp?.taxDetails?.panNumber || pickupMatch?.panNumber;
    const panNumber = isRealPan(rawPan) ? String(rawPan).trim().toUpperCase() : undefined;

    const mappedItems: ReceiptSnapshotItem[] = rawItems.map((it) => {
      const cgst = hasGst ? (it.cgstPaise || 0) : 0;
      const sgst = hasGst ? (it.sgstPaise || 0) : 0;
      const igst = hasGst ? (it.igstPaise || 0) : 0;
      const prodCat = it.productId ? productCatMap.get(String(it.productId)) : undefined;
      const resolvedRate =
        it.commissionRatePercent != null
          ? Number(it.commissionRatePercent)
          : resolveCategoryCommissionRate(
              it.commissionCategoryKey || it.policySnapshot?.categoryId || prodCat?.categoryId,
              it.policySnapshot?.subcategoryId || prodCat?.subcategoryId,
            ) ?? 10;
      const rawCommissionPaise =
        it.commissionPaise != null
          ? Number(it.commissionPaise)
          : Math.round(((it.lineTotalPaise || 0) * resolvedRate) / 100);
      const physicalReturnCalc = computeDirectPhysicalShopReturnRefund(it.lineTotalPaise || 0, rawCommissionPaise);
      const commissionPaise = physicalReturnCalc.quickyCommissionRetainedPaise;
      const amountBeforeCommissionPaise = physicalReturnCalc.refundableAmountPaise;
      return {
        productName: it.productName,
        variantLabel: mapVariantLabel(it.variantAttributes),
        sku: it.sku || undefined,
        hsnCode: it.hsnCode || undefined,
        quantity: it.quantity,
        unitPricePaise: it.unitPricePaise,
        discountPaise: 0,
        gstRate: hasGst ? (it.gstRate || 0) : 0,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        lineTotalPaise: it.lineTotalPaise,
        amountBeforeCommissionPaise,
        commissionRatePercent: resolvedRate,
        commissionPaise,
        sellerNetPayablePaise: amountBeforeCommissionPaise,
        physicalStoreReturnRefundPaise: physicalReturnCalc.refundableAmountPaise,
      };
    });

    const subtotalPaise = mappedItems.reduce((sum, it) => sum + it.lineTotalPaise, 0);
    const taxPaise = mappedItems.reduce((sum, it) => sum + it.cgstPaise + it.sgstPaise + it.igstPaise, 0);
    const totalCommissionPaise = mappedItems.reduce((sum, it) => sum + (it.commissionPaise || 0), 0);
    const totalBeforeCommissionPaise = mappedItems.reduce((sum, it) => sum + (it.amountBeforeCommissionPaise || 0), 0);
    const totalSellerNetPayablePaise = mappedItems.reduce((sum, it) => sum + (it.sellerNetPayablePaise || 0), 0);
    const totalPhysicalStoreReturnRefundPaise = mappedItems.reduce(
      (sum, it) => sum + (it.physicalStoreReturnRefundPaise ?? it.amountBeforeCommissionPaise ?? 0),
      0,
    );

    let taxStatusLabel = 'Non-GST Small Supplier (Bill of Supply)';
    if (hasGst) {
      taxStatusLabel = `GST Registered (${verifiedGstin})`;
    } else if (enrolmentId) {
      taxStatusLabel = `Non-GST Enrolment (${enrolmentId})`;
    } else {
      taxStatusLabel = 'GST Registration Not Configured';
      complianceNotes.add(
        `Seller "${shopName}" has no verified GSTIN configured; issued as Seller Bill of Supply without fabricated tax charges (review with CA if GST applies).`,
      );
    }

    groups.push({
      sellerId: sid,
      subOrderId: sub?._id ? String(sub._id) : undefined,
      shopName,
      address,
      phone,
      hasGst,
      gstin: verifiedGstin,
      enrolmentId,
      panNumber,
      taxStatusLabel,
      subtotalPaise,
      taxPaise,
      totalBeforeCommissionPaise,
      totalCommissionPaise,
      totalSellerNetPayablePaise,
      totalPhysicalStoreReturnRefundPaise,
      items: mappedItems,
    });
  }

  return { groups, taxComplianceNotes: Array.from(complianceNotes) };
}

export async function ensureOrderDocuments(orderId: string) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  const [settings, existingDocs] = await Promise.all([
    Settings.findOne({ key: 'global' }).lean(),
    OrderDocument.find({ orderId: order._id }).sort({ issuedAt: 1 }).lean(),
  ]);

  const byKey = new Map<string, any>();
  for (const d of existingDocs) {
    byKey.set(`${d.documentType}:${d.sellerId ? String(d.sellerId) : 'ORDER'}`, d);
  }

  const { groups, taxComplianceNotes } = await resolveSellerGroups(order);
  const paymentEval = evaluatePaymentConfirmation(order);
  const city = order.address?.city || order.sellerPickup?.city || undefined;

  const brand = {
    name: 'Quicky',
    supportPhone: (settings as any)?.phone || process.env.QUICKY_SUPPORT_PHONE || '+91 76270-49855',
    supportEmail: process.env.QUICKY_SUPPORT_EMAIL || 'support@quickyhub.in',
    address: (settings as any)?.address || undefined,
  };

  const baseOrderInfo = {
    orderReference: order.orderReference,
    placedAt: new Date(order.createdAt || Date.now()).toISOString(),
    customerName: order.address?.name || order.customerName,
    customerPhone: order.customerPhoneE164,
    deliveryAddress: formatAddressSnapshot(order),
    fulfilmentMethod: order.fulfilmentMethod,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    orderStatus: order.fulfilmentStatus,
  };

  const totalCgstPaise = groups.reduce((s, g) => s + g.items.reduce((a, i) => a + i.cgstPaise, 0), 0);
  const totalSgstPaise = groups.reduce((s, g) => s + g.items.reduce((a, i) => a + i.sgstPaise, 0), 0);
  const totalIgstPaise = groups.reduce((s, g) => s + g.items.reduce((a, i) => a + i.igstPaise, 0), 0);
  const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
  const totalOrderBeforeCommissionPaise = groups.reduce((s, g) => s + (g.totalBeforeCommissionPaise ?? 0), 0);
  const totalOrderCommissionPaise = groups.reduce((s, g) => s + (g.totalCommissionPaise ?? 0), 0);
  const totalOrderSellerNetPayablePaise = groups.reduce((s, g) => s + (g.totalSellerNetPayablePaise ?? 0), 0);
  const totalOrderPhysicalStoreReturnRefundPaise = groups.reduce(
    (s, g) => s + (g.totalPhysicalStoreReturnRefundPaise ?? g.totalBeforeCommissionPaise ?? 0),
    0,
  );

  const createdDocs: any[] = [];

  // 1. Separate Seller-wise Tax Invoice or Bill of Supply (one per Seller — NEVER combined)
  for (const group of groups) {
    const docType: OrderDocumentType = group.hasGst ? 'SELLER_TAX_INVOICE' : 'SELLER_BILL_OF_SUPPLY';
    const sellerObjId = mongoose.Types.ObjectId.isValid(group.sellerId)
      ? new mongoose.Types.ObjectId(group.sellerId)
      : null;
    const key = `${docType}:${sellerObjId ? String(sellerObjId) : 'ORDER'}`;
    const existing = byKey.get(key);

    if (existing) {
      group.documentNumber = existing.documentNumber;
      group.documentType = existing.documentType;
      const snap = existing.snapshot as ReceiptSnapshot | undefined;
      const hasLegacyPhysicalReturnPolicy = Boolean(snap?.disclaimer?.includes('(including Quicky commission)'));
      const missingComm =
        !snap?.summary ||
        snap.summary.totalCommissionPaise == null ||
        snap.summary.totalPhysicalStoreReturnRefundPaise == null ||
        hasLegacyPhysicalReturnPolicy ||
        Boolean(snap.seller?.items?.some((it) => it.commissionPaise == null || it.amountBeforeCommissionPaise == null));
      if (missingComm && snap) {
        const upgraded: ReceiptSnapshot = {
          ...snap,
          seller: { ...(snap.seller || group), ...group, documentNumber: existing.documentNumber, documentType: existing.documentType },
          summary: {
            ...snap.summary,
            totalBeforeCommissionPaise: group.totalBeforeCommissionPaise,
            totalCommissionPaise: group.totalCommissionPaise,
            totalSellerNetPayablePaise: group.totalSellerNetPayablePaise,
            totalPhysicalStoreReturnRefundPaise: group.totalPhysicalStoreReturnRefundPaise,
          },
          disclaimer: group.hasGst
            ? 'Seller-issued Tax Invoice for goods supplied by this Seller only. Quicky commission is disclosed product-wise and deducted from Seller settlement. Direct Physical Store Return: If the Customer physically visits your store to return a product and you accept it, refund only the amount after deducting Quicky commission. Quicky commission is reversed only when the product is returned via the Quicky app.'
            : 'Seller-issued Bill of Supply for non-GST goods supplied by this Seller only. Quicky commission is disclosed product-wise and deducted from Seller settlement. Direct Physical Store Return: If the Customer physically visits your store to return a product and you accept it, refund only the amount after deducting Quicky commission. Quicky commission is reversed only when the product is returned via the Quicky app.',
        };
        const { relativePath, buffer } = await ensureStoredReceiptPdf(order.orderReference, existing.documentNumber, upgraded, true);
        await OrderDocument.updateOne(
          { _id: existing._id },
          { $set: { snapshot: upgraded, pdfStoragePath: relativePath, pdfSizeBytes: buffer.length } },
        );
      }
      continue;
    }

    const docNumber = makeDocNumber(group.hasGst ? 'QKY-INV' : 'QKY-BOS', order.orderReference);
    const issuedAt = new Date();
    group.documentNumber = docNumber;
    group.documentType = docType;

    const snapshot: ReceiptSnapshot = {
      documentNumber: docNumber,
      documentType: docType,
      documentTitle: group.hasGst ? 'Seller Tax Invoice' : 'Seller Bill of Supply',
      documentSubtitle: group.hasGst
        ? `Issued on behalf of ${group.shopName} (GSTIN: ${group.gstin})`
        : `Issued on behalf of ${group.shopName} (Non-GST Supplier)`,
      issuedAt: issuedAt.toISOString(),
      brand,
      order: baseOrderInfo,
      seller: { ...group },
      summary: {
        subtotalPaise: group.subtotalPaise,
        totalBeforeCommissionPaise: group.totalBeforeCommissionPaise,
        totalCommissionPaise: group.totalCommissionPaise,
        totalSellerNetPayablePaise: group.totalSellerNetPayablePaise,
        totalPhysicalStoreReturnRefundPaise: group.totalPhysicalStoreReturnRefundPaise,
        totalDiscountPaise: 0,
        totalTaxPaise: group.taxPaise,
        cgstPaise: group.items.reduce((a, i) => a + i.cgstPaise, 0),
        sgstPaise: group.items.reduce((a, i) => a + i.sgstPaise, 0),
        igstPaise: group.items.reduce((a, i) => a + i.igstPaise, 0),
        deliveryFeePaise: 0,
        otherChargesPaise: 0,
        totalPayablePaise: group.subtotalPaise,
        amountPaidPaise: paymentEval.isConfirmed ? group.subtotalPaise : 0,
        outstandingPaise: paymentEval.isConfirmed ? 0 : group.subtotalPaise,
      },
      payment: {
        methodLabel: formatPaymentMethodLabel(order.paymentMethod),
        statusLabel: paymentEval.statusLabel,
        isConfirmed: paymentEval.isConfirmed,
        transactionReference: paymentEval.transactionReference,
        paidAt: paymentEval.paidAt,
        note: paymentEval.note,
      },
      disclaimer: group.hasGst
        ? 'Seller-issued Tax Invoice for goods supplied by this Seller only. Quicky commission is disclosed product-wise and deducted from Seller settlement. Direct Physical Store Return: If the Customer physically visits your store to return a product and you accept it, refund only the amount after deducting Quicky commission. Quicky commission is reversed only when the product is returned via the Quicky app.'
        : 'Seller-issued Bill of Supply for non-GST goods supplied by this Seller only. Quicky commission is disclosed product-wise and deducted from Seller settlement. Direct Physical Store Return: If the Customer physically visits your store to return a product and you accept it, refund only the amount after deducting Quicky commission. Quicky commission is reversed only when the product is returned via the Quicky app.',
      taxComplianceNotes: taxComplianceNotes.filter((n) => n.includes(group.shopName)),
    };

    const { relativePath, buffer } = await ensureStoredReceiptPdf(order.orderReference, docNumber, snapshot);
    const created = await OrderDocument.create({
      orderId: order._id,
      parentOrderReference: order.orderReference,
      subOrderId: group.subOrderId && mongoose.Types.ObjectId.isValid(group.subOrderId)
        ? new mongoose.Types.ObjectId(group.subOrderId)
        : null,
      sellerId: sellerObjId,
      customerId: order.customerId,
      ...(city ? { city } : {}),
      documentNumber: docNumber,
      documentType: docType,
      documentTitle: snapshot.documentTitle,
      issuedAt,
      snapshot,
      pdfStoragePath: relativePath,
      pdfSizeBytes: buffer.length,
    });
    createdDocs.push(created.toObject());
    byKey.set(key, created.toObject());
  }

  // 2. Consolidated Quicky Order Receipt (one per Parent Order)
  const existingOrderReceipt = byKey.get('ORDER_RECEIPT:ORDER');
  if (existingOrderReceipt) {
    const snap = existingOrderReceipt.snapshot as ReceiptSnapshot | undefined;
    const hasLegacyPhysicalReturnPolicy = Boolean(snap?.disclaimer?.includes('(including Quicky commission)'));
    const missingComm =
      !snap?.summary ||
      snap.summary.totalCommissionPaise == null ||
      snap.summary.totalPhysicalStoreReturnRefundPaise == null ||
      hasLegacyPhysicalReturnPolicy ||
      Boolean(
        snap.sellers?.some((s) =>
          s.items?.some((it) => it.commissionPaise == null || it.amountBeforeCommissionPaise == null),
        ),
      );
    if (missingComm && snap) {
      const upgraded: ReceiptSnapshot = {
        ...snap,
        sellers: groups,
        summary: {
          ...snap.summary,
          totalBeforeCommissionPaise: totalOrderBeforeCommissionPaise,
          totalCommissionPaise: totalOrderCommissionPaise,
          totalSellerNetPayablePaise: totalOrderSellerNetPayablePaise,
          totalPhysicalStoreReturnRefundPaise: totalOrderPhysicalStoreReturnRefundPaise,
        },
        disclaimer:
          'Quicky commission is displayed separately per product for transparency. It is included in the final amount paid by the Customer and is not charged a second time. Direct Physical Store Return: If you physically visit the store to return a product, you will only receive the amount after deducting Quicky commission. Quicky commission is reversed only when you return the product via the Quicky app.',
      };
      const { relativePath, buffer } = await ensureStoredReceiptPdf(
        order.orderReference,
        existingOrderReceipt.documentNumber,
        upgraded,
        true,
      );
      await OrderDocument.updateOne(
        { _id: existingOrderReceipt._id },
        { $set: { snapshot: upgraded, pdfStoragePath: relativePath, pdfSizeBytes: buffer.length } },
      );
    }
  } else {
    const docNumber = makeDocNumber('QKY-RCP', order.orderReference);
    const issuedAt = new Date();
    const snapshot: ReceiptSnapshot = {
      documentNumber: docNumber,
      documentType: 'ORDER_RECEIPT',
      documentTitle: 'Quicky Order Receipt',
      documentSubtitle: 'Consolidated Customer Bill & Product-wise Commission Disclosure',
      issuedAt: issuedAt.toISOString(),
      brand,
      order: baseOrderInfo,
      sellers: groups,
      summary: {
        subtotalPaise: order.subtotalPaise,
        totalBeforeCommissionPaise: totalOrderBeforeCommissionPaise,
        totalCommissionPaise: totalOrderCommissionPaise,
        totalSellerNetPayablePaise: totalOrderSellerNetPayablePaise,
        totalPhysicalStoreReturnRefundPaise: totalOrderPhysicalStoreReturnRefundPaise,
        totalDiscountPaise: 0,
        totalTaxPaise,
        cgstPaise: totalCgstPaise,
        sgstPaise: totalSgstPaise,
        igstPaise: totalIgstPaise,
        deliveryFeePaise: order.deliveryFeePaise,
        deliverySlabLabel: order.deliveryPricingSnapshot?.applicableSlabLabel || undefined,
        otherChargesPaise: 0,
        totalPayablePaise: order.totalPaise,
        amountPaidPaise: paymentEval.amountPaidPaise,
        outstandingPaise: paymentEval.outstandingPaise,
      },
      payment: {
        methodLabel: formatPaymentMethodLabel(order.paymentMethod),
        statusLabel: paymentEval.statusLabel,
        isConfirmed: paymentEval.isConfirmed,
        transactionReference: paymentEval.transactionReference,
        paidAt: paymentEval.paidAt,
        note: paymentEval.note,
      },
      disclaimer:
        'Quicky commission is displayed separately per product for transparency. It is included in the final amount paid by the Customer and is not charged a second time. Direct Physical Store Return: If you physically visit the store to return a product, you will only receive the amount after deducting Quicky commission. Quicky commission is reversed only when you return the product via the Quicky app.',
      taxComplianceNotes,
    };

    const { relativePath, buffer } = await ensureStoredReceiptPdf(order.orderReference, docNumber, snapshot);
    const created = await OrderDocument.create({
      orderId: order._id,
      parentOrderReference: order.orderReference,
      sellerId: null,
      customerId: order.customerId,
      ...(city ? { city } : {}),
      documentNumber: docNumber,
      documentType: 'ORDER_RECEIPT',
      documentTitle: snapshot.documentTitle,
      issuedAt,
      snapshot,
      pdfStoragePath: relativePath,
      pdfSizeBytes: buffer.length,
    });
    createdDocs.push(created.toObject());
    byKey.set('ORDER_RECEIPT:ORDER', created.toObject());
  }

  // 3. Quicky Payment Receipt (ONLY when payment is genuinely confirmed!)
  if (paymentEval.isConfirmed && !byKey.has('PAYMENT_RECEIPT:ORDER')) {
    const docNumber = makeDocNumber('QKY-PAY', order.orderReference);
    const issuedAt = new Date();
    const snapshot: ReceiptSnapshot = {
      documentNumber: docNumber,
      documentType: 'PAYMENT_RECEIPT',
      documentTitle: 'Quicky Payment Receipt',
      documentSubtitle: 'Official Payment Confirmation Record',
      issuedAt: issuedAt.toISOString(),
      brand,
      order: baseOrderInfo,
      summary: {
        subtotalPaise: order.subtotalPaise,
        totalDiscountPaise: 0,
        totalTaxPaise,
        cgstPaise: totalCgstPaise,
        sgstPaise: totalSgstPaise,
        igstPaise: totalIgstPaise,
        deliveryFeePaise: order.deliveryFeePaise,
        deliverySlabLabel: order.deliveryPricingSnapshot?.applicableSlabLabel || undefined,
        otherChargesPaise: 0,
        totalPayablePaise: order.totalPaise,
        amountPaidPaise: paymentEval.amountPaidPaise,
        outstandingPaise: paymentEval.outstandingPaise,
      },
      payment: {
        methodLabel: formatPaymentMethodLabel(order.paymentMethod),
        statusLabel: paymentEval.statusLabel,
        isConfirmed: true,
        transactionReference: paymentEval.transactionReference,
        paidAt: paymentEval.paidAt,
        note: paymentEval.note,
      },
      disclaimer: 'Confirms receipt of payment against this Quicky Parent Order ID. This is a payment receipt and not a Seller Tax Invoice.',
      taxComplianceNotes: [],
    };

    const { relativePath, buffer } = await ensureStoredReceiptPdf(order.orderReference, docNumber, snapshot);
    const created = await OrderDocument.create({
      orderId: order._id,
      parentOrderReference: order.orderReference,
      sellerId: null,
      customerId: order.customerId,
      ...(city ? { city } : {}),
      documentNumber: docNumber,
      documentType: 'PAYMENT_RECEIPT',
      documentTitle: snapshot.documentTitle,
      issuedAt,
      snapshot,
      pdfStoragePath: relativePath,
      pdfSizeBytes: buffer.length,
    });
    createdDocs.push(created.toObject());
    byKey.set('PAYMENT_RECEIPT:ORDER', created.toObject());
  }

  // 4. Credit Note / Refund Adjustment Document (ONLY when cancelled or return/refund applies — preserves originals!)
  const hasCancellationOrRefund =
    order.fulfilmentStatus === 'cancelled' ||
    order.paymentStatus === 'refunded' ||
    Boolean(
      order.returnRequest &&
        ['accepted', 'partner_assigned', 'picked_up', 'delivered_to_seller', 'ready_for_refund', 'refund_completed'].includes(
          order.returnRequest.status,
        ),
    );

  if (hasCancellationOrRefund && !byKey.has('CREDIT_NOTE_REFUND:ORDER')) {
    const docNumber = makeDocNumber('QKY-CRN', order.orderReference);
    const issuedAt = new Date();
    const refundObj = order.returnRequest?.refund;
    const isReturn = Boolean(order.returnRequest);
    const affectedItems: ReceiptSnapshotItem[] = groups.flatMap((g) => g.items);
    const refundAmountPaise =
      refundObj?.refundAmountPaise ??
      (paymentEval.isConfirmed ? paymentEval.amountPaidPaise : 0);
    const deductionAmountPaise = refundObj?.deductionAmountPaise ?? 0;

    const snapshot: ReceiptSnapshot = {
      documentNumber: docNumber,
      documentType: 'CREDIT_NOTE_REFUND',
      documentTitle: 'Credit Note / Refund Record',
      documentSubtitle: isReturn ? 'Return & Refund Adjustment (Original Receipt Preserved)' : 'Order Cancellation & Refund Record',
      issuedAt: issuedAt.toISOString(),
      brand,
      order: baseOrderInfo,
      summary: {
        subtotalPaise: order.subtotalPaise,
        totalDiscountPaise: 0,
        totalTaxPaise,
        cgstPaise: totalCgstPaise,
        sgstPaise: totalSgstPaise,
        igstPaise: totalIgstPaise,
        deliveryFeePaise: order.deliveryFeePaise,
        otherChargesPaise: 0,
        totalPayablePaise: order.totalPaise,
        amountPaidPaise: paymentEval.amountPaidPaise,
        outstandingPaise: 0,
      },
      payment: {
        methodLabel: formatPaymentMethodLabel(order.paymentMethod),
        statusLabel: paymentEval.statusLabel,
        isConfirmed: paymentEval.isConfirmed,
        transactionReference: paymentEval.transactionReference,
        paidAt: paymentEval.paidAt,
        note: paymentEval.note,
      },
      refund: {
        type: isReturn ? 'Return Credit Note / Refund' : 'Cancellation Adjustment',
        reason: order.returnRequest?.reasonText || order.cancellationReason || 'Order cancelled / returned',
        status:
          order.returnRequest?.status === 'refund_completed' || order.paymentStatus === 'refunded'
            ? 'Refund Completed'
            : paymentEval.isConfirmed
              ? 'Refund Pending Processing'
              : 'Cancelled — No Payment Collected',
        refundAmountPaise,
        deductionAmountPaise,
        transactionReference: refundObj?.transactionReference || undefined,
        processedAt: refundObj?.processedAt ? new Date(refundObj.processedAt).toISOString() : undefined,
        affectedItems,
      },
      disclaimer: 'Issued as an adjustment/credit record against the original order for an in-app return/cancellation. Quicky commission reversal applies strictly to returns processed via the Quicky app. Original issued invoices and receipts are preserved unchanged.',
      taxComplianceNotes: [],
    };

    const { relativePath, buffer } = await ensureStoredReceiptPdf(order.orderReference, docNumber, snapshot);
    const created = await OrderDocument.create({
      orderId: order._id,
      parentOrderReference: order.orderReference,
      sellerId: null,
      customerId: order.customerId,
      ...(city ? { city } : {}),
      documentNumber: docNumber,
      documentType: 'CREDIT_NOTE_REFUND',
      documentTitle: snapshot.documentTitle,
      issuedAt,
      snapshot,
      pdfStoragePath: relativePath,
      pdfSizeBytes: buffer.length,
    });
    createdDocs.push(created.toObject());
    byKey.set('CREDIT_NOTE_REFUND:ORDER', created.toObject());
  }

  const allDocs = await OrderDocument.find({ orderId: order._id }).sort({ issuedAt: 1 }).lean();
  return {
    order,
    documents: allDocs,
    newlyGeneratedCount: createdDocs.length,
    paymentReceiptEligible: paymentEval.isConfirmed,
    paymentStatusNote: paymentEval.note,
    taxComplianceNotes,
  };
}

function assertActorCanAccessOrder(order: any, actor: ReceiptActor) {
  if (actor.role === 'super_admin' || actor.role === 'admin') return;
  // Any signed-in user (customer, seller, delivery_partner, city_admin) who placed this order can always access its receipts
  if (String(order.customerId || '') === actor.id) return;
  if (actor.role === 'customer') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to access another customer’s receipts.');
  }
  if (actor.role === 'city_admin') {
    const adminCity = (actor.assignedCity || '').trim().toLowerCase();
    const orderCities = [order.address?.city, order.sellerPickup?.city]
      .filter(Boolean)
      .map((c: string) => c.trim().toLowerCase());
    if (!adminCity || (orderCities.length > 0 && !orderCities.includes(adminCity))) {
      throw new AppError(403, 'CITY_SCOPE_MISMATCH', 'This order does not belong to your assigned District.');
    }
    return;
  }
  if (actor.role === 'seller') {
    const involved =
      String(order.sellerPickup?.sellerId || '') === actor.id ||
      (order.items || []).some((i: any) => String(i.sellerId || '') === actor.id) ||
      (order.subOrders || []).some((s: any) => String(s.sellerId || '') === actor.id);
    if (!involved) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to access documents for this order.');
    }
    return;
  }
  throw new AppError(403, 'FORBIDDEN', 'Role not authorized to view order receipts.');
}

export async function getAuthorizedOrderDocuments(orderId: string, actor: ReceiptActor) {
  const result = await ensureOrderDocuments(orderId);
  assertActorCanAccessOrder(result.order, actor);

  const isOrderBuyer = String(result.order.customerId || '') === actor.id;
  const visibleDocs =
    actor.role === 'seller' && !isOrderBuyer
      ? result.documents.filter((d) => d.sellerId && String(d.sellerId) === actor.id)
      : result.documents;

  await AuditLog.create([
    {
      actorType: 'user',
      actorId: actor.id,
      action: result.newlyGeneratedCount > 0 ? 'ORDER_RECEIPTS_GENERATED_AND_VIEWED' : 'ORDER_RECEIPTS_VIEWED',
      resourceType: 'order_document',
      resourceId: String(result.order._id),
      metadata: {
        orderReference: result.order.orderReference,
        role: actor.role,
        documentCount: visibleDocs.length,
        newlyGeneratedCount: result.newlyGeneratedCount,
      },
    },
  ]);

  return {
    orderId: String(result.order._id),
    orderReference: result.order.orderReference,
    paymentReceiptEligible: result.paymentReceiptEligible,
    paymentStatusNote: result.paymentStatusNote,
    taxComplianceNotes: result.taxComplianceNotes,
    documents: visibleDocs,
  };
}

export async function getAuthorizedReceiptPdf(orderId: string, docId: string, actor: ReceiptActor) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  assertActorCanAccessOrder(order, actor);

  const doc = await OrderDocument.findOne({ _id: docId, orderId: order._id }).lean();
  if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Receipt document not found.');
  const isOrderBuyer = String(order.customerId || '') === actor.id;
  if (actor.role === 'seller' && !isOrderBuyer && String(doc.sellerId || '') !== actor.id) {
    throw new AppError(403, 'FORBIDDEN', 'Sellers can only access their own invoices.');
  }

  let effectiveSnapshot = doc.snapshot as ReceiptSnapshot;
  let forceRegen = false;
  if (
    ['ORDER_RECEIPT', 'SELLER_TAX_INVOICE', 'SELLER_BILL_OF_SUPPLY'].includes(doc.documentType) &&
    effectiveSnapshot?.summary?.totalCommissionPaise == null
  ) {
    await ensureOrderDocuments(orderId);
    const refreshed = await OrderDocument.findOne({ _id: docId, orderId: order._id }).lean();
    if (refreshed?.snapshot) {
      effectiveSnapshot = refreshed.snapshot as ReceiptSnapshot;
      forceRegen = true;
    }
  }

  const { buffer } = await ensureStoredReceiptPdf(
    doc.parentOrderReference,
    doc.documentNumber,
    effectiveSnapshot,
    forceRegen,
  );

  await AuditLog.create([
    {
      actorType: 'user',
      actorId: actor.id,
      action: 'ORDER_RECEIPT_PDF_ACCESSED',
      resourceType: 'order_document',
      resourceId: String(doc._id),
      metadata: {
        orderReference: doc.parentOrderReference,
        documentNumber: doc.documentNumber,
        documentType: doc.documentType,
        role: actor.role,
      },
    },
  ]);

  return {
    filename: `${doc.documentNumber}.pdf`,
    buffer,
  };
}
