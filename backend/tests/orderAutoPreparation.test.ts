import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/esakhi_test';
  process.env.JWT_ACCESS_SECRET = 'a'.repeat(128);
  process.env.JWT_REFRESH_SECRET = 'b'.repeat(128);
});

import { app } from '../src/app.js';
import { User } from '../src/modules/auth/user.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Seller } from '../src/models/Seller.js';
import { SellerApplication } from '../src/modules/seller/sellerApplication.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { CustomerNotification } from '../src/modules/notifications/customerNotification.model.js';
import { PushToken } from '../src/modules/notifications/pushToken.model.js';
import { NotificationEvent } from '../src/modules/notifications/notificationEvent.model.js';
import { buildSellerOrderTabFilter } from '../src/modules/seller/seller.controller.js';
import { applySellerItemConfirmation, recalculateOrderFromItems } from '../src/modules/orders/orderItemProcessing.js';
import { evaluateParentOrderReadiness, toSubOrderPrepStatus } from '../src/modules/orders/orderReadiness.js';
import { canAssignDeliveryPartner, canPartnerTransitionOrder } from '../src/modules/orders/order.transitions.js';

type StoredUser = {
  _id: mongoose.Types.ObjectId;
  id: string;
  role: string;
  status: string;
  name: string;
  phoneE164: string;
};

const usersById = new Map<string, StoredUser>();
const ordersById = new Map<string, any>();
const createdNotifications: any[] = [];
const createdPushEvents: any[] = [];
const createdAuditLogs: any[] = [];

function registerUser(role: 'customer' | 'seller' | 'delivery_partner', name: string, phoneSuffix: string) {
  const _id = new mongoose.Types.ObjectId();
  const id = _id.toString();
  const user: StoredUser = {
    _id,
    id,
    role,
    status: 'active',
    name,
    phoneE164: `+91987654${phoneSuffix}`,
  };
  usersById.set(id, user);
  const token = jwt.sign({ sub: id, role }, process.env.JWT_ACCESS_SECRET!, {
    algorithm: 'HS256',
    issuer: 'esakhi-api',
    audience: 'esakhi-client',
    expiresIn: '1h',
  });
  return { user, id, token };
}

function makeOrderDoc(opts: {
  customerId: mongoose.Types.ObjectId;
  sellers: Array<{
    sellerId: mongoose.Types.ObjectId;
    sellerName: string;
    items: Array<{ productName: string; unitPricePaise: number; quantity: number }>;
  }>;
}) {
  const orderId = new mongoose.Types.ObjectId();
  const now = new Date('2026-12-15T07:00:00.000Z');
  const items = opts.sellers.flatMap((seller) =>
    seller.items.map((item) => ({
      _id: new mongoose.Types.ObjectId(),
      productId: new mongoose.Types.ObjectId(),
      sellerId: seller.sellerId,
      productName: item.productName,
      unitPricePaise: item.unitPricePaise,
      quantity: item.quantity,
      lineTotalPaise: item.unitPricePaise * item.quantity,
      itemStatus: 'pending_confirmation',
      stockRestored: false,
      itemStatusHistory: [],
    })),
  );
  const subtotalPaise = items.reduce((sum, it) => sum + it.lineTotalPaise, 0);
  const deliveryFeePaise = 2000;
  const subOrders = opts.sellers.map((seller) => ({
    _id: new mongoose.Types.ObjectId(),
    sellerId: seller.sellerId,
    sellerName: seller.sellerName,
    ownerName: `${seller.sellerName} Owner`,
    phoneE164: '+919876500001',
    shopAddress: `Main Market, ${seller.sellerName}`,
    city: 'Damoh',
    subtotalPaise: seller.items.reduce((sum, it) => sum + it.unitPricePaise * it.quantity, 0),
    itemCount: seller.items.reduce((sum, it) => sum + it.quantity, 0),
    prepStatus: 'placed',
    confirmationDeadlineAt: new Date(now.getTime() + 10 * 60 * 1000),
  }));
  const pickupStops = opts.sellers.map((seller, idx) => ({
    stopIndex: idx + 1,
    sellerId: seller.sellerId,
    sellerName: seller.sellerName,
    address: `Main Market, ${seller.sellerName}`,
    city: 'Damoh',
    latitude: 23.8388 + idx * 0.001,
    longitude: 79.4422 + idx * 0.001,
    items: items
      .filter((it) => String(it.sellerId) === String(seller.sellerId))
      .map((it) => ({ itemId: it._id, productId: it.productId, productName: it.productName, quantity: it.quantity })),
    pickedUp: false,
  }));

  const doc: any = {
    _id: orderId,
    id: orderId.toString(),
    orderReference: `QKY-AUTO-${orderId.toString().slice(-6).toUpperCase()}`,
    customerId: opts.customerId,
    customerName: 'Asha Customer',
    customerPhoneE164: '+919876540000',
    fulfilmentMethod: 'delivery',
    fulfilmentStatus: 'placed',
    paymentMethod: 'cash',
    paymentStatus: 'pending_verification',
    subtotalPaise,
    originalSubtotalPaise: subtotalPaise,
    rejectedItemsSubtotalPaise: 0,
    deliveryFeePaise,
    totalPaise: subtotalPaise + deliveryFeePaise,
    originalTotalPaise: subtotalPaise + deliveryFeePaise,
    sellerPickup: {
      sellerId: opts.sellers[0]!.sellerId,
      sellerName: opts.sellers[0]!.sellerName,
      ownerName: `${opts.sellers[0]!.sellerName} Owner`,
      phoneE164: '+919876500001',
      address: `Main Market, ${opts.sellers[0]!.sellerName}`,
      city: 'Damoh',
      latitude: 23.8388,
      longitude: 79.4422,
    },
    address: {
      name: 'Asha Customer',
      phoneE164: '+919876540000',
      addressLine1: '12 Civil Lines',
      locality: 'Civil Lines',
      city: 'Damoh',
      state: 'Madhya Pradesh',
      postalCode: '470661',
      latitude: 23.8342,
      longitude: 79.4385,
    },
    items,
    subOrders,
    pickupStops,
    itemRefunds: [],
    statusHistory: [
      {
        status: 'placed',
        changedAt: now,
        actorType: 'user',
        actorId: opts.customerId,
        note: 'Order placed by customer.',
      },
    ],
    createdAt: now,
    updatedAt: now,
    save: vi.fn(async function (this: any) {
      this.updatedAt = new Date();
      ordersById.set(String(this._id), this);
      return this;
    }),
    toObject: function (this: any) {
      return { ...this };
    },
  };

  ordersById.set(String(orderId), doc);
  return doc;
}

function matchesMongoQuery(doc: any, query: Record<string, any>): boolean {
  if (!query || Object.keys(query).length === 0) return true;
  for (const [key, condition] of Object.entries(query)) {
    if (key === '$and') {
      if (!(condition as any[]).every((sub) => matchesMongoQuery(doc, sub))) return false;
      continue;
    }
    if (key === '$or') {
      if (!(condition as any[]).some((sub) => matchesMongoQuery(doc, sub))) return false;
      continue;
    }
    if (key === '_id') {
      if (String(doc._id) !== String(condition)) return false;
      continue;
    }
    if (key === 'customerId') {
      if (String(doc.customerId) !== String(condition)) return false;
      continue;
    }
    if (key === 'subOrders' && condition && typeof condition === 'object') {
      const subs: any[] = Array.isArray(doc.subOrders) ? doc.subOrders : [];
      if ('$elemMatch' in condition) {
        if (!subs.some((s) => matchesMongoQuery(s, condition.$elemMatch))) return false;
        continue;
      }
      if ('$not' in condition && condition.$not && '$elemMatch' in condition.$not) {
        if (subs.some((s) => matchesMongoQuery(s, condition.$not.$elemMatch))) return false;
        continue;
      }
    }

    const values = extractPathValues(doc, key);
    if (!matchesCondition(values, condition)) return false;
  }
  return true;
}

function extractPathValues(obj: any, path: string): any[] {
  const parts = path.split('.');
  let current: any[] = [obj];
  for (const part of parts) {
    const next: any[] = [];
    for (const item of current) {
      if (item == null) continue;
      const val = item[part];
      if (Array.isArray(val)) next.push(...val);
      else next.push(val);
    }
    current = next;
  }
  return current;
}

function matchesCondition(values: any[], condition: any): boolean {
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof mongoose.Types.ObjectId)) {
    if ('$in' in condition) {
      const allowed = (condition.$in as any[]).map((v) => String(v));
      return values.some((v) => v != null && allowed.includes(String(v)));
    }
    if ('$ne' in condition) {
      return values.every((v) => String(v) !== String(condition.$ne));
    }
    if ('$nin' in condition) {
      const blocked = (condition.$nin as any[]).map((v) => String(v));
      return values.every((v) => !blocked.includes(String(v)));
    }
  }
  return values.some((v) => v != null && String(v) === String(condition));
}

function makeChainableQuery<T>(result: T) {
  const chain: any = {
    select: () => chain,
    sort: () => chain,
    skip: () => chain,
    limit: () => chain,
    session: () => chain,
    lean: async () => result,
    then: (resolve: (v: T) => void, reject?: (e: unknown) => void) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe('Quicky Automatic Order Preparation Workflow (End-to-End Cases 1–8)', () => {
  beforeEach(() => {
    usersById.clear();
    ordersById.clear();
    createdNotifications.length = 0;
    createdPushEvents.length = 0;
    createdAuditLogs.length = 0;

    vi.spyOn(mongoose, 'startSession').mockResolvedValue({
      withTransaction: async (fn: () => Promise<void>) => {
        await fn();
      },
      endSession: async () => undefined,
    } as any);

    vi.spyOn(User, 'findById').mockImplementation((id: any) => {
      const u = usersById.get(String(id)) ?? null;
      return makeChainableQuery(u);
    });
    vi.spyOn(User, 'findOne').mockImplementation((query: any) => {
      const u = [...usersById.values()].find((cand) => matchesMongoQuery(cand, query)) ?? null;
      return makeChainableQuery(u);
    });
    vi.spyOn(User, 'find').mockImplementation((query: any) => {
      const list = [...usersById.values()].filter((cand) => matchesMongoQuery(cand, query));
      return makeChainableQuery(list);
    });

    vi.spyOn(Order, 'findOne').mockImplementation((query: any) => {
      const found = [...ordersById.values()].find((ord) => matchesMongoQuery(ord, query)) ?? null;
      return makeChainableQuery(found);
    });
    vi.spyOn(Order, 'findById').mockImplementation((id: any) => {
      const found = ordersById.get(String(id)) ?? null;
      return makeChainableQuery(found);
    });
    vi.spyOn(Order, 'find').mockImplementation((query: any) => {
      const found = [...ordersById.values()].filter((ord) => matchesMongoQuery(ord, query));
      return makeChainableQuery(found);
    });
    vi.spyOn(Order, 'countDocuments').mockImplementation(((query: any) => {
      const count = [...ordersById.values()].filter((ord) => matchesMongoQuery(ord, query)).length;
      return makeChainableQuery(count);
    }) as any);

    vi.spyOn(Product, 'find').mockImplementation(() => makeChainableQuery([]));
    vi.spyOn(Seller, 'findOne').mockImplementation(() => makeChainableQuery(null));
    vi.spyOn(Seller, 'find').mockImplementation(() => makeChainableQuery([]));
    vi.spyOn(SellerApplication, 'findOne').mockImplementation(() => makeChainableQuery(null));
    vi.spyOn(SellerApplication, 'find').mockImplementation(() => makeChainableQuery([]));
    vi.spyOn(AuditLog, 'create').mockImplementation((async (entry: any) => {
      const entries = Array.isArray(entry) ? entry : [entry];
      createdAuditLogs.push(...entries);
      return entries;
    }) as any);
    vi.spyOn(CustomerNotification, 'create').mockImplementation((async (entry: any) => {
      const entries = Array.isArray(entry) ? entry : [entry];
      createdNotifications.push(...entries);
      return entries;
    }) as any);
    vi.spyOn(PushToken, 'find').mockImplementation(() =>
      makeChainableQuery([{ _id: new mongoose.Types.ObjectId() }]),
    );
    vi.spyOn(NotificationEvent, 'insertMany').mockImplementation((async (entries: any) => {
      createdPushEvents.push(...(Array.isArray(entries) ? entries : [entries]));
      return entries;
    }) as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Cases 1–5: Order Placed (New Orders) -> Seller Confirms -> Automatically Preparing (Seller + Customer) -> Seller Marks Ready for Pickup', async () => {
    const customer = registerUser('customer', 'Asha Customer', '0001');
    const seller = registerUser('seller', 'Damoh Craft Shop', '0002');
    const order = makeOrderDoc({
      customerId: customer.user._id,
      sellers: [
        {
          sellerId: seller.user._id,
          sellerName: 'Damoh Craft Shop',
          items: [{ productName: 'Handwoven Silk Saree', unitPricePaise: 120000, quantity: 1 }],
        },
      ],
    });

    // Case 1: Placed order appears in New Orders and NOT in Preparing
    const newBefore = await request(app)
      .get('/api/v1/seller/orders?status=new')
      .set('Authorization', `Bearer ${seller.token}`);
    expect(newBefore.status).toBe(200);
    expect(newBefore.body.data).toHaveLength(1);
    expect(newBefore.body.data[0].fulfilmentStatus).toBe('placed');

    const prepBefore = await request(app)
      .get('/api/v1/seller/orders?status=processing')
      .set('Authorization', `Bearer ${seller.token}`);
    expect(prepBefore.status).toBe(200);
    expect(prepBefore.body.data).toHaveLength(0);

    // Case 2: Seller confirms order -> backend immediately sets status to `preparing` in DB (no manual Start Preparing step)
    const confirmRes = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'accepted' });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.fulfilmentStatus).toBe('preparing');
    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders[0].prepStatus).toBe('preparing');
    expect(order.subOrders[0].confirmedAt).toBeInstanceOf(Date);
    expect(order.subOrders[0].preparingAt).toBeInstanceOf(Date);
    expect(order.items[0].itemStatus).toBe('preparing');
    expect(order.save).toHaveBeenCalledTimes(1);

    // Notifications sent with `preparing` status; delivery partner NOT auto-assigned yet
    expect(createdPushEvents.some((e) => e.status === 'preparing')).toBe(true);
    expect(createdNotifications.some((n) => n.title.includes('Preparing'))).toBe(true);
    expect(order.deliveryPartner).toBeUndefined();
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(false);

    // Case 3: Order disappears from New Orders and appears under Preparing
    const newAfter = await request(app)
      .get('/api/v1/seller/orders?status=new')
      .set('Authorization', `Bearer ${seller.token}`);
    expect(newAfter.status).toBe(200);
    expect(newAfter.body.data).toHaveLength(0);

    const prepAfter = await request(app)
      .get('/api/v1/seller/orders?status=processing')
      .set('Authorization', `Bearer ${seller.token}`);
    expect(prepAfter.status).toBe(200);
    expect(prepAfter.body.data).toHaveLength(1);
    expect(prepAfter.body.data[0].fulfilmentStatus).toBe('preparing');

    // Case 4: Customer sees `preparing` in order tracking
    const customerTrackRes = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(customerTrackRes.status).toBe(200);
    expect(customerTrackRes.body.data.fulfilmentStatus).toBe('preparing');
    expect(customerTrackRes.body.data.subOrders[0].prepStatus).toBe('preparing');
    expect(customerTrackRes.body.data.items[0].itemStatus).toBe('preparing');

    // Case 5: Seller manually marks Ready for Pickup -> moves to `ready_for_pickup` and becomes eligible for delivery dispatch
    const readyRes = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'ready_for_pickup' });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.data.fulfilmentStatus).toBe('ready_for_pickup');
    expect(order.fulfilmentStatus).toBe('ready_for_pickup');
    expect(order.subOrders[0].prepStatus).toBe('ready_for_pickup');
    expect(order.subOrders[0].readyAt).toBeInstanceOf(Date);
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(true);
  });

  it('Item-level confirm endpoint and sub-order workflow endpoint both move directly into preparing', async () => {
    const customer = registerUser('customer', 'Priya Customer', '0011');
    const sellerA = registerUser('seller', 'Shop One', '0012');
    const sellerB = registerUser('seller', 'Shop Two', '0013');

    const order1 = makeOrderDoc({
      customerId: customer.user._id,
      sellers: [
        {
          sellerId: sellerA.user._id,
          sellerName: 'Shop One',
          items: [{ productName: 'Terracotta Lamp', unitPricePaise: 25000, quantity: 2 }],
        },
      ],
    });

    const itemConfirmRes = await request(app)
      .post(`/api/v1/seller/orders/${order1.id}/items/${order1.items[0]._id}/confirm`)
      .set('Authorization', `Bearer ${sellerA.token}`);
    expect(itemConfirmRes.status).toBe(200);
    expect(itemConfirmRes.body.data.fulfilmentStatus).toBe('preparing');
    expect(order1.fulfilmentStatus).toBe('preparing');
    expect(order1.subOrders[0].prepStatus).toBe('preparing');
    expect(order1.items[0].itemStatus).toBe('preparing');

    const order2 = makeOrderDoc({
      customerId: customer.user._id,
      sellers: [
        {
          sellerId: sellerB.user._id,
          sellerName: 'Shop Two',
          items: [{ productName: 'Bamboo Basket', unitPricePaise: 32000, quantity: 1 }],
        },
      ],
    });

    const workflowRes = await request(app)
      .patch(`/api/v1/seller/orders/${order2.id}/workflow`)
      .set('Authorization', `Bearer ${sellerB.token}`)
      .send({ action: 'confirm' });
    expect(workflowRes.status).toBe(200);
    expect(workflowRes.body.data.fulfilmentStatus).toBe('preparing');
    expect(workflowRes.body.data.subOrder.prepStatus).toBe('preparing');
    expect(order2.subOrders[0].preparingAt).toBeInstanceOf(Date);
    expect(order2.items[0].itemStatus).toBe('preparing');
  });

  it('Case 6: Multi-seller combined order — each seller confirms and prepares independently with isolated New/Preparing/Ready tabs', async () => {
    const customer = registerUser('customer', 'Multi Buyer', '0021');
    const sellerA = registerUser('seller', 'Seller Alpha', '0022');
    const sellerB = registerUser('seller', 'Seller Beta', '0023');

    const order = makeOrderDoc({
      customerId: customer.user._id,
      sellers: [
        {
          sellerId: sellerA.user._id,
          sellerName: 'Seller Alpha',
          items: [{ productName: 'Alpha Kurti', unitPricePaise: 50000, quantity: 1 }],
        },
        {
          sellerId: sellerB.user._id,
          sellerName: 'Seller Beta',
          items: [{ productName: 'Beta Spices', unitPricePaise: 20000, quantity: 2 }],
        },
      ],
    });

    // Seller A confirms -> Seller A enters Preparing while Seller B stays in New Orders
    const confirmA = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${sellerA.token}`)
      .send({ status: 'accepted' });
    expect(confirmA.status).toBe(200);
    expect(confirmA.body.data.fulfilmentStatus).toBe('preparing');
    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders[0].prepStatus).toBe('preparing');
    expect(order.subOrders[1].prepStatus).toBe('placed');

    // Seller A sees order in Preparing, NOT New Orders
    const sellerANew = await request(app).get('/api/v1/seller/orders?status=new').set('Authorization', `Bearer ${sellerA.token}`);
    const sellerAPrep = await request(app).get('/api/v1/seller/orders?status=processing').set('Authorization', `Bearer ${sellerA.token}`);
    expect(sellerANew.body.data).toHaveLength(0);
    expect(sellerAPrep.body.data).toHaveLength(1);
    expect(sellerAPrep.body.data[0].fulfilmentStatus).toBe('preparing');

    // Seller B STILL sees order in New Orders, NOT Preparing!
    const sellerBNew = await request(app).get('/api/v1/seller/orders?status=new').set('Authorization', `Bearer ${sellerB.token}`);
    const sellerBPrep = await request(app).get('/api/v1/seller/orders?status=processing').set('Authorization', `Bearer ${sellerB.token}`);
    expect(sellerBNew.body.data).toHaveLength(1);
    expect(sellerBNew.body.data[0].fulfilmentStatus).toBe('placed');
    expect(sellerBPrep.body.data).toHaveLength(0);

    // Seller A marks Ready for Pickup -> Seller A moves to Ready tab; Seller B STILL in New Orders; partner NOT eligible yet
    const readyA = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${sellerA.token}`)
      .send({ status: 'ready_for_pickup' });
    expect(readyA.status).toBe(200);
    expect(readyA.body.data.fulfilmentStatus).toBe('ready_for_pickup');
    expect(order.fulfilmentStatus).toBe('preparing'); // Parent waits for Seller B
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(false);

    const sellerAReady = await request(app).get('/api/v1/seller/orders?status=ready').set('Authorization', `Bearer ${sellerA.token}`);
    expect(sellerAReady.body.data).toHaveLength(1);
    expect(sellerAReady.body.data[0].fulfilmentStatus).toBe('ready_for_pickup');

    const sellerBStillNew = await request(app).get('/api/v1/seller/orders?status=new').set('Authorization', `Bearer ${sellerB.token}`);
    expect(sellerBStillNew.body.data).toHaveLength(1);

    // Now Seller B confirms -> Seller B moves from New Orders to Preparing; Seller A remains Ready for Pickup
    const confirmB = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${sellerB.token}`)
      .send({ status: 'accepted' });
    expect(confirmB.status).toBe(200);
    expect(confirmB.body.data.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders[0].prepStatus).toBe('ready_for_pickup');
    expect(order.subOrders[1].prepStatus).toBe('preparing');
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(false);

    // Seller B marks Ready for Pickup -> now BOTH sellers ready -> Parent Order becomes ready_for_pickup & eligible for delivery partner
    const readyB = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${sellerB.token}`)
      .send({ status: 'ready_for_pickup' });
    expect(readyB.status).toBe(200);
    expect(order.fulfilmentStatus).toBe('ready_for_pickup');
    expect(evaluateParentOrderReadiness(order).allSellersReady).toBe(true);
    expect(evaluateParentOrderReadiness(order).isEligibleForPartnerAssignment).toBe(true);
  });

  it('Case 7: Repeated confirmation requests are strictly idempotent and conflicting transitions are rejected', async () => {
    const customer = registerUser('customer', 'Repeat Buyer', '0031');
    const seller = registerUser('seller', 'Steady Shop', '0032');
    const order = makeOrderDoc({
      customerId: customer.user._id,
      sellers: [
        {
          sellerId: seller.user._id,
          sellerName: 'Steady Shop',
          items: [{ productName: 'Clay Diya Pack', unitPricePaise: 15000, quantity: 1 }],
        },
      ],
    });

    // Cannot skip confirmation and jump straight from placed -> ready_for_pickup
    const skipConfirm = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'ready_for_pickup' });
    expect(skipConfirm.status).toBe(409);
    expect(order.fulfilmentStatus).toBe('placed');

    // First confirmation succeeds and saves once
    const firstConfirm = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'accepted' });
    expect(firstConfirm.status).toBe(200);
    expect(order.fulfilmentStatus).toBe('preparing');
    const historyCountAfterFirst = order.statusHistory.length;
    const itemHistoryCountAfterFirst = order.items[0].itemStatusHistory.length;
    const notifCountAfterFirst = createdNotifications.length;
    const saveCallsAfterFirst = order.save.mock.calls.length;

    // Second confirmation via status API (accepted), status API (preparing), item confirm API, and workflow API
    const repeatStatusAccepted = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'accepted' });
    const repeatStatusPreparing = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'preparing' });
    const repeatItemConfirm = await request(app)
      .post(`/api/v1/seller/orders/${order.id}/items/${order.items[0]._id}/confirm`)
      .set('Authorization', `Bearer ${seller.token}`);
    const repeatWorkflowConfirm = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/workflow`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ action: 'confirm' });

    expect(repeatStatusAccepted.status).toBe(200);
    expect(repeatStatusPreparing.status).toBe(200);
    expect(repeatItemConfirm.status).toBe(200);
    expect(repeatWorkflowConfirm.status).toBe(200);

    // Zero duplicate saves, history entries, or customer notifications
    expect(order.fulfilmentStatus).toBe('preparing');
    expect(order.subOrders[0].prepStatus).toBe('preparing');
    expect(order.statusHistory).toHaveLength(historyCountAfterFirst);
    expect(order.items[0].itemStatusHistory).toHaveLength(itemHistoryCountAfterFirst);
    expect(createdNotifications).toHaveLength(notifCountAfterFirst);
    expect(order.save.mock.calls.length).toBe(saveCallsAfterFirst);

    // After marking Ready for Pickup, stale confirmation cannot downgrade back to preparing
    const readyRes = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'ready_for_pickup' });
    expect(readyRes.status).toBe(200);
    expect(order.fulfilmentStatus).toBe('ready_for_pickup');

    const staleConfirmStatus = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ status: 'accepted' });
    expect(staleConfirmStatus.status).toBe(409);

    const staleWorkflowConfirm = await request(app)
      .patch(`/api/v1/seller/orders/${order.id}/workflow`)
      .set('Authorization', `Bearer ${seller.token}`)
      .send({ action: 'confirm' });
    expect(staleWorkflowConfirm.status).toBe(409);

    // Status remains ready_for_pickup (never downgraded)
    expect(order.fulfilmentStatus).toBe('ready_for_pickup');
    expect(order.subOrders[0].prepStatus).toBe('ready_for_pickup');
  });

  it('Case 8: Existing delivery partner assignment and delivery transition workflow continues working cleanly', () => {
    expect(toSubOrderPrepStatus('accepted')).toBe('preparing');
    expect(toSubOrderPrepStatus('preparing')).toBe('preparing');
    expect(toSubOrderPrepStatus('ready_for_pickup')).toBe('ready_for_pickup');

    // Confirming -> preparing does NOT allow partner assignment
    expect(canAssignDeliveryPartner('preparing', false)).toBe(false);
    // Marking Ready for Pickup allows partner assignment
    expect(canAssignDeliveryPartner('ready_for_pickup', false)).toBe(true);
    // Full downstream delivery partner lifecycle stays intact
    expect(canPartnerTransitionOrder('delivery_partner_assigned', 'out_for_pickup')).toBe(true);
    expect(canPartnerTransitionOrder('out_for_pickup', 'picked_up')).toBe(true);
    expect(canPartnerTransitionOrder('picked_up', 'out_for_delivery')).toBe(true);
    expect(canPartnerTransitionOrder('out_for_delivery', 'delivered')).toBe(true);

    // Multi-item single seller: confirming 1 of 2 items keeps order partially_confirmed until final item confirmed
    const sellerId = new mongoose.Types.ObjectId().toString();
    const order = {
      fulfilmentMethod: 'delivery',
      fulfilmentStatus: 'placed',
      deliveryFeePaise: 2000,
      items: [
        { _id: 'i1', sellerId, productName: 'Item 1', lineTotalPaise: 10000, quantity: 1, itemStatus: 'pending_confirmation' },
        { _id: 'i2', sellerId, productName: 'Item 2', lineTotalPaise: 12000, quantity: 1, itemStatus: 'pending_confirmation' },
      ],
      subOrders: [
        { _id: 's1', sellerId, sellerName: 'Shop', prepStatus: 'placed', subtotalPaise: 22000, itemCount: 2 },
      ],
      pickupStops: [],
    };
    applySellerItemConfirmation(order, { sellerId, itemId: 'i1' });
    expect(order.subOrders[0]!.prepStatus).toBe('partially_confirmed');
    expect(order.fulfilmentStatus).toBe('partially_confirmed');

    // Confirming second item automatically moves both sub-order and parent order to preparing
    applySellerItemConfirmation(order, { sellerId, itemId: 'i2' });
    recalculateOrderFromItems(order);
    expect(order.subOrders[0]!.prepStatus).toBe('preparing');
    expect(order.fulfilmentStatus).toBe('preparing');

    // Tab filter helper builds valid sub-order scoped queries
    const newFilter = buildSellerOrderTabFilter(sellerId, null, 'new');
    const prepFilter = buildSellerOrderTabFilter(sellerId, null, 'processing');
    expect(newFilter).toHaveProperty('$and');
    expect(prepFilter).toHaveProperty('$and');
  });
});
