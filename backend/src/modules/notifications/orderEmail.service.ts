import mongoose from 'mongoose';
import { User } from '../auth/user.model.js';
import { Seller } from '../../models/Seller.js';
import { sendMail } from '../../utils/mailer.js';
import { logger } from '../../utils/logger.js';

interface OrderEmailItem {
  productName?: string | null | undefined;
  quantity?: number | null | undefined;
  lineTotalPaise?: number | null | undefined;
  sellerId?: unknown;
}

interface OrderEmailShape {
  _id?: unknown;
  orderReference?: string | null | undefined;
  customerId?: unknown;
  customerName?: string | null | undefined;
  paymentMethod?: string | null | undefined;
  paymentStatus?: string | null | undefined;
  totalPaise?: number | null | undefined;
  fulfilmentStatus?: string | null | undefined;
  items?: OrderEmailItem[] | null | undefined;
  subOrders?: Array<{ sellerId?: unknown; sellerName?: string | null | undefined }> | null | undefined;
  sellerPickup?: { sellerId?: unknown; sellerName?: string | null | undefined } | null | undefined;
  address?: {
    formattedAddress?: string | null | undefined;
    addressLine1?: string | null | undefined;
    locality?: string | null | undefined;
    city?: string | null | undefined;
    postalCode?: string | null | undefined;
  } | null | undefined;
  deliveryPartner?: { name?: string | null | undefined } | null | undefined;
}

function formatRupees(paise: number | null | undefined): string {
  const value = typeof paise === 'number' && Number.isFinite(paise) ? paise / 100 : 0;
  return `₹${value.toFixed(2)}`;
}

function paymentModeLabel(paymentMethod?: string | null): string {
  if (paymentMethod === 'cash') return 'Cash on Delivery (COD)';
  if (paymentMethod === 'doorstep_upi') return 'Doorstep UPI (COD)';
  return `Prepaid (${(paymentMethod || 'online').toUpperCase()})`;
}

function formatItemSummary(items: OrderEmailItem[] | null | undefined): string {
  if (!Array.isArray(items) || items.length === 0) return 'Order items';
  return items
    .map((item) => `- ${item.productName || 'Item'} x ${item.quantity ?? 1} (${formatRupees(item.lineTotalPaise)})`)
    .join('\n');
}

function formatAddressLine(address: OrderEmailShape['address']): string {
  if (!address) return 'Pickup / Not specified';
  if (address.formattedAddress) return address.formattedAddress;
  return [address.addressLine1, address.locality, address.city, address.postalCode].filter(Boolean).join(', ');
}

function collectSellerIds(order: OrderEmailShape, onlySellerId?: unknown): string[] {
  if (onlySellerId && mongoose.Types.ObjectId.isValid(String(onlySellerId))) {
    return [String(onlySellerId)];
  }
  const ids = new Set<string>();
  for (const item of order.items ?? []) {
    if (item.sellerId && mongoose.Types.ObjectId.isValid(String(item.sellerId))) {
      ids.add(String(item.sellerId));
    }
  }
  for (const sub of order.subOrders ?? []) {
    if (sub.sellerId && mongoose.Types.ObjectId.isValid(String(sub.sellerId))) {
      ids.add(String(sub.sellerId));
    }
  }
  if (order.sellerPickup?.sellerId && mongoose.Types.ObjectId.isValid(String(order.sellerPickup.sellerId))) {
    ids.add(String(order.sellerPickup.sellerId));
  }
  return [...ids];
}

async function resolveOrderParticipants(order: OrderEmailShape, onlySellerId?: unknown): Promise<{
  buyerEmail: string | null;
  buyerName: string;
  sellerEmails: string[];
}> {
  const buyerName = order.customerName?.trim() || 'Customer';
  let buyerEmail: string | null = null;

  if (order.customerId && mongoose.Types.ObjectId.isValid(String(order.customerId))) {
    const buyer = await User.findById(order.customerId).select('email name').lean();
    if (buyer?.email) buyerEmail = buyer.email.trim().toLowerCase();
  }

  const sellerIds = collectSellerIds(order, onlySellerId);
  const sellerEmailSet = new Set<string>();

  if (sellerIds.length > 0) {
    const objectIds = sellerIds.map((id) => new mongoose.Types.ObjectId(id));
    const [sellerUsers, sellerDocs] = await Promise.all([
      User.find({ _id: { $in: objectIds } }).select('_id email').lean(),
      Seller.find({ userId: { $in: objectIds } }).select('userId taxDetails.email').lean(),
    ]);

    for (const u of sellerUsers) {
      if (u.email?.trim()) sellerEmailSet.add(u.email.trim().toLowerCase());
    }
    for (const s of sellerDocs) {
      const taxEmail = s.taxDetails?.email?.trim();
      if (taxEmail) sellerEmailSet.add(taxEmail.toLowerCase());
    }
  }

  return {
    buyerEmail,
    buyerName,
    sellerEmails: [...sellerEmailSet],
  };
}

export async function notifyOrderPlacedEmails(order: OrderEmailShape): Promise<void> {
  try {
    const ref = order.orderReference || String(order._id || 'Order');
    const mode = paymentModeLabel(order.paymentMethod);
    const total = formatRupees(order.totalPaise);
    const itemsText = formatItemSummary(order.items);
    const addressText = formatAddressLine(order.address);
    const { buyerEmail, buyerName, sellerEmails } = await resolveOrderParticipants(order);

    const tasks: Array<Promise<boolean>> = [];

    if (buyerEmail) {
      tasks.push(
        sendMail({
          category: 'orders',
          to: buyerEmail,
          subject: `Order Placed: ${ref} (${mode})`,
          text: [
            `Hi ${buyerName},`,
            '',
            `Thank you for your Quicky order! Your order ${ref} has been placed.`,
            `Payment Method: ${mode}`,
            `Total Amount: ${total}`,
            `Delivery Address: ${addressText}`,
            '',
            'Items:',
            itemsText,
            '',
            'We will notify you by email as your order progresses.',
          ].join('\n'),
        }),
      );
    }

    for (const sellerEmail of sellerEmails) {
      tasks.push(
        sendMail({
          category: 'partners',
          to: sellerEmail,
          subject: `New Order Received: ${ref} (${mode})`,
          text: [
            'Hello Seller,',
            '',
            `You have received a new order (${ref}) from ${buyerName}.`,
            `Payment Method: ${mode}`,
            `Order Total: ${total}`,
            '',
            'Items:',
            itemsText,
            '',
            'Please review and prepare the order in your Quicky Seller Portal.',
          ].join('\n'),
        }),
      );
    }

    await Promise.allSettled(tasks);
  } catch (error) {
    logger.warn('Order placed email alert failed', { error: error instanceof Error ? error.message : String(error) });
  }
}

export async function notifyOrderCancelledEmails(
  order: OrderEmailShape,
  details?: { reason?: string; itemName?: string; parentCancelled?: boolean; sellerId?: unknown },
): Promise<void> {
  try {
    const ref = order.orderReference || String(order._id || 'Order');
    const reason = details?.reason?.trim() || 'Cancelled by request';
    const scope = details?.parentCancelled === false && details.itemName
      ? `Item "${details.itemName}" in order ${ref}`
      : `Order ${ref}`;
    const { buyerEmail, buyerName, sellerEmails } = await resolveOrderParticipants(order, details?.sellerId);

    const tasks: Array<Promise<boolean>> = [];

    if (buyerEmail) {
      tasks.push(
        sendMail({
          category: 'support',
          to: buyerEmail,
          subject: `Order Cancelled: ${ref}`,
          text: [
            `Hi ${buyerName},`,
            '',
            `${scope} has been cancelled.`,
            `Reason: ${reason}`,
            `Order Total: ${formatRupees(order.totalPaise)}`,
            '',
            'If you paid online, any eligible refund will be processed automatically.',
          ].join('\n'),
        }),
      );
    }

    for (const sellerEmail of sellerEmails) {
      tasks.push(
        sendMail({
          category: 'partners',
          to: sellerEmail,
          subject: `Order Cancelled: ${ref}`,
          text: [
            'Hello Seller,',
            '',
            `${scope} (Buyer: ${buyerName}) has been cancelled.`,
            `Reason: ${reason}`,
            '',
            'Please stop fulfilment for the cancelled item(s). Stock has been updated accordingly.',
          ].join('\n'),
        }),
      );
    }

    await Promise.allSettled(tasks);
  } catch (error) {
    logger.warn('Order cancelled email alert failed', { error: error instanceof Error ? error.message : String(error) });
  }
}

export async function notifyOrderReturnedEmails(
  order: OrderEmailShape,
  details: {
    returnRequestId?: string;
    productName?: string;
    quantity?: number;
    reason?: string;
    sellerId?: unknown;
    stageLabel?: string;
  },
): Promise<void> {
  try {
    const ref = order.orderReference || String(order._id || 'Order');
    const returnId = details.returnRequestId ? ` (${details.returnRequestId})` : '';
    const productLine = details.productName
      ? `${details.productName}${details.quantity ? ` x ${details.quantity}` : ''}`
      : 'Order item';
    const stageLabel = details.stageLabel || 'Return Requested';
    const reason = details.reason?.trim() || 'Customer return request';
    const { buyerEmail, buyerName, sellerEmails } = await resolveOrderParticipants(order, details.sellerId);

    const tasks: Array<Promise<boolean>> = [];

    if (buyerEmail) {
      tasks.push(
        sendMail({
          category: 'support',
          to: buyerEmail,
          subject: `Order Return Update: ${ref} - ${stageLabel}`,
          text: [
            `Hi ${buyerName},`,
            '',
            `Status: ${stageLabel}${returnId}`,
            `Order Reference: ${ref}`,
            `Item: ${productLine}`,
            `Reason: ${reason}`,
            '',
            'We will keep you updated as your return is processed.',
          ].join('\n'),
        }),
      );
    }

    for (const sellerEmail of sellerEmails) {
      tasks.push(
        sendMail({
          category: 'partners',
          to: sellerEmail,
          subject: `Order Return Alert: ${ref} - ${stageLabel}`,
          text: [
            'Hello Seller,',
            '',
            `A return update has been recorded for order ${ref}${returnId}.`,
            `Status: ${stageLabel}`,
            `Buyer: ${buyerName}`,
            `Item: ${productLine}`,
            `Reason: ${reason}`,
          ].join('\n'),
        }),
      );
    }

    await Promise.allSettled(tasks);
  } catch (error) {
    logger.warn('Order returned email alert failed', { error: error instanceof Error ? error.message : String(error) });
  }
}

export type RiderEmailStatus = 'picked_up' | 'out_for_delivery' | 'delivered';

const RIDER_STATUS_META: Record<RiderEmailStatus, { label: string; buyerMsg: string; sellerMsg: string }> = {
  picked_up: {
    label: 'Picked Up',
    buyerMsg: 'Your order has been picked up from the seller by our delivery rider.',
    sellerMsg: 'The delivery rider has picked up the order from your store.',
  },
  out_for_delivery: {
    label: 'Out for Delivery',
    buyerMsg: 'Your order is out for delivery and will arrive at your doorstep soon.',
    sellerMsg: 'The order is currently out for delivery to the customer.',
  },
  delivered: {
    label: 'Delivered',
    buyerMsg: 'Your order has been delivered! Thank you for shopping with Quicky.',
    sellerMsg: 'The order has been successfully delivered to the customer.',
  },
};

export async function notifyRiderOrderStatusEmails(
  order: OrderEmailShape,
  status: RiderEmailStatus,
  details?: { riderName?: string; note?: string },
): Promise<void> {
  try {
    const meta = RIDER_STATUS_META[status];
    const ref = order.orderReference || String(order._id || 'Order');
    const riderName = details?.riderName?.trim() || order.deliveryPartner?.name || 'Quicky Delivery Partner';
    const { buyerEmail, buyerName, sellerEmails } = await resolveOrderParticipants(order);

    const tasks: Array<Promise<boolean>> = [];

    if (buyerEmail) {
      tasks.push(
        sendMail({
          category: 'orders',
          to: buyerEmail,
          subject: `Order ${meta.label}: ${ref}`,
          text: [
            `Hi ${buyerName},`,
            '',
            meta.buyerMsg,
            `Order Reference: ${ref}`,
            `Status: ${meta.label}`,
            `Delivery Rider: ${riderName}`,
            `Total: ${formatRupees(order.totalPaise)}`,
            ...(details?.note ? [`Note: ${details.note}`] : []),
          ].join('\n'),
        }),
      );
    }

    for (const sellerEmail of sellerEmails) {
      tasks.push(
        sendMail({
          category: 'partners',
          to: sellerEmail,
          subject: `Order ${meta.label}: ${ref}`,
          text: [
            'Hello Seller,',
            '',
            meta.sellerMsg,
            `Order Reference: ${ref}`,
            `Buyer: ${buyerName}`,
            `Status: ${meta.label}`,
            `Delivery Rider: ${riderName}`,
            ...(details?.note ? [`Note: ${details.note}`] : []),
          ].join('\n'),
        }),
      );
    }

    await Promise.allSettled(tasks);
  } catch (error) {
    logger.warn('Rider status email alert failed', { error: error instanceof Error ? error.message : String(error) });
  }
}
