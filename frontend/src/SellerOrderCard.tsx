import { useState } from 'react';
import type { ReactNode } from 'react';
import { api, resolveProductImageUrl } from './api';
import type { SellerOrder } from './types';
import { MeeshoSlipModal } from './components/MeeshoSlipModal';
import { SellerHandoverPanel } from './modules/seller/SellerExtraViews';
import { Notice } from './ui';

function formatMoneyInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
  }).format((paise || 0) / 100);
}

function normalizeInspectionPhotoUrl(url: string | undefined): string {
  if (!url || url.startsWith('/images/products/')) {
    return '';
  }
  return resolveProductImageUrl(url);
}

function getInspectionPhotos(imageUrls: string[] | undefined): string[] {
  return Array.from({ length: 5 }, (_, index) => normalizeInspectionPhotoUrl(imageUrls?.[index]));
}

function compressInspectionPhoto(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return Promise.reject(new Error('Choose a JPEG, PNG, or WebP photo.'));
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDimension = 1280;
      const scale = Math.min(1, maxDimension / Math.max(image.width || 1, image.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('Could not process this photo. Please try another image.'));
        return;
      }
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      } catch (cause) {
        reject(cause instanceof Error ? cause : new Error('Could not process this photo.'));
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to open this photo. Please choose another image.'));
    };
    image.src = objectUrl;
  });
}

const INSPECTION_ANGLE_LABELS = [
  '1. Front View',
  '2. Back / Weave',
  '3. Craft Detail',
  '4. Inner Wrap',
  '5. Outer Box',
];

const SELLER_STAGE_BADGE: Record<string, { code: string; label: string; bg: string; color: string; border: string }> = {
  placed: { code: 'ORDER_CONFIRMED', label: 'Awaiting Confirmation', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
  order_confirmed: { code: 'ORDER_CONFIRMED', label: 'Awaiting Confirmation', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
  partially_confirmed: { code: 'PARTIALLY_CONFIRMED', label: 'Partially Confirmed', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
  accepted: { code: 'CONFIRMED', label: 'Items Confirmed', bg: '#dcfce7', color: '#166534', border: '#22c55e' },
  partially_cancelled: { code: 'PARTIALLY_CANCELLED', label: 'Partially Cancelled', bg: '#ffedd5', color: '#9a3412', border: '#f97316' },
  preparing: { code: 'PREPARING', label: 'Preparing Package', bg: '#ffedd5', color: '#9a3412', border: '#f97316' },
  ready_for_pickup: { code: 'READY_FOR_PICKUP', label: 'Ready for Pickup', bg: '#dbeafe', color: '#1e40af', border: '#3b82f6' },
  delivery_partner_assigned: { code: 'PARTNER_ASSIGNED', label: 'Partner Assigned', bg: '#e0e7ff', color: '#3730a3', border: '#6366f1' },
  out_for_pickup: { code: 'OUT_FOR_PICKUP', label: 'Partner En Route for Pickup', bg: '#cffafe', color: '#155e75', border: '#06b6d4' },
  picked_up: { code: 'PICKED_UP', label: 'Picked Up from Shop', bg: '#f3e8ff', color: '#6b21a8', border: '#a855f7' },
  out_for_delivery: { code: 'OUT_FOR_DELIVERY', label: 'Out for Delivery to Customer', bg: '#fce7f3', color: '#9d174d', border: '#ec4899' },
  delivered: { code: 'DELIVERED', label: 'Delivered & Settled', bg: '#dcfce7', color: '#166534', border: '#22c55e' },
  completed: { code: 'DELIVERED', label: 'Completed', bg: '#dcfce7', color: '#166534', border: '#22c55e' },
  cancelled: { code: 'ORDER_CANCELLED', label: 'Cancelled / Rejected', bg: '#fee2e2', color: '#991b1b', border: '#ef4444' },
  delivery_failed: { code: 'DELIVERY_FAILED', label: 'Delivery Failed', bg: '#fee2e2', color: '#991b1b', border: '#ef4444' },
  return_requested: { code: 'RETURN_REQUESTED', label: 'Return Dispute Under Review', bg: '#ffedd5', color: '#9a3412', border: '#f97316' },
  return_rejected: { code: 'RETURN_REJECTED', label: 'Return Dispute Rejected', bg: '#dcfce7', color: '#166534', border: '#22c55e' },
  return_accepted: { code: 'RETURN_ACCEPTED', label: 'Return Approved by City Admin', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
  return_partner_assigned: { code: 'RETURN_PARTNER_ASSIGNED', label: 'Reverse Agent Assigned', bg: '#dbeafe', color: '#1e40af', border: '#3b82f6' },
  return_picked_up: { code: 'RETURN_PICKED_UP', label: 'Return Item En Route to Seller', bg: '#e0e7ff', color: '#3730a3', border: '#6366f1' },
  return_delivered_to_seller: { code: 'RETURN_DELIVERED_TO_SELLER', label: 'Return Parcel at Seller Shop', bg: '#f3e8ff', color: '#6b21a8', border: '#a855f7' },
  return_seller_refused: { code: 'RETURN_SELLER_REFUSED', label: 'Return Receipt Needs City Admin Review', bg: '#ffedd5', color: '#9a3412', border: '#f97316' },
  ready_for_refund: { code: 'READY_FOR_REFUND', label: 'Escalated for Refund', bg: '#fce7f3', color: '#9d174d', border: '#ec4899' },
  refund_completed: { code: 'REFUND_COMPLETED', label: 'Customer Refund Completed', bg: '#f1f5f9', color: '#334155', border: '#64748b' },
};

const SELLER_REJECTION_REASONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'out_of_stock', label: 'Product is out of stock.' },
  { code: 'variant_unavailable', label: 'Selected size, colour, design or variant is unavailable.' },
  { code: 'quantity_unavailable', label: 'Requested quantity is unavailable.' },
  { code: 'damaged_unsellable', label: 'Product is damaged or not suitable for sale.' },
  { code: 'expired', label: 'Product has expired or crossed its validity date, where applicable.' },
  { code: 'listing_or_price_incorrect', label: 'Product listing or price information is incorrect.' },
  { code: 'discontinued', label: 'Product has been discontinued.' },
  { code: 'shop_unable_to_fulfil', label: 'Shop is temporarily unable to fulfil this product.' },
  { code: 'other', label: 'Other.' },
];

const ITEM_STATUS_STYLE: Record<string, { label: string; bg: string; color: string; border: string }> = {
  pending_confirmation: { label: 'Awaiting Confirmation', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
  confirmed: { label: '✓ Confirmed Available', bg: '#dcfce7', color: '#166534', border: '#22c55e' },
  preparing: { label: '📦 Packing / Preparing', bg: '#ffedd5', color: '#9a3412', border: '#f97316' },
  ready_for_pickup: { label: '🚚 Ready for Pickup', bg: '#dbeafe', color: '#1e40af', border: '#3b82f6' },
  picked_up: { label: 'Picked Up', bg: '#f3e8ff', color: '#6b21a8', border: '#a855f7' },
  out_for_delivery: { label: 'Out for Delivery', bg: '#fce7f3', color: '#9d174d', border: '#ec4899' },
  delivered: { label: '✓ Delivered', bg: '#dcfce7', color: '#166534', border: '#22c55e' },
  rejected: { label: '✕ Unavailable / Rejected', bg: '#fee2e2', color: '#991b1b', border: '#ef4444' },
  confirmation_timeout: { label: '⏱ Confirmation Expired', bg: '#fee2e2', color: '#991b1b', border: '#ef4444' },
  cancelled: { label: 'Cancelled', bg: '#f1f5f9', color: '#475569', border: '#94a3b8' },
};

const INACTIVE_ITEM_STATUSES = new Set(['rejected', 'confirmation_timeout', 'cancelled']);
const INTERNAL_VARIANT_KEYS = new Set(['sellingprice', 'mrp', 'baseprice']);

const SELLER_TIMELINE_STEPS: Array<{ key: string; label: string; statuses: string[] }> = [
  { key: 'confirmed', label: '1. Order Confirmed', statuses: ['placed', 'order_confirmed', 'partially_confirmed', 'accepted', 'partially_cancelled'] },
  { key: 'preparing', label: '2. Preparing', statuses: ['preparing'] },
  { key: 'ready', label: '3. Ready for Pickup', statuses: ['ready_for_pickup'] },
  { key: 'pickup', label: '4. Partner Pickup', statuses: ['delivery_partner_assigned', 'out_for_pickup', 'picked_up', 'out_for_delivery'] },
  {
    key: 'delivered',
    label: '5. Delivered',
    statuses: [
      'delivered',
      'completed',
      'return_requested',
      'return_rejected',
      'return_accepted',
      'return_partner_assigned',
      'return_picked_up',
      'return_delivered_to_seller',
      'return_seller_refused',
      'ready_for_refund',
      'refund_completed',
    ],
  },
];

export function SellerOrderSkeleton({ count = 2 }: { count?: number }): ReactNode {
  return (
    <div style={{ display: 'grid', gap: '1rem' }} aria-busy="true" aria-label="Syncing seller orders">
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          style={{
            borderRadius: '16px',
            border: '1px solid rgba(107, 33, 92, 0.14)',
            background: '#fff',
            padding: '1.25rem',
            display: 'grid',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
            <div style={{ height: '22px', width: '220px', borderRadius: '6px', background: 'rgba(107, 33, 92, 0.09)' }} />
            <div style={{ height: '26px', width: '140px', borderRadius: '999px', background: 'rgba(107, 33, 92, 0.09)' }} />
          </div>
          <div style={{ height: '18px', width: '65%', borderRadius: '6px', background: 'rgba(107, 33, 92, 0.06)' }} />
          <div style={{ height: '44px', width: '100%', borderRadius: '10px', background: 'rgba(107, 33, 92, 0.05)' }} />
        </div>
      ))}
    </div>
  );
}

export function SellerOrderCard({
  order,
  isUpdating,
  onTransitionStatus,
  onReturnReceipt,
  onOrderUpdated,
}: {
  order: SellerOrder;
  isUpdating: boolean;
  onTransitionStatus: (order: SellerOrder, nextStatus: 'preparing' | 'ready_for_pickup' | 'completed') => Promise<void>;
  onReturnReceipt: () => void | Promise<void>;
  onOrderUpdated?: () => void | Promise<void>;
}): ReactNode {
  const [expanded, setExpanded] = useState(false);
  const [showFullParentOrder, setShowFullParentOrder] = useState(false);
  const [showSlip, setShowSlip] = useState(false);
  const [showInspectionGrid, setShowInspectionGrid] = useState(order.fulfilmentStatus === 'preparing');
  const [inspectionImages, setInspectionImages] = useState<string[]>(() => getInspectionPhotos(order.preDispatchInspection?.imageUrls));
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [photoSavedMsg, setPhotoSavedMsg] = useState<string | null>(null);
  const [photoSaveError, setPhotoSaveError] = useState('');
  const [returnReceiptSaving, setReturnReceiptSaving] = useState(false);
  const [returnReceiptMessage, setReturnReceiptMessage] = useState('');
  const [returnReceiptError, setReturnReceiptError] = useState('');

  // Product-level confirmation & mandatory rejection state
  const [itemBusyId, setItemBusyId] = useState<string>('');
  const [itemActionError, setItemActionError] = useState('');
  const [itemActionNotice, setItemActionNotice] = useState('');
  const [rejectModal, setRejectModal] = useState<{
    mode: 'single' | 'all';
    itemId?: string;
    productName: string;
    quantity?: number;
    imageUrl?: string | null;
    variantLabel?: string;
  } | null>(null);
  const [rejectReasonCode, setRejectReasonCode] = useState('');
  const [rejectExplanation, setRejectExplanation] = useState('');
  const [rejectValidationError, setRejectValidationError] = useState('');
  const [rejectConfirmStep, setRejectConfirmStep] = useState(false);
  const [rejectSubmitting, setRejectSubmitting] = useState(false);
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);

  const badge = SELLER_STAGE_BADGE[order.fulfilmentStatus] ?? {
    code: order.fulfilmentStatus.toUpperCase(),
    label: order.fulfilmentStatus.replaceAll('_', ' '),
    bg: '#f3f4f6',
    color: '#374151',
    border: '#9ca3af',
  };

  const activeItems = order.items.filter((item) => !INACTIVE_ITEM_STATUSES.has(item.itemStatus || ''));
  const rejectedItems = order.items.filter((item) => INACTIVE_ITEM_STATUSES.has(item.itemStatus || ''));
  const pendingConfirmItems = activeItems.filter((item) => (item.itemStatus || 'pending_confirmation') === 'pending_confirmation');
  const totalUnitsActive = activeItems.reduce((sum, item) => sum + (item.quantity || 1), 0);

  const itemsPreview = order.items.map((item) => `${item.productName} × ${item.quantity}`).join(', ');
  const currentStepIdx = SELLER_TIMELINE_STEPS.findIndex((step) => step.statuses.includes(order.fulfilmentStatus));
  const isConfirmedStage = ['placed', 'order_confirmed', 'partially_confirmed', 'accepted', 'partially_cancelled'].includes(order.fulfilmentStatus);
  const isPreparingStage = order.fulfilmentStatus === 'preparing';
  const isReadyStage = order.fulfilmentStatus === 'ready_for_pickup';
  const isCancelledStage = order.fulfilmentStatus === 'cancelled';
  const isPartnerStage = ['delivery_partner_assigned', 'out_for_pickup', 'picked_up', 'out_for_delivery'].includes(order.fulfilmentStatus);
  const isCompletedStage = ['delivered', 'completed'].includes(order.fulfilmentStatus);
  const sellerReturnRequests =
    order.returnRequests && order.returnRequests.length > 0
      ? order.returnRequests
      : order.returnRequest?.status
        ? [order.returnRequest]
        : [];
  const isReverseReturnStage =
    sellerReturnRequests.length > 0 ||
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
  const hasScopedReturnView = sellerReturnRequests.length > 0;
  const findOrderItemForReturn = (rr: (typeof sellerReturnRequests)[number]) =>
    order.items.find(
      (it) =>
        (rr.orderItemId && it._id && String(it._id) === String(rr.orderItemId)) ||
        (rr.productId &&
          it.productId &&
          String(it.productId) === String(rr.productId) &&
          (!rr.variantId || !it.variantId || String(it.variantId) === String(rr.variantId))) ||
        (rr.productName && it.productName.toLowerCase() === rr.productName.toLowerCase()),
    );
  const findReturnForOrderItem = (item: SellerOrder['items'][number]) =>
    sellerReturnRequests.find(
      (rr) =>
        (rr.orderItemId && item._id && String(rr.orderItemId) === String(item._id)) ||
        (rr.productId &&
          item.productId &&
          String(rr.productId) === String(item.productId) &&
          (!rr.variantId || !item.variantId || String(rr.variantId) === String(item.variantId))) ||
        (rr.productName && item.productName.toLowerCase() === rr.productName.toLowerCase()),
    );
  const returnedItemsHeadline = hasScopedReturnView
    ? sellerReturnRequests.map((rr) => `${rr.productName || 'Returned Product'} × ${rr.quantity ?? 1}`).join(', ')
    : itemsPreview;
  const showFullOrderSections = !hasScopedReturnView || showFullParentOrder;
  const effectiveParentStatus = order.parentFulfilmentStatus || order.fulfilmentStatus;
  const isPostDeliveryOrReturn =
    isCompletedStage ||
    isReverseReturnStage ||
    ['delivered', 'completed', 'ready_for_refund', 'refund_completed'].includes(effectiveParentStatus) ||
    effectiveParentStatus.startsWith('return_') ||
    order.fulfilmentStatus.startsWith('return_');
  const PRE_PICKUP_EDITABLE_STATUSES = new Set([
    'placed',
    'order_confirmed',
    'partially_confirmed',
    'accepted',
    'partially_cancelled',
    'preparing',
    'ready_for_pickup',
  ]);
  const canModifyItems =
    !isCancelledStage &&
    !isPostDeliveryOrReturn &&
    PRE_PICKUP_EDITABLE_STATUSES.has(order.fulfilmentStatus) &&
    PRE_PICKUP_EDITABLE_STATUSES.has(effectiveParentStatus);

  const confirmDeadlineMs = order.confirmationDeadlineAt
    ? new Date(order.confirmationDeadlineAt).getTime()
    : new Date(order.createdAt).getTime() + 10 * 60 * 1000;
  const remainingConfirmMins = Math.max(0, Math.ceil((confirmDeadlineMs - Date.now()) / 60000));

  const formatVariantEntries = (attrs?: Record<string, string>) =>
    Object.entries(attrs || {}).filter(([k, v]) => v && !INTERNAL_VARIANT_KEYS.has(k.toLowerCase()));

  const handleConfirmSingleItem = async (itemId: string, productName: string) => {
    setItemBusyId(itemId);
    setItemActionError('');
    setItemActionNotice('');
    try {
      await api.confirmSellerOrderItem(order._id, itemId);
      setItemActionNotice(`✓ Confirmed availability for "${productName}".`);
      await (onOrderUpdated ? onOrderUpdated() : onReturnReceipt());
    } catch (cause) {
      setItemActionError(cause instanceof Error ? cause.message : 'Unable to confirm this product.');
    } finally {
      setItemBusyId('');
    }
  };

  const openSingleRejectModal = (item: SellerOrder['items'][number], idx: number) => {
    const variants = formatVariantEntries(item.variantAttributes);
    setRejectModal({
      mode: 'single',
      itemId: item._id || `idx-${idx}`,
      productName: item.productName,
      quantity: item.quantity,
      imageUrl: item.imageUrl,
      variantLabel: variants.map(([k, v]) => `${k}: ${v}`).join(' · '),
    });
    setRejectReasonCode('');
    setRejectExplanation('');
    setRejectValidationError('');
    setRejectConfirmStep(false);
  };

  const openRejectAllModal = () => {
    setRejectModal({
      mode: 'all',
      productName: `All ${activeItems.length} active product${activeItems.length === 1 ? '' : 's'} from your shop`,
      quantity: totalUnitsActive,
    });
    setRejectReasonCode('');
    setRejectExplanation('');
    setRejectValidationError('');
    setRejectConfirmStep(false);
  };

  const handleProceedRejectionConfirm = () => {
    if (!rejectReasonCode) {
      setRejectValidationError('Please select a rejection reason before continuing.');
      return;
    }
    if (!rejectExplanation.trim()) {
      setRejectValidationError('Please explain why you cannot fulfil this product.');
      return;
    }
    setRejectValidationError('');
    setRejectConfirmStep(true);
  };

  const handleSubmitRejection = async () => {
    if (!rejectModal) return;
    if (!rejectReasonCode || !rejectExplanation.trim()) {
      setRejectValidationError('Both a rejection reason and an explanation are required.');
      setRejectConfirmStep(false);
      return;
    }
    setRejectSubmitting(true);
    setRejectValidationError('');
    setItemActionError('');
    setItemActionNotice('');
    try {
      if (rejectModal.mode === 'single' && rejectModal.itemId) {
        await api.rejectSellerOrderItem(order._id, rejectModal.itemId, {
          reasonCode: rejectReasonCode,
          explanation: rejectExplanation.trim(),
        });
        setItemActionNotice(`Product "${rejectModal.productName}" marked unavailable. Other active items continue normally.`);
      } else {
        await api.rejectAllSellerOrderItems(order._id, {
          reasonCode: rejectReasonCode,
          explanation: rejectExplanation.trim(),
        });
        setItemActionNotice('All remaining items from your shop in this order have been marked unavailable and cancelled.');
      }
      setRejectModal(null);
      setRejectConfirmStep(false);
      await (onOrderUpdated ? onOrderUpdated() : onReturnReceipt());
    } catch (cause) {
      setRejectValidationError(cause instanceof Error ? cause.message : 'Unable to submit rejection.');
    } finally {
      setRejectSubmitting(false);
    }
  };
  const returnReceiptPending =
    sellerReturnRequests.length === 0 &&
    order.fulfilmentStatus === 'return_delivered_to_seller' &&
    !order.returnRequest?.sellerReceiptConfirmed &&
    !order.returnRequest?.sellerRefused &&
    !order.rtoSellerReceiptConfirmed &&
    !order.rtoSellerRefused;

  const etaMinutes = order.deliveryPartner?.estimatedPickupEtaMinutes
    ?? (order.deliveryPartner?.distanceKm != null
      ? Math.max(3, Math.round((order.deliveryPartner.distanceKm / 22) * 60))
      : 6);

  const inspectionPhotoError = () => {
    if (!inspectionImages.every(Boolean)) return 'Add all 5 real inspection photos before dispatch.';
    if (inspectionImages.reduce((total, image) => total + image.length, 0) > 4 * 1024 * 1024) {
      return 'These photos are too large to upload together. Replace them with smaller images.';
    }
    return '';
  };

  const handleReplaceAngleImage = async (index: number, file: File) => {
    setPhotoSaveError('');
    setPhotoSavedMsg(null);
    try {
      const dataUrl = await compressInspectionPhoto(file);
      setInspectionImages((prev) => prev.map((img, i) => (i === index ? dataUrl : img)));
      setPhotoSavedMsg(null);
    } catch (cause) {
      setPhotoSaveError(cause instanceof Error ? cause.message : 'Could not process this photo.');
    }
  };

  const handleSaveInspectionPhotos = async () => {
    const validationError = inspectionPhotoError();
    if (validationError) {
      setPhotoSaveError(validationError);
      setShowInspectionGrid(true);
      return;
    }

    setSavingPhotos(true);
    setPhotoSavedMsg(null);
    setPhotoSaveError('');
    try {
      await api.uploadSellerOrderInspectionImages(order._id, {
        imageUrls: inspectionImages,
        inspectionNote: '5 mandatory pre-dispatch inspection photos verified by Seller before handover.',
      });
      setPhotoSavedMsg('✓ 5 Pre-Dispatch Inspection Photos saved as dispute ground truth!');
    } catch (cause) {
      setPhotoSaveError(cause instanceof Error ? cause.message : 'Could not save inspection photos.');
    } finally {
      setSavingPhotos(false);
    }
  };

  const handleActionClick = async (nextStatus: 'preparing' | 'ready_for_pickup' | 'completed') => {
    if (nextStatus === 'ready_for_pickup') {
      const validationError = inspectionPhotoError();
      if (validationError) {
        setPhotoSaveError(validationError);
        setShowInspectionGrid(true);
        return;
      }

      setSavingPhotos(true);
      setPhotoSavedMsg(null);
      setPhotoSaveError('');
      try {
        await api.uploadSellerOrderInspectionImages(order._id, {
          imageUrls: inspectionImages,
          inspectionNote: '5 mandatory pre-dispatch inspection photos verified prior to Ready-for-Pickup handover.',
        });
      } catch (cause) {
        setPhotoSaveError(cause instanceof Error ? cause.message : 'Could not save inspection photos.');
        return;
      } finally {
        setSavingPhotos(false);
      }
    }
    await onTransitionStatus(order, nextStatus);
    if (nextStatus === 'preparing') setShowSlip(true);
  };

  const handleReturnReceipt = async (action: 'received' | 'refused', returnId?: string, label?: string) => {
    let note: string | undefined;
    if (action === 'received') {
      if (!window.confirm(`Confirm "Received" only if you have physically checked and received ${label || 'this return parcel'}.`)) return;
    } else {
      const reason = window.prompt(`Why can you not accept ${label || 'this return parcel'}? City Admin will be notified.`);
      if (reason === null) return;
      note = reason.trim();
      if (note.length < 5) {
        setReturnReceiptError('Please enter a reason with at least 5 characters.');
        return;
      }
    }

    setReturnReceiptSaving(true);
    setReturnReceiptMessage('');
    setReturnReceiptError('');
    try {
      await api.confirmSellerReturnReceipt(order._id, {
        action,
        ...(returnId ? { returnId } : {}),
        ...(note ? { note } : {}),
      });
      setReturnReceiptMessage(action === 'received'
        ? `Return receipt confirmed${label ? ` for ${label}` : ''}. City Admin can now complete final verification.`
        : 'City Admin has been notified. The refund remains on hold while the parcel is reviewed.');
      await onReturnReceipt();
    } catch (error) {
      setReturnReceiptError(error instanceof Error ? error.message : 'Unable to update return receipt.');
    } finally {
      setReturnReceiptSaving(false);
    }
  };

  return (
    <article
      className="seller-order-card-modern"
      style={{
        borderRadius: '16px',
        border: `1.5px solid ${isConfirmedStage ? '#f59e0b66' : isPreparingStage ? '#f9731666' : 'rgba(107, 33, 92, 0.16)'}`,
        background: 'var(--surface, #ffffff)',
        padding: '1.25rem',
        boxShadow: '0 6px 20px rgba(42, 18, 35, 0.05)',
        display: 'grid',
        gap: '1rem',
        transition: 'box-shadow 0.2s ease',
      }}
    >
      {/* Card Header */}
      <header style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.85rem' }}>
        <div style={{ display: 'grid', gap: '0.25rem' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.55rem' }}>
            <span
              style={{
                fontFamily: 'monospace',
                fontWeight: 800,
                fontSize: '0.95rem',
                color: 'var(--brand, #4A0E4E)',
                background: 'rgba(107, 33, 92, 0.12)',
                padding: '0.2rem 0.55rem',
                borderRadius: '6px',
              }}
            >
              #{order.orderReference}
            </span>
            <span style={{ fontSize: '0.82rem', color: 'var(--muted, #6a5864)' }}>
              Placed {new Date(order.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
            </span>
            <span
              style={{
                fontSize: '0.74rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                padding: '0.15rem 0.5rem',
                borderRadius: '999px',
                background: 'rgba(120, 80, 100, 0.14)',
                color: 'var(--text, #2b1924)',
              }}
            >
              {order.fulfilmentMethod}
            </span>
            <span
              style={{
                fontSize: '0.74rem',
                fontWeight: 700,
                padding: '0.15rem 0.55rem',
                borderRadius: '999px',
                background: order.paymentMethod === 'cash' || order.paymentMethod === 'doorstep_upi'
                  ? 'rgba(245, 158, 11, 0.16)'
                  : 'rgba(34, 197, 94, 0.16)',
                color: order.paymentMethod === 'cash' || order.paymentMethod === 'doorstep_upi' ? '#b45309' : '#15803d',
              }}
            >
              {order.paymentMethod === 'cash'
                ? '💵 Cash on Delivery'
                : order.paymentMethod === 'doorstep_upi'
                  ? '📱 Doorstep UPI'
                  : `✓ Prepaid (${String(order.paymentMethod || 'online').toUpperCase()})`}
            </span>
            {pendingConfirmItems.length > 0 && canModifyItems && (
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  padding: '0.15rem 0.55rem',
                  borderRadius: '999px',
                  background: remainingConfirmMins <= 3 ? '#fee2e2' : '#fef3c7',
                  color: remainingConfirmMins <= 3 ? '#991b1b' : '#92400e',
                  border: `1px solid ${remainingConfirmMins <= 3 ? '#f87171' : '#f59e0b'}`,
                }}
              >
                ⏱ Confirm within {remainingConfirmMins > 0 ? `${remainingConfirmMins} min${remainingConfirmMins === 1 ? '' : 's'}` : 'window closing'}
              </span>
            )}
          </div>
          <h3 style={{ margin: '0.15rem 0 0', fontSize: '1.08rem', fontWeight: 700, color: 'var(--text, #23141d)' }}>
            {hasScopedReturnView ? `Return: ${returnedItemsHeadline}` : itemsPreview}
          </h3>
          {(order.customerName || order.address?.locality || order.address?.city) && (
            <div style={{ fontSize: '0.82rem', color: 'var(--muted, #6a5864)', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
              {order.customerName && <span>👤 Customer: <strong style={{ color: 'var(--text, #23141d)' }}>{order.customerName}</strong></span>}
              {(order.address?.locality || order.address?.city) && (
                <span>📍 Area: {[order.address?.locality, order.address?.city, order.address?.postalCode].filter(Boolean).join(', ')}</span>
              )}
              {hasScopedReturnView ? (
                <span>
                  🔄 Returned Product{sellerReturnRequests.length > 1 ? 's' : ''}:{' '}
                  <strong style={{ color: 'var(--text, #23141d)' }}>{sellerReturnRequests.length}</strong> of {order.items.length} in Parent Order
                </span>
              ) : (
                <span>📦 Active Units: <strong style={{ color: 'var(--text, #23141d)' }}>{totalUnitsActive}</strong> ({activeItems.length} of {order.items.length} product{order.items.length === 1 ? '' : 's'})</span>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ textAlign: 'right' }}>
            <strong style={{ display: 'block', fontSize: '1.12rem', color: 'var(--text, #23141d)' }}>
              {formatMoneyInr(order.subtotalPaise)}
            </strong>
            {rejectedItems.length > 0 && (order.originalSubtotalPaise ?? 0) > order.subtotalPaise && (
              <small style={{ display: 'block', fontSize: '0.74rem', color: '#dc2626', textDecoration: 'line-through' }}>
                Orig: {formatMoneyInr(order.originalSubtotalPaise ?? 0)}
              </small>
            )}
            <small style={{ fontSize: '0.76rem', color: 'var(--muted, #6a5864)' }}>
              Payment: {order.paymentStatus === 'confirmed' ? '✓ Paid / Settled' : order.paymentStatus === 'refunded' ? '↺ Refunded' : 'Pay on Delivery / Pending'}
            </small>
          </div>
          <span
            style={{
              display: 'inline-flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              padding: '0.38rem 0.85rem',
              borderRadius: '10px',
              background: badge.bg,
              color: badge.color,
              border: `1.5px solid ${badge.border}`,
              fontWeight: 700,
              fontSize: '0.82rem',
              lineHeight: 1.2,
            }}
          >
            <span>{badge.label}</span>
            <small style={{ fontSize: '0.66rem', opacity: 0.85, fontFamily: 'monospace' }}>{badge.code}</small>
          </span>
        </div>
      </header>

      {/* Customer Fulfillment Timeline Progress Bar (hidden by default on focused single-product return view) */}
      {!isCancelledStage && showFullOrderSections && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
            gap: '0.45rem',
            padding: '0.65rem',
            borderRadius: '12px',
            background: 'var(--surface-subtle, rgba(107, 33, 92, 0.05))',
            border: '1px solid rgba(107, 33, 92, 0.12)',
          }}
        >
          {SELLER_TIMELINE_STEPS.map((step, index) => {
            const completed = currentStepIdx >= index;
            const active = currentStepIdx === index;
            return (
              <div
                key={step.key}
                style={{
                  padding: '0.4rem 0.55rem',
                  borderRadius: '8px',
                  fontSize: '0.76rem',
                  fontWeight: active ? 800 : 600,
                  background: active ? 'var(--brand, #4A0E4E)' : completed ? 'rgba(29, 107, 67, 0.14)' : 'transparent',
                  color: active ? '#ffffff' : completed ? '#166534' : 'var(--muted, #7a6874)',
                }}
              >
                {completed && !active ? '✓ ' : ''}{step.label}
              </div>
            );
          })}
        </div>
      )}

      {/* FOCUSED RETURNED PRODUCT(S) SECTION — Shown FIRST on return-stage orders (only the specific returned product, NOT complete parent order) */}
      {hasScopedReturnView && (
        <section
          aria-label="Returned product requests for your shop"
          style={{ display: 'grid', gap: '0.7rem' }}
        >
          {returnReceiptError && <Notice tone="error">{returnReceiptError}</Notice>}
          {returnReceiptMessage && <Notice tone="success">{returnReceiptMessage}</Notice>}
          {sellerReturnRequests.map((rr, idx) => {
            const rrId = rr._id || rr.returnRequestId;
            const awaitingReceipt =
              rr.status === 'delivered_to_seller' && !rr.sellerReceiptConfirmed && !rr.sellerRefused;
            const matchedItem = findOrderItemForReturn(rr);
            const resolvedImg = (rr.imageUrl || matchedItem?.imageUrl)
              ? resolveProductImageUrl((rr.imageUrl || matchedItem?.imageUrl) as string)
              : '';
            const variants = formatVariantEntries(rr.variantAttributes || matchedItem?.variantAttributes);
            const label = `${rr.returnRequestId || `Return #${idx + 1}`} (${rr.productName || matchedItem?.productName || 'Product'} ×${rr.quantity ?? matchedItem?.quantity ?? 1})`;
            const returnAmount = rr.eligibleAmountPaise ?? matchedItem?.lineTotalPaise ?? 0;

            return (
              <div
                key={rrId || idx}
                style={{
                  padding: '0.95rem 1.05rem',
                  borderRadius: '14px',
                  background:
                    rr.status === 'seller_refused'
                      ? 'rgba(239, 68, 68, 0.12)'
                      : rr.status === 'picked_up'
                        ? 'rgba(59, 130, 246, 0.12)'
                        : rr.sellerReceiptConfirmed
                          ? 'rgba(22, 163, 74, 0.12)'
                          : 'rgba(245, 158, 11, 0.12)',
                  border: `1.5px solid ${
                    rr.status === 'seller_refused'
                      ? 'rgba(239, 68, 68, 0.45)'
                      : rr.status === 'picked_up'
                        ? 'rgba(59, 130, 246, 0.45)'
                        : rr.sellerReceiptConfirmed
                          ? 'rgba(22, 163, 74, 0.45)'
                          : 'rgba(245, 158, 11, 0.45)'
                  }`,
                  display: 'grid',
                  gap: '0.7rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <strong style={{ fontSize: '0.84rem', fontFamily: 'monospace', color: 'var(--text, #23141d)' }}>
                    🔄 {rr.returnRequestId || `Return #${idx + 1}`} · Returned Product Only
                  </strong>
                  <span
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      padding: '3px 9px',
                      borderRadius: 999,
                      background: 'var(--surface, rgba(15, 23, 42, 0.08))',
                      color: rr.status === 'seller_refused' ? '#ef4444' : rr.sellerReceiptConfirmed ? '#22c55e' : '#f59e0b',
                      border: `1px solid ${rr.status === 'seller_refused' ? 'rgba(239, 68, 68, 0.45)' : rr.sellerReceiptConfirmed ? 'rgba(34, 197, 94, 0.45)' : 'rgba(245, 158, 11, 0.45)'}`,
                    }}
                  >
                    {(rr.status || '').replaceAll('_', ' ').toUpperCase()}
                  </span>
                </div>

                {/* Specific Returned Product Card */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.85rem',
                    padding: '0.7rem 0.85rem',
                    borderRadius: '10px',
                    background: 'var(--surface, #ffffff)',
                    border: '1px solid rgba(107, 33, 92, 0.16)',
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => resolvedImg && setZoomedImageUrl(resolvedImg)}
                    style={{
                      width: 60,
                      height: 60,
                      borderRadius: 10,
                      overflow: 'hidden',
                      border: '1px solid rgba(107, 33, 92, 0.18)',
                      background: 'rgba(107, 33, 92, 0.06)',
                      padding: 0,
                      cursor: resolvedImg ? 'zoom-in' : 'default',
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {resolvedImg ? (
                      <img src={resolvedImg} alt={rr.productName || 'Returned product'} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    ) : (
                      <span style={{ fontSize: '1.4rem' }} aria-hidden="true">📦</span>
                    )}
                  </button>
                  <div style={{ flex: '1 1 200px', minWidth: 0, display: 'grid', gap: '0.25rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.96rem', color: 'var(--text, #23141d)' }}>
                        {rr.productName || matchedItem?.productName || 'Returned Product'}
                      </strong>
                      <span style={{ fontSize: '0.75rem', fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'var(--brand, #4A0E4E)', color: '#ffffff' }}>
                        Returned Qty: {rr.quantity ?? matchedItem?.quantity ?? 1}
                      </span>
                      {returnAmount > 0 && (
                        <strong style={{ fontSize: '0.88rem', color: 'var(--text, #23141d)' }}>
                          {formatMoneyInr(returnAmount)}
                        </strong>
                      )}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                      {variants.map(([k, v]) => (
                        <span key={k} style={{ fontSize: '0.73rem', fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: 'rgba(139, 92, 246, 0.14)', color: 'var(--text, #2b1924)', border: '1px solid rgba(139, 92, 246, 0.28)' }}>
                          {k}: {v}
                        </span>
                      ))}
                      {matchedItem?.sku && (
                        <span style={{ fontSize: '0.72rem', fontFamily: 'monospace', color: 'var(--muted, #64748b)' }}>
                          SKU: {matchedItem.sku}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: '0.82rem', color: 'var(--muted, #6a5864)' }}>
                  {rr.status === 'picked_up'
                    ? `🚚 Return item picked up by ${rr.reverseDeliveryPartner?.name || 'Delivery Partner'} — arriving at your shop.`
                    : rr.status === 'partner_assigned'
                      ? `🛵 Delivery Partner (${rr.reverseDeliveryPartner?.name || 'Agent'}) assigned for separate return pickup.`
                      : awaitingReceipt
                        ? '📦 Return parcel handed over to your shop. Inspect the parcel and press Received below (no handover photo required).'
                        : rr.sellerReceiptConfirmed
                          ? '✓ You pressed Received — forwarded to City Admin for final verification.'
                          : rr.status === 'seller_refused'
                            ? `⚠️ You reported a receipt problem (${rr.sellerRefusalReason || 'Refused'}). City Admin is reviewing; refund remains on hold.`
                            : `Reason: ${(rr.reasonCode || 'return').replaceAll('_', ' ')} — ${rr.reasonText || ''}`}
                </div>

                {awaitingReceipt && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
                    <button
                      type="button"
                      className="seller-primary-action"
                      disabled={returnReceiptSaving}
                      onClick={() => void handleReturnReceipt('received', rrId, label)}
                    >
                      {returnReceiptSaving ? 'Updating…' : '✓ Received'}
                    </button>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      disabled={returnReceiptSaving}
                      onClick={() => void handleReturnReceipt('refused', rrId, label)}
                    >
                      Report a Receipt Problem
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {order.items.length > sellerReturnRequests.length && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', fontSize: '0.78rem', color: 'var(--muted, #6a5864)' }}>
              <span>
                Other {order.items.length - sellerReturnRequests.length} product{order.items.length - sellerReturnRequests.length === 1 ? '' : 's'} in Parent Order #{order.orderReference} were delivered without return.
              </span>
              <button
                type="button"
                className="seller-secondary-action"
                style={{ fontSize: '0.76rem', padding: '0.32rem 0.7rem' }}
                onClick={() => setShowFullParentOrder((prev) => !prev)}
              >
                {showFullParentOrder ? '▲ Hide Complete Parent Order' : `▼ View Complete Parent Order (${order.items.length} Products)`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Always-Visible Ordered Product Details & Item-Level Confirm / Reject Controls (hidden by default on return-scoped cards) */}
      {showFullOrderSections && (
      <section
        aria-label="Ordered products for your shop"
        style={{
          display: 'grid',
          gap: '0.7rem',
          padding: '0.9rem 1rem',
          borderRadius: '14px',
          background: 'var(--surface-subtle, rgba(107, 33, 92, 0.04))',
          border: '1px solid rgba(107, 33, 92, 0.16)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <strong style={{ fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--brand, #8b5cf6)' }}>
            📦 Ordered Products ({order.items.length}) — Verify Photo, Variant, SKU & Quantity
          </strong>
          {order.items.length > 1 && canModifyItems && (
            <small style={{ fontSize: '0.76rem', color: 'var(--muted, #6a5864)' }}>
              Confirm or reject each product individually — rejecting one item keeps other confirmed items active.
            </small>
          )}
        </div>

        {itemActionError && <Notice tone="error">{itemActionError}</Notice>}
        {itemActionNotice && <Notice tone="success">{itemActionNotice}</Notice>}

        <div style={{ display: 'grid', gap: '0.65rem' }}>
          {order.items.map((item, idx) => {
            const itemId = item._id || `idx-${idx}`;
            const statusKey = item.itemStatus || 'pending_confirmation';
            const isRejectedItem = INACTIVE_ITEM_STATUSES.has(statusKey);
            const isPendingItem = statusKey === 'pending_confirmation';
            const itemBadge = ITEM_STATUS_STYLE[statusKey] ?? {
              label: statusKey.replaceAll('_', ' '),
              bg: '#f1f5f9',
              color: '#334155',
              border: '#cbd5e1',
            };
            const variants = formatVariantEntries(item.variantAttributes);
            const resolvedImg = item.imageUrl ? resolveProductImageUrl(item.imageUrl) : '';
            const unitPrice = item.unitPricePaise ?? Math.round((item.lineTotalPaise || 0) / (item.quantity || 1));

            return (
              <div
                key={itemId}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto 1fr auto',
                  gap: '0.85rem',
                  alignItems: 'center',
                  padding: '0.75rem',
                  borderRadius: '12px',
                  background: isRejectedItem ? 'rgba(239, 68, 68, 0.06)' : 'var(--surface, #ffffff)',
                  border: `1px solid ${isRejectedItem ? 'rgba(239, 68, 68, 0.35)' : isPendingItem ? 'rgba(245, 158, 11, 0.4)' : 'rgba(107, 33, 92, 0.14)'}`,
                  opacity: isRejectedItem ? 0.85 : 1,
                }}
              >
                {/* Product Photo Thumbnail */}
                <button
                  type="button"
                  onClick={() => resolvedImg && setZoomedImageUrl(resolvedImg)}
                  title={resolvedImg ? 'Click to enlarge product photo' : 'No product photo'}
                  style={{
                    width: '74px',
                    height: '74px',
                    borderRadius: '10px',
                    overflow: 'hidden',
                    border: '1px solid rgba(107, 33, 92, 0.18)',
                    background: 'rgba(107, 33, 92, 0.06)',
                    padding: 0,
                    cursor: resolvedImg ? 'zoom-in' : 'default',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  {resolvedImg ? (
                    <img
                      src={resolvedImg}
                      alt={item.productName}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  ) : (
                    <span style={{ fontSize: '1.6rem' }} aria-hidden="true">🛍️</span>
                  )}
                </button>

                {/* Complete Product Identity, Variant, SKU, Quantity & Unit Price */}
                <div style={{ display: 'grid', gap: '0.32rem', minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.45rem' }}>
                    <strong
                      style={{
                        fontSize: '0.98rem',
                        color: 'var(--text, #23141d)',
                        textDecoration: isRejectedItem ? 'line-through' : 'none',
                      }}
                    >
                      {item.productName}
                    </strong>
                    <span
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 800,
                        padding: '0.16rem 0.55rem',
                        borderRadius: '999px',
                        background: isRejectedItem ? '#fee2e2' : 'var(--brand, #4A0E4E)',
                        color: isRejectedItem ? '#991b1b' : '#ffffff',
                      }}
                    >
                      Qty: {item.quantity}
                    </span>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '0.14rem 0.5rem',
                        borderRadius: '999px',
                        background: itemBadge.bg,
                        color: itemBadge.color,
                        border: `1px solid ${itemBadge.border}`,
                      }}
                    >
                      {itemBadge.label}
                    </span>
                    {(() => {
                      const itemRr = findReturnForOrderItem(item);
                      if (!itemRr) return null;
                      return (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            padding: '0.14rem 0.55rem',
                            borderRadius: '999px',
                            background: 'rgba(245, 158, 11, 0.16)',
                            color: '#f59e0b',
                            border: '1px solid rgba(245, 158, 11, 0.45)',
                          }}
                        >
                          🔄 {itemRr.returnRequestId || 'Return'} · {(itemRr.status || '').replaceAll('_', ' ')}
                        </span>
                      );
                    })()}
                  </div>

                  {/* Variant Chips & SKU */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                    {variants.map(([attrKey, attrVal]) => (
                      <span
                        key={attrKey}
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          padding: '0.14rem 0.5rem',
                          borderRadius: '6px',
                          background: 'rgba(139, 92, 246, 0.14)',
                          color: 'var(--text, #2b1924)',
                          border: '1px solid rgba(139, 92, 246, 0.28)',
                        }}
                      >
                        {attrKey}: {attrVal}
                      </span>
                    ))}
                    {item.sku && (
                      <span
                        style={{
                          fontSize: '0.73rem',
                          fontFamily: 'monospace',
                          padding: '0.14rem 0.45rem',
                          borderRadius: '6px',
                          background: 'rgba(100, 116, 139, 0.14)',
                          color: 'var(--muted, #64748b)',
                        }}
                      >
                        SKU: {item.sku}
                      </span>
                    )}
                    <span style={{ fontSize: '0.82rem', color: 'var(--muted, #6a5864)' }}>
                      {formatMoneyInr(unitPrice)} × {item.quantity} ={' '}
                      <strong style={{ color: 'var(--text, #23141d)' }}>{formatMoneyInr(item.lineTotalPaise)}</strong>
                    </span>
                  </div>

                  {/* Saved Rejection Details */}
                  {isRejectedItem && item.rejection && (
                    <div
                      style={{
                        marginTop: '0.25rem',
                        padding: '0.45rem 0.65rem',
                        borderRadius: '8px',
                        background: 'rgba(239, 68, 68, 0.08)',
                        border: '1px solid rgba(239, 68, 68, 0.28)',
                        fontSize: '0.78rem',
                        color: '#b91c1c',
                        display: 'grid',
                        gap: '0.15rem',
                      }}
                    >
                      <span><strong>Reason:</strong> {item.rejection.reasonLabel || item.rejection.reasonCode}</span>
                      {item.rejection.explanation && (
                        <span><strong>Explanation:</strong> {item.rejection.explanation}</span>
                      )}
                      <small style={{ opacity: 0.85 }}>Removed from packing list & Delivery Partner pickup manifest.</small>
                    </div>
                  )}
                </div>

                {/* Per-Product Confirm / Reject Actions (strictly pre-pickup only; hidden once delivered/picked up/in return) */}
                {canModifyItems && !isRejectedItem && !['picked_up', 'out_for_delivery', 'delivered'].includes(statusKey) && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', alignItems: 'flex-end' }}>
                    {isPendingItem && (
                      <button
                        type="button"
                        disabled={itemBusyId === itemId || isUpdating}
                        onClick={() => void handleConfirmSingleItem(itemId, item.productName)}
                        style={{
                          background: '#16a34a',
                          color: '#ffffff',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '0.42rem 0.78rem',
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          cursor: itemBusyId === itemId ? 'wait' : 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {itemBusyId === itemId ? 'Confirming…' : '✓ Confirm Available'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={itemBusyId === itemId || isUpdating}
                      onClick={() => openSingleRejectModal(item, idx)}
                      style={{
                        background: 'rgba(220, 38, 38, 0.1)',
                        color: '#dc2626',
                        border: '1px solid rgba(220, 38, 38, 0.45)',
                        borderRadius: '8px',
                        padding: '0.38rem 0.75rem',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      ✕ Mark Unavailable
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* Seller pre-dispatch photo evidence */}
      {showFullOrderSections && (isPreparingStage || (order.preDispatchInspection?.imageUrls && order.preDispatchInspection.imageUrls.length === 5)) && (
        <section className="seller-inspection-panel" aria-label="Pre-dispatch inspection photos">
          <div className="seller-inspection-header">
            <div>
              <div className="seller-inspection-title">
                <strong>📸 Pre-dispatch inspection</strong>
                <span>{inspectionImages.filter(Boolean).length}/5 photos</span>
              </div>
              <p>Upload real photos of the item and packaging. All five are required before dispatch.</p>
            </div>
            <div className="seller-inspection-actions">
              {isPreparingStage && (
                <button
                  type="button"
                  className="seller-primary-action"
                  disabled={savingPhotos}
                  onClick={() => void handleSaveInspectionPhotos()}
                >
                  {savingPhotos ? 'Saving photos…' : 'Save 5 photos'}
                </button>
              )}
              {!isPreparingStage && (
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={() => setShowInspectionGrid((prev) => !prev)}
                >
                  {showInspectionGrid ? 'Hide photos' : 'View photos'}
                </button>
              )}
            </div>
          </div>
          {photoSaveError && <Notice tone="error">{photoSaveError}</Notice>}
          {photoSavedMsg && <Notice tone="success">{photoSavedMsg}</Notice>}
          {(showInspectionGrid || isPreparingStage) && (
            <div className="seller-inspection-grid">
              {inspectionImages.map((imgUrl, idx) => (
                <div key={idx} className={`seller-inspection-photo${imgUrl ? ' has-photo' : ''}`}>
                  <div className="seller-inspection-photo-preview">
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={INSPECTION_ANGLE_LABELS[idx]}
                        onError={() => {
                          setInspectionImages((prev) => prev.map((url, index) => (index === idx ? '' : url)));
                          setPhotoSavedMsg(null);
                          setPhotoSaveError('A saved inspection photo could not be loaded. Add that photo again before dispatch.');
                        }}
                      />
                    ) : (
                      <div className="seller-inspection-photo-empty" aria-hidden="true">
                        <span>＋</span>
                        <small>No photo yet</small>
                      </div>
                    )}
                  </div>
                  <strong>{INSPECTION_ANGLE_LABELS[idx]}</strong>
                  {isPreparingStage && (
                    <label className="seller-inspection-upload">
                      {imgUrl ? 'Replace photo' : 'Add photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        aria-label={`${imgUrl ? 'Replace' : 'Add'} photo: ${INSPECTION_ANGLE_LABELS[idx]}`}
                        disabled={savingPhotos}
                        onChange={(e) => {
                          const file = e.currentTarget.files?.[0];
                          e.currentTarget.value = '';
                          if (file) void handleReplaceAngleImage(idx, file);
                        }}
                      />
                    </label>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Fallback legacy reverse return banner when order has no structured returnRequests[] */}
      {!hasScopedReturnView && isReverseReturnStage ? (
        <div
          style={{
            padding: '0.85rem 1rem',
            borderRadius: '12px',
            background: order.fulfilmentStatus === 'return_picked_up' ? '#eff6ff' : '#fff7ed',
            border: `1.5px solid ${order.fulfilmentStatus === 'return_picked_up' ? '#3b82f6' : '#f97316'}`,
          }}
        >
          <strong style={{ fontSize: '0.88rem', color: order.fulfilmentStatus === 'return_picked_up' ? '#1e40af' : '#9a3412' }}>
            {order.fulfilmentStatus === 'return_picked_up'
              ? '🚚 Return item picked up from customer, agent is arriving at your location'
              : order.fulfilmentStatus === 'return_partner_assigned'
                ? `🛵 Reverse Pickup Partner (${order.deliveryPartner?.name || 'Agent'}) assigned to collect return from Customer`
                : order.fulfilmentStatus === 'return_delivered_to_seller'
                  ? '📦 Return package handed over to your shop (RETURN_DELIVERED_TO_SELLER)'
                  : `🔄 Reverse Return Status: ${order.fulfilmentStatus.replaceAll('_', ' ').toUpperCase()}`}
          </strong>
        </div>
      ) : null}

      {/* Live Incoming Delivery Partner Status Banner */}
      {order.deliveryPartner?.name && !isReverseReturnStage && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.75rem 1rem',
            borderRadius: '12px',
            background: order.fulfilmentStatus === 'out_for_pickup'
              ? 'rgba(6, 182, 212, 0.1)'
              : 'rgba(99, 102, 241, 0.08)',
            border: '1px solid rgba(99, 102, 241, 0.28)',
          }}
        >
          <div style={{ display: 'grid', gap: '0.15rem' }}>
            <strong style={{ fontSize: '0.9rem', color: '#1e3a8a' }}>
              {order.fulfilmentStatus === 'delivery_partner_assigned' && `🛵 Delivery Partner Assigned: ${order.deliveryPartner.name}`}
              {order.fulfilmentStatus === 'out_for_pickup' && `🚚 Partner En Route to Your Shop: ${order.deliveryPartner.name}`}
              {order.fulfilmentStatus === 'picked_up' && `📦 Package Picked Up by ${order.deliveryPartner.name}`}
              {order.fulfilmentStatus === 'out_for_delivery' && `🛵 Out for Delivery to Customer with ${order.deliveryPartner.name}`}
              {isCompletedStage && `✓ Delivered to Customer by ${order.deliveryPartner.name}`}
              {isReadyStage && `🛵 Assigned Partner: ${order.deliveryPartner.name}`}
            </strong>
            <small style={{ color: 'var(--muted, #5c4b56)' }}>
              {order.deliveryPartner.distanceKm != null ? `Proximity: ${order.deliveryPartner.distanceKm} km from your shop · ` : ''}
              {['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup'].includes(order.fulfilmentStatus)
                ? `Estimated Pickup ETA: ~${etaMinutes} mins`
                : order.pickedUpAt
                  ? `Picked up at ${new Date(order.pickedUpAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                  : 'Live dispatch sync active'}
            </small>
          </div>
          {order.deliveryPartner.phoneE164 && (
            <a
              href={`tel:${order.deliveryPartner.phoneE164}`}
              className="seller-secondary-action"
              style={{ textDecoration: 'none', fontWeight: 700, fontSize: '0.84rem' }}
            >
              📞 Call Partner ({order.deliveryPartner.phoneE164})
            </a>
          )}
        </div>
      )}

      {/* Expandable Order Details Body */}
      {expanded && (
        <div
          style={{
            padding: '0.85rem 1rem',
            borderRadius: '12px',
            background: 'rgba(107, 33, 92, 0.03)',
            border: '1px solid rgba(107, 33, 92, 0.12)',
            display: 'grid',
            gap: '0.65rem',
          }}
        >
          <strong style={{ fontSize: '0.84rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--brand, #4A0E4E)' }}>
            Order Line Items & Timestamps
          </strong>
          <div style={{ display: 'grid', gap: '0.35rem' }}>
            {order.items.map((item, idx) => (
              <div key={`${item.productName}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem' }}>
                <span>{item.productName} × <strong>{item.quantity}</strong></span>
                <strong>{formatMoneyInr(item.lineTotalPaise)}</strong>
              </div>
            ))}
          </div>
          {order.statusHistory && order.statusHistory.length > 0 && (
            <div style={{ borderTop: '1px solid rgba(107, 33, 92, 0.12)', paddingTop: '0.5rem', fontSize: '0.8rem', color: 'var(--muted, #6a5864)' }}>
              <strong>Checkpoint Log:</strong>{' '}
              {order.statusHistory.map((h, i) => (
                <span key={`${h.status}-${i}`}>
                  {i > 0 ? ' → ' : ''}
                  {h.status.replaceAll('_', ' ')} ({new Date(h.changedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })})
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {returnReceiptPending && (
        <section
          aria-label="Return parcel receipt"
          style={{ display: 'grid', gap: '0.65rem', padding: '0.85rem 1rem', borderRadius: '12px', background: '#fff7ed', border: '1px solid #fed7aa' }}
        >
          <div>
            <strong>Return parcel delivered to your shop</strong>
            <div style={{ fontSize: '0.82rem', marginTop: '0.2rem' }}>
              Confirm receipt only after physically checking the parcel. Reporting a problem alerts City Admin and keeps the refund on hold.
            </div>
          </div>
          {returnReceiptError && <Notice tone="error">{returnReceiptError}</Notice>}
          {returnReceiptMessage && <Notice tone="success">{returnReceiptMessage}</Notice>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
            <button
              type="button"
              className="seller-primary-action"
              disabled={returnReceiptSaving}
              onClick={() => void handleReturnReceipt('received')}
            >
              {returnReceiptSaving ? 'Updating…' : 'Confirm Physical Receipt'}
            </button>
            <button
              type="button"
              className="seller-secondary-action"
              disabled={returnReceiptSaving}
              onClick={() => void handleReturnReceipt('refused')}
            >
              Report a Receipt Problem
            </button>
          </div>
        </section>
      )}

      {order.fulfilmentStatus === 'return_seller_refused' && (
        <Notice tone="info">You reported a return receipt problem. City Admin has been alerted and will review the parcel.</Notice>
      )}

      {/* Streamlined Progressive-Disclosure Action Bar */}
      <footer
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
          paddingTop: '0.75rem',
          borderTop: '1px solid rgba(107, 33, 92, 0.12)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="seller-secondary-action"
            onClick={() => setExpanded((prev) => !prev)}
            style={{ fontSize: '0.84rem', padding: '0.42rem 0.8rem' }}
          >
            {expanded ? 'Hide Details ▲' : 'View Details ▼'}
          </button>
          <button
            type="button"
            className="seller-secondary-action"
            disabled={isPostDeliveryOrReturn || isCancelledStage}
            title={
              isPostDeliveryOrReturn
                ? 'Packing slip is disabled once the order has been delivered'
                : isCancelledStage
                  ? 'Packing slip is disabled for cancelled orders'
                  : 'Print packing slip & bill to paste on parcel'
            }
            onClick={() => setShowSlip(true)}
            style={{
              fontSize: '0.84rem',
              padding: '0.42rem 0.8rem',
              opacity: isPostDeliveryOrReturn || isCancelledStage ? 0.45 : 1,
              cursor: isPostDeliveryOrReturn || isCancelledStage ? 'not-allowed' : 'pointer',
            }}
          >
            🏷️ Print Slip &amp; Bill (Paste on Box)
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.65rem' }}>
          {/* Reject Complete Order (all remaining items for this seller) */}
          {canModifyItems && activeItems.length > 0 && (
            <button
              type="button"
              disabled={isUpdating || rejectSubmitting}
              onClick={openRejectAllModal}
              style={{
                background: 'rgba(220, 38, 38, 0.1)',
                color: '#dc2626',
                fontWeight: 700,
                fontSize: '0.84rem',
                padding: '0.55rem 0.95rem',
                borderRadius: '10px',
                border: '1.5px solid rgba(220, 38, 38, 0.5)',
                cursor: 'pointer',
              }}
            >
              ✕ Reject Complete Order
            </button>
          )}

          {/* Stage 1: ORDER_CONFIRMED / PARTIALLY_CONFIRMED -> Primary CTA: Mark as Preparing */}
          {isConfirmedStage && activeItems.length > 0 && (
            <button
              type="button"
              className="seller-primary-action"
              disabled={isUpdating}
              onClick={() => void handleActionClick('preparing')}
              style={{
                background: '#d97706',
                color: '#ffffff',
                fontWeight: 700,
                padding: '0.6rem 1.25rem',
                borderRadius: '10px',
                border: 'none',
                cursor: isUpdating ? 'wait' : 'pointer',
                boxShadow: '0 4px 12px rgba(217, 119, 6, 0.28)',
              }}
            >
              {isUpdating
                ? '⟳ Updating…'
                : pendingConfirmItems.length > 0
                  ? `✓ Confirm All (${activeItems.length}) & Start Packing`
                  : `📦 Start Packing Confirmed (${activeItems.length})`}
            </button>
          )}

          {isCancelledStage && (
            <div
              role="status"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.48rem 0.9rem',
                borderRadius: '999px',
                background: '#fee2e2',
                color: '#991b1b',
                border: '1.5px solid #f87171',
                fontWeight: 700,
                fontSize: '0.84rem',
              }}
            >
              ✕ All your items in this order were rejected / cancelled
            </div>
          )}

          {/* Stage 2: PREPARING -> Primary CTA: Mark as Ready for Pickup */}
          {isPreparingStage && (
            <button
              type="button"
              className="seller-primary-action"
              disabled={isUpdating || savingPhotos}
              onClick={() => void handleActionClick('ready_for_pickup')}
              style={{
                background: '#1d6b43',
                color: '#ffffff',
                fontWeight: 700,
                padding: '0.6rem 1.25rem',
                borderRadius: '10px',
                border: 'none',
                cursor: isUpdating ? 'wait' : 'pointer',
                boxShadow: '0 4px 12px rgba(29, 107, 67, 0.28)',
              }}
            >
              {savingPhotos ? 'Saving inspection photos…' : isUpdating ? '⟳ Notifying Fleet…' : '📦 Ready for Delivery Partner'}
            </button>
          )}

          {/* Stage 3: READY_FOR_PICKUP */}
          {isReadyStage && order.fulfilmentMethod === 'delivery' && (
            <div
              role="status"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.5rem 0.95rem',
                borderRadius: '999px',
                background: order.deliveryPartner?.name ? '#dbeafe' : '#fef3c7',
                color: order.deliveryPartner?.name ? '#1e40af' : '#92400e',
                border: `1.5px solid ${order.deliveryPartner?.name ? '#60a5fa' : '#f59e0b'}`,
                fontWeight: 700,
                fontSize: '0.85rem',
              }}
            >
              <span>{order.deliveryPartner?.name ? '🚚' : '⏳'}</span>
              <span>
                {order.deliveryPartner?.name
                  ? `Partner Dispatched (${order.deliveryPartner.name}) · Pickup ETA ~${etaMinutes} mins`
                  : 'Waiting for City Admin to Dispatch Partner'}
              </span>
            </div>
          )}

          {isReadyStage && order.fulfilmentMethod === 'pickup' && (
            <button
              type="button"
              className="seller-primary-action"
              disabled={isUpdating}
              onClick={() => void handleActionClick('completed')}
            >
              {isUpdating ? '⟳ Updating…' : 'Confirm Customer Pickup Completed'}
            </button>
          )}

          {/* Stage 4: Partner Assigned / En Route / Picked Up / Out for Delivery */}
          {isPartnerStage && !order.deliveryPartner?.name && (
            <div
              role="status"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.5rem 0.95rem',
                borderRadius: '999px',
                background: '#e0e7ff',
                color: '#3730a3',
                border: '1.5px solid #818cf8',
                fontWeight: 700,
                fontSize: '0.85rem',
              }}
            >
              <span>
                {order.fulfilmentStatus === 'delivery_partner_assigned' && `🛵 Partner Assigned · Pickup ETA ~${etaMinutes} mins`}
                {order.fulfilmentStatus === 'out_for_pickup' && `🚚 Partner En Route for Pickup · ETA ~${etaMinutes} mins`}
                {order.fulfilmentStatus === 'picked_up' && '📦 Package Handed Over to Delivery Partner'}
                {order.fulfilmentStatus === 'out_for_delivery' && '🛵 Package Out for Delivery to Customer'}
              </span>
            </div>
          )}

          {/* Stage 5: Completed / Delivered */}
          {isCompletedStage && (
            <div
              role="status"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.48rem 0.9rem',
                borderRadius: '999px',
                background: '#dcfce7',
                color: '#166534',
                border: '1.5px solid #4ade80',
                fontWeight: 700,
                fontSize: '0.85rem',
              }}
            >
              ✓ Delivered to Customer{order.deliveredAt ? ` (${new Date(order.deliveredAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })})` : ''}
            </div>
          )}
        </div>
      </footer>
      {['ready_for_pickup', 'delivery_partner_assigned', 'out_for_pickup'].includes(order.fulfilmentStatus) && (
        <SellerHandoverPanel orderId={order._id} onUpdated={() => {}} />
      )}
      {/* Meesho 2-in-1 Shipping Label & Tax Invoice Modal */}
      {showSlip && (
        <MeeshoSlipModal order={order} onClose={() => setShowSlip(false)} />
      )}

      {/* Mandatory Product / Order Rejection Modal */}
      {rejectModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reject unavailable product"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 10, 24, 0.72)',
            display: 'grid',
            placeItems: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              width: 'min(560px, 100%)',
              maxHeight: '90vh',
              overflowY: 'auto',
              borderRadius: '18px',
              background: 'var(--surface, #ffffff)',
              color: 'var(--text, #1f1624)',
              border: '1.5px solid rgba(220, 38, 38, 0.35)',
              padding: '1.35rem',
              boxShadow: '0 24px 60px rgba(0,0,0,0.35)',
              display: 'grid',
              gap: '1rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: '#dc2626' }}>
                  {rejectModal.mode === 'all' ? 'Reject Complete Order (All Your Items)' : 'Mark Product Unavailable & Reject'}
                </h3>
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.84rem', color: 'var(--muted, #6a5864)' }}>
                  Order #{order.orderReference} · {rejectModal.productName}
                  {rejectModal.quantity ? ` (Qty: ${rejectModal.quantity})` : ''}
                  {rejectModal.variantLabel ? ` · ${rejectModal.variantLabel}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setRejectModal(null)}
                style={{
                  background: 'transparent',
                  border: '1px solid rgba(120, 110, 130, 0.35)',
                  borderRadius: '8px',
                  color: 'inherit',
                  padding: '0.25rem 0.55rem',
                  cursor: 'pointer',
                  fontWeight: 700,
                }}
              >
                ✕
              </button>
            </div>

            {rejectValidationError && <Notice tone="error">{rejectValidationError}</Notice>}

            {!rejectConfirmStep ? (
              <>
                <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.45rem' }}>
                  <legend style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: '0.35rem' }}>
                    1. Select a mandatory rejection reason <span style={{ color: '#dc2626' }}>*</span>
                  </legend>
                  {SELLER_REJECTION_REASONS.map((reason) => (
                    <label
                      key={reason.code}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.55rem',
                        padding: '0.5rem 0.65rem',
                        borderRadius: '10px',
                        border: `1.5px solid ${rejectReasonCode === reason.code ? '#dc2626' : 'rgba(120, 110, 130, 0.25)'}`,
                        background: rejectReasonCode === reason.code ? 'rgba(220, 38, 38, 0.08)' : 'transparent',
                        cursor: 'pointer',
                        fontSize: '0.86rem',
                      }}
                    >
                      <input
                        type="radio"
                        name="sellerRejectionReason"
                        value={reason.code}
                        checked={rejectReasonCode === reason.code}
                        onChange={() => {
                          setRejectReasonCode(reason.code);
                          setRejectValidationError('');
                        }}
                      />
                      <span>{reason.label}</span>
                    </label>
                  ))}
                </fieldset>

                <label style={{ display: 'grid', gap: '0.35rem' }}>
                  <strong style={{ fontSize: '0.88rem' }}>
                    2. Please explain why you cannot fulfil this product. <span style={{ color: '#dc2626' }}>*</span>
                  </strong>
                  <textarea
                    rows={3}
                    value={rejectExplanation}
                    onChange={(e) => {
                      setRejectExplanation(e.target.value);
                      setRejectValidationError('');
                    }}
                    placeholder="Example: The requested Blue XL variant just sold out at our counter. Only Black L is available."
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.75rem',
                      borderRadius: '10px',
                      border: '1.5px solid rgba(120, 110, 130, 0.35)',
                      background: 'var(--surface-subtle, rgba(107, 33, 92, 0.04))',
                      color: 'inherit',
                      fontSize: '0.88rem',
                      resize: 'vertical',
                    }}
                  />
                  <small style={{ fontSize: '0.75rem', color: 'var(--muted, #6a5864)' }}>
                    This reason and explanation will be shown clearly to the Customer in their order details.
                  </small>
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button
                    type="button"
                    className="seller-secondary-action"
                    onClick={() => setRejectModal(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleProceedRejectionConfirm}
                    style={{
                      background: '#dc2626',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '0.55rem 1.1rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Continue to Confirm Rejection →
                  </button>
                </div>
              </>
            ) : (
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                <div
                  style={{
                    padding: '0.85rem 1rem',
                    borderRadius: '12px',
                    background: 'rgba(220, 38, 38, 0.08)',
                    border: '1.5px solid rgba(220, 38, 38, 0.35)',
                    display: 'grid',
                    gap: '0.4rem',
                    fontSize: '0.86rem',
                  }}
                >
                  <strong style={{ color: '#dc2626' }}>⚠️ Please confirm before submitting</strong>
                  <p style={{ margin: 0 }}>
                    {rejectModal.mode === 'all'
                      ? 'All remaining items from your shop in this order will be cancelled. Once submitted, rejected items cannot return to the active order.'
                      : `Only "${rejectModal.productName}" will be cancelled. All other confirmed products in Order #${order.orderReference} will continue normally. Once submitted, this product cannot return to the active order.`}
                  </p>
                  <div>
                    <strong>Reason:</strong>{' '}
                    {SELLER_REJECTION_REASONS.find((r) => r.code === rejectReasonCode)?.label}
                  </div>
                  <div>
                    <strong>Your explanation:</strong> {rejectExplanation.trim()}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button
                    type="button"
                    className="seller-secondary-action"
                    disabled={rejectSubmitting}
                    onClick={() => setRejectConfirmStep(false)}
                  >
                    ← Back to Edit
                  </button>
                  <button
                    type="button"
                    disabled={rejectSubmitting}
                    onClick={() => void handleSubmitRejection()}
                    style={{
                      background: '#dc2626',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '0.58rem 1.15rem',
                      fontWeight: 800,
                      cursor: rejectSubmitting ? 'wait' : 'pointer',
                    }}
                  >
                    {rejectSubmitting ? 'Submitting…' : 'Confirm & Reject Product'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Product Photo Zoom Preview */}
      {zoomedImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Product photo preview"
          onClick={() => setZoomedImageUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1250,
            background: 'rgba(10, 8, 18, 0.85)',
            display: 'grid',
            placeItems: 'center',
            padding: '1.5rem',
            cursor: 'zoom-out',
          }}
        >
          <img
            src={zoomedImageUrl}
            alt="Enlarged ordered product"
            style={{ maxWidth: '92vw', maxHeight: '85vh', borderRadius: '14px', boxShadow: '0 20px 60px rgba(0,0,0,0.5)' }}
          />
        </div>
      )}
    </article>
  );
}
