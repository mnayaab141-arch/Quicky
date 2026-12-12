import mongoose from 'mongoose';
import { logger } from '../../utils/logger.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Product } from '../catalog/product.model.js';
import { InventoryAdjustment } from '../inventory/inventoryAdjustment.model.js';
import { CustomerNotification } from '../notifications/customerNotification.model.js';
import { enqueueOrderStatusNotification } from '../notifications/orderNotification.service.js';
import { Order } from './order.model.js';
import {
  applyConfirmationTimeoutToOrder,
  buildCustomerItemUnavailableNotice,
  SELLER_CONFIRMATION_WINDOW_MS,
} from './orderItemProcessing.js';
import { evaluateParentOrderReadiness } from './orderReadiness.js';
import { autoAssignOrderById } from './autoDispatch.worker.js';

/**
 * Restores stock + releases reservedStock for a single rejected or timed-out order item
 * exactly once (guarded by item.stockRestored inside a MongoDB transaction).
 * Never touches inventory of other confirmed items.
 */
export async function restoreOrderItemStockOnce(
  order: { _id: unknown; id?: string; orderReference?: string },
  item: {
    productId?: unknown;
    variantId?: unknown;
    quantity?: number;
    stockRestored?: boolean;
  },
  opts: {
    reason: string;
    actorType: 'user' | 'system';
    actorId?: unknown;
    session: mongoose.ClientSession;
  },
): Promise<boolean> {
  if (item.stockRestored) return false;
  const qty = Number(item.quantity) || 0;
  if (!item.productId || qty <= 0) {
    item.stockRestored = true;
    return false;
  }

  const filter = item.variantId
    ? { _id: item.productId, 'variants._id': item.variantId }
    : { _id: item.productId };
  const update = item.variantId
    ? { $inc: { 'variants.$.stock': qty } }
    : { $inc: { stock: qty } };

  const restored = await Product.updateOne(filter, update, { session: opts.session });
  if (restored.matchedCount > 0 && item.variantId) {
    await Product.updateOne(
      {
        _id: item.productId,
        variants: { $elemMatch: { _id: item.variantId, reservedStock: { $gte: qty } } },
      },
      { $inc: { 'variants.$.reservedStock': -qty } },
      { session: opts.session },
    );
  }

  await InventoryAdjustment.create(
    [
      {
        productId: item.productId as mongoose.Types.ObjectId,
        ...(item.variantId ? { variantId: item.variantId as mongoose.Types.ObjectId } : {}),
        quantityChange: qty,
        reason: opts.reason,
        actorType: opts.actorType,
        ...(opts.actorId ? { actorId: opts.actorId as mongoose.Types.ObjectId } : {}),
        orderId: order._id as mongoose.Types.ObjectId,
      },
    ],
    { session: opts.session },
  );

  item.stockRestored = true;
  return restored.modifiedCount > 0;
}

/**
 * Periodic worker: enforces the 10-minute Seller confirmation window at the individual item level.
 * - Marks ONLY still-pending_confirmation items as confirmation_timeout.
 * - Never cancels already-confirmed items.
 * - Restores stock idempotently once per timed-out item.
 * - Creates idempotent prepaid item refunds (or removes COD payable).
 * - Cancels Parent Order ONLY when zero eligible items remain.
 * - Triggers Delivery Partner assignment if remaining active sellers are already ready_for_pickup.
 */
export async function processSellerConfirmationTimeouts(now = new Date()): Promise<number> {
  const cutoffCreatedAt = new Date(now.getTime() - SELLER_CONFIRMATION_WINDOW_MS);
  const candidates = await Order.find({
    fulfilmentStatus: { $in: ['placed', 'order_confirmed', 'partially_confirmed', 'accepted', 'preparing', 'partially_cancelled'] },
    'items.itemStatus': 'pending_confirmation',
    $or: [
      { confirmationDeadlineAt: { $lte: now } },
      { confirmationDeadlineAt: { $exists: false }, createdAt: { $lte: cutoffCreatedAt } },
    ],
  })
    .select('_id')
    .sort({ createdAt: 1 })
    .limit(50)
    .lean();

  if (!candidates.length) return 0;

  let processedOrders = 0;

  for (const candidate of candidates) {
    let shouldTriggerAutoAssign = false;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const order = await Order.findById(candidate._id).session(session);
        if (!order) return;

        const result = applyConfirmationTimeoutToOrder(order, now);
        if (result.timedOutItems.length === 0) return;

        for (const item of result.timedOutItems) {
          await restoreOrderItemStockOnce(order, item, {
            reason: `Seller confirmation window elapsed (${order.orderReference})`,
            actorType: 'system',
            session,
          });
        }

        const itemNames = result.timedOutItems.map((it) => it.productName).join(', ');
        order.statusHistory.push({
          status: order.fulfilmentStatus as any,
          changedAt: now,
          actorType: 'system',
          note: result.summary.parentCancelled
            ? `Order cancelled — unavailable item(s): ${itemNames}.`
            : `Unavailable item(s) removed (${itemNames}); ${result.summary.activeItemsCount} confirmed item(s) continue in order ${order.orderReference}.`,
        });

        await order.save({ session });

        const noticeEn = buildCustomerItemUnavailableNotice(result.timedOutItems[0], 'en');
        const noticeHi = buildCustomerItemUnavailableNotice(result.timedOutItems[0], 'hi');

        const notifBody = (
          result.summary.parentCancelled
            ? `${itemNames}: ${noticeEn.summary} / ${noticeHi.summary}`
            : `${itemNames}: ${noticeEn.summary} Remaining confirmed item(s) will continue normally. / ${noticeHi.summary}`
        ).slice(0, 595);

        await CustomerNotification.create(
          [
            {
              userId: order.customerId,
              category: 'order',
              title: (result.summary.parentCancelled
                ? 'Order Cancelled — Items Unavailable'
                : 'Order Updated — Product Unavailable').slice(0, 155),
              body: notifBody,
              orderId: order._id,
              orderReference: order.orderReference,
            },
          ],
          { session },
        );

        await enqueueOrderStatusNotification(order, order.fulfilmentStatus as any, session);

        await AuditLog.create(
          [
            {
              actorType: 'system',
              action: 'order.items_confirmation_timeout',
              resourceType: 'order',
              resourceId: String(order._id),
              metadata: {
                orderReference: order.orderReference,
                timedOutItemIds: result.timedOutItems.map((it) => (it._id ? String(it._id) : it.productName)),
                remainingActiveItems: result.summary.activeItemsCount,
                parentCancelled: result.summary.parentCancelled,
                refundsCreated: result.refundsCreated,
                revisedTotalPaise: order.totalPaise,
              },
            },
          ],
          { session },
        );

        const readiness = evaluateParentOrderReadiness(order as any);
        shouldTriggerAutoAssign =
          !result.summary.parentCancelled &&
          order.fulfilmentMethod === 'delivery' &&
          readiness.isEligibleForPartnerAssignment;
        processedOrders += 1;
      });
    } catch (error) {
      logger.error('Failed processing Seller confirmation timeout for order', {
        orderId: String(candidate._id),
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      await session.endSession();
    }

    if (shouldTriggerAutoAssign) {
      void autoAssignOrderById(candidate._id).catch(() => null);
    }
  }

  return processedOrders;
}
