import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  Info,
  Landmark,
  MapPin,
  Package,
  RotateCcw,
  Store,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { api, resolveProductImageUrl } from './api';
import type {
  CityAdminDeliveryPartner,
  CityAdminOrder,
  CustomerBankAccount,
  Order,
  OrderReturnRequest,
  PartnerSettlementsResponse,
  ReturnFaultAttribution,
  ReturnReasonCode,
  SellerSettlementsResponse,
  SuperAdminSettlementsLedgerResponse,
} from './types';

function formatRupees(paise: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const SAMPLE_BOX_IMAGES = [
  '/images/products/bamboo-tokri.jpg',
  '/images/products/terracotta-diya.jpg',
];

const SAMPLE_FAULT_IMAGES = [
  '/images/products/chanderi-silk-saree.jpg',
  '/images/products/zardozi-clutch.jpg',
];

const DEFAULT_SELLER_5_ANGLES = [
  { label: 'Angle 1 · Front Catalog View', url: '/images/products/chanderi-silk-saree.jpg' },
  { label: 'Angle 2 · Back / Weave Detail', url: '/images/products/zardozi-clutch.jpg' },
  { label: 'Angle 3 · Border & Craftsmanship', url: '/images/products/bamboo-tokri.jpg' },
  { label: 'Angle 4 · Inner Protective Wrap', url: '/images/products/terracotta-diya.jpg' },
  { label: 'Angle 5 · Sealed Outer Box', url: '/images/products/multani-mitti-soap.jpg' },
];

const REVERSE_TIMELINE_STEPS = [
  { key: 'return_requested', label: 'Return Requested' },
  { key: 'under_city_admin_review', label: 'Under City Admin Review' },
  { key: 'return_accepted', label: 'Approved' },
  { key: 'return_partner_assigned', label: 'Return Pickup Assigned' },
  { key: 'return_picked_up', label: 'Return Picked Up' },
  { key: 'return_delivered_to_seller', label: 'Delivered to Seller' },
  { key: 'seller_received', label: 'Seller Received' },
  { key: 'city_admin_final_verification', label: 'City Admin Final Verification' },
  { key: 'ready_for_refund', label: 'Refund Approved' },
  { key: 'refund_completed', label: 'Refund Processed by Super Admin' },
] as const;

function getReturnRequestStepIndex(rr: OrderReturnRequest): number {
  const st = rr.status;
  if (st === 'requested') return 1; // Return Requested done, currently Under City Admin Review
  if (st === 'accepted') return 2;
  if (st === 'partner_assigned') return 3;
  if (st === 'picked_up') return 4;
  if (st === 'seller_refused') return 5;
  if (st === 'delivered_to_seller') {
    return rr.sellerReceiptConfirmed ? 7 : 5;
  }
  if (st === 'ready_for_refund') return 8;
  if (st === 'refund_completed') return 9;
  return -1;
}

const INTERNAL_VARIANT_ATTR_KEYS = new Set(['sellingprice', 'mrp', 'baseprice']);

function getReturnRequestsList(order: { returnRequests?: OrderReturnRequest[]; returnRequest?: OrderReturnRequest }): OrderReturnRequest[] {
  if (Array.isArray(order.returnRequests) && order.returnRequests.length > 0) {
    return order.returnRequests;
  }
  if (order.returnRequest?.status) {
    return [order.returnRequest];
  }
  return [];
}

function formatVariantSummary(attrs?: Record<string, string>): string {
  if (!attrs) return '';
  return Object.entries(attrs)
    .filter(([k, v]) => Boolean(v) && !INTERNAL_VARIANT_ATTR_KEYS.has(k.toLowerCase()))
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');
}

const RETURN_UI_COPY = {
  en: {
    returnProduct: 'Return Product',
    selectProductHeading: 'Select a Product from This Order',
    selectProductSub: 'Each product has its own return eligibility and creates a separate Return Request. Full purchased quantity must be returned together.',
    returnAvailable: 'Return Available',
    returnNotAvailable: 'Return Not Available',
    selectProductToReturn: 'Select Product to Return',
    reportProblem: 'Report a Problem',
    alreadyRequested: 'Already Requested',
    returnSubmitted: 'Return Request Submitted',
    returnOffNote: 'Ordinary returns are not available for this product. You can still report a wrong, damaged, defective, expired, missing-quantity, or materially different item.',
    fullQtyNote: 'Full purchased quantity required',
    backToProducts: 'Choose Another Product',
    returnHistoryHeading: 'Return Requests & Refund History',
    windowClosed: 'Return Window Closed',
  },
  hi: {
    returnProduct: 'उत्पाद वापस करें',
    selectProductHeading: 'इस ऑर्डर से उत्पाद चुनें',
    selectProductSub: 'प्रत्येक उत्पाद की अपनी रिटर्न पात्रता है और अलग रिटर्न अनुरोध बनता है। खरीदी गई पूरी मात्रा एक साथ वापस करनी होगी।',
    returnAvailable: 'रिटर्न उपलब्ध',
    returnNotAvailable: 'रिटर्न उपलब्ध नहीं',
    selectProductToReturn: 'रिटर्न के लिए उत्पाद चुनें',
    reportProblem: 'समस्या रिपोर्ट करें',
    alreadyRequested: 'पहले से अनुरोधित',
    returnSubmitted: 'रिटर्न अनुरोध सबमिट किया गया',
    returnOffNote: 'इस उत्पाद के लिए सामान्य रिटर्न उपलब्ध नहीं है। यदि उत्पाद गलत, क्षतिग्रस्त, खराब, एक्सपायर्ड, कम मात्रा या विवरण से अलग है तो आप समस्या रिपोर्ट कर सकते हैं।',
    fullQtyNote: 'खरीदी गई पूरी मात्रा आवश्यक है',
    backToProducts: 'दूसरा उत्पाद चुनें',
    returnHistoryHeading: 'रिटर्न अनुरोध और रिफंड इतिहास',
    windowClosed: 'रिटर्न समय समाप्त',
  },
} as const;

/* ============================================================================
 * 1. CUSTOMER RETURN, BANK ACCOUNT LINKER & PRE-DISPATCH DIRECT CANCEL PANEL
 * ============================================================================ */

export const CustomerReturnAndCancelPanel: React.FC<{
  order: Order;
  lang?: 'en' | 'hi';
  openPickerSignal?: number;
  onOrderUpdated: (updated: Order) => void;
}> = ({ order, lang = 'en', openPickerSignal = 0, onOrderUpdated }) => {
  const copy = RETURN_UI_COPY[lang] || RETURN_UI_COPY.en;
  const [bankAccount, setBankAccount] = useState<CustomerBankAccount | null>(null);
  const [customerPhone, setCustomerPhone] = useState(order.customerPhoneE164 || '');
  const [refundDetailsComplete, setRefundDetailsComplete] = useState(false);
  const [missingRefundFields, setMissingRefundFields] = useState<string[]>([]);
  const [loadingBank, setLoadingBank] = useState(false);
  const [showBankForm, setShowBankForm] = useState(false);
  const [refundMethod, setRefundMethod] = useState<'bank' | 'upi'>('bank');
  const [bankForm, setBankForm] = useState({
    fullName: order.customerName && !/^User \d{4}$/.test(order.customerName) ? order.customerName : '',
    accountHolderName: order.customerName && !/^User \d{4}$/.test(order.customerName) ? order.customerName : '',
    accountNumber: '',
    ifscCode: '',
    bankName: '',
    upiId: '',
  });
  const [savingBank, setSavingBank] = useState(false);

  const [showProductPicker, setShowProductPicker] = useState(false);
  const [selectedItemIdx, setSelectedItemIdx] = useState<number | null>(null);
  const [selectedRequestMode, setSelectedRequestMode] = useState<'return' | 'complaint'>('return');
  const [reasonCode, setReasonCode] = useState<ReturnReasonCode>('damaged');
  const [reasonText, setReasonText] = useState('');
  const [boxImages, setBoxImages] = useState<string[]>([]);
  const [faultImages, setFaultImages] = useState<string[]>([]);
  const [submittingReturn, setSubmittingReturn] = useState(false);
  const [cancellingReturnId, setCancellingReturnId] = useState<string | null>(null);
  const [cancelItemId, setCancelItemId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const selectedOrderItem = selectedItemIdx !== null ? order.items[selectedItemIdx] : undefined;
  const selectedItemReturnAllowed = Boolean(selectedOrderItem?.policySnapshot?.returnAllowed);
  const allReturnRequests = getReturnRequestsList(order);

  const anySellerReady = (order.subOrders || []).some(
    (sub) => sub.prepStatus === 'ready_for_pickup' || sub.prepStatus === 'picked_up',
  );
  const cancellableItems = order.items.filter(
    (item) => (item.itemStatus || 'pending_confirmation') === 'pending_confirmation' && Boolean(item._id),
  );
  const canDirectCancel =
    cancellableItems.length > 0 &&
    ['placed', 'order_confirmed', 'partially_confirmed', 'accepted', 'preparing', 'partially_cancelled'].includes(order.fulfilmentStatus) &&
    !order.deliveryPartner?.userId;
  const selectedCancelItem = cancelItemId
    ? order.items.find((item) => item._id === cancelItemId)
    : undefined;
  const isInTransitBeforeDelivery =
    anySellerReady ||
    [
      'ready_for_pickup',
      'delivery_partner_assigned',
      'out_for_pickup',
      'picked_up',
      'out_for_delivery',
    ].includes(order.fulfilmentStatus);

  const deliveredEntry = [...(order.statusHistory ?? [])]
    .reverse()
    .find((e) => e.status === 'delivered' || e.status === 'completed');
  const isReturnLifecycle =
    allReturnRequests.length > 0 ||
    [
      'return_requested',
      'return_rejected',
      'return_accepted',
      'return_partner_assigned',
      'return_picked_up',
      'return_delivered_to_seller',
      'return_seller_refused',
      'ready_for_refund',
      'refund_completed',
    ].includes(order.fulfilmentStatus);
  const isDelivered =
    order.fulfilmentStatus === 'delivered' ||
    order.fulfilmentStatus === 'completed' ||
    Boolean(deliveredEntry) ||
    isReturnLifecycle;

  useEffect(() => {
    if (openPickerSignal > 0 && isDelivered) {
      setShowProductPicker(true);
      setSelectedItemIdx(null);
    }
  }, [openPickerSignal, isDelivered]);

  useEffect(() => {
    if (!isDelivered && !isReturnLifecycle) return;
    let mounted = true;
    setLoadingBank(true);
    api
      .getCustomerBankAccount()
      .then((res) => {
        if (!mounted) return;
        setBankAccount(res.bankAccount);
        setCustomerPhone(res.customerPhone || order.customerPhoneE164 || '');
        setRefundDetailsComplete(Boolean(res.refundDetailsComplete));
        setMissingRefundFields(res.missingRefundFields ?? []);
        const hasBank = Boolean(res.bankAccount?.accountNumber && res.bankAccount?.ifscCode);
        const hasUpi = Boolean(res.bankAccount?.upiId);
        if (!hasBank && hasUpi) setRefundMethod('upi');
        setBankForm((prev) => ({
          ...prev,
          fullName: res.customerName || prev.fullName,
          accountHolderName: res.bankAccount?.accountHolderName || res.customerName || prev.accountHolderName,
          accountNumber: res.bankAccount?.accountNumber || '',
          ifscCode: res.bankAccount?.ifscCode || '',
          bankName: res.bankAccount?.bankName || '',
          upiId: res.bankAccount?.upiId || '',
        }));
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLoadingBank(false);
      });
    return () => {
      mounted = false;
    };
  }, [isDelivered, isReturnLifecycle, order.customerPhoneE164]);

  // Calculate return window (Fixed 48 hours from actual delivery — PRD §2.1)
  const deliveredDate = deliveredEntry?.changedAt
    ? new Date(deliveredEntry.changedAt)
    : new Date(order.updatedAt || order.createdAt || Date.now());
  const hoursSinceDelivery = (Date.now() - deliveredDate.getTime()) / (1000 * 60 * 60);
  const isReturnWindowExpired = hoursSinceDelivery > 48;
  const remainingHours = Math.max(0, Math.ceil(48 - hoursSinceDelivery));

  const getSellerNameForItem = (item: Order['items'][number]): string => {
    const matchedSub = (order.subOrders ?? []).find(
      (s) => item.sellerId && String(s.sellerId) === String(item.sellerId),
    );
    const matchedStop = (order.pickupStops ?? []).find(
      (s) => item.sellerId && String(s.sellerId) === String(item.sellerId),
    );
    return (
      matchedSub?.sellerName ||
      matchedStop?.sellerName ||
      order.sellerPickup?.sellerName ||
      'Quicky Local Shop'
    ).replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop');
  };

  const getSellerShopInfoForItem = (item?: Order['items'][number] | null) => {
    const matchedSub = item
      ? (order.subOrders ?? []).find((s) => item.sellerId && String(s.sellerId) === String(item.sellerId))
      : order.subOrders?.[0];
    const matchedStop = item
      ? (order.pickupStops ?? []).find((st) => item.sellerId && String(st.sellerId) === String(item.sellerId))
      : order.pickupStops?.[0];
    const sellerName = (
      matchedSub?.sellerName ||
      matchedStop?.sellerName ||
      order.sellerPickup?.sellerName ||
      'Seller Physical Shop'
    ).replace(/Damoh SHG Seller|SHG Seller/gi, 'Quicky Local Shop');
    const addressParts = [
      matchedSub?.shopAddress || matchedStop?.address || order.sellerPickup?.address,
      matchedSub?.locality || matchedStop?.locality,
      matchedSub?.city || order.sellerPickup?.city,
      matchedSub?.pincode || matchedStop?.pincode,
    ].filter(Boolean);
    const shopAddress = Array.from(new Set(addressParts)).join(', ');
    const lat = matchedSub?.latitude ?? matchedStop?.latitude ?? order.sellerPickup?.latitude;
    const lng = matchedSub?.longitude ?? matchedStop?.longitude ?? order.sellerPickup?.longitude;
    const mapsQuery =
      typeof lat === 'number' && typeof lng === 'number'
        ? `${lat},${lng}`
        : shopAddress || sellerName;
    const mapsUrl = mapsQuery
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery)}`
      : '';
    return {
      sellerName,
      shopAddress,
      phoneE164: matchedSub?.phoneE164 || matchedStop?.phoneE164 || order.sellerPickup?.phoneE164 || '',
      mapsUrl,
    };
  };

  const getReturnsForOrderItem = (item: Order['items'][number]): OrderReturnRequest[] =>
    allReturnRequests.filter(
      (rr) =>
        (rr.orderItemId && item._id && String(rr.orderItemId) === String(item._id)) ||
        (rr.productId &&
          item.productId &&
          String(rr.productId) === String(item.productId) &&
          (!item.variantId || !rr.variantId || String(rr.variantId) === String(item.variantId))),
    );

  const openItemReturnForm = (itemIdx: number, mode: 'return' | 'complaint') => {
    setFeedback(null);
    if (!refundDetailsComplete) {
      setShowBankForm(true);
      setFeedback({
        type: 'error',
        text: `Please save your mandatory refund details first${missingRefundFields.length ? `: ${missingRefundFields.join(', ')}` : ''}.`,
      });
      return;
    }
    setSelectedItemIdx(itemIdx);
    setSelectedRequestMode(mode);
    setReasonCode(mode === 'return' ? 'changed_mind' : 'damaged');
    setReasonText('');
    setBoxImages([]);
    setFaultImages([]);
  };

  const handleSaveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!bankForm.fullName.trim() || bankForm.fullName.trim().length < 2) {
      setFeedback({ type: 'error', text: 'Customer full name is required before proceeding with refunds.' });
      return;
    }
    if (!customerPhone.trim()) {
      setFeedback({ type: 'error', text: 'A verified registered mobile number is required for refunds.' });
      return;
    }
    if (refundMethod === 'bank') {
      if (!bankForm.accountHolderName.trim() || !bankForm.accountNumber.trim() || !bankForm.ifscCode.trim()) {
        setFeedback({ type: 'error', text: 'Account holder name, account number, and IFSC code are required for bank refunds.' });
        return;
      }
    } else if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(bankForm.upiId.trim())) {
      setFeedback({ type: 'error', text: 'Please enter a valid UPI ID (e.g. name@upi).' });
      return;
    }

    setSavingBank(true);
    try {
      const res = await api.upsertCustomerBankAccount({
        fullName: bankForm.fullName.trim(),
        accountHolderName: refundMethod === 'bank' ? bankForm.accountHolderName.trim() : bankForm.fullName.trim(),
        accountNumber: refundMethod === 'bank' ? bankForm.accountNumber.trim() : '',
        ifscCode: refundMethod === 'bank' ? bankForm.ifscCode.trim().toUpperCase() : '',
        bankName: refundMethod === 'bank' ? bankForm.bankName.trim() : '',
        upiId: bankForm.upiId.trim(),
      });
      setBankAccount(res.bankAccount);
      setRefundDetailsComplete(Boolean(res.refundDetailsComplete));
      setMissingRefundFields(res.missingRefundFields ?? []);
      setShowBankForm(false);
      setFeedback({
        type: 'success',
        text: 'Mandatory refund details saved! You can now proceed with your return & refund request.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save refund details.',
      });
    } finally {
      setSavingBank(false);
    }
  };

  const handleFilesToDataUrls = (files: FileList | null, target: 'box' | 'fault') => {
    if (!files || files.length === 0) return;
    Array.from(files).slice(0, 6).forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (!result) return;
        if (target === 'box') {
          setBoxImages((prev) => (prev.length >= 6 ? prev : [...prev, result]));
        } else {
          setFaultImages((prev) => (prev.length >= 6 ? prev : [...prev, result]));
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const handleSubmitReturnRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderItem) {
      setFeedback({ type: 'error', text: 'Please select a specific product from this order.' });
      return;
    }
    if (!reasonText.trim() || reasonText.trim().length < 3) {
      setFeedback({ type: 'error', text: 'Please describe the product issue or return reason.' });
      return;
    }
    if (boxImages.length === 0 || faultImages.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Both outer box condition images and product defect images are mandatory.',
      });
      return;
    }
    const isOrdinaryReason = reasonCode === 'changed_mind' || reasonCode === 'size_fit';
    if (isOrdinaryReason && !selectedItemReturnAllowed) {
      setFeedback({
        type: 'error',
        text: 'Ordinary returns are OFF for this product. Please select a complaint reason under Report a Problem.',
      });
      return;
    }
    setSubmittingReturn(true);
    setFeedback(null);
    try {
      const requestType: 'return' | 'complaint' =
        selectedRequestMode === 'complaint' || !selectedItemReturnAllowed
          ? 'complaint'
          : isOrdinaryReason
            ? 'return'
            : 'complaint';
      const updated = await api.submitReturnRequest(order._id, {
        ...(selectedOrderItem._id ? { orderItemId: selectedOrderItem._id } : {}),
        ...(selectedOrderItem.productId ? { productId: selectedOrderItem.productId } : {}),
        ...(selectedOrderItem.variantId ? { variantId: selectedOrderItem.variantId } : {}),
        quantity: selectedOrderItem.quantity,
        requestType,
        reasonCode,
        reasonText: reasonText.trim(),
        boxConditionImages: boxImages,
        productFaultImages: faultImages,
      });
      const updatedReturns = getReturnRequestsList(updated);
      const createdRr = updatedReturns[updatedReturns.length - 1];
      onOrderUpdated(updated);
      setSelectedItemIdx(null);
      setReasonText('');
      setBoxImages([]);
      setFaultImages([]);
      setFeedback({
        type: 'success',
        text: `${copy.returnSubmitted}${createdRr?.returnRequestId ? ` (${createdRr.returnRequestId})` : ''} for ${selectedOrderItem.productName} (Full Qty: ${selectedOrderItem.quantity}). City Admin has been alerted for review — other products in this order remain unaffected.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not submit return request.',
      });
    } finally {
      setSubmittingReturn(false);
    }
  };

  const handleCancelReturnRequest = async (rr: OrderReturnRequest) => {
    const returnId = rr._id || rr.returnRequestId;
    if (!window.confirm(`Cancel Return Request ${rr.returnRequestId || ''} for ${rr.productName || 'this item'}? No pickup or refund will be triggered.`)) {
      return;
    }
    setCancellingReturnId(returnId || 'active');
    setFeedback(null);
    try {
      const updated = await api.cancelReturnRequest(order._id, {
        ...(returnId ? { returnId } : {}),
        reason: 'Customer cancelled return request before pickup assignment.',
      });
      onOrderUpdated(updated);
      setFeedback({
        type: 'success',
        text: `Return Request ${rr.returnRequestId || ''} was cancelled before Delivery Partner assignment.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not cancel return request.',
      });
    } finally {
      setCancellingReturnId(null);
    }
  };

  const handleDirectCancel = async () => {
    if (!cancelItemId) return;
    setFeedback(null);
    setCancellingOrder(true);
    try {
      const updated = await api.cancelOrderDirect(order._id, cancelItemId, cancelReason.trim() || undefined);
      setCancelItemId(null);
      setCancelReason('');
      setFeedback({
        type: 'success',
        text: updated.fulfilmentStatus === 'cancelled'
          ? 'Your order has been cancelled and stock has been restored.'
          : `${selectedCancelItem?.productName || 'The product'} has been cancelled. Other products in your order are unchanged.`,
      });
      onOrderUpdated(updated);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to cancel order.',
      });
    } finally {
      setCancellingOrder(false);
    }
  };

  return (
    <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {feedback && (
        <div
          className={`q-alert ${feedback.type === 'success' ? 'q-alert-success' : 'q-alert-error'}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
          style={{ alignItems: 'center' }}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
          ) : (
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* CASE A: PRE-DISPATCH DIRECT ORDER CANCELLATION */}
      {canDirectCancel && (
        <div className="q-card" style={{ padding: '16px', borderRadius: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--q-text-heading, #1E293B)' }}>
            Cancel products awaiting seller confirmation
          </div>
          <div style={{ fontSize: 12, color: 'var(--q-text-body, #475569)', marginTop: 3 }}>
            Each product can be cancelled separately until its seller confirms it. Confirmed products stay in the order.
          </div>
          {order.items.some((item) => item.itemStatus && !['pending_confirmation', 'rejected', 'confirmation_timeout', 'cancelled'].includes(item.itemStatus)) && (
            <div style={{ fontSize: 12, color: 'var(--q-text-muted, #64748b)', marginTop: 8 }}>
              Products already confirmed by their seller can no longer be cancelled.
            </div>
          )}
          <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
            {cancellableItems.map((item) => (
              <div
                key={item._id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--q-surface-muted, #F8FAFC)',
                  border: '1px solid var(--q-border, #E2E8F0)',
                }}
              >
                <div>
                  <strong>{item.productName}</strong>
                  <div style={{ fontSize: 12, color: 'var(--q-text-muted, #64748b)' }}>
                    Qty {item.quantity} · {formatRupees(item.lineTotalPaise)}
                  </div>
                </div>
                <button
                  type="button"
                  className="q-btn q-btn-danger q-btn-sm"
                  disabled={cancellingOrder}
                  onClick={() => {
                    setCancelItemId(item._id || null);
                    setCancelReason('');
                  }}
                >
                  Cancel product
                </button>
              </div>
            ))}
          </div>
          {selectedCancelItem && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                background: 'var(--q-surface-muted, #F8FAFC)',
                border: '1px solid var(--q-border-strong, #CBD5E1)',
                display: 'grid',
                gap: 10,
              }}
            >
              <strong>Confirm cancellation of {selectedCancelItem.productName}?</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {[
                  'Ordered by mistake',
                  'Need to change delivery address',
                  'Want to modify items or quantity',
                  'Taking longer than expected',
                  'Changed my mind',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCancelReason(preset)}
                    className={`q-addr-chip${cancelReason === preset ? ' active' : ''}`}
                    style={{ fontSize: 11.5, padding: '0.32rem 0.7rem' }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <label className="q-field" style={{ fontSize: 12 }}>
                <span className="q-field-label">Reason (Optional)</span>
                <input
                  className="q-input"
                  maxLength={300}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Or type your own reason…"
                />
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="q-btn q-btn-secondary q-btn-sm"
                  disabled={cancellingOrder}
                  onClick={() => {
                    setCancelItemId(null);
                    setCancelReason('');
                  }}
                >
                  Keep product
                </button>
                <button
                  type="button"
                  className="q-btn q-btn-danger q-btn-sm"
                  disabled={cancellingOrder}
                  onClick={() => void handleDirectCancel()}
                >
                  {cancellingOrder ? 'Cancelling…' : 'Confirm cancellation'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {isInTransitBeforeDelivery && (
        <div
          className="q-card"
          style={{
            padding: '14px 16px',
            borderRadius: 14,
            fontSize: 12.5,
            color: 'var(--q-text-body, #475569)',
          }}
        >
          <strong style={{ color: 'var(--q-text-heading, #1E293B)' }}>Cancellation closed for confirmed products:</strong>{' '}
          A product cannot be cancelled after its seller confirms it or it enters dispatch.
        </div>
      )}

      {/* CASE B: POST-DELIVERY RETURN REQUEST (2-4 Day Return Window & Mandatory Refund Details Prerequisite) */}
      {isDelivered && (
        <div
          className="q-card"
          style={{
            padding: '1.15rem 1.25rem',
            borderRadius: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', minWidth: 0, flex: '1 1 260px' }}>
              <span className="q-return-icon-badge" aria-hidden="true">
                <RotateCcw size={18} />
              </span>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                    Post-Delivery Return &amp; Refund Protection
                  </span>
                  <span
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      padding: '0.16rem 0.55rem',
                      borderRadius: 9999,
                      background: 'var(--q-surface-muted)',
                      border: '1px solid var(--q-border)',
                      color: 'var(--q-text-muted)',
                    }}
                  >
                    No Replacement
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.8rem', color: 'var(--q-text-body)', marginTop: 4 }}>
                  <Clock size={13} style={{ color: isReturnWindowExpired ? 'var(--q-error)' : 'var(--q-purple)', flexShrink: 0 }} />
                  <span>
                    48-hour window ({isReturnWindowExpired ? 'Window Closed' : `${remainingHours} hr${remainingHours === 1 ? '' : 's'} remaining`}) · Full purchased quantity per product.
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {isReturnWindowExpired ? (
                <span
                  style={{
                    padding: '5px 12px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                    background: 'var(--q-error-bg)',
                    color: 'var(--q-error)',
                    border: '1px solid var(--q-error-border)',
                  }}
                >
                  Return Window Closed
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    className="q-btn q-btn-secondary q-btn-sm"
                    onClick={() => setShowBankForm((v) => !v)}
                  >
                    <Landmark size={14} aria-hidden="true" />
                    <span>
                      {refundDetailsComplete
                        ? `Refund Details Saved (${bankAccount?.upiId && !bankAccount?.accountNumber ? bankAccount.upiId : bankAccount?.bankName || 'Bank Linked'})`
                        : 'Add Refund Details'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="q-btn q-btn-primary q-btn-sm"
                    onClick={() => {
                      setShowProductPicker((open) => !open);
                      setSelectedItemIdx(null);
                    }}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    <span>{showProductPicker ? 'Hide Product Selection' : copy.returnProduct}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Prerequisite 1 Banner: Incomplete Mandatory Refund Details */}
          {!loadingBank && !refundDetailsComplete && (
            <div
              className="q-alert"
              style={{
                marginTop: 12,
                padding: '10px 14px',
                borderRadius: 10,
                background: 'var(--q-pending-bg, #FEF3C7)',
                border: '1px solid var(--q-pending-border, #F59E0B)',
                color: 'var(--q-pending, #92400E)',
                fontSize: 13,
                fontWeight: 700,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <span>
                ⚠️ Complete mandatory refund details (Full Name, Registered Mobile, and Bank Account or UPI ID) before requesting a return.
                {missingRefundFields.length > 0 ? ` Missing: ${missingRefundFields.join(', ')}.` : ''}
              </span>
              <button
                type="button"
                className="q-btn q-btn-primary q-btn-sm"
                onClick={() => setShowBankForm(true)}
              >
                + Complete Refund Details
              </button>
            </div>
          )}

          {/* Prerequisite 2 Banner: Return Window Expired */}
          {isReturnWindowExpired && (
            <div
              style={{
                marginTop: 12,
                padding: '10px 14px',
                borderRadius: 8,
                background: 'var(--q-error-bg, #FEE2E2)',
                border: '1px solid var(--q-error-border, #EF4444)',
                color: 'var(--q-error, #991B1B)',
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              ⛔ Return window for this product has expired.
            </div>
          )}

          {/* Inline Mandatory Refund Details Form (Full Name, Registered Mobile, Bank OR UPI) */}
          {showBankForm && (
            <form
              onSubmit={handleSaveBankAccount}
              style={{
                marginTop: 14,
                padding: 14,
                borderRadius: 12,
                background: 'var(--q-surface-muted, #FFFFFF)',
                border: '1px solid var(--q-border-strong, #CBD5E1)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                gap: 10,
              }}
            >
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--q-text-heading, #0F172A)' }}>
                  Mandatory Customer Refund Details
                </span>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`q-btn q-btn-sm ${refundMethod === 'bank' ? 'q-btn-primary' : 'q-btn-secondary'}`}
                    onClick={() => setRefundMethod('bank')}
                  >
                    Bank Account
                  </button>
                  <button
                    type="button"
                    className={`q-btn q-btn-sm ${refundMethod === 'upi' ? 'q-btn-primary' : 'q-btn-secondary'}`}
                    onClick={() => setRefundMethod('upi')}
                  >
                    UPI ID
                  </button>
                </div>
              </div>

              <label className="q-field" style={{ fontSize: 12 }}>
                <span className="q-field-label">Customer Full Name *</span>
                <input
                  className="q-input"
                  required
                  value={bankForm.fullName}
                  onChange={(e) => setBankForm({ ...bankForm, fullName: e.target.value })}
                  placeholder="Enter your full name"
                />
              </label>

              <label className="q-field" style={{ fontSize: 12 }}>
                <span className="q-field-label">Registered Mobile Number *</span>
                <input
                  className="q-input"
                  readOnly
                  value={customerPhone || 'Not linked'}
                />
              </label>

              {refundMethod === 'bank' ? (
                <>
                  <label className="q-field" style={{ fontSize: 12 }}>
                    <span className="q-field-label">Account Holder Name *</span>
                    <input
                      className="q-input"
                      required
                      value={bankForm.accountHolderName}
                      onChange={(e) => setBankForm({ ...bankForm, accountHolderName: e.target.value })}
                      placeholder="e.g. Riya Sharma"
                    />
                  </label>
                  <label className="q-field" style={{ fontSize: 12 }}>
                    <span className="q-field-label">Account Number *</span>
                    <input
                      className="q-input"
                      required
                      value={bankForm.accountNumber}
                      onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value.replace(/\s/g, '') })}
                      placeholder="e.g. 309812349876"
                    />
                  </label>
                  <label className="q-field" style={{ fontSize: 12 }}>
                    <span className="q-field-label">IFSC Code *</span>
                    <input
                      className="q-input"
                      required
                      maxLength={11}
                      value={bankForm.ifscCode}
                      onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value.toUpperCase() })}
                      placeholder="e.g. SBIN0000342"
                    />
                  </label>
                  <label className="q-field" style={{ fontSize: 12 }}>
                    <span className="q-field-label">Bank Name (optional)</span>
                    <input
                      className="q-input"
                      value={bankForm.bankName}
                      onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                      placeholder="e.g. State Bank of India"
                    />
                  </label>
                </>
              ) : (
                <label className="q-field" style={{ fontSize: 12, gridColumn: '1 / -1' }}>
                  <span className="q-field-label">UPI ID *</span>
                  <input
                    className="q-input"
                    required
                    value={bankForm.upiId}
                    onChange={(e) => setBankForm({ ...bankForm, upiId: e.target.value })}
                    placeholder="e.g. customer@upi"
                  />
                </label>
              )}

              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
                <button type="button" className="q-btn q-btn-secondary q-btn-sm" onClick={() => setShowBankForm(false)}>
                  Cancel
                </button>
                <button type="submit" className="q-btn q-btn-primary q-btn-sm" disabled={savingBank}>
                  {savingBank ? 'Saving…' : 'Save Refund Details'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 1: PRODUCT-WISE RETURN SELECTION PANEL (Sections 2, 3, 4) */}
          {showProductPicker && selectedItemIdx === null && !isReturnWindowExpired && (
            <div
              style={{
                marginTop: 14,
                padding: '1rem 1.1rem',
                borderRadius: 14,
                background: 'var(--q-surface-muted)',
                border: '1.5px solid var(--q-border-strong)',
                display: 'grid',
                gap: '0.85rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                    {copy.selectProductHeading} — Order #{order.orderReference}
                  </h4>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.79rem', color: 'var(--q-text-muted)' }}>
                    {copy.selectProductSub}
                  </p>
                </div>
                <button
                  type="button"
                  className="q-addr-icon-btn"
                  aria-label="Close product selection"
                  onClick={() => setShowProductPicker(false)}
                >
                  <X size={16} />
                </button>
              </div>

              <div style={{ display: 'grid', gap: '0.65rem' }}>
                {order.items.map((item, idx) => {
                  const isCancelledItem = ['rejected', 'confirmation_timeout', 'cancelled'].includes(item.itemStatus || '');
                  if (isCancelledItem) return null;
                  const isReturnOn = Boolean(item.policySnapshot?.returnAllowed);
                  const sellerName = getSellerNameForItem(item);
                  const variantText = formatVariantSummary(item.variantAttributes);
                  const itemReturns = getReturnsForOrderItem(item);
                  const activeReturn = itemReturns.find((rr) => !['cancelled', 'rejected'].includes(rr.status));
                  const latestReturn = activeReturn ?? itemReturns[itemReturns.length - 1];

                  return (
                    <div
                      key={item._id || `${item.productId}-${idx}`}
                      style={{
                        padding: '0.85rem 0.95rem',
                        borderRadius: 12,
                        background: 'var(--q-surface)',
                        border: `1.5px solid ${activeReturn ? 'var(--q-purple)' : isReturnOn ? 'var(--q-success-border)' : 'var(--q-border)'}`,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.85rem',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', flex: '1 1 250px', minWidth: 0 }}>
                        <div
                          style={{
                            width: 56,
                            height: 56,
                            borderRadius: 10,
                            overflow: 'hidden',
                            background: 'var(--q-surface-muted)',
                            border: '1px solid var(--q-border)',
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {item.imageUrl ? (
                            <img
                              src={resolveProductImageUrl(item.imageUrl)}
                              alt={item.productName}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <Package size={18} style={{ color: 'var(--q-text-muted)' }} />
                          )}
                        </div>
                        <div style={{ minWidth: 0, display: 'grid', gap: '0.2rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '0.9rem', color: 'var(--q-text-heading)' }}>{item.productName}</strong>
                            <span
                              style={{
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                padding: '0.16rem 0.55rem',
                                borderRadius: 9999,
                                background: isReturnOn ? 'var(--q-success-bg)' : 'var(--q-pending-bg)',
                                color: isReturnOn ? 'var(--q-success)' : 'var(--q-pending)',
                                border: `1px solid ${isReturnOn ? 'var(--q-success-border)' : 'var(--q-pending-border)'}`,
                              }}
                            >
                              {isReturnOn ? copy.returnAvailable : copy.returnNotAvailable}
                            </span>
                            {activeReturn && (
                              <span
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 800,
                                  padding: '0.16rem 0.55rem',
                                  borderRadius: 9999,
                                  background: 'var(--q-purple-soft)',
                                  color: 'var(--q-purple)',
                                }}
                              >
                                {copy.alreadyRequested} ({activeReturn.returnRequestId || activeReturn.status.replaceAll('_', ' ')})
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--q-text-muted)', display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                            <span>🏪 {sellerName}</span>
                            {variantText && <span>• {variantText}</span>}
                            <span>• Qty: <strong>{item.quantity}</strong> ({copy.fullQtyNote})</span>
                            <span>• <strong>{formatRupees(item.lineTotalPaise)}</strong></span>
                          </div>
                          {!isReturnOn && !activeReturn && (
                            <div style={{ fontSize: '0.74rem', color: 'var(--q-text-muted)', marginTop: 2 }}>
                              {copy.returnOffNote}
                            </div>
                          )}
                          {!activeReturn && latestReturn?.status === 'rejected' && (
                            <div style={{ fontSize: '0.74rem', color: 'var(--q-error)', marginTop: 2 }}>
                              Previous request ({latestReturn.returnRequestId || 'Closed'}) was rejected by City Admin.
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', alignItems: 'flex-end', flexShrink: 0 }}>
                        {activeReturn ? (
                          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--q-purple)' }}>
                            {activeReturn.returnRequestId || 'Active'} · {activeReturn.status.replaceAll('_', ' ')}
                          </span>
                        ) : isReturnOn ? (
                          <button
                            type="button"
                            className="q-btn q-btn-primary q-btn-sm"
                            onClick={() => openItemReturnForm(idx, 'return')}
                          >
                            {copy.selectProductToReturn}
                          </button>
                        ) : (
                          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="q-btn q-btn-secondary q-btn-sm"
                              disabled
                              title="Ordinary return is OFF for this product"
                              style={{ opacity: 0.55, cursor: 'not-allowed' }}
                            >
                              {copy.returnNotAvailable}
                            </button>
                            <button
                              type="button"
                              className="q-btn q-btn-secondary q-btn-sm"
                              onClick={() => openItemReturnForm(idx, 'complaint')}
                            >
                              {copy.reportProblem}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Direct Physical Shop Return Info Card (Outside Quicky) */}
              <div
                style={{
                  padding: '0.9rem 1rem',
                  borderRadius: 12,
                  background: 'var(--q-surface)',
                  border: '1px solid var(--q-border-strong)',
                  display: 'grid',
                  gap: '0.5rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Store size={16} style={{ color: 'var(--q-purple)', flexShrink: 0 }} />
                    <strong style={{ fontSize: '0.88rem', color: 'var(--q-text-heading)' }}>
                      {lang === 'hi'
                        ? 'सीधे दुकान पर जाकर वापस करें (Direct Physical Shop Return)'
                        : 'Or Return Directly at Seller’s Physical Shop (Direct Physical Shop Return)'}
                    </strong>
                  </div>
                  <Link
                    to="/returns-policy#direct-shop-return"
                    style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--q-purple)', textDecoration: 'none' }}
                  >
                    {lang === 'hi' ? 'पूरी रिटर्न नीति पढ़ें →' : 'View Return Policy →'}
                  </Link>
                </div>
                <p style={{ margin: 0, fontSize: '0.79rem', color: 'var(--q-text-body)', lineHeight: 1.55 }}>
                  {lang === 'hi'
                    ? 'यदि आप सीधे विक्रेता की दुकान पर जाकर प्रोडक्ट वापस करते हैं और विक्रेता रिटर्न स्वीकार करता है, तो आपको केवल Quicky कमीशन घटाने के बाद की राशि वापस मिलेगी। Quicky कमीशन केवल तभी रिवर्स/वापस होता है जब आप Quicky ऐप के माध्यम से प्रोडक्ट रिटर्न करते हैं।'
                    : 'Direct Physical Store Return is handled directly between the Customer and Seller outside the Quicky app. If you physically visit the store to return a product and the Seller accepts it, you will only receive the amount after deducting Quicky commission. Quicky commission is reversed ONLY when you return the product via the Quicky app.'}
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.15rem', display: 'grid', gap: '0.22rem', fontSize: '0.77rem', color: 'var(--q-text-muted)', lineHeight: 1.5 }}>
                  <li>Present the product and your Quicky order bill/details at the Seller&apos;s physical shop.</li>
                  <li>Seller physically verifies the product, selected variant, full purchased quantity, and condition.</li>
                  <li><strong>Commission Deduction on Store Visit:</strong> If accepted at the store, you will receive <strong>only the amount after deducting Quicky commission</strong> (e.g., Customer paid ₹112 including ₹12 Quicky commission → <strong>store refund is ₹100</strong>).</li>
                  <li><strong>Commission Reversal via App Only:</strong> Quicky commission is reversed <strong>only</strong> when you return the product through the Quicky app. Physical store returns have zero Quicky app involvement or commission reversal.</li>
                </ul>
              </div>
            </div>
          )}

          {/* STEP 2: SELECTED PRODUCT RETURN / PROBLEM SUBMISSION FORM (Sections 6 & 7) */}
          {selectedOrderItem && !isReturnWindowExpired && (
            <form onSubmit={handleSubmitReturnRequest} className="q-return-form">
              <div className="q-return-form-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                  <span className="q-return-icon-badge" aria-hidden="true">
                    <Package size={18} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                      {selectedRequestMode === 'return' && selectedItemReturnAllowed
                        ? 'Return Product Request'
                        : copy.reportProblem}
                    </h4>
                    <div style={{ fontSize: '0.78rem', color: 'var(--q-text-muted)', marginTop: 2 }}>
                      Parent Order #{order.orderReference} · Separate Return Request for this product only
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="q-btn q-btn-secondary q-btn-sm"
                    onClick={() => setSelectedItemIdx(null)}
                  >
                    ← {copy.backToProducts}
                  </button>
                  <button
                    type="button"
                    className="q-addr-icon-btn"
                    aria-label="Close return form"
                    title="Close"
                    onClick={() => {
                      setSelectedItemIdx(null);
                      setShowProductPicker(false);
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Selected Product Snapshot & Locked Full Quantity */}
              <div className="q-return-product-box">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minWidth: 0 }}>
                    {selectedOrderItem.imageUrl && (
                      <img
                        src={resolveProductImageUrl(selectedOrderItem.imageUrl)}
                        alt={selectedOrderItem.productName}
                        style={{ width: 52, height: 52, borderRadius: 10, objectFit: 'cover', border: '1px solid var(--q-border)' }}
                      />
                    )}
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.94rem', color: 'var(--q-text-heading)' }}>
                        {selectedOrderItem.productName}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--q-text-muted)', marginTop: 2 }}>
                        Seller: <strong>{getSellerNameForItem(selectedOrderItem)}</strong>
                        {formatVariantSummary(selectedOrderItem.variantAttributes)
                          ? ` · ${formatVariantSummary(selectedOrderItem.variantAttributes)}`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--q-price-accent)' }}>
                      {formatRupees(selectedOrderItem.lineTotalPaise)}
                    </div>
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--q-text-body)' }}>
                      Full Quantity: {selectedOrderItem.quantity} unit{selectedOrderItem.quantity === 1 ? '' : 's'} (Locked)
                    </div>
                  </div>
                </div>

                <div className="q-return-policy-note">
                  <Info size={15} style={{ color: 'var(--q-pending)', flexShrink: 0, marginTop: 1 }} />
                  <span>
                    <strong>Full Quantity Rule:</strong> All <strong>{selectedOrderItem.quantity}</strong> purchased unit(s) of this product must be returned together (partial quantity return is not allowed). Other products in Order #{order.orderReference} are not affected.
                    <br />
                    <strong>Approval &amp; Charges:</strong> City Admin reviews and approves every request before pickup (no auto-refund).{' '}
                    <strong>Seller fault</strong> = Seller pays return charge &amp; eligible full refund.{' '}
                    <strong>Customer fault</strong> = ₹10 up to 3 km + ₹5 per started additional km + ₹5 Quicky commission deducted from refund. Quicky pays the refund processing fee. Refund is released by Super Admin (target T+2 days) after Seller confirms <strong>Received</strong> and City Admin completes final verification.
                  </span>
                </div>

                {/* Direct-to-Shop Physical Return Alternative */}
                {(() => {
                  const shopInfo = getSellerShopInfoForItem(selectedOrderItem);
                  const hasItemComm = selectedOrderItem.commissionPaise != null;
                  const itemCommPaise = Math.max(
                    0,
                    Math.min(selectedOrderItem.lineTotalPaise, selectedOrderItem.commissionPaise ?? 0),
                  );
                  const storeRefundPaise = Math.max(0, selectedOrderItem.lineTotalPaise - itemCommPaise);
                  return (
                    <div
                      style={{
                        marginTop: 8,
                        padding: '0.7rem 0.85rem',
                        borderRadius: 10,
                        background: 'var(--q-surface)',
                        border: '1px solid var(--q-border-strong)',
                        fontSize: '0.76rem',
                        color: 'var(--q-text-body)',
                        lineHeight: 1.5,
                        display: 'grid',
                        gap: 4,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--q-text-heading)' }}>
                          <Store size={14} style={{ color: 'var(--q-purple)' }} />
                          Prefer visiting the shop? Return directly at {shopInfo.sellerName}
                        </strong>
                        {shopInfo.mapsUrl && (
                          <a
                            href={shopInfo.mapsUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.74rem', fontWeight: 700, color: 'var(--q-purple)', textDecoration: 'none' }}
                          >
                            <MapPin size={12} /> Shop Directions ↗
                          </a>
                        )}
                      </div>
                      <div>
                        You can physically visit <strong>{shopInfo.sellerName}</strong>
                        {shopInfo.shopAddress ? ` (${shopInfo.shopAddress})` : ''} with the product and your Quicky Order #{order.orderReference} bill. The Seller physically verifies the product, selected variant, full purchased quantity, and condition, and handles the return directly outside Quicky.{' '}
                        <strong>
                          If accepted at the store, you will only receive the amount after deducting Quicky commission
                          {hasItemComm
                            ? ` (${formatRupees(storeRefundPaise)} after deducting ${formatRupees(itemCommPaise)} Quicky commission from ${formatRupees(selectedOrderItem.lineTotalPaise)} paid)`
                            : ' (as shown on your bill)'}
                        </strong>
                        . <strong>Quicky commission is reversed ONLY when you return the product via the Quicky app.</strong>{' '}
                        <Link to="/returns-policy#direct-shop-return" style={{ color: 'var(--q-purple)', fontWeight: 700 }}>
                          Read Direct Physical Store Return Policy →
                        </Link>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="q-return-grid-2">
                <label className="q-field">
                  <span className="q-field-label">
                    {selectedRequestMode === 'return' && selectedItemReturnAllowed
                      ? 'Reason for Return *'
                      : 'Problem Type (Complaint Reason) *'}
                  </span>
                  <select
                    className="q-select"
                    value={reasonCode}
                    onChange={(e) => setReasonCode(e.target.value as ReturnReasonCode)}
                  >
                    {selectedRequestMode === 'return' && selectedItemReturnAllowed && (
                      <>
                        <option value="changed_mind">Changed My Mind (Ordinary Return · Customer Fault Fee Applies)</option>
                        <option value="size_fit">Size / Fit Issue (Ordinary Return · Customer Fault Fee Applies)</option>
                      </>
                    )}
                    <option value="damaged">Damaged Product Received</option>
                    <option value="defective">Defective / Non-Working Product</option>
                    <option value="wrong_item">Wrong Product Received</option>
                    <option value="expired">Expired Product</option>
                    <option value="missing_quantity">Missing Quantity</option>
                    <option value="materially_different">Materially Different from Approved Description</option>
                    <option value="box_mutilated">Outer Box Mutilated / Tampered in Transit</option>
                  </select>
                </label>

                <label className="q-field">
                  <span className="q-field-label">Detailed Description *</span>
                  <input
                    className="q-input"
                    required
                    minLength={3}
                    maxLength={500}
                    value={reasonText}
                    onChange={(e) => setReasonText(e.target.value)}
                    placeholder="Describe outer box condition and product issue..."
                  />
                </label>
              </div>

              <div className="q-return-grid-2">
                {/* 1. Outer Box Condition Images */}
                <div className="q-return-upload-card">
                  <div className="q-return-upload-head">
                    <span className="q-return-upload-title">1. Outer Box Condition Photos *</span>
                    <span className={`q-return-count-pill${boxImages.length > 0 ? ' ready' : ''}`}>
                      {boxImages.length > 0 ? `${boxImages.length} attached` : 'Required'}
                    </span>
                  </div>
                  <label className="q-return-dropzone">
                    <Upload size={15} aria-hidden="true" />
                    <span>{boxImages.length > 0 ? 'Add More Box Photos' : 'Upload Outer Box Photos'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        handleFilesToDataUrls(e.target.files, 'box');
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {boxImages.length > 0 ? (
                    <div className="q-return-thumb-row">
                      {boxImages.map((img, idx) => (
                        <div key={idx} className="q-return-thumb">
                          <img src={resolveProductImageUrl(img)} alt={`Outer box photo ${idx + 1}`} />
                          <button
                            type="button"
                            className="q-return-thumb-remove"
                            aria-label={`Remove box photo ${idx + 1}`}
                            onClick={() => setBoxImages((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: '0.75rem', color: 'var(--q-text-muted)' }}>
                      Attach at least 1 clear photo of the outer parcel / packaging (up to 6 photos).
                    </div>
                  )}
                </div>

                {/* 2. Product Fault / Discrepancy Images */}
                <div className="q-return-upload-card">
                  <div className="q-return-upload-head">
                    <span className="q-return-upload-title">2. Product Defect Close-Up Photos *</span>
                    <span className={`q-return-count-pill${faultImages.length > 0 ? ' ready' : ''}`}>
                      {faultImages.length > 0 ? `${faultImages.length} attached` : 'Required'}
                    </span>
                  </div>
                  <label className="q-return-dropzone">
                    <Camera size={15} aria-hidden="true" />
                    <span>{faultImages.length > 0 ? 'Add More Product Photos' : 'Upload Product Close-Up Photos'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        handleFilesToDataUrls(e.target.files, 'fault');
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {faultImages.length > 0 ? (
                    <div className="q-return-thumb-row">
                      {faultImages.map((img, idx) => (
                        <div key={idx} className="q-return-thumb">
                          <img src={resolveProductImageUrl(img)} alt={`Product defect photo ${idx + 1}`} />
                          <button
                            type="button"
                            className="q-return-thumb-remove"
                            aria-label={`Remove product defect photo ${idx + 1}`}
                            onClick={() => setFaultImages((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: '0.75rem', color: 'var(--q-text-muted)' }}>
                      Attach at least 1 close-up photo showing the damage, defect, or discrepancy (up to 6 photos).
                    </div>
                  )}
                </div>
              </div>

              {/* Return Summary before Submit (Section 7) */}
              <div
                style={{
                  padding: '0.8rem 0.95rem',
                  borderRadius: 12,
                  background: 'var(--q-surface-muted)',
                  border: '1px solid var(--q-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.6rem',
                  fontSize: '0.8rem',
                }}
              >
                <div>
                  <strong style={{ color: 'var(--q-text-heading)' }}>Return Summary:</strong>{' '}
                  {selectedOrderItem.productName} × {selectedOrderItem.quantity} ({getSellerNameForItem(selectedOrderItem)})
                </div>
                <strong style={{ color: 'var(--q-price-accent)' }}>
                  Eligible Item Amount: {formatRupees(selectedOrderItem.lineTotalPaise)}
                </strong>
              </div>

              <div className="q-return-actions">
                <button
                  type="button"
                  className="q-btn q-btn-secondary q-btn-sm"
                  disabled={submittingReturn}
                  onClick={() => setSelectedItemIdx(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="q-btn q-btn-primary"
                  disabled={submittingReturn}
                >
                  {submittingReturn
                    ? 'Submitting…'
                    : selectedRequestMode === 'return' && selectedItemReturnAllowed
                      ? 'Submit Return Request'
                      : 'Submit Problem Report'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* INDEPENDENT PRODUCT-WISE CUSTOMER RETURN HISTORY (Section 12) */}
      {allReturnRequests.length > 0 && (
        <div style={{ display: 'grid', gap: '0.9rem' }}>
          <h4 style={{ margin: '0.2rem 0 0', fontSize: '0.96rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
            {copy.returnHistoryHeading} ({allReturnRequests.length})
          </h4>
          {allReturnRequests.map((rr, idx) => {
            const rrKey = rr._id || rr.returnRequestId || `${rr.productId}-${idx}`;
            const rrStepIdx = getReturnRequestStepIndex(rr);
            const variantText = formatVariantSummary(rr.variantAttributes);
            const isRejected = rr.status === 'rejected';
            const isCancelledRr = rr.status === 'cancelled';

            return (
              <div
                key={rrKey}
                className={`q-return-tracker${isRejected ? ' is-rejected' : ''}`}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start', minWidth: 0 }}>
                    {rr.imageUrl && (
                      <img
                        src={resolveProductImageUrl(rr.imageUrl)}
                        alt={rr.productName || 'Returned product'}
                        style={{ width: 48, height: 48, borderRadius: 9, objectFit: 'cover', border: '1px solid var(--q-border)', flexShrink: 0 }}
                      />
                    )}
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <strong style={{ fontFamily: 'monospace', fontSize: '0.84rem', color: 'var(--q-purple)' }}>
                          {rr.returnRequestId || `Return #${idx + 1}`}
                        </strong>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                            padding: '0.18rem 0.6rem',
                            borderRadius: 9999,
                            background: isRejected ? 'var(--q-error-bg)' : isCancelledRr ? 'var(--q-surface-muted)' : 'var(--q-success-bg)',
                            border: `1px solid ${isRejected ? 'var(--q-error-border)' : isCancelledRr ? 'var(--q-border)' : 'var(--q-success-border)'}`,
                            color: isRejected ? 'var(--q-error)' : isCancelledRr ? 'var(--q-text-muted)' : 'var(--q-success)',
                          }}
                        >
                          {rr.status.replaceAll('_', ' ')}
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--q-text-muted)' }}>
                          Parent Order #{order.orderReference}
                        </span>
                      </div>
                      <h4 style={{ margin: '0.3rem 0 0', fontSize: '0.94rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
                        {rr.productName || 'Order Product'} × {rr.quantity ?? 1}
                        {rr.eligibleAmountPaise ? ` · ${formatRupees(rr.eligibleAmountPaise)}` : ''}
                      </h4>
                      <div style={{ fontSize: '0.76rem', color: 'var(--q-text-muted)', marginTop: 2 }}>
                        {rr.sellerName ? `🏪 ${rr.sellerName}` : ''}
                        {variantText ? ` · ${variantText}` : ''}
                        {rr.requestedAt ? ` · Requested ${new Date(rr.requestedAt).toLocaleString('en-IN')}` : ''}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {rr.refund?.transactionReference && (
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '0.4rem 0.75rem',
                          borderRadius: 10,
                          background: 'var(--q-success-bg)',
                          border: '1px solid var(--q-success-border)',
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          color: 'var(--q-success)',
                        }}
                      >
                        <CheckCircle2 size={14} />
                        <span>
                          Refund Paid: {formatRupees(rr.refund.refundAmountPaise ?? rr.eligibleAmountPaise ?? 0)} · Ref: {rr.refund.transactionReference}
                        </span>
                      </div>
                    )}
                    {['requested', 'accepted'].includes(rr.status) && !rr.reverseDeliveryPartner?.userId && (
                      <button
                        type="button"
                        className="q-btn q-btn-secondary q-btn-sm"
                        disabled={cancellingReturnId === (rr._id || rr.returnRequestId || 'active')}
                        onClick={() => void handleCancelReturnRequest(rr)}
                      >
                        {cancellingReturnId === (rr._id || rr.returnRequestId || 'active') ? 'Cancelling…' : 'Cancel Return Request'}
                      </button>
                    )}
                  </div>
                </div>

                {rr.pickupTimingMessage && !['refund_completed', 'rejected', 'cancelled'].includes(rr.status) && (
                  <div style={{ marginTop: 8, fontSize: '0.78rem', color: 'var(--q-purple)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={13} />
                    <span>{rr.pickupTimingMessage}</span>
                  </div>
                )}
                {rr.refund?.deductionNote && (
                  <div style={{ marginTop: 6, fontSize: '0.78rem', color: 'var(--q-text-body)' }}>
                    {rr.refund.deductionNote}
                  </div>
                )}

                {isRejected ? (
                  <div className="q-alert q-alert-error" style={{ marginTop: 10 }}>
                    <AlertCircle size={16} style={{ flexShrink: 0 }} />
                    <span>
                      <strong>Rejected by City Admin:</strong>{' '}
                      {rr.arbitration?.reviewNote || 'Pre-dispatch inspection evidence matched delivered condition.'}
                    </span>
                  </div>
                ) : isCancelledRr ? (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', color: 'var(--q-text-muted)' }}>
                    This return request was cancelled by you before Delivery Partner assignment.
                  </div>
                ) : (
                  <div className="q-return-tracker-steps">
                    {REVERSE_TIMELINE_STEPS.map((step, index) => {
                      const done = rrStepIdx >= index;
                      const current = rrStepIdx === index;
                      return (
                        <div
                          key={step.key}
                          className={`q-return-step${current ? ' current' : done ? ' done' : ''}`}
                        >
                          {done ? '✓' : `${index + 1}.`} {step.label}
                        </div>
                      );
                    })}
                  </div>
                )}

                {rr.status === 'requested' && (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', fontWeight: 600, color: 'var(--q-text-body)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={14} style={{ color: 'var(--q-pending)', flexShrink: 0 }} />
                    <span>Under City Admin Review — City Admin checks original order, Seller dispatch photos, and your evidence before approving pickup.</span>
                  </div>
                )}
                {rr.status === 'partner_assigned' && (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', fontWeight: 700, color: 'var(--q-success)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Truck size={14} />
                    <span>
                      Return Pickup Assigned: <strong>{rr.reverseDeliveryPartner?.name || 'Delivery Partner'}</strong>
                      {rr.reverseDeliveryPartner?.phoneE164 ? ` (${rr.reverseDeliveryPartner.phoneE164})` : ''} will collect all {rr.quantity ?? 1} unit(s).
                    </span>
                  </div>
                )}
                {rr.status === 'picked_up' && (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', fontWeight: 700, color: 'var(--q-purple)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Truck size={14} />
                    <span>Return Picked Up — Delivery Partner ({rr.reverseDeliveryPartner?.name || 'Agent'}) is returning this product to {rr.sellerName || 'Seller'}.</span>
                  </div>
                )}
                {rr.status === 'delivered_to_seller' && !rr.sellerReceiptConfirmed && (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', fontWeight: 600, color: 'var(--q-pending)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={14} style={{ flexShrink: 0 }} />
                    <span>Delivered to Seller — awaiting Seller to press <strong>Received</strong>. Refund stays on hold until Seller receipt and City Admin final verification.</span>
                  </div>
                )}
                {rr.status === 'delivered_to_seller' && rr.sellerReceiptConfirmed && (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', fontWeight: 700, color: 'var(--q-success)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
                    <span>Seller confirmed <strong>Received</strong> — under <strong>City Admin Final Verification</strong> before refund approval.</span>
                  </div>
                )}
                {rr.status === 'seller_refused' && (
                  <div className="q-alert q-alert-error" style={{ marginTop: 10 }}>
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span><strong>Refund On Hold:</strong> Seller raised a concern at handover; City Admin is verifying this return before finalizing refund.</span>
                  </div>
                )}
                {rr.status === 'ready_for_refund' && (
                  <div style={{ marginTop: 10, fontSize: '0.8rem', fontWeight: 700, color: 'var(--q-success)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
                    <span><strong>Refund Approved by City Admin</strong> — queued for Super Admin execution (target <strong>T+2 days</strong>, subject to bank/gateway processing).</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 2. CITY ADMIN DISPUTE ARBITRATION, VISUAL COMPARISON & PENALTY FIXATION
 * ============================================================================ */

export const CityAdminDisputeArbitrationPanel: React.FC<{
  orders: Array<CityAdminOrder | Order>;
  partners: CityAdminDeliveryPartner[];
  onRefresh: () => void;
}> = ({ orders, partners, onRefresh }) => {
  const [parentOrderFilter, setParentOrderFilter] = useState('');

  // Flatten every Parent Order's product-wise Return Requests into individual reviewable entries (Section 9)
  const allReturnRows = orders.flatMap((order) => {
    const returns = getReturnRequestsList(order);
    if (returns.length > 0) {
      return returns.map((rr, idx) => ({
        rowKey: `${order._id}:${rr._id || rr.returnRequestId || idx}`,
        returnId: rr._id || rr.returnRequestId || undefined,
        order,
        rr,
      }));
    }
    if (
      [
        'return_requested',
        'return_accepted',
        'return_partner_assigned',
        'return_picked_up',
        'return_delivered_to_seller',
        'return_seller_refused',
        'ready_for_refund',
        'refund_completed',
        'return_rejected',
      ].includes(order.fulfilmentStatus)
    ) {
      const syntheticRr: OrderReturnRequest = {
        status:
          order.fulfilmentStatus === 'return_requested'
            ? 'requested'
            : order.fulfilmentStatus === 'return_accepted'
              ? 'accepted'
              : order.fulfilmentStatus === 'return_partner_assigned'
                ? 'partner_assigned'
                : order.fulfilmentStatus === 'return_picked_up'
                  ? 'picked_up'
                  : order.fulfilmentStatus === 'return_delivered_to_seller'
                    ? 'delivered_to_seller'
                    : order.fulfilmentStatus === 'return_seller_refused'
                      ? 'seller_refused'
                      : order.fulfilmentStatus === 'ready_for_refund'
                        ? 'ready_for_refund'
                        : order.fulfilmentStatus === 'refund_completed'
                          ? 'refund_completed'
                          : 'rejected',
        reasonCode: 'damaged',
        reasonText: 'Return request submitted',
        boxConditionImages: [],
        productFaultImages: [],
        requestedAt: order.createdAt || new Date().toISOString(),
      };
      return [{ rowKey: `${order._id}:legacy`, returnId: undefined, order, rr: syntheticRr }];
    }
    return [];
  });

  const normalizedFilter = parentOrderFilter.trim().toLowerCase();
  const filteredReturnRows = normalizedFilter
    ? allReturnRows.filter(({ order, rr }) =>
        [
          order.orderReference,
          rr.returnRequestId,
          rr.productName,
          rr.sellerName,
          order.customerName,
          rr.status,
        ]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(normalizedFilter)),
      )
    : allReturnRows;

  const [selectedDispute, setSelectedDispute] = useState<{
    order: CityAdminOrder | Order;
    rr: OrderReturnRequest;
    returnId?: string;
  } | null>(null);
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [faultAttribution, setFaultAttribution] = useState<ReturnFaultAttribution>('seller_fault');
  const [penaltyRupees, setPenaltyRupees] = useState<string>('0');
  const [reviewNote, setReviewNote] = useState<string>(
    'Reviewed original order, Seller dispatch photos, and Customer return evidence.',
  );
  const [submitting, setSubmitting] = useState(false);
  const [selectedReversePartnerId, setSelectedReversePartnerId] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const onlineAvailablePartners = partners.filter(
    (p) => p.status === 'active' && p.isOnline !== false && p.availabilityStatus !== 'offline',
  );

  const handleArbitrate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDispute) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.arbitrateCityAdminReturnDispute(selectedDispute.order._id, {
        ...(selectedDispute.returnId ? { returnId: selectedDispute.returnId } : {}),
        decision,
        ...(decision === 'approved' ? { faultAttribution } : {}),
        ...(decision === 'approved' && faultAttribution === 'seller_fault' && Number(penaltyRupees) > 0
          ? { penaltyAmountRupees: Number(penaltyRupees) }
          : {}),
        reviewNote: reviewNote.trim() || 'Reviewed and decided by City Admin.',
      });
      setFeedback({
        type: 'success',
        text:
          decision === 'approved'
            ? `${selectedDispute.rr.returnRequestId || 'Return Request'} Approved (${faultAttribution.replaceAll('_', ' ').toUpperCase()}) for ${selectedDispute.rr.productName || 'product'}.`
            : `${selectedDispute.rr.returnRequestId || 'Return Request'} Rejected for ${selectedDispute.rr.productName || 'product'}. Customer notified; other products remain unaffected.`,
      });
      setSelectedDispute(null);
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Arbitration failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignReversePartner = async (orderId: string, returnId?: string, rrCode?: string) => {
    const partnerId = selectedReversePartnerId || onlineAvailablePartners[0]?._id || onlineAvailablePartners[0]?.id;
    if (!partnerId) {
      setFeedback({ type: 'error', text: 'Select an ONLINE & AVAILABLE Delivery Partner for reverse pickup.' });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.assignCityAdminReversePartner(String(orderId), {
        partnerId: String(partnerId),
        ...(returnId ? { returnId } : {}),
      });
      setFeedback({
        type: 'success',
        text: `Separate Return Pickup Partner assigned for ${rrCode || 'this Return Request'}!`,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not assign reverse delivery partner.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEscalateRefund = async (orderId: string, exceptional = false, returnId?: string, rrCode?: string) => {
    let resolutionNote =
      'Completed City Admin final verification after Seller confirmed Received. Refund approved and forwarded to Super Admin (target T+2 days).';
    if (exceptional) {
      const entered = window.prompt(
        `Enter City Admin exceptional resolution note (min 10 characters) for ${rrCode || 'this return'} explaining why refund is approved without Seller pressing Received:`,
        '',
      );
      if (entered === null) return;
      if (entered.trim().length < 10) {
        setFeedback({
          type: 'error',
          text: 'Please provide a documented City Admin resolution note of at least 10 characters.',
        });
        return;
      }
      resolutionNote = entered.trim();
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.escalateCityAdminOrderRefund(orderId, resolutionNote, exceptional, returnId);
      setFeedback({
        type: 'success',
        text: exceptional
          ? `${rrCode || 'Return'}: Exceptional resolution recorded — Refund Approved and Delivery Partner duty released.`
          : `${rrCode || 'Return'}: Final verification complete — Refund Approved (READY_FOR_REFUND) and forwarded to Super Admin (target T+2 days).`,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not approve refund.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const pendingArbitrationCount = allReturnRows.filter(({ rr }) => rr.status === 'requested').length;

  const formatRrLabel = (rr: OrderReturnRequest, orderRef: string, idx: number) =>
    rr.returnRequestId || `RR-${(orderRef || 'ORD').replace(/[^A-Za-z0-9]/g, '').slice(-5).toUpperCase()}-${String(idx + 1).padStart(2, '0')}`;

  return (
    <div className="ca-return-panel">
      <div className="ca-return-header">
        <div style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              style={{
                background: 'var(--ca-amber-soft, #FFFBEB)',
                color: 'var(--ca-amber-text, #B45309)',
                border: '1px solid var(--ca-amber-border, #FDE68A)',
                padding: '4px 11px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: '0.05em',
              }}
            >
              PRODUCT-WISE RETURN &amp; DISPUTE ARBITRATION · {pendingArbitrationCount} PENDING · {allReturnRows.length} TOTAL
            </span>
            <span
              style={{
                background: 'var(--ca-blue-soft, #EFF6FF)',
                color: 'var(--ca-blue-text, #1D4ED8)',
                border: '1px solid var(--ca-blue-border, #BFDBFE)',
                padding: '4px 11px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              Independent Per-Product Review · No Auto-Approval
            </span>
          </div>
          <h3 style={{ margin: '10px 0 4px', fontSize: 18, fontWeight: 800, color: 'var(--ca-text, #0F172A)' }}>
            Return Review, Fault Determination, Separate Pickup Dispatch &amp; Final Refund Verification
          </h3>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ca-muted, #64748B)', lineHeight: 1.5 }}>
            Every product Return Request is reviewed independently with its own Return Request ID, Return ON/OFF snapshot, pickup, Seller <strong style={{ color: 'var(--ca-text-soft, #334155)' }}>Received</strong> confirmation, and refund calculation.
          </p>
        </div>
        {allReturnRows.length > 0 && (
          <input
            type="search"
            className="ca-return-search"
            value={parentOrderFilter}
            onChange={(e) => setParentOrderFilter(e.target.value)}
            placeholder="Filter by Parent Order ID, RR ID, Seller, Product…"
          />
        )}
      </div>

      {feedback && (
        <div
          style={{
            marginTop: 14,
            padding: '11px 14px',
            borderRadius: 10,
            background: feedback.type === 'success' ? 'var(--ca-green-soft, #ECFDF5)' : 'var(--ca-red-soft, #FEF2F2)',
            border: `1px solid ${feedback.type === 'success' ? 'var(--ca-green-border, #A7F3D0)' : 'var(--ca-red-border, #FECACA)'}`,
            color: feedback.type === 'success' ? 'var(--ca-green-text, #15803D)' : 'var(--ca-red-text, #B91C1C)',
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* ZERO OPEN RETURN DISPUTES CARD */}
      {allReturnRows.length === 0 && (
        <div
          style={{
            marginTop: 14,
            padding: '16px 18px',
            borderRadius: 12,
            background: 'var(--ca-green-soft, #ECFDF5)',
            border: '1px solid var(--ca-green-border, #A7F3D0)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 14,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 15, color: 'var(--ca-green-text, #15803D)' }}>✓ No Pending Return Requests</strong>
              <span
                style={{
                  background: 'var(--ca-blue-soft, #EFF6FF)',
                  color: 'var(--ca-blue-text, #1D4ED8)',
                  border: '1px solid var(--ca-blue-border, #BFDBFE)',
                  padding: '3px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                City Admin Review Required
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--ca-muted, #64748B)', lineHeight: 1.5, maxWidth: 740 }}>
              Every product-level Customer return request enters this queue individually (grouped/filterable by Parent Order ID) for City Admin review and fault determination before any pickup is assigned.
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: 'var(--ca-green-text, #15803D)', fontWeight: 800, letterSpacing: '0.04em' }}>
              PRD RETURN GOVERNANCE
            </div>
          </div>
        </div>
      )}

      {/* List of Individual Product-Wise Return Requests */}
      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {filteredReturnRows.map(({ rowKey, returnId, order, rr }, rowIdx) => {
          const variantText = formatVariantSummary(rr.variantAttributes);
          const returnPolicyOn = Boolean(rr.returnAllowedSnapshot);
          const sellerLabel = rr.sellerName || order.sellerPickup?.sellerName || 'Quicky Seller';
          const rrCode = formatRrLabel(rr, order.orderReference, rowIdx);

          return (
            <div key={rowKey} className="ca-return-row">
              <div style={{ flex: '1 1 420px', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong
                    style={{
                      fontFamily: 'monospace',
                      fontSize: 13.5,
                      color: 'var(--ca-plum, #5B3FD9)',
                      background: 'var(--ca-plum-soft, rgba(91, 63, 217, 0.1))',
                      padding: '3px 8px',
                      borderRadius: 6,
                    }}
                  >
                    {rrCode}
                  </strong>
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: 12,
                      color: 'var(--ca-muted, #64748B)',
                      background: 'var(--ca-surface, #FFFFFF)',
                      border: '1px solid var(--ca-border, #E2E8F0)',
                      padding: '2px 8px',
                      borderRadius: 6,
                    }}
                  >
                    Parent #{order.orderReference}
                  </span>
                  <span
                    style={{
                      padding: '3px 9px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      background:
                        rr.status === 'rejected'
                          ? 'var(--ca-red-soft, #FEF2F2)'
                          : rr.status === 'refund_completed'
                            ? 'var(--ca-green-soft, #ECFDF5)'
                            : 'var(--ca-amber-soft, #FFFBEB)',
                      color:
                        rr.status === 'rejected'
                          ? 'var(--ca-red-text, #B91C1C)'
                          : rr.status === 'refund_completed'
                            ? 'var(--ca-green-text, #15803D)'
                            : 'var(--ca-amber-text, #B45309)',
                      border: `1px solid ${
                        rr.status === 'rejected'
                          ? 'var(--ca-red-border, #FECACA)'
                          : rr.status === 'refund_completed'
                            ? 'var(--ca-green-border, #A7F3D0)'
                            : 'var(--ca-amber-border, #FDE68A)'
                      }`,
                    }}
                  >
                    {rr.status.replaceAll('_', ' ').toUpperCase()}
                  </span>
                  <span
                    style={{
                      padding: '3px 9px',
                      borderRadius: 999,
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: returnPolicyOn ? 'var(--ca-green-soft, #ECFDF5)' : 'var(--ca-amber-soft, #FFFBEB)',
                      color: returnPolicyOn ? 'var(--ca-green-text, #15803D)' : 'var(--ca-amber-text, #B45309)',
                      border: `1px solid ${returnPolicyOn ? 'var(--ca-green-border, #A7F3D0)' : 'var(--ca-amber-border, #FDE68A)'}`,
                    }}
                  >
                    {returnPolicyOn ? 'Snapshot: Return ON' : 'Snapshot: Return OFF (Complaint)'}
                  </span>
                  <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--ca-text, #0F172A)' }}>
                    {formatRupees(rr.eligibleAmountPaise ?? order.totalPaise)}
                  </span>
                  {rr.status === 'partner_assigned' && (
                    <span
                      style={{
                        background: 'var(--ca-blue-soft, #EFF6FF)',
                        color: 'var(--ca-blue-text, #1D4ED8)',
                        border: '1px solid var(--ca-blue-border, #BFDBFE)',
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        fontWeight: 700,
                      }}
                    >
                      Pickup Assigned ({rr.reverseDeliveryPartner?.name || 'Partner'})
                    </span>
                  )}
                  {rr.status === 'delivered_to_seller' && !rr.sellerReceiptConfirmed && (
                    <span
                      style={{
                        background: 'var(--ca-amber-soft, #FFFBEB)',
                        color: 'var(--ca-amber-text, #B45309)',
                        border: '1px solid var(--ca-amber-border, #FDE68A)',
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        fontWeight: 700,
                      }}
                    >
                      Awaiting Seller &ldquo;Received&rdquo; · Refund On Hold · Partner Duty Active
                    </span>
                  )}
                  {rr.status === 'delivered_to_seller' && rr.sellerReceiptConfirmed && (
                    <span
                      style={{
                        background: 'var(--ca-green-soft, #ECFDF5)',
                        color: 'var(--ca-green-text, #15803D)',
                        border: '1px solid var(--ca-green-border, #A7F3D0)',
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        fontWeight: 700,
                      }}
                    >
                      ✓ Seller Pressed Received — Ready for Final Verification
                    </span>
                  )}
                  {rr.status === 'seller_refused' && (
                    <span
                      style={{
                        background: 'var(--ca-red-soft, #FEF2F2)',
                        color: 'var(--ca-red-text, #B91C1C)',
                        border: '1px solid var(--ca-red-border, #FECACA)',
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        fontWeight: 700,
                      }}
                    >
                      Seller Refused Return Parcel · Refund On Hold · Partner Duty Active
                    </span>
                  )}
                  {rr.status === 'ready_for_refund' && (
                    <span
                      style={{
                        background: 'var(--ca-plum-soft, rgba(91, 63, 217, 0.1))',
                        color: 'var(--ca-plum, #5B3FD9)',
                        border: '1px solid var(--ca-border-strong, #CBD5E1)',
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        fontWeight: 700,
                      }}
                    >
                      Refund Approved — Awaiting Super Admin (T+2 days)
                    </span>
                  )}
                </div>

                <div style={{ fontSize: 13, color: 'var(--ca-text, #0F172A)', marginTop: 8 }}>
                  Product: <strong>{rr.productName || order.items[0]?.productName || 'Order Item'}</strong>
                  {variantText ? ` (${variantText})` : ''} · Full Qty: <strong>{rr.quantity ?? 1}</strong> · Seller: <strong>{sellerLabel}</strong>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ca-muted, #64748B)', marginTop: 4 }}>
                  Customer: <strong style={{ color: 'var(--ca-text-soft, #334155)' }}>{order.customerName}</strong> · Reason:{' '}
                  <strong style={{ color: 'var(--ca-text-soft, #334155)' }}>{rr.reasonCode?.replaceAll('_', ' ').toUpperCase() || 'DAMAGED'}</strong> — &ldquo;
                  {rr.reasonText || 'Product discrepancy reported'}&rdquo;
                  {rr.requestedAt ? ` · ${new Date(rr.requestedAt).toLocaleString('en-IN')}` : ''}
                </div>
                {rr.arbitration?.decision && (
                  <div style={{ fontSize: 12, color: 'var(--ca-blue-text, #1D4ED8)', marginTop: 4, fontWeight: 600 }}>
                    Decision: {rr.arbitration.decision.toUpperCase()} · Fault:{' '}
                    {rr.arbitration.faultAttribution?.replaceAll('_', ' ').toUpperCase() || 'PENDING'}
                    {rr.arbitration.faultAttribution === 'customer_fault'
                      ? ' (Customer pays ₹10/3km + ₹5/km + ₹5 Quicky commission)'
                      : rr.arbitration.faultAttribution === 'seller_fault'
                        ? ' (Seller pays return charge · Customer eligible full refund)'
                        : ''}
                    {rr.arbitration.penaltyAmountPaise
                      ? ` · Extra Penalty: ${formatRupees(rr.arbitration.penaltyAmountPaise)}`
                      : ''}
                  </div>
                )}
                {rr.status === 'seller_refused' && (
                  <div style={{ fontSize: 12, color: 'var(--ca-red-text, #B91C1C)', marginTop: 4, fontWeight: 700 }}>
                    Seller Refusal Reason: {rr.sellerRefusalReason || 'Seller refused returned parcel at handover.'}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
                {rr.status === 'requested' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDispute({ order, rr: { ...rr, returnRequestId: rrCode }, returnId });
                      setDecision('approved');
                      setFaultAttribution(
                        rr.reasonCode === 'changed_mind' || rr.reasonCode === 'size_fit'
                          ? 'customer_fault'
                          : 'seller_fault',
                      );
                      setPenaltyRupees('0');
                      setFeedback(null);
                    }}
                    style={{
                      background: 'var(--ca-active-nav, linear-gradient(135deg, #5B3FD9 0%, #7C5CE6 100%))',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: 10,
                      padding: '10px 16px',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                      boxShadow: '0 4px 12px rgba(91, 63, 217, 0.28)',
                    }}
                  >
                    Inspect &amp; Decide ({rrCode})
                  </button>
                )}

                {rr.status === 'accepted' && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      className="ca-return-control"
                      value={selectedReversePartnerId}
                      onChange={(e) => setSelectedReversePartnerId(e.target.value)}
                      style={{ width: 'auto', minWidth: 230 }}
                    >
                      <option value="">Select Nearest ONLINE Partner ({onlineAvailablePartners.length} available)</option>
                      {onlineAvailablePartners.map((p) => (
                        <option key={p._id || p.id} value={p._id || p.id}>
                          {p.name || p.phoneE164} · ONLINE &amp; AVAILABLE {p.distanceKm != null ? `(${p.distanceKm} km)` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleAssignReversePartner(order._id, returnId, rrCode)}
                      style={{
                        background: 'var(--ca-active-nav, #5B3FD9)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: 10,
                        padding: '10px 15px',
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Assign Separate Return Pickup
                    </button>
                  </div>
                )}

                {rr.status === 'delivered_to_seller' && rr.sellerReceiptConfirmed && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleEscalateRefund(order._id, false, returnId, rrCode)}
                    style={{
                      background: 'var(--ca-green, #16A34A)',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: 10,
                      padding: '10px 16px',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    ✓ Final Verification &amp; Approve Refund
                  </button>
                )}

                {rr.status === 'delivered_to_seller' && !rr.sellerReceiptConfirmed && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ca-amber-text, #B45309)' }}>
                      Refund held until Seller presses &ldquo;Received&rdquo;
                    </span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleEscalateRefund(order._id, true, returnId, rrCode)}
                      style={{
                        background: 'var(--ca-amber, #D97706)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: 10,
                        padding: '9px 14px',
                        fontWeight: 700,
                        fontSize: 12.5,
                        cursor: 'pointer',
                      }}
                    >
                      Resolve Exceptionally
                    </button>
                  </div>
                )}

                {rr.status === 'seller_refused' && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleEscalateRefund(order._id, true, returnId, rrCode)}
                    style={{
                      background: 'var(--ca-red, #DC2626)',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: 10,
                      padding: '10px 16px',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Resolve Seller Refusal &amp; Approve Refund
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Side-by-Side Visual Comparison & Fault Attribution Panel (Scoped to Selected Return Request) */}
      {selectedDispute && (
        <div className="ca-return-modal">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 12,
              flexWrap: 'wrap',
              paddingBottom: 14,
              marginBottom: 16,
              borderBottom: '1px solid var(--ca-border, #E2E8F0)',
            }}
          >
            <div>
              <h4 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--ca-text, #0F172A)' }}>
                Return Review — {selectedDispute.rr.returnRequestId || 'Return Request'} · {selectedDispute.rr.productName || 'Product'} (Qty {selectedDispute.rr.quantity ?? 1})
              </h4>
              <div style={{ fontSize: 12.5, color: 'var(--ca-muted, #64748B)', marginTop: 4 }}>
                Parent Order <strong style={{ color: 'var(--ca-text-soft, #334155)' }}>#{selectedDispute.order.orderReference}</strong> · Seller:{' '}
                <strong style={{ color: 'var(--ca-text-soft, #334155)' }}>
                  {selectedDispute.rr.sellerName || selectedDispute.order.sellerPickup?.sellerName || 'Quicky Seller'}
                </strong>{' '}
                · Policy Snapshot:{' '}
                <strong style={{ color: selectedDispute.rr.returnAllowedSnapshot ? 'var(--ca-green-text, #15803D)' : 'var(--ca-amber-text, #B45309)' }}>
                  {selectedDispute.rr.returnAllowedSnapshot ? 'Return ON' : 'Return OFF (Complaint)'}
                </strong>
              </div>
            </div>
            <button type="button" className="ca-return-btn-ghost" onClick={() => setSelectedDispute(null)}>
              ✕ Close Review
            </button>
          </div>

          {/* Side-by-Side Gallery */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 16 }}>
            {/* Seller 5 Pre-Dispatch Inspection Photos */}
            <div
              style={{
                padding: 16,
                borderRadius: 12,
                background: 'var(--ca-surface, #FFFFFF)',
                border: '1px solid var(--ca-border, #E2E8F0)',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--ca-text, #0F172A)', marginBottom: 10 }}>
                Seller&apos;s Pre-Dispatch Inspection Photos (Ground Truth)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 10 }}>
                {(selectedDispute.order.preDispatchInspection?.imageUrls?.length === 5
                  ? selectedDispute.order.preDispatchInspection.imageUrls.map((url, idx) => ({
                      label: `Angle ${idx + 1}`,
                      url,
                    }))
                  : DEFAULT_SELLER_5_ANGLES
                ).map((item, idx) => (
                  <a
                    key={idx}
                    href={resolveProductImageUrl(item.url)}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      padding: 6,
                      borderRadius: 10,
                      background: 'var(--ca-surface-subtle, #F8FAFC)',
                      border: '1px solid var(--ca-border, #E2E8F0)',
                      textAlign: 'center',
                      textDecoration: 'none',
                      display: 'block',
                    }}
                  >
                    <img
                      src={resolveProductImageUrl(item.url)}
                      alt={item.label}
                      style={{ width: '100%', height: 74, objectFit: 'cover', borderRadius: 6, display: 'block' }}
                    />
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ca-muted, #64748B)', marginTop: 5 }}>
                      {item.label}
                    </div>
                  </a>
                ))}
              </div>
            </div>

            {/* Customer Box Condition + Product Fault Photos */}
            <div
              style={{
                padding: 16,
                borderRadius: 12,
                background: 'var(--ca-red-soft, #FEF2F2)',
                border: '1px solid var(--ca-red-border, #FECACA)',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--ca-red-text, #B91C1C)', marginBottom: 8 }}>
                Customer Return Evidence ({selectedDispute.rr.returnRequestId || 'Item'})
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  color: 'var(--ca-text, #0F172A)',
                  background: 'var(--ca-surface, #FFFFFF)',
                  border: '1px solid var(--ca-red-border, #FECACA)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  marginBottom: 10,
                }}
              >
                <strong style={{ color: 'var(--ca-red-text, #B91C1C)' }}>
                  Reason ({selectedDispute.rr.reasonCode?.replaceAll('_', ' ').toUpperCase()}):
                </strong>{' '}
                {selectedDispute.rr.reasonText}
              </div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: 6 }}>
                Outer Box Condition Images:
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                {(selectedDispute.rr.boxConditionImages?.length
                  ? selectedDispute.rr.boxConditionImages
                  : SAMPLE_BOX_IMAGES
                ).map((url, idx) => (
                  <a key={idx} href={resolveProductImageUrl(url)} target="_blank" rel="noreferrer">
                    <img
                      src={resolveProductImageUrl(url)}
                      alt={`Box ${idx + 1}`}
                      style={{
                        width: 84,
                        height: 76,
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: '1.5px solid var(--ca-red-border, #FCA5A5)',
                        display: 'block',
                      }}
                    />
                  </a>
                ))}
              </div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: 6 }}>
                Product Defect Close-Up Images:
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(selectedDispute.rr.productFaultImages?.length
                  ? selectedDispute.rr.productFaultImages
                  : SAMPLE_FAULT_IMAGES
                ).map((url, idx) => (
                  <a key={idx} href={resolveProductImageUrl(url)} target="_blank" rel="noreferrer">
                    <img
                      src={resolveProductImageUrl(url)}
                      alt={`Defect ${idx + 1}`}
                      style={{
                        width: 84,
                        height: 76,
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: '1.5px solid var(--ca-red-border, #FCA5A5)',
                        display: 'block',
                      }}
                    />
                  </a>
                ))}
              </div>
            </div>
          </div>

          {/* Arbitration & Fault Allocation Form */}
          <form
            onSubmit={handleArbitrate}
            style={{
              marginTop: 18,
              paddingTop: 16,
              borderTop: '1px solid var(--ca-border, #E2E8F0)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 14 }}>
              <label className="ca-return-field">
                <span className="ca-return-field-label">1. City Admin Decision *</span>
                <select
                  className="ca-return-control"
                  value={decision}
                  onChange={(e) => setDecision(e.target.value as 'approved' | 'rejected')}
                >
                  <option value="approved">✓ Approve Return (Proceed to Separate Pickup)</option>
                  <option value="rejected">✕ Reject Return (Notify Customer with Reason)</option>
                </select>
              </label>

              {decision === 'approved' && (
                <label className="ca-return-field">
                  <span className="ca-return-field-label">2. Fault Determination * (Return Charges)</span>
                  <select
                    className="ca-return-control"
                    value={faultAttribution}
                    onChange={(e) => {
                      const next = e.target.value as ReturnFaultAttribution;
                      setFaultAttribution(next);
                      if (next !== 'seller_fault') setPenaltyRupees('0');
                    }}
                  >
                    <option value="seller_fault">Seller Fault — Seller pays return charge · Full eligible refund</option>
                    <option value="customer_fault">Customer Fault — ₹10/3 km + ₹5/extra km + ₹5 commission deducted</option>
                  </select>
                </label>
              )}

              {decision === 'approved' && faultAttribution === 'seller_fault' && (
                <label className="ca-return-field">
                  <span className="ca-return-field-label">3. Additional Seller Penalty (₹ INR, Optional)</span>
                  <input
                    className="ca-return-control"
                    type="number"
                    min="0"
                    step="10"
                    value={penaltyRupees}
                    onChange={(e) => setPenaltyRupees(e.target.value)}
                    placeholder="0"
                  />
                  <span style={{ fontSize: 11, color: 'var(--ca-amber-text, #B45309)', marginTop: 4, display: 'block', fontWeight: 600 }}>
                    Return pickup fee ({formatRupees(1000 + Math.ceil(Math.max(0, (selectedDispute.order.deliveryDistanceKm ?? 0) - 3)) * 500)}) is automatically deducted from the Seller&apos;s payout.
                  </span>
                </label>
              )}
            </div>

            <label className="ca-return-field">
              <span className="ca-return-field-label">Decision Rationale &amp; Audit Note *</span>
              <textarea
                className="ca-return-control"
                required
                rows={2}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Enter detailed visual inspection finding comparing Seller pre-dispatch photos and Customer evidence..."
                style={{ minHeight: 72, resize: 'vertical' }}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="ca-return-btn-ghost" onClick={() => setSelectedDispute(null)}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                style={{
                  background: decision === 'approved' ? 'var(--ca-green, #16A34A)' : 'var(--ca-red, #DC2626)',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 10,
                  padding: '11px 20px',
                  fontSize: 13.5,
                  fontWeight: 800,
                  cursor: submitting ? 'not-allowed' : 'pointer',
                  opacity: submitting ? 0.7 : 1,
                  boxShadow:
                    decision === 'approved'
                      ? '0 4px 14px rgba(22, 163, 74, 0.32)'
                      : '0 4px 14px rgba(220, 38, 38, 0.32)',
                }}
              >
                {submitting
                  ? 'Saving Decision…'
                  : decision === 'approved'
                    ? `✓ Approve ${selectedDispute.rr.returnRequestId || 'Return'} (${faultAttribution === 'customer_fault' ? 'Customer Fault' : 'Seller Fault'})`
                    : `✕ Reject ${selectedDispute.rr.returnRequestId || 'Return'} & Notify Customer`}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 3. SELLER MONTHLY PAYOUT & ITEMIZED PENALTY DEDUCTIONS LEDGER
 * ============================================================================ */

export const SellerSettlementsLedgerPanel: React.FC = () => {
  const [data, setData] = useState<SellerSettlementsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    api
      .sellerSettlements()
      .then((res) => {
        if (mounted) setData(res);
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  if (loading || !data) return null;

  return (
    <div
      style={{
        marginTop: 20,
        padding: 18,
        borderRadius: 14,
        background: '#FFFFFF',
        border: '1px solid #E2E8F0',
        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.04)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <span style={{ fontSize: 11, fontWeight: 800, color: '#7C2D12', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            MONTHLY PAYOUT & PENALTY LEDGER ({data.monthLabel})
          </span>
          <h3 style={{ margin: '4px 0 0', fontSize: 17, color: '#0F172A' }}>
            Gross Monthly Payout − Accumulated Penalty Deductions = Net Settlement
          </h3>
        </div>
      </div>

      {/* Equation Summary Cards */}
      <div
        style={{
          marginTop: 14,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 12,
        }}
      >
        <div style={{ padding: 14, borderRadius: 10, background: '#F8FAFC', border: '1px solid #CBD5E1' }}>
          <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>Gross Monthly Payout ({data.completedOrdersCount} orders)</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#0F172A', marginTop: 4 }}>
            {formatRupees(data.grossMonthlyPayoutPaise)}
          </div>
        </div>

        <div style={{ padding: 14, borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA' }}>
          <div style={{ fontSize: 12, color: '#991B1B', fontWeight: 600 }}>− Accumulated Penalty Deductions ({data.penalties.length})</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#DC2626', marginTop: 4 }}>
            − {formatRupees(data.totalPenaltyDeductionsPaise)}
          </div>
        </div>

        <div style={{ padding: 14, borderRadius: 10, background: '#ECFDF5', border: '1px solid #A7F3D0' }}>
          <div style={{ fontSize: 12, color: '#065F46', fontWeight: 600 }}>= Final Net Monthly Settlement</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#059669', marginTop: 4 }}>
            {formatRupees(data.netSettlementPaise)}
          </div>
        </div>
      </div>

      {/* Itemized Penalty Deductions with Order IDs */}
      {data.penalties.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#991B1B', marginBottom: 8 }}>
            Itemized Penalty Deductions Ledger
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.penalties.map((p) => (
              <div
                key={p._id}
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: '#FFF5F5',
                  border: '1px solid #FEB2B2',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div>
                  <strong style={{ fontFamily: 'monospace' }}>Order #{p.orderReference}</strong> · {p.reason}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: p.settlementStatus === 'SETTLED' ? '#DCFCE7' : '#FEE2E2',
                      color: p.settlementStatus === 'SETTLED' ? '#166534' : '#991B1B',
                      fontWeight: 700,
                      fontSize: 11,
                    }}
                  >
                    {p.settlementStatus}
                  </span>
                  <strong style={{ color: '#DC2626', fontSize: 13 }}>− {formatRupees(p.penaltyAmountPaise)}</strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 4. DELIVERY PARTNER MONTHLY PAY SLIP & PENALTY DEDUCTIONS VIEW
 * ============================================================================ */

export const DeliveryPartnerPaySlipPanel: React.FC = () => {
  const [data, setData] = useState<PartnerSettlementsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    api
      .partnerSettlements()
      .then((res) => {
        if (mounted) setData(res);
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  if (loading || !data) return null;

  return (
    <div
      style={{
        marginTop: 8,
        padding: 20,
        borderRadius: 16,
        background: 'var(--dp-card, #FFFFFF)',
        color: 'var(--dp-text, #0F172A)',
        border: '1.5px solid var(--dp-border, #E2E8F0)',
        boxShadow: 'var(--dp-shadow, 0 4px 16px rgba(0, 0, 0, 0.04))',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--dp-surface-green-text, #16A34A)', textTransform: 'uppercase', letterSpacing: '0.06em', background: 'var(--dp-surface-green, #DCFCE7)', border: '1px solid var(--dp-surface-green-border, transparent)', padding: '3px 8px', borderRadius: 6 }}>
            ✓ ZERO-PENALTY POLICY ACTIVE
          </span>
          <h3 style={{ margin: '6px 0 0', fontSize: 18, color: 'var(--dp-text, #0F172A)', fontWeight: 800 }}>
            Delivery Partner Monthly Payout &amp; Earnings ({data.monthLabel})
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--dp-text-muted, #64748B)' }}>
            Distance-based trip payouts (₹15 up to 3 km + ₹5/started km · ₹35 per reverse pickup).
          </p>
        </div>
      </div>

      <div
        style={{
          marginTop: 16,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        }}
      >
        <div style={{ padding: 16, borderRadius: 12, background: 'var(--dp-card-subtle, #F8FAFC)', border: '1px solid var(--dp-border, #CBD5E1)' }}>
          <div style={{ fontSize: 12, color: 'var(--dp-text-muted, #475569)', fontWeight: 700 }}>
            Completed Trips
          </div>
          <div style={{ fontSize: 24, fontWeight: 900, color: 'var(--dp-text, #0F172A)', marginTop: 4 }}>
            {data.completedDeliveriesCount} <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--dp-text-muted, #64748B)' }}>trips</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--dp-text-muted, #64748B)', marginTop: 2 }}>
            Distance payout + ₹35 reverse bonus
          </div>
        </div>

        <div style={{ padding: 16, borderRadius: 12, background: 'var(--dp-surface-purple, #FAF5FF)', border: '1.5px solid var(--dp-surface-purple-border, #D8B4FE)' }}>
          <div style={{ fontSize: 12, color: 'var(--dp-surface-purple-text, #6B21A8)', fontWeight: 700 }}>
            Exact Net Payable Balance
          </div>
          <div style={{ fontSize: 24, fontWeight: 900, color: data.netSettlementPaise === 0 ? 'var(--dp-surface-green-text, #16A34A)' : 'var(--dp-surface-purple-text, #4A0E4E)', marginTop: 4 }}>
            {formatRupees(data.netSettlementPaise)}
          </div>
          <div style={{ fontSize: 11, color: data.netSettlementPaise === 0 ? 'var(--dp-surface-green-text, #16A34A)' : 'var(--dp-surface-purple-text, #6B21A8)', fontWeight: 700, marginTop: 2 }}>
            {data.netSettlementPaise === 0 && (data.alreadyDisbursedPaise ?? 0) > 0
              ? '✓ All Paid by Super Admin'
              : data.totalPenaltyDeductionsPaise > 0
                ? 'After applicable deductions'
                : 'Direct Bank / UPI Disbursement'}
          </div>
        </div>

        <div style={{ padding: 16, borderRadius: 12, background: 'var(--dp-surface-green, #ECFDF5)', border: '1px solid var(--dp-surface-green-border, #A7F3D0)' }}>
          <div style={{ fontSize: 12, color: 'var(--dp-surface-green-text, #15803D)', fontWeight: 700 }}>
            Already Paid by Quicky
          </div>
          <div style={{ fontSize: 24, fontWeight: 900, color: 'var(--dp-surface-green-text, #15803D)', marginTop: 4 }}>
            {formatRupees(data.alreadyDisbursedPaise ?? 0)}
          </div>
        </div>
      </div>

      {data.payoutHistory && data.payoutHistory.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--dp-text, #0F172A)', marginBottom: 8 }}>
            Payouts Received from Quicky:
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {data.payoutHistory.slice(0, 6).map((p) => (
              <div
                key={p._id}
                style={{
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'var(--dp-surface-green, #ECFDF5)',
                  border: '1px solid var(--dp-surface-green-border, #A7F3D0)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div>
                  <strong style={{ fontFamily: 'monospace' }}>{p.utrReference || p.payoutReference}</strong>
                  <span style={{ marginLeft: 8, opacity: 0.8 }}>
                    {new Date(p.disbursedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                </div>
                <strong style={{ color: 'var(--dp-surface-green-text, #15803D)' }}>
                  ✓ Paid {formatRupees(p.netPaidPaise)}
                </strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Guaranteed Rate Banner */}
      <div
        style={{
          marginTop: 16,
          padding: '12px 16px',
          borderRadius: 12,
          background: 'var(--dp-card-subtle, #F8FAFC)',
          border: '1px solid var(--dp-border, #E2E8F0)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          fontSize: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 18 }}>🛡️</span>
          <div>
            <strong style={{ color: 'var(--dp-text, #0F172A)' }}>Rider Protection Policy:</strong>{' '}
            <span style={{ color: 'var(--dp-text-muted, #475569)' }}>
              No fines or deductions are ever applied to riders. Consumer returns or cancellations do not reduce rider delivery pay.
            </span>
          </div>
        </div>
      </div>

      {/* Completed Trips Breakdown */}
      {data.completedTrips && data.completedTrips.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--dp-text, #0F172A)', marginBottom: 10 }}>
            Recent Completed Trips &amp; Payouts:
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.completedTrips.slice(0, 10).map((trip) => (
              <div
                key={trip.orderId}
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'var(--dp-section, #FFFFFF)',
                  border: '1px solid var(--dp-border, #E2E8F0)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 12,
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong style={{ color: 'var(--dp-text, #0F172A)', fontFamily: 'monospace' }}>Order #{trip.orderReference}</strong>
                  <span style={{ color: 'var(--dp-text-muted, #64748B)', marginLeft: 8, fontSize: 11 }}>
                    {new Date(trip.completedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ padding: '2px 8px', borderRadius: 999, background: 'var(--dp-surface-green, #DCFCE7)', color: 'var(--dp-surface-green-text, #166534)', border: '1px solid var(--dp-surface-green-border, transparent)', fontWeight: 800, fontSize: 11 }}>
                    ✓ Delivered
                  </span>
                  <strong style={{ color: 'var(--dp-surface-green-text, #15803D)', fontSize: 13 }}>
                    + {formatRupees(trip.payoutPaise)}
                  </strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 5. SUPER ADMIN 1-CLICK REFUND TRIGGER & MONTHLY SETTLEMENT LEDGER DASHBOARD
 * ============================================================================ */

export const SuperAdminRefundsAndSettlementsView: React.FC = () => {
  const [ledger, setLedger] = useState<SuperAdminSettlementsLedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [utrByOrder, setUtrByOrder] = useState<Record<string, string>>({});
  const [methodByOrder, setMethodByOrder] = useState<Record<string, 'upi' | 'bank_transfer' | 'payu'>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadLedger = async () => {
    setLoading(true);
    try {
      const res = await api.superAdminSettlements();
      setLedger(res);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLedger();
  }, []);

  const copyValue = (val: string, key: string) => {
    void navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleProcessRefund = async (
    orderId: string,
    orderReference: string,
    fallbackMethod: 'upi' | 'bank_transfer' | 'payu',
    returnId?: string,
    returnRequestId?: string,
  ) => {
    const rowKey = returnId ? `${orderId}:${returnId}` : orderId;
    const utr = (utrByOrder[rowKey] || '').trim();
    const paymentMethod = methodByOrder[rowKey] || fallbackMethod;
    setProcessingId(rowKey);
    setFeedback(null);
    try {
      await api.processSuperAdminRefund(orderId, {
        paymentMethod,
        ...(returnId ? { returnId } : {}),
        ...(utr.length >= 6 ? { utrReference: utr } : {}),
      });
      setFeedback({
        type: 'success',
        text: `Refund disbursed to Customer's bank/UPI account for ${returnRequestId ? `${returnRequestId} (` : ''}Order #${orderReference}${returnRequestId ? ')' : ''} (REFUND_COMPLETED)!`,
      });
      setUtrByOrder((prev) => ({ ...prev, [rowKey]: '' }));
      await loadLedger();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to process refund.',
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleSettlePenalty = async (penaltyId: string) => {
    setProcessingId(penaltyId);
    try {
      await api.settleSuperAdminPenalty(penaltyId);
      await loadLedger();
    } finally {
      setProcessingId(null);
    }
  };

  if (loading && !ledger) {
    return <div style={{ padding: 20 }}>Loading Super Admin Refunds, Bank Accounts &amp; Settlement Ledger…</div>;
  }
  if (!ledger) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginTop: 16 }}>
      {feedback && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 10,
            background: feedback.type === 'success' ? '#ECFDF5' : '#FEF2F2',
            border: `1px solid ${feedback.type === 'success' ? '#10B981' : '#EF4444'}`,
            color: feedback.type === 'success' ? '#065F46' : '#991B1B',
            fontWeight: 700,
            fontSize: 13,
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Priority Customer Return Refund Queue with Exact Calculated Refund & Full Bank/UPI Details */}
      <div
        style={{
          padding: 20,
          borderRadius: 16,
          background: 'var(--sa-surface, #FFFFFF)',
          border: `1px solid ${ledger.pendingRefundOrders.length > 0 ? 'var(--sa-red-border, #FECACA)' : 'var(--sa-green-border, #A7F3D0)'}`,
          borderTop: `3px solid ${ledger.pendingRefundOrders.length > 0 ? 'var(--sa-red, #DC2626)' : 'var(--sa-green, #16A34A)'}`,
          color: 'var(--sa-text, #0F172A)',
          boxShadow: 'var(--sa-shadow, 0 2px 12px rgba(15, 23, 42, 0.05))',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <span
              style={{
                padding: '4px 11px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 800,
                background: ledger.pendingRefundOrders.length > 0 ? 'var(--sa-red-soft, #FEF2F2)' : 'var(--sa-green-soft, #ECFDF5)',
                color: ledger.pendingRefundOrders.length > 0 ? 'var(--sa-red-text, #B91C1C)' : 'var(--sa-green-text, #15803D)',
                border: `1px solid ${ledger.pendingRefundOrders.length > 0 ? 'var(--sa-red-border, #FECACA)' : 'var(--sa-green-border, #A7F3D0)'}`,
              }}
            >
              {ledger.pendingRefundOrders.length > 0
                ? `CUSTOMER RETURN REFUNDS PENDING (${ledger.pendingRefundOrders.length} · ${formatRupees(ledger.summary.pendingRefundsAmountPaise ?? 0)})`
                : '✓ ALL APPROVED CUSTOMER REFUNDS DISBURSED'}
            </span>
            <h3 style={{ margin: '8px 0 3px', fontSize: 17, fontWeight: 800, color: 'var(--sa-text, #0F172A)' }}>
              Customer Return Refund Execution &amp; Bank Details
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--sa-muted, #64748B)' }}>
              Seller Fault = 100% eligible product refund · Customer Fault = Product Paid − Return Pickup Fee (₹10/3 km + ₹5/km) − ₹5 Quicky commission · Target: T+2 days.
            </div>
          </div>
          <button type="button" className="button-outline" onClick={() => void loadLedger()}>
            ↻ Refresh Ledger
          </button>
        </div>

        {ledger.pendingRefundOrders.length > 0 && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {ledger.pendingRefundOrders.map((order, idx) => {
              const rowReturnId = order.returnId || order.returnRequest?._id;
              const rowRrCode = order.returnRequestId || order.returnRequest?.returnRequestId;
              const rowKey = rowReturnId ? `${order._id}:${rowReturnId}` : `${order._id}:${idx}`;
              const calc = order.refundCalculation;
              const refundAmt = calc?.refundAmountPaise ?? order.returnRequest?.eligibleAmountPaise ?? order.subtotalPaise ?? order.totalPaise;
              const eligibleAmt = calc?.eligibleAmountPaise ?? order.returnRequest?.eligibleAmountPaise ?? order.subtotalPaise ?? order.totalPaise;
              const deductionAmt = calc?.deductionAmountPaise ?? 0;
              const isCustomerFault = calc?.fault === 'customer';
              const bank = order.bankAccount;
              const bankMissing = !bank || bank.isPending;
              const displayAccount = bank?.accountNumber || bank?.accountNumberMasked || 'Not provided';
              const defaultMethod: 'upi' | 'bank_transfer' | 'payu' = bank?.upiId && !bank?.accountNumber ? 'upi' : 'bank_transfer';
              const chosenMethod = methodByOrder[rowKey] || defaultMethod;
              const upiString = bank?.upiId
                ? `upi://pay?pa=${encodeURIComponent(bank.upiId)}&pn=${encodeURIComponent(bank.accountHolderName || order.customerName)}&am=${(refundAmt / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Quicky-Refund-${rowRrCode || order.orderReference}`)}`
                : '';

              return (
                <div
                  key={rowKey}
                  style={{
                    padding: 16,
                    borderRadius: 12,
                    background: 'var(--sa-surface-subtle, #F8FAFC)',
                    border: '1px solid var(--sa-border-strong, #CBD5E1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        {rowRrCode && (
                          <strong
                            style={{
                              fontFamily: 'monospace',
                              fontSize: 13.5,
                              color: 'var(--sa-plum, #5B3FD9)',
                              background: 'var(--sa-plum-soft, rgba(91, 63, 217, 0.1))',
                              padding: '2px 8px',
                              borderRadius: 6,
                            }}
                          >
                            {rowRrCode}
                          </strong>
                        )}
                        <strong style={{ fontFamily: 'monospace', fontSize: 13, color: 'var(--sa-text, #0F172A)' }}>
                          Parent #{order.orderReference}
                        </strong>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 800,
                            background: 'var(--sa-red-soft, #FEF2F2)',
                            color: 'var(--sa-red-text, #B91C1C)',
                            border: '1px solid var(--sa-red-border, #FECACA)',
                          }}
                        >
                          {order.fulfilmentStatus.replaceAll('_', ' ').toUpperCase()}
                        </span>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 800,
                            background: isCustomerFault ? 'var(--sa-amber-soft, #FFFBEB)' : 'var(--sa-blue-soft, #EFF6FF)',
                            color: isCustomerFault ? 'var(--sa-amber-text, #B45309)' : 'var(--sa-blue-text, #1D4ED8)',
                            border: `1px solid ${isCustomerFault ? 'var(--sa-amber-border, #FDE68A)' : 'var(--sa-blue-border, #BFDBFE)'}`,
                          }}
                        >
                          {isCustomerFault ? 'CUSTOMER FAULT (DEDUCTION APPLIES)' : 'SELLER FAULT (100% REFUND)'}
                        </span>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--sa-muted, #64748B)' }}>
                          Paid via {order.paymentMethod.toUpperCase()}
                        </span>
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--sa-text, #0F172A)', marginTop: 6 }}>
                        Customer: <strong>{order.customerName}</strong> ({order.customerPhoneE164 || 'No phone'})
                        {order.returnRequest?.productName && (
                          <> · Product: <strong>{order.returnRequest.productName}</strong> (Full Qty {order.returnRequest.quantity ?? 1})</>
                        )}
                        {order.returnRequest?.sellerName && <> · Seller: <strong>{order.returnRequest.sellerName}</strong></>}
                      </div>
                      {order.returnRequest?.reasonText && (
                        <div style={{ fontSize: 12, color: 'var(--sa-muted, #64748B)', marginTop: 2 }}>
                          Reason ({order.returnRequest.reasonCode.replaceAll('_', ' ')}): {order.returnRequest.reasonText}
                        </div>
                      )}
                    </div>

                    {/* Exact Refund Calculation Box */}
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: 10,
                        background: 'var(--sa-green-soft, #ECFDF5)',
                        border: '1px solid var(--sa-green-border, #A7F3D0)',
                        textAlign: 'right',
                        minWidth: 230,
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--sa-green-text, #15803D)', textTransform: 'uppercase' }}>
                        Exact Payable Refund Amount
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 900, color: 'var(--sa-green-text, #15803D)' }}>
                        {formatRupees(refundAmt)}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--sa-muted, #64748B)', marginTop: 2 }}>
                        Product Paid: {formatRupees(eligibleAmt)}
                        {deductionAmt > 0
                          ? ` − Pickup ${formatRupees(calc?.pickupFeePaise ?? 0)} − Quicky ₹5.00`
                          : ' · ₹0 deductions'}
                      </div>
                    </div>
                  </div>

                  {/* Customer Provided Bank / UPI Coordinates */}
                  {bankMissing ? (
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: 8,
                        background: 'var(--sa-red-soft, #FEF2F2)',
                        border: '1px solid var(--sa-red-border, #FECACA)',
                        color: 'var(--sa-red-text, #B91C1C)',
                        fontSize: 12.5,
                        fontWeight: 700,
                      }}
                    >
                      Customer bank account / UPI details are missing. Refund execution is held until Customer saves valid refund details.
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 12,
                        background: 'var(--sa-surface, #FFFFFF)',
                        border: '1px solid var(--sa-border-strong, #CBD5E1)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 16,
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div style={{ display: 'grid', gap: 10, flex: '1 1 360px', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 800,
                              letterSpacing: '0.04em',
                              textTransform: 'uppercase',
                              padding: '2px 8px',
                              borderRadius: 999,
                              background: 'var(--sa-green-soft, #ECFDF5)',
                              color: 'var(--sa-green-text, #15803D)',
                              border: '1px solid var(--sa-green-border, #A7F3D0)',
                            }}
                          >
                            🏦 Verified Customer Refund Destination
                          </span>
                          <span style={{ fontSize: 11.5, color: 'var(--sa-muted, #64748B)', fontWeight: 600 }}>
                            {bank.accountNumber && bank.upiId
                              ? 'Bank Account + UPI Available'
                              : bank.upiId
                                ? 'UPI Direct Transfer Ready'
                                : 'Bank Transfer (IMPS / NEFT) Ready'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, fontSize: 12.5, color: 'var(--sa-text, #0F172A)' }}>
                          <div>
                            <small style={{ display: 'block', color: 'var(--sa-muted, #64748B)', marginBottom: 2 }}>Account Holder</small>
                            <strong>{bank.accountHolderName}</strong>
                          </div>
                          {(bank.accountNumber || (bank.ifscCode && bank.ifscCode !== 'PENDING' && bank.ifscCode !== 'UPI_ONLY')) && (
                            <>
                              <div>
                                <small style={{ display: 'block', color: 'var(--sa-muted, #64748B)', marginBottom: 2 }}>Bank Name</small>
                                <strong>{bank.bankName}</strong>
                              </div>
                              <div>
                                <small style={{ display: 'block', color: 'var(--sa-muted, #64748B)', marginBottom: 2 }}>Account Number</small>
                                <code style={{ fontWeight: 800, fontSize: 13 }}>{displayAccount}</code>
                                {bank.accountNumber && (
                                  <button type="button" onClick={() => copyValue(bank.accountNumber!, `c-acc-${rowKey}`)} style={{ marginLeft: 6, fontSize: 10.5, padding: '2px 7px', borderRadius: 5, border: '1px solid var(--sa-border-strong, #CBD5E1)', background: 'var(--sa-surface-subtle, #F8FAFC)', color: 'var(--sa-text, #0F172A)', cursor: 'pointer' }}>
                                    {copiedKey === `c-acc-${rowKey}` ? '✓ Copied' : 'Copy'}
                                  </button>
                                )}
                              </div>
                              <div>
                                <small style={{ display: 'block', color: 'var(--sa-muted, #64748B)', marginBottom: 2 }}>IFSC Code</small>
                                <code style={{ fontWeight: 800, fontSize: 13 }}>{bank.ifscCode}</code>
                                {bank.ifscCode && bank.ifscCode !== 'PENDING' && bank.ifscCode !== 'UPI_ONLY' && (
                                  <button type="button" onClick={() => copyValue(bank.ifscCode, `c-ifsc-${rowKey}`)} style={{ marginLeft: 6, fontSize: 10.5, padding: '2px 7px', borderRadius: 5, border: '1px solid var(--sa-border-strong, #CBD5E1)', background: 'var(--sa-surface-subtle, #F8FAFC)', color: 'var(--sa-text, #0F172A)', cursor: 'pointer' }}>
                                    {copiedKey === `c-ifsc-${rowKey}` ? '✓ Copied' : 'Copy'}
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                          {bank.upiId ? (
                            <div>
                              <small style={{ display: 'block', color: 'var(--sa-muted, #64748B)', marginBottom: 2 }}>UPI ID</small>
                              <code style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--sa-blue-text, #1D4ED8)' }}>{bank.upiId}</code>
                              <button type="button" onClick={() => copyValue(bank.upiId!, `c-upi-${rowKey}`)} style={{ marginLeft: 6, fontSize: 10.5, padding: '2px 7px', borderRadius: 5, border: '1px solid var(--sa-blue-border, #BFDBFE)', background: 'var(--sa-blue-soft, #EFF6FF)', color: 'var(--sa-blue-text, #1D4ED8)', cursor: 'pointer' }}>
                                {copiedKey === `c-upi-${rowKey}` ? '✓ Copied' : 'Copy'}
                              </button>
                            </div>
                          ) : (
                            <div>
                              <small style={{ display: 'block', color: 'var(--sa-muted, #64748B)', marginBottom: 2 }}>UPI ID</small>
                              <span style={{ fontSize: 12, color: 'var(--sa-muted, #64748B)' }}>Not provided (use IMPS / NEFT)</span>
                            </div>
                          )}
                        </div>
                      </div>
                      {upiString && (
                        <div style={{ textAlign: 'center', flexShrink: 0 }}>
                          <img
                            src={`https://api.qrserver.com/v1/create-qr-code/?size=96x96&data=${encodeURIComponent(upiString)}`}
                            alt="Scan to pay customer refund via UPI"
                            style={{ width: 84, height: 84, borderRadius: 8, border: '1px solid var(--sa-border-strong, #CBD5E1)', background: '#FFFFFF', padding: 4, display: 'block' }}
                          />
                          <small style={{ display: 'block', marginTop: 4, fontSize: 10, color: 'var(--sa-muted, #64748B)', fontWeight: 700 }}>
                            Scan UPI · {formatRupees(refundAmt)}
                          </small>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Super Admin Execution Controls */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'flex-end' }}>
                    <select
                      value={chosenMethod}
                      onChange={(e) => setMethodByOrder((prev) => ({ ...prev, [rowKey]: e.target.value as 'upi' | 'bank_transfer' | 'payu' }))}
                      style={{
                        padding: '9px 12px',
                        borderRadius: 10,
                        border: '1px solid var(--sa-border-strong, #CBD5E1)',
                        background: 'var(--sa-input-bg, #FFFFFF)',
                        color: 'var(--sa-text, #0F172A)',
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      <option value="bank_transfer">Bank Transfer (IMPS / NEFT)</option>
                      <option value="upi">UPI Direct Transfer</option>
                      <option value="payu">PayU Gateway Refund</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Bank UTR / UPI Ref (optional, min 6 chars)"
                      value={utrByOrder[rowKey] || ''}
                      onChange={(e) => setUtrByOrder((prev) => ({ ...prev, [rowKey]: e.target.value.trim() }))}
                      style={{
                        padding: '9px 12px',
                        borderRadius: 10,
                        border: '1px solid var(--sa-border-strong, #CBD5E1)',
                        background: 'var(--sa-input-bg, #FFFFFF)',
                        color: 'var(--sa-text, #0F172A)',
                        fontSize: 13,
                        minWidth: 290,
                        flex: '0 1 320px',
                        fontFamily: 'monospace',
                      }}
                    />
                    <button
                      type="button"
                      disabled={processingId === rowKey || bankMissing}
                      onClick={() => void handleProcessRefund(order._id, order.orderReference, defaultMethod, rowReturnId, rowRrCode)}
                      style={{
                        background: bankMissing ? 'var(--sa-muted, #94A3B8)' : 'var(--sa-green, #16A34A)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: 10,
                        padding: '10px 18px',
                        fontSize: 13,
                        fontWeight: 800,
                        cursor: bankMissing ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {processingId === rowKey ? 'Disbursing Refund…' : `✓ Confirm Refund Paid (${formatRupees(refundAmt)})`}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Completed Customer Refunds History */}
      {ledger.completedRefundOrders.length > 0 && (
        <div
          style={{
            padding: 16,
            borderRadius: 12,
            background: 'var(--sa-surface, #FFFFFF)',
            border: '1px solid var(--sa-border, #E2E8F0)',
            color: 'var(--sa-text, #0F172A)',
          }}
        >
          <h4 style={{ margin: '0 0 10px', fontSize: 15, color: 'var(--sa-text, #0F172A)' }}>
            ✓ Completed Customer Refunds ({ledger.completedRefundOrders.length})
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ledger.completedRefundOrders.slice(0, 10).map((r, idx) => (
              <div
                key={`${r._id}:${r.returnId || idx}`}
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'var(--sa-green-soft, #ECFDF5)',
                  border: '1px solid var(--sa-green-border, #A7F3D0)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  fontSize: 12.5,
                }}
              >
                <div>
                  {r.returnRequestId && <strong style={{ fontFamily: 'monospace', color: 'var(--sa-green-text, #15803D)' }}>{r.returnRequestId} · </strong>}
                  <strong style={{ fontFamily: 'monospace' }}>#{r.orderReference}</strong> · {r.customerName}
                  {r.returnRequest?.productName && <> · {r.returnRequest.productName} (×{r.returnRequest.quantity ?? 1})</>}
                  {r.refund?.bankName && <> · {r.refund.bankName} ({r.refund.upiId || r.refund.bankAccountNumberMasked})</>}
                  {r.refund?.deductionNote && <div style={{ fontSize: 11.5, color: 'var(--sa-green-text, #15803D)' }}>{r.refund.deductionNote}</div>}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <strong style={{ color: 'var(--sa-green-text, #15803D)' }}>{formatRupees(r.refund?.refundAmountPaise ?? r.refundCalculation?.refundAmountPaise ?? r.totalPaise)}</strong>
                  {r.refund?.transactionReference && <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--sa-muted, #64748B)' }}>Ref: {r.refund.transactionReference}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Platform Financial & Quicky Net Income Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <div style={{ padding: 14, borderRadius: 12, background: 'var(--sa-surface, #FFFFFF)', border: '1px solid var(--sa-border, #E2E8F0)' }}>
          <div style={{ fontSize: 12, color: 'var(--sa-muted, #64748B)', fontWeight: 600 }}>Net Merchandise Sales</div>
          <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--sa-text, #0F172A)', marginTop: 4 }}>{formatRupees(ledger.summary.grossSalesPaise)}</div>
        </div>
        <div style={{ padding: 14, borderRadius: 12, background: 'var(--sa-plum-soft, #EEF2FF)', border: '1px solid var(--sa-border-strong, #C7D2FE)' }}>
          <div style={{ fontSize: 12, color: 'var(--sa-plum, #3730A3)', fontWeight: 700 }}>Quicky Net Income</div>
          <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--sa-text, #4338CA)', marginTop: 4 }}>
            {formatRupees(ledger.summary.quickyGrossRevenuePaise ?? ledger.summary.platformCommissionsPaise)}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--sa-muted, #4338CA)' }}>
            After return reversals &amp; rider payouts
          </div>
        </div>
        <div style={{ padding: 14, borderRadius: 12, background: 'var(--sa-red-soft, #FEF2F2)', border: '1px solid var(--sa-red-border, #FECACA)' }}>
          <div style={{ fontSize: 12, color: 'var(--sa-red-text, #991B1B)', fontWeight: 700 }}>Pending Customer Refunds</div>
          <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--sa-red-text, #DC2626)', marginTop: 4 }}>
            {formatRupees(ledger.summary.pendingRefundsAmountPaise ?? 0)}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--sa-muted, #991B1B)' }}>{ledger.summary.pendingRefundsCount} order(s) awaiting payout</div>
        </div>
        <div style={{ padding: 14, borderRadius: 12, background: 'var(--sa-amber-soft, #FFFBEB)', border: '1px solid var(--sa-amber-border, #FDE68A)' }}>
          <div style={{ fontSize: 12, color: 'var(--sa-amber-text, #92400E)', fontWeight: 700 }}>Customer Refunds Disbursed</div>
          <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--sa-amber-text, #D97706)', marginTop: 4 }}>
            {formatRupees(ledger.summary.totalRefundsDisbursedPaise)}
          </div>
        </div>
        <div style={{ padding: 14, borderRadius: 12, background: 'var(--sa-green-soft, #ECFDF5)', border: '1px solid var(--sa-green-border, #A7F3D0)' }}>
          <div style={{ fontSize: 12, color: 'var(--sa-green-text, #065F46)', fontWeight: 700 }}>Net Pending Role Payouts</div>
          <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--sa-green-text, #059669)', marginTop: 4 }}>
            {formatRupees(ledger.summary.finalNetPayoutsPaise)}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--sa-muted, #065F46)' }}>Sellers + City Admins + Delivery Partners</div>
        </div>
      </div>

      {/* All-Role Bank Details & Payable Amounts Snapshot (Sellers, City Admins, Delivery Partners) */}
      <div style={{ padding: 16, borderRadius: 12, background: 'var(--sa-surface, #FFFFFF)', border: '1px solid var(--sa-border, #E2E8F0)', color: 'var(--sa-text, #0F172A)', display: 'grid', gap: 14 }}>
        <h4 style={{ margin: 0, fontSize: 15, color: 'var(--sa-text, #0F172A)' }}>
          🏦 Beneficiary Bank Details &amp; Exact Net Payable Amounts
        </h4>

        {/* Sellers */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--sa-amber-text, #B45309)', marginBottom: 6 }}>
            SELLERS ({ledger.sellerSettlements.length})
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {ledger.sellerSettlements.map((s) => (
              <div key={s.sellerId} style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--sa-surface-subtle, #FFFBEB)', border: '1px solid var(--sa-amber-border, #FDE68A)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, fontSize: 12.5 }}>
                <div>
                  <strong>{s.sellerName}</strong> ({s.phoneE164 || s.city})
                  <div style={{ fontSize: 11.5, color: 'var(--sa-muted, #475569)', marginTop: 2 }}>
                    Bank: <strong style={{ color: 'var(--sa-text)' }}>{s.bankAccount?.bankName || 'Pending'}</strong> · Holder: <strong style={{ color: 'var(--sa-text)' }}>{s.bankAccount?.accountHolderName || s.sellerName}</strong> · A/C: <code>{s.bankAccount?.accountNumber || s.bankAccount?.accountNumberMasked || 'PENDING'}</code> · IFSC: <code>{s.bankAccount?.ifscCode || 'PENDING'}</code>{s.bankAccount?.upiId ? <> · UPI: <code>{s.bankAccount.upiId}</code></> : null}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 15, fontWeight: 900, color: s.netSettlementPaise > 0 ? 'var(--sa-green-text, #047857)' : 'var(--sa-muted, #64748B)' }}>
                    Payable: {formatRupees(s.netSettlementPaise)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--sa-muted, #64748B)' }}>
                    Net after all deductions
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* City Admins */}
        {ledger.cityAdminSettlements && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--sa-plum, #4338CA)', marginBottom: 6 }}>
              CITY ADMINS ({ledger.cityAdminSettlements.length}) — ₹100/day + Rating Incentive
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {ledger.cityAdminSettlements.map((c) => (
                <div key={c.cityAdminId} style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--sa-surface-subtle, #EEF2FF)', border: '1px solid var(--sa-border-strong, #C7D2FE)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, fontSize: 12.5 }}>
                  <div>
                    <strong>{c.cityAdminName}</strong> ({c.city} · {c.phoneE164})
                    <div style={{ fontSize: 11.5, color: 'var(--sa-muted, #475569)', marginTop: 2 }}>
                      Bank: <strong style={{ color: 'var(--sa-text)' }}>{c.bankAccount.bankName}</strong> · Holder: <strong style={{ color: 'var(--sa-text)' }}>{c.bankAccount.accountHolderName}</strong> · A/C: <code>{c.bankAccount.accountNumber || c.bankAccount.accountNumberMasked}</code> · IFSC: <code>{c.bankAccount.ifscCode}</code>{c.bankAccount.upiId ? <> · UPI: <code>{c.bankAccount.upiId}</code></> : null}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 15, fontWeight: 900, color: c.netSettlementPaise > 0 ? 'var(--sa-green-text, #047857)' : 'var(--sa-muted, #64748B)' }}>
                      Payable: {formatRupees(c.netSettlementPaise)}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--sa-muted, #64748B)' }}>
                      Net balance payable
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Delivery Partners */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--sa-blue-text, #0369A1)', marginBottom: 6 }}>
            DELIVERY PARTNERS ({ledger.deliveryPartnerSettlements.length}) — ₹15 up to 3 km + ₹5/started km
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {ledger.deliveryPartnerSettlements.map((p) => (
              <div key={p.partnerId} style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--sa-surface-subtle, #F0F9FF)', border: '1px solid var(--sa-blue-border, #BAE6FD)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, fontSize: 12.5 }}>
                <div>
                  <strong>{p.partnerName}</strong> ({p.phoneE164 || p.city} · {p.tripsCount} trip(s))
                  <div style={{ fontSize: 11.5, color: 'var(--sa-muted, #475569)', marginTop: 2 }}>
                    Bank: <strong style={{ color: 'var(--sa-text)' }}>{p.bankAccount?.bankName || 'Pending'}</strong> · Holder: <strong style={{ color: 'var(--sa-text)' }}>{p.bankAccount?.accountHolderName || p.partnerName}</strong> · A/C: <code>{p.bankAccount?.accountNumber || p.bankAccount?.accountNumberMasked || 'PENDING'}</code> · IFSC: <code>{p.bankAccount?.ifscCode || 'PENDING'}</code>{p.bankAccount?.upiId ? <> · UPI: <code>{p.bankAccount.upiId}</code></> : null}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 15, fontWeight: 900, color: p.netSettlementPaise > 0 ? 'var(--sa-green-text, #047857)' : 'var(--sa-muted, #64748B)' }}>
                    Payable: {formatRupees(p.netSettlementPaise)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--sa-muted, #64748B)' }}>
                    Net balance payable
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Itemized Penalty Deductions Ledger (Sellers & Delivery Partners) */}
      <div style={{ padding: 16, borderRadius: 12, background: 'var(--sa-surface, #FFFFFF)', border: '1px solid var(--sa-border, #E2E8F0)', color: 'var(--sa-text, #0F172A)' }}>
        <h4 style={{ margin: '0 0 10px', fontSize: 15, color: 'var(--sa-text, #0F172A)' }}>
          ⚖️ Automated Penalty Deductions Ledger ({ledger.penaltyLedger.length} Entries)
        </h4>
        {ledger.penaltyLedger.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--sa-muted, #64748B)' }}>No active or settled penalties recorded this month.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ledger.penaltyLedger.map((p) => (
              <div
                key={p._id}
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'var(--sa-surface-subtle, #F8FAFC)',
                  border: '1px solid var(--sa-border-strong, #CBD5E1)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <div>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: p.partyType === 'seller' ? 'var(--sa-amber-soft, #FEF3C7)' : 'var(--sa-blue-soft, #DBEAFE)',
                      color: p.partyType === 'seller' ? 'var(--sa-amber-text, #92400E)' : 'var(--sa-blue-text, #1E40AF)',
                      fontWeight: 800,
                      fontSize: 10,
                      marginRight: 8,
                    }}
                  >
                    {p.partyType?.toUpperCase()}
                  </span>
                  <strong>{p.partyName}</strong> · Order <span style={{ fontFamily: 'monospace' }}>#{p.orderReference}</span> —{' '}
                  {p.reason}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontWeight: 800, color: 'var(--sa-red-text, #DC2626)' }}>− {formatRupees(p.penaltyAmountPaise)}</span>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: p.settlementStatus === 'SETTLED' ? 'var(--sa-green-soft, #DCFCE7)' : 'var(--sa-red-soft, #FEE2E2)',
                      color: p.settlementStatus === 'SETTLED' ? 'var(--sa-green-text, #166534)' : 'var(--sa-red-text, #991B1B)',
                      fontWeight: 700,
                      fontSize: 11,
                    }}
                  >
                    {p.settlementStatus}
                  </span>
                  {p.settlementStatus !== 'SETTLED' && (
                    <button
                      type="button"
                      className="sa-btn-outline"
                      style={{ padding: '4px 10px', fontSize: 11 }}
                      disabled={processingId === p._id}
                      onClick={() => handleSettlePenalty(p._id)}
                    >
                      Mark Settled
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
