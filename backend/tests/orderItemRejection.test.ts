import { describe, expect, it } from 'vitest';
import {
  applyConfirmationTimeoutToOrder,
  applyCustomerItemCancellation,
  applySellerItemConfirmation,
  applySellerItemRejection,
  buildCustomerItemUnavailableNotice,
  recalculateOrderFromItems,
  SELLER_CONFIRMATION_WINDOW_MS,
  SELLER_ITEM_REJECTION_REASONS,
} from '../src/modules/orders/orderItemProcessing.js';
import { evaluateParentOrderReadiness } from '../src/modules/orders/orderReadiness.js';
import { sellerRejectOrderItemSchema } from '../src/modules/seller/seller.schemas.js';

function makeOrder(opts: {
  orderReference?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  deliveryFeePaise?: number;
  createdAt?: Date;
  sellers: Array<{
    sellerId: string;
    sellerName: string;
    ownerName?: string;
    items: Array<{ id: string; productName: string; unitPricePaise: number; quantity: number; sku?: string }>;
  }>;
}) {
  const createdAt = opts.createdAt ?? new Date('2026-12-08T10:00:00.000Z');
  const confirmationDeadlineAt = new Date(createdAt.getTime() + SELLER_CONFIRMATION_WINDOW_MS);
  const items = opts.sellers.flatMap((s) =>
    s.items.map((it) => ({
      _id: it.id,
      productId: `prod-${it.id}`,
      sellerId: s.sellerId,
      sku: it.sku ?? `SKU-${it.id}`,
      productName: it.productName,
      unitPricePaise: it.unitPricePaise,
      quantity: it.quantity,
      lineTotalPaise: it.unitPricePaise * it.quantity,
      itemStatus: 'pending_confirmation',
      stockRestored: false,
      itemStatusHistory: [],
    })),
  );
  const subtotalPaise = items.reduce((sum, it) => sum + it.lineTotalPaise, 0);
  const deliveryFeePaise = opts.deliveryFeePaise ?? 2000;
  const subOrders: Array<{
    _id: string;
    sellerId: string;
    sellerName: string;
    ownerName: string;
    shopAddress: string;
    subtotalPaise: number;
    itemCount: number;
    prepStatus: string;
    confirmationDeadlineAt: Date;
    confirmedAt?: Date;
    preparingAt?: Date;
    readyAt?: Date;
  }> = opts.sellers.map((s) => ({
    _id: `sub-${s.sellerId}`,
    sellerId: s.sellerId,
    sellerName: s.sellerName,
    ownerName: s.ownerName ?? `${s.sellerName} Owner`,
    shopAddress: `Main Market, ${s.sellerName}`,
    subtotalPaise: s.items.reduce((sum, it) => sum + it.unitPricePaise * it.quantity, 0),
    itemCount: s.items.reduce((sum, it) => sum + it.quantity, 0),
    prepStatus: 'placed',
    confirmationDeadlineAt,
  }));
  const pickupStops = opts.sellers.map((s, idx) => ({
    stopIndex: idx + 1,
    sellerId: s.sellerId,
    sellerName: s.sellerName,
    ownerName: s.ownerName ?? `${s.sellerName} Owner`,
    address: `Main Market, ${s.sellerName}`,
    city: 'Damoh',
    latitude: 23.8388 + idx * 0.002,
    longitude: 79.4422 + idx * 0.002,
    items: s.items.map((it) => ({ itemId: it.id, productName: it.productName, quantity: it.quantity })),
    pickedUp: false,
  }));

  return {
    _id: 'ord-parent-1',
    orderReference: opts.orderReference ?? 'QKY-20261208-PARENT01',
    fulfilmentMethod: 'delivery',
    fulfilmentStatus: 'placed',
    paymentMethod: opts.paymentMethod ?? 'cash',
    paymentStatus: opts.paymentStatus ?? 'pending_verification',
    subtotalPaise,
    originalSubtotalPaise: subtotalPaise,
    rejectedItemsSubtotalPaise: 0,
    deliveryFeePaise,
    totalPaise: subtotalPaise + deliveryFeePaise,
    originalTotalPaise: subtotalPaise + deliveryFeePaise,
    confirmationDeadlineAt,
    createdAt,
    items,
    subOrders,
    pickupStops,
    itemRefunds: [] as any[],
    statusHistory: [] as any[],
  };
}

describe('Quicky Product-Level Seller Rejection, Availability & Multi-Seller Order Processing (20 Scenarios)', () => {
  it('enforces all 9 mandatory rejection reasons and requires non-empty explanation', () => {
    expect(SELLER_ITEM_REJECTION_REASONS).toHaveLength(9);
    expect(sellerRejectOrderItemSchema.safeParse({ reasonCode: 'out_of_stock', explanation: '' }).success).toBe(false);
    expect(sellerRejectOrderItemSchema.safeParse({ reasonCode: 'invalid_code', explanation: 'Out of stock' }).success).toBe(false);
    expect(
      sellerRejectOrderItemSchema.safeParse({
        reasonCode: 'variant_unavailable',
        explanation: 'Blue XL sold out at shop counter.',
      }).success,
    ).toBe(true);
  });

  it('Scenario 1: Single-Seller order — Seller confirms product and Parent Order automatically moves to preparing', () => {
    const order = makeOrder({
      sellers: [{ sellerId: 'seller-a', sellerName: 'Shop A', items: [{ id: 'i1', productName: 'Cotton Kurti', unitPricePaise: 45000, quantity: 1 }] }],
    });

    const res = applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'i1' });
    expect(res.item.itemStatus).toBe('preparing');
    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders[0]?.prepStatus).toBe('preparing');
    expect(order.subOrders[0]?.confirmedAt).toBeInstanceOf(Date);
    expect(order.subOrders[0]?.preparingAt).toBeInstanceOf(Date);
    expect(order.orderReference).toBe('QKY-20261208-PARENT01');
  });

  it('does not allow a Seller to mark a confirmed item unavailable', () => {
    const order = makeOrder({
      sellers: [{ sellerId: 'seller-a', sellerName: 'Shop A', items: [{ id: 'i1', productName: 'Cotton Kurti', unitPricePaise: 45000, quantity: 1 }] }],
    });

    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'i1' });
    expect(() => applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'i1',
      reasonCode: 'out_of_stock',
      explanation: 'The last piece was sold in the shop.',
    })).toThrow('A product can only be marked unavailable before the Seller confirms it.');
    expect(order.items[0]?.itemStatus).toBe('preparing');
  });

  it('lets customers cancel only their still-unconfirmed product and leaves confirmed items active', () => {
    const order = makeOrder({
      paymentMethod: 'razorpay',
      paymentStatus: 'confirmed',
      sellers: [{
        sellerId: 'seller-a',
        sellerName: 'Shop A',
        items: [
          { id: 'pending-item', productName: 'Pending Kurti', unitPricePaise: 45000, quantity: 1 },
          { id: 'confirmed-item', productName: 'Confirmed Dupatta', unitPricePaise: 10000, quantity: 1 },
        ],
      }],
    });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'confirmed-item' });

    const result = applyCustomerItemCancellation(order, {
      itemId: 'pending-item',
      reason: 'Changed my mind',
      actorId: 'customer-a',
    });

    expect(result.item.itemStatus).toBe('cancelled');
    expect(result.summary.parentCancelled).toBe(false);
    expect(result.refundCreated).toBe(true);
    expect(result.deliveryFeeRefundCreated).toBe(false);
    expect(order.itemRefunds).toHaveLength(1);
    expect(order.items.find((item) => item._id === 'confirmed-item')?.itemStatus).toBe('preparing');
    expect(order.subOrders[0]?.prepStatus).toBe('preparing');
    expect(order.fulfilmentStatus).toBe('preparing');
  });

  it('does not let customers cancel a product after seller confirmation', () => {
    const order = makeOrder({
      sellers: [{ sellerId: 'seller-a', sellerName: 'Shop A', items: [{ id: 'i1', productName: 'Cotton Kurti', unitPricePaise: 45000, quantity: 1 }] }],
    });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'i1' });

    expect(() => applyCustomerItemCancellation(order, { itemId: 'i1' })).toThrow(
      'This product can no longer be cancelled because the Seller has already confirmed it or it is no longer awaiting confirmation.',
    );
    expect(order.items[0]?.itemStatus).toBe('preparing');
  });

  it('cancels the parent order and includes the delivery fee refund when its final item is cancelled', () => {
    const order = makeOrder({
      paymentMethod: 'razorpay',
      paymentStatus: 'confirmed',
      deliveryFeePaise: 2000,
      sellers: [{ sellerId: 'seller-a', sellerName: 'Shop A', items: [{ id: 'i1', productName: 'Cotton Kurti', unitPricePaise: 45000, quantity: 1 }] }],
    });

    const result = applyCustomerItemCancellation(order, { itemId: 'i1' });

    expect(result.summary.parentCancelled).toBe(true);
    expect(result.deliveryFeeRefundCreated).toBe(true);
    expect(order.fulfilmentStatus).toBe('cancelled');
    expect(order.itemRefunds).toHaveLength(2);
  });

  it('Scenario 2: Single-Seller order with 1 product — Seller rejects with reason & explanation -> Parent Order cancelled, no rider assigned', () => {
    const order = makeOrder({
      sellers: [{ sellerId: 'seller-a', sellerName: 'Shop A', items: [{ id: 'i1', productName: 'Blue Dupatta', unitPricePaise: 10000, quantity: 1 }] }],
    });

    const res = applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'i1',
      reasonCode: 'out_of_stock',
      explanation: 'Last piece was sold offline just before order arrived.',
    });

    expect(res.summary.parentCancelled).toBe(true);
    expect(res.shouldRestoreStock).toBe(true);
    expect(order.fulfilmentStatus).toBe('cancelled');
    expect(order.subOrders[0]?.prepStatus).toBe('cancelled');
    expect(order.pickupStops).toHaveLength(0);
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(false);
    // Cannot re-confirm rejected item via same confirm action
    expect(() => applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'i1' })).toThrow();
  });

  it('Scenario 3: Single-Seller order with 3 products — Seller rejects 1, confirms 2 -> only 1 cancelled, 2 continue', () => {
    const order = makeOrder({
      deliveryFeePaise: 2000,
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [
            { id: 'p1', productName: 'Product 1', unitPricePaise: 10000, quantity: 1 },
            { id: 'p2', productName: 'Product 2', unitPricePaise: 15000, quantity: 1 },
            { id: 'p3', productName: 'Product 3', unitPricePaise: 20000, quantity: 1 },
          ],
        },
      ],
    });

    applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p2',
      reasonCode: 'variant_unavailable',
      explanation: 'Requested XL size is unavailable.',
    });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'p1' });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'p3' });

    expect(order.items.find((i) => i._id === 'p2')?.itemStatus).toBe('rejected');
    expect(order.items.find((i) => i._id === 'p1')?.itemStatus).toBe('preparing');
    expect(order.items.find((i) => i._id === 'p3')?.itemStatus).toBe('preparing');
    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders[0]?.prepStatus).toBe('preparing');
    expect(order.subtotalPaise).toBe(30000);
    expect(order.rejectedItemsSubtotalPaise).toBe(15000);
    expect(order.totalPaise).toBe(32000);
  });

  it('Scenario 4: Single-Seller order with multiple products — Seller rejects all -> Parent Order cancelled', () => {
    const order = makeOrder({
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [
            { id: 'p1', productName: 'Item 1', unitPricePaise: 10000, quantity: 2 },
            { id: 'p2', productName: 'Item 2', unitPricePaise: 12000, quantity: 1 },
          ],
        },
      ],
    });

    applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p1',
      reasonCode: 'shop_unable_to_fulfil',
      explanation: 'Power outage at shop.',
    });
    expect(order.fulfilmentStatus).not.toBe('cancelled');

    applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p2',
      reasonCode: 'shop_unable_to_fulfil',
      explanation: 'Power outage at shop.',
    });
    expect(order.fulfilmentStatus).toBe('cancelled');
    expect(order.totalPaise).toBe(0);
    expect(order.pickupStops).toHaveLength(0);
  });

  it('Scenario 5: Multi-Seller order — Seller A rejects 1 of 3 items & confirms 2; Sellers B & C confirm all', () => {
    const order = makeOrder({
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Seller A',
          items: [
            { id: 'a1', productName: 'A-Prod1', unitPricePaise: 10000, quantity: 1 },
            { id: 'a2', productName: 'A-Prod2', unitPricePaise: 20000, quantity: 1 },
            { id: 'a3', productName: 'A-Prod3', unitPricePaise: 15000, quantity: 1 },
          ],
        },
        {
          sellerId: 'seller-b',
          sellerName: 'Seller B',
          items: [
            { id: 'b1', productName: 'B-Prod4', unitPricePaise: 8000, quantity: 1 },
            { id: 'b2', productName: 'B-Prod5', unitPricePaise: 7000, quantity: 1 },
          ],
        },
        {
          sellerId: 'seller-c',
          sellerName: 'Seller C',
          items: [{ id: 'c1', productName: 'C-Prod6', unitPricePaise: 5000, quantity: 1 }],
        },
      ],
    });

    applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'a2',
      reasonCode: 'damaged_unsellable',
      explanation: 'Box tear discovered while inspecting item.',
    });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'a1' });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'a3' });
    applySellerItemConfirmation(order, { sellerId: 'seller-b', itemId: 'b1' });
    applySellerItemConfirmation(order, { sellerId: 'seller-b', itemId: 'b2' });
    applySellerItemConfirmation(order, { sellerId: 'seller-c', itemId: 'c1' });

    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders.map((s) => s.prepStatus)).toEqual(['preparing', 'preparing', 'preparing']);
    expect(order.pickupStops).toHaveLength(3);
    expect(order.pickupStops[0]?.items.map((i) => i.productName)).toEqual(['A-Prod1', 'A-Prod3']);
    expect(order.subtotalPaise).toBe(45000);
  });

  it('Scenario 6: Multi-Seller order — One Seller rejects ALL their products while other Sellers confirm', () => {
    const order = makeOrder({
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Seller A', items: [{ id: 'a1', productName: 'Saree', unitPricePaise: 50000, quantity: 1 }] },
        { sellerId: 'seller-b', sellerName: 'Seller B', items: [{ id: 'b1', productName: 'Pickle', unitPricePaise: 15000, quantity: 1 }] },
        { sellerId: 'seller-c', sellerName: 'Seller C', items: [{ id: 'c1', productName: 'Diya Set', unitPricePaise: 10000, quantity: 1 }] },
      ],
    });

    applySellerItemRejection(order, {
      sellerId: 'seller-b',
      itemId: 'b1',
      reasonCode: 'expired',
      explanation: 'Batch is close to expiry date.',
    });
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'a1' });
    applySellerItemConfirmation(order, { sellerId: 'seller-c', itemId: 'c1' });

    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders.find((s) => s.sellerId === 'seller-b')?.prepStatus).toBe('cancelled');
    expect(order.subOrders.find((s) => s.sellerId === 'seller-a')?.prepStatus).toBe('preparing');
    expect(order.subOrders.find((s) => s.sellerId === 'seller-c')?.prepStatus).toBe('preparing');
    // Delivery Partner must NOT be routed to Seller B
    expect(order.pickupStops.map((s) => s.sellerId)).toEqual(['seller-a', 'seller-c']);
    expect(order.subtotalPaise).toBe(60000);
  });

  it('Scenario 7: Multi-Seller order — All Sellers reject all products -> Parent Order cancelled', () => {
    const order = makeOrder({
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Seller A', items: [{ id: 'a1', productName: 'P1', unitPricePaise: 10000, quantity: 1 }] },
        { sellerId: 'seller-b', sellerName: 'Seller B', items: [{ id: 'b1', productName: 'P2', unitPricePaise: 12000, quantity: 1 }] },
      ],
    });

    applySellerItemRejection(order, { sellerId: 'seller-a', itemId: 'a1', reasonCode: 'out_of_stock', explanation: 'Out of stock.' });
    applySellerItemRejection(order, { sellerId: 'seller-b', itemId: 'b1', reasonCode: 'discontinued', explanation: 'Discontinued.' });

    expect(order.fulfilmentStatus).toBe('cancelled');
    expect(order.totalPaise).toBe(0);
    expect(order.pickupStops).toHaveLength(0);
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(false);
  });

  it('Scenario 8: 10-minute confirmation timeout — 1 Seller confirms, 1 Seller does not respond -> only unconfirmed times out', () => {
    const createdAt = new Date('2026-12-08T10:00:00.000Z');
    const order = makeOrder({
      createdAt,
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Seller A', items: [{ id: 'a1', productName: 'Confirmed Item', unitPricePaise: 25000, quantity: 1 }] },
        { sellerId: 'seller-b', sellerName: 'Seller B', items: [{ id: 'b1', productName: 'Unconfirmed Item', unitPricePaise: 15000, quantity: 1 }] },
      ],
    });

    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'a1', now: new Date('2026-12-08T10:03:00.000Z') });

    // Before 10-minute deadline: nothing times out
    const early = applyConfirmationTimeoutToOrder(order, new Date('2026-12-08T10:09:59.000Z'));
    expect(early.timedOutItems).toHaveLength(0);

    // At 10 minutes: ONLY Seller B's pending item times out; Seller A stays preparing!
    const afterDeadline = applyConfirmationTimeoutToOrder(order, new Date('2026-12-08T10:10:01.000Z'));
    expect(afterDeadline.timedOutItems.map((i) => i._id)).toEqual(['b1']);
    expect(order.items.find((i) => i._id === 'a1')?.itemStatus).toBe('preparing');
    expect(order.items.find((i) => i._id === 'b1')?.itemStatus).toBe('confirmation_timeout');
    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.pickupStops.map((s) => s.sellerId)).toEqual(['seller-a']);
  });

  it('Scenario 9: 10-minute confirmation timeout — no Seller responds -> Parent Order cancelled with friendly non-blaming message', () => {
    const createdAt = new Date('2026-12-08T10:00:00.000Z');
    const order = makeOrder({
      createdAt,
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Seller A', items: [{ id: 'a1', productName: 'Item 1', unitPricePaise: 10000, quantity: 1 }] },
      ],
    });

    const timeoutRes = applyConfirmationTimeoutToOrder(order, new Date('2026-12-08T10:11:00.000Z'));
    expect(timeoutRes.timedOutItems).toHaveLength(1);
    expect(order.fulfilmentStatus).toBe('cancelled');
    expect(order.totalPaise).toBe(0);

    const noticeEn = buildCustomerItemUnavailableNotice(order.items[0]!, 'en');
    const noticeHi = buildCustomerItemUnavailableNotice(order.items[0]!, 'hi');
    expect(noticeEn.title).toBe('Product unavailable');
    expect(noticeEn.summary.toLowerCase()).not.toContain('timeout');
    expect(noticeEn.summary.toLowerCase()).not.toContain('missed');
    expect(noticeHi.title).toContain('उत्पाद उपलब्ध नहीं है');
  });

  it('Scenario 10: Prepaid order — partial rejection creates item-level refund only for rejected item', () => {
    const order = makeOrder({
      paymentMethod: 'upi',
      paymentStatus: 'confirmed',
      deliveryFeePaise: 2000,
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [
            { id: 'p1', productName: 'Kurtis', unitPricePaise: 30000, quantity: 1 },
            { id: 'p2', productName: 'Dupatta', unitPricePaise: 10000, quantity: 1 },
          ],
        },
      ],
    });

    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'p1' });
    const rej = applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p2',
      reasonCode: 'out_of_stock',
      explanation: 'Out of stock.',
    });

    expect(rej.refundCreated).toBe(true);
    expect(rej.deliveryFeeRefundCreated).toBe(false);
    expect(order.itemRefunds).toHaveLength(1);
    expect(order.itemRefunds[0]?.amountPaise).toBe(10000);
    expect(order.totalPaise).toBe(32000); // 30000 active + 2000 delivery fee
  });

  it('Scenario 11: Prepaid order — all products rejected refunds full paid amount including delivery fee', () => {
    const order = makeOrder({
      paymentMethod: 'razorpay',
      paymentStatus: 'confirmed',
      deliveryFeePaise: 2500,
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [{ id: 'p1', productName: 'Silk Saree', unitPricePaise: 80000, quantity: 1 }],
        },
      ],
    });

    const rej = applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p1',
      reasonCode: 'damaged_unsellable',
      explanation: 'Fabric defect noticed before packing.',
    });

    expect(rej.refundCreated).toBe(true);
    expect(rej.deliveryFeeRefundCreated).toBe(true);
    const totalRefunded = order.itemRefunds.reduce((s, r) => s + r.amountPaise, 0);
    expect(totalRefunded).toBe(82500); // full 80000 item + 2500 delivery fee
  });

  it('Scenario 12: COD / Doorstep UPI order — partial rejection reduces payable amount without creating online refund', () => {
    const order = makeOrder({
      paymentMethod: 'doorstep_upi',
      paymentStatus: 'pending_verification',
      deliveryFeePaise: 2000,
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [
            { id: 'p1', productName: 'Rice 5kg', unitPricePaise: 35000, quantity: 1 },
            { id: 'p2', productName: 'Oil 1L', unitPricePaise: 15000, quantity: 1 },
          ],
        },
      ],
    });

    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'p1' });
    const rej = applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p2',
      reasonCode: 'quantity_unavailable',
      explanation: '1L pouch unavailable.',
    });

    expect(rej.refundCreated).toBe(false);
    expect(order.itemRefunds).toHaveLength(0);
    expect(order.totalPaise).toBe(37000); // reduced from 52000 to 37000
  });

  it('Scenario 13: COD order — all products rejected sets payable amount to 0', () => {
    const order = makeOrder({
      paymentMethod: 'cash',
      paymentStatus: 'pending_verification',
      deliveryFeePaise: 2000,
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [{ id: 'p1', productName: 'Toy Car', unitPricePaise: 19900, quantity: 1 }],
        },
      ],
    });

    applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'p1',
      reasonCode: 'listing_or_price_incorrect',
      explanation: 'MRP mismatch on listing.',
    });

    expect(order.fulfilmentStatus).toBe('cancelled');
    expect(order.totalPaise).toBe(0);
    expect(order.itemRefunds).toHaveLength(0);
  });

  it('Scenario 14: Delivery Partner assignment waits until ALL Seller confirmation windows resolve and remaining active Sellers are ready', () => {
    const order = makeOrder({
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Seller A', items: [{ id: 'a1', productName: 'P1', unitPricePaise: 10000, quantity: 1 }] },
        { sellerId: 'seller-b', sellerName: 'Seller B', items: [{ id: 'b1', productName: 'P2', unitPricePaise: 12000, quantity: 1 }] },
      ],
    });

    // Seller A confirms and marks ready while Seller B is still pending_confirmation
    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'a1' });
    order.items[0]!.itemStatus = 'ready_for_pickup';
    recalculateOrderFromItems(order);

    const blockedWhilePending = evaluateParentOrderReadiness(order);
    expect(blockedWhilePending.hasPendingConfirmation).toBe(true);
    expect(blockedWhilePending.isEligibleForPartnerAssignment).toBe(false);

    // Seller B rejects their product -> all confirmation windows resolved & Seller A is already ready!
    applySellerItemRejection(order, {
      sellerId: 'seller-b',
      itemId: 'b1',
      reasonCode: 'out_of_stock',
      explanation: 'Out of stock.',
    });

    const eligibleNow = evaluateParentOrderReadiness(order);
    expect(eligibleNow.hasPendingConfirmation).toBe(false);
    expect(eligibleNow.activeSellers).toBe(1);
    expect(eligibleNow.allSellersReady).toBe(true);
    expect(eligibleNow.isEligibleForPartnerAssignment).toBe(true);
  });

  it('Scenario 15: Delivery Partner pickup manifest includes ONLY eligible active items and excludes rejected items & cancelled sellers', () => {
    const order = makeOrder({
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Seller A',
          items: [
            { id: 'a1', productName: 'Keep A1', unitPricePaise: 10000, quantity: 2 },
            { id: 'a2', productName: 'Reject A2', unitPricePaise: 10000, quantity: 1 },
          ],
        },
        {
          sellerId: 'seller-b',
          sellerName: 'Seller B',
          items: [{ id: 'b1', productName: 'Reject B1', unitPricePaise: 10000, quantity: 1 }],
        },
      ],
    });

    applySellerItemConfirmation(order, { sellerId: 'seller-a', itemId: 'a1' });
    applySellerItemRejection(order, { sellerId: 'seller-a', itemId: 'a2', reasonCode: 'out_of_stock', explanation: 'Sold out.' });
    applySellerItemRejection(order, { sellerId: 'seller-b', itemId: 'b1', reasonCode: 'other', explanation: 'Closed urgently.' });

    expect(order.pickupStops).toHaveLength(1);
    expect(order.pickupStops[0]?.sellerId).toBe('seller-a');
    expect(order.pickupStops[0]?.items).toHaveLength(1);
    expect(order.pickupStops[0]?.items[0]?.productName).toBe('Keep A1');
    expect(order.pickupStops[0]?.items[0]?.quantity).toBe(2);
  });

  it('Scenario 16: Customer sees exact selected rejection reason and Seller explanation without hiding rejected product', () => {
    const order = makeOrder({
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Shop A', items: [{ id: 'a1', productName: 'Blue Kurti', unitPricePaise: 40000, quantity: 1 }] },
      ],
    });

    applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'a1',
      reasonCode: 'variant_unavailable',
      explanation: 'Selected blue colour in XL is out of stock right now.',
    });

    expect(order.items).toHaveLength(1); // Not hidden from order history
    const noticeEn = buildCustomerItemUnavailableNotice(order.items[0]!, 'en');
    expect(noticeEn.title).toBe('Product unavailable');
    expect(noticeEn.summary).toBe('This product could not be fulfilled by the Seller.');
    expect(noticeEn.reason).toBe('Selected size, colour, design or variant is unavailable.');
    expect(noticeEn.explanation).toBe('Selected blue colour in XL is out of stock right now.');
  });

  it('Scenario 17: Repeated rejection or repeated timeout processing is strictly idempotent (no duplicate refunds or stock restores)', () => {
    const order = makeOrder({
      paymentMethod: 'upi',
      paymentStatus: 'confirmed',
      deliveryFeePaise: 2000,
      createdAt: new Date('2026-12-08T10:00:00.000Z'),
      sellers: [
        {
          sellerId: 'seller-a',
          sellerName: 'Shop A',
          items: [
            { id: 'a1', productName: 'Item 1', unitPricePaise: 10000, quantity: 1 },
            { id: 'a2', productName: 'Item 2', unitPricePaise: 12000, quantity: 1 },
          ],
        },
      ],
    });

    const firstReject = applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'a1',
      reasonCode: 'out_of_stock',
      explanation: 'Gone.',
    });
    expect(firstReject.alreadyRejected).toBe(false);
    expect(firstReject.shouldRestoreStock).toBe(true);
    expect(firstReject.refundCreated).toBe(true);
    order.items[0]!.stockRestored = true;

    // Repeated rejection call
    const repeatReject = applySellerItemRejection(order, {
      sellerId: 'seller-a',
      itemId: 'a1',
      reasonCode: 'out_of_stock',
      explanation: 'Gone.',
    });
    expect(repeatReject.alreadyRejected).toBe(true);
    expect(repeatReject.shouldRestoreStock).toBe(false);
    expect(repeatReject.refundCreated).toBe(false);
    expect(order.itemRefunds).toHaveLength(1);

    // Timeout fires twice after deadline
    const firstTimeout = applyConfirmationTimeoutToOrder(order, new Date('2026-12-08T10:15:00.000Z'));
    expect(firstTimeout.timedOutItems.map((i) => i._id)).toEqual(['a2']);
    expect(order.itemRefunds).toHaveLength(3); // a1 + a2 + delivery_fee

    const secondTimeout = applyConfirmationTimeoutToOrder(order, new Date('2026-12-08T10:16:00.000Z'));
    expect(secondTimeout.timedOutItems).toHaveLength(0);
    expect(secondTimeout.refundsCreated).toBe(0);
    expect(order.itemRefunds).toHaveLength(3); // Zero duplicate refunds!
  });

  it('Scenario 18: Original Parent Order ID remains unchanged across all partial rejections & confirmations', () => {
    const order = makeOrder({
      orderReference: 'QKY-20261208-KEEP-THIS-ID',
      sellers: [
        { sellerId: 'seller-a', sellerName: 'Seller A', items: [{ id: 'a1', productName: 'P1', unitPricePaise: 10000, quantity: 1 }] },
        { sellerId: 'seller-b', sellerName: 'Seller B', items: [{ id: 'b1', productName: 'P2', unitPricePaise: 12000, quantity: 1 }] },
      ],
    });

    applySellerItemRejection(order, { sellerId: 'seller-a', itemId: 'a1', reasonCode: 'out_of_stock', explanation: 'Out of stock.' });
    applySellerItemConfirmation(order, { sellerId: 'seller-b', itemId: 'b1' });

    expect(order.orderReference).toBe('QKY-20261208-KEEP-THIS-ID');
    expect(order._id).toBe('ord-parent-1');
  });
});
