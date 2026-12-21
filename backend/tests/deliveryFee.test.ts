import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CONFIRMED_BASE_DISTANCE_KM,
  DEFAULT_CONFIRMED_DELIVERY_PRICING,
  calculateCombinedDeliveryCharge,
  calculateRiderPickupRoute,
  evaluateDeliveryCharge,
  resolveEffectiveDeliveryPricing,
  type DeliveryPricingConfig,
} from '../src/modules/orders/deliveryPricing.service.js';
import { resolveOrderPartnerPayoutPaise } from '../src/modules/orders/order.service.js';
import { haversineDistanceKm } from '../src/modules/orders/order.transitions.js';
import { deliveryPricingConfigSchema } from '../src/modules/settings/settings.schemas.js';

let app: typeof import('../src/app.js').app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/quicky_test';
  process.env.JWT_ACCESS_SECRET = 'a'.repeat(128);
  process.env.JWT_REFRESH_SECRET = 'b'.repeat(128);
  ({ app } = await import('../src/app.js'));
});

// Test-only fixture configuration (production code leaves all fees and slabs unset until admin enters them)
function makeFixtureConfig(overrides: Partial<DeliveryPricingConfig> = {}): DeliveryPricingConfig {
  return {
    baseDistanceKm: CONFIRMED_BASE_DISTANCE_KM, // 3 km
    baseCustomerFeePaise: 2400,
    basePartnerPayoutPaise: 1700,
    additionalSlabs: [
      { label: '3–5 km', minDistanceKm: 3, maxDistanceKm: 5, customerFeePaise: 3400, partnerPayoutPaise: 2500 },
      { label: '5–8 km', minDistanceKm: 5, maxDistanceKm: 8, customerFeePaise: 4600, partnerPayoutPaise: 3600 },
      { label: '8–15 km', minDistanceKm: 8, maxDistanceKm: 15, customerFeePaise: 6200, partnerPayoutPaise: 5100 },
    ],
    isActive: true,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

// Helper: move north from a reference latitude by approximately `km` kilometers
function pointNorthOf(origin: { latitude: number; longitude: number }, km: number) {
  return {
    latitude: Number((origin.latitude + km / 111.195).toFixed(6)),
    longitude: origin.longitude,
  };
}

const CUSTOMER_HOME = { latitude: 23.8342, longitude: 79.4385 };
const NOW = new Date('2026-12-02T06:00:00.000Z');

describe('Confirmed Quicky Delivery Pricing (₹20/₹15 up to 3 km + ₹5/started km)', () => {
  it.each([
    [2.0, 2000, 1500, 'base'],
    [3.0, 2000, 1500, 'base'],
    [3.1, 2500, 2000, 'additional'],
    [4.0, 2500, 2000, 'additional'],
    [5.0, 3000, 2500, 'additional'],
  ] as const)(
    'calculates %s km -> customer %i paise, partner %i paise',
    (distanceKm, expectedCustomerPaise, expectedPartnerPaise, expectedType) => {
      const config = resolveEffectiveDeliveryPricing(undefined);
      const shop = { sellerId: 'shop-confirmed', sellerName: 'Damoh Shop', ...pointNorthOf(CUSTOMER_HOME, distanceKm) };
      const calc = calculateCombinedDeliveryCharge({
        customerLocation: CUSTOMER_HOME,
        shops: [shop],
        config,
        now: NOW,
      });
      expect(calc.applicableSlab.type).toBe(expectedType);
      expect(calc.customerDeliveryFeePaise).toBe(expectedCustomerPaise);
      expect(calc.deliveryPartnerPayoutPaise).toBe(expectedPartnerPaise);
    },
  );

  it('uses the farthest shop in a combined multi-shop checkout (1 km, 2 km, 4 km -> ₹25 customer / ₹20 partner)', () => {
    const shops = [
      { sellerId: 'shop-a', sellerName: 'Shop A', ...pointNorthOf(CUSTOMER_HOME, 1.0) },
      { sellerId: 'shop-b', sellerName: 'Shop B', ...pointNorthOf(CUSTOMER_HOME, 2.0) },
      { sellerId: 'shop-c', sellerName: 'Shop C', ...pointNorthOf(CUSTOMER_HOME, 4.0) },
    ];
    const calc = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops,
      config: DEFAULT_CONFIRMED_DELIVERY_PRICING,
      now: NOW,
    });
    expect(calc.shopCount).toBe(3);
    expect(calc.farthestShopSellerId).toBe('shop-c');
    expect(calc.customerDeliveryFeePaise).toBe(2500);
    expect(calc.deliveryPartnerPayoutPaise).toBe(2000);
  });
});

describe('Quicky Delivery Charge & Partner Payout Engine (Acceptance Tests)', () => {
  it('1. One shop within 3 km uses the base slab', () => {
    const config = makeFixtureConfig();
    const shop1 = { sellerId: 'shop-1', sellerName: 'Near Kirana', ...pointNorthOf(CUSTOMER_HOME, 1.8) };

    const result = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shop1],
      config,
      now: NOW,
    });

    expect(result.farthestShopDistanceKm).toBeLessThanOrEqual(3);
    expect(result.shopCount).toBe(1);
    expect(result.applicableSlab.type).toBe('base');
    expect(result.customerDeliveryFeePaise).toBe(config.baseCustomerFeePaise);
    expect(result.deliveryPartnerPayoutPaise).toBe(config.basePartnerPayoutPaise);

    // Exact boundary at 3.0 km still falls in base slab
    const shopAt3Km = { sellerId: 'shop-3km', sellerName: 'Boundary Shop', ...pointNorthOf(CUSTOMER_HOME, 3.0) };
    const boundary = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shopAt3Km],
      config,
      now: NOW,
    });
    expect(boundary.farthestShopDistanceKm).toBeLessThanOrEqual(3);
    expect(boundary.applicableSlab.type).toBe('base');
    expect(boundary.customerDeliveryFeePaise).toBe(config.baseCustomerFeePaise);
  });

  it('2. One shop beyond 3 km uses the matching additional distance slab', () => {
    const config = makeFixtureConfig();
    const shopFar = { sellerId: 'shop-far', sellerName: 'Station Road Mart', ...pointNorthOf(CUSTOMER_HOME, 4.2) };

    const result = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shopFar],
      config,
      now: NOW,
    });

    expect(result.farthestShopDistanceKm).toBeGreaterThan(3);
    expect(result.farthestShopDistanceKm).toBeLessThanOrEqual(5);
    expect(result.applicableSlab.type).toBe('additional');
    expect(result.applicableSlab.label).toBe('3–5 km');
    expect(result.customerDeliveryFeePaise).toBe(3400);
    expect(result.deliveryPartnerPayoutPaise).toBe(2500);
  });

  it('3. Two shops with different distances charge ONE fee based on the farthest shop only', () => {
    const config = makeFixtureConfig();
    const shopNear = { sellerId: 'shop-a', sellerName: 'Shop A', ...pointNorthOf(CUSTOMER_HOME, 1.0) };
    const shopFar = { sellerId: 'shop-b', sellerName: 'Shop B', ...pointNorthOf(CUSTOMER_HOME, 4.0) };

    const result = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shopNear, shopFar],
      config,
      now: NOW,
    });

    expect(result.shopCount).toBe(2);
    expect(result.farthestShopSellerId).toBe('shop-b');
    expect(result.farthestShopDistanceKm).toBeGreaterThan(3.9);
    expect(result.farthestShopDistanceKm).toBeLessThan(4.1);
    // Single combined fee for 4 km slab — NOT summed (1+4=5) and NOT per-shop (2400+3400)
    expect(result.customerDeliveryFeePaise).toBe(3400);
    expect(result.deliveryPartnerPayoutPaise).toBe(2500);
  });

  it('4. Three or more shops in one checkout (1 km, 2 km, 4 km) anchor to 4 km with ONE combined charge', () => {
    const config = makeFixtureConfig();
    const shopA = { sellerId: 'shop-a', sellerName: 'Shop A', ...pointNorthOf(CUSTOMER_HOME, 1.0) };
    const shopB = { sellerId: 'shop-b', sellerName: 'Shop B', ...pointNorthOf(CUSTOMER_HOME, 2.0) };
    const shopC = { sellerId: 'shop-c', sellerName: 'Shop C', ...pointNorthOf(CUSTOMER_HOME, 4.0) };

    // Also include duplicate line from Shop A to verify deduplication by shop
    const result = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shopA, shopA, shopB, shopC],
      config,
      now: NOW,
    });

    expect(result.shopCount).toBe(3);
    expect(result.farthestShopSellerId).toBe('shop-c');
    expect(result.applicableSlab.label).toBe('3–5 km');
    expect(result.customerDeliveryFeePaise).toBe(3400);
    expect(result.deliveryPartnerPayoutPaise).toBe(2500);
  });

  it('5. Multiple shops where one shop is much farther away uses that farthest shop slab', () => {
    const config = makeFixtureConfig();
    const shops = [
      { sellerId: 's1', sellerName: 'Nearby 1', ...pointNorthOf(CUSTOMER_HOME, 0.6) },
      { sellerId: 's2', sellerName: 'Nearby 2', ...pointNorthOf(CUSTOMER_HOME, 1.4) },
      { sellerId: 's3', sellerName: 'Nearby 3', ...pointNorthOf(CUSTOMER_HOME, 2.2) },
      { sellerId: 's4', sellerName: 'Distant Wholesale', ...pointNorthOf(CUSTOMER_HOME, 10.5) },
    ];

    const result = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops,
      config,
      now: NOW,
    });

    expect(result.shopCount).toBe(4);
    expect(result.farthestShopSellerId).toBe('s4');
    expect(result.applicableSlab.label).toBe('8–15 km');
    expect(result.customerDeliveryFeePaise).toBe(6200);
    expect(result.deliveryPartnerPayoutPaise).toBe(5100);
  });

  it('6. Changing the delivery address recalculates distance, slab, customer charge, and partner payout', () => {
    const config = makeFixtureConfig();
    const shop = { sellerId: 'shop-1', sellerName: 'Central Store', ...pointNorthOf(CUSTOMER_HOME, 1.5) };

    const atHome = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shop],
      config,
      now: NOW,
    });
    expect(atHome.applicableSlab.type).toBe('base');
    expect(atHome.customerDeliveryFeePaise).toBe(2400);

    // Customer switches delivery address 5 km south of home -> now ~6.5 km from shop
    const officeAddress = pointNorthOf(CUSTOMER_HOME, -5.0);
    const atOffice = calculateCombinedDeliveryCharge({
      customerLocation: officeAddress,
      shops: [shop],
      config,
      now: NOW,
    });
    expect(atOffice.farthestShopDistanceKm).toBeGreaterThan(5);
    expect(atOffice.applicableSlab.label).toBe('5–8 km');
    expect(atOffice.customerDeliveryFeePaise).toBe(4600);
    expect(atOffice.deliveryPartnerPayoutPaise).toBe(3600);
  });

  it('7. Removing the farthest shop products lowers the delivery charge to the new farthest shop', () => {
    const config = makeFixtureConfig();
    const shopNear = { sellerId: 'shop-a', sellerName: 'Shop A', ...pointNorthOf(CUSTOMER_HOME, 1.2) };
    const shopMid = { sellerId: 'shop-b', sellerName: 'Shop B', ...pointNorthOf(CUSTOMER_HOME, 2.4) };
    const shopFar = { sellerId: 'shop-c', sellerName: 'Shop C', ...pointNorthOf(CUSTOMER_HOME, 6.2) };

    const beforeRemoval = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shopNear, shopMid, shopFar],
      config,
      now: NOW,
    });
    expect(beforeRemoval.farthestShopSellerId).toBe('shop-c');
    expect(beforeRemoval.customerDeliveryFeePaise).toBe(4600);

    // Remove Shop C's products -> farthest remaining is Shop B (2.4 km, within base 3 km)
    const afterRemoval = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shopNear, shopMid],
      config,
      now: NOW,
    });
    expect(afterRemoval.shopCount).toBe(2);
    expect(afterRemoval.farthestShopSellerId).toBe('shop-b');
    expect(afterRemoval.applicableSlab.type).toBe('base');
    expect(afterRemoval.customerDeliveryFeePaise).toBe(2400);
    expect(afterRemoval.deliveryPartnerPayoutPaise).toBe(1700);
  });

  it('8. Keeps customer delivery charge and delivery partner payout strictly separate even when configured differently', () => {
    // E.g. promotional lower customer fee while partner payout is higher
    const promoConfig = makeFixtureConfig({
      baseCustomerFeePaise: 1200,
      basePartnerPayoutPaise: 2100,
      additionalSlabs: [
        { label: '3–6 km', minDistanceKm: 3, maxDistanceKm: 6, customerFeePaise: 2900, partnerPayoutPaise: 3700 },
      ],
    });
    const shop = { sellerId: 'shop-1', sellerName: 'Shop 1', ...pointNorthOf(CUSTOMER_HOME, 4.5) };

    const calc = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shop],
      config: promoConfig,
      now: NOW,
    });

    expect(calc.customerDeliveryFeePaise).toBe(2900);
    expect(calc.deliveryPartnerPayoutPaise).toBe(3700);
    expect(calc.customerDeliveryFeePaise).not.toBe(calc.deliveryPartnerPayoutPaise);

    // Order payout resolver respects stored partner payout and never confuses it with customer delivery fee
    expect(resolveOrderPartnerPayoutPaise({ deliveryPartnerPayoutPaise: 3700 })).toBe(3700);
    expect(resolveOrderPartnerPayoutPaise({ deliveryPartnerPayoutPaise: 0 })).toBe(0);
    expect(resolveOrderPartnerPayoutPaise({ deliveryPricingSnapshot: { deliveryPartnerPayoutPaise: 2100 } })).toBe(2100);
  });

  it('9. Fails explicitly on missing/invalid distance data or unset/inactive/future delivery config (never returns 0 or invented fee)', () => {
    const config = makeFixtureConfig();
    const validShop = { sellerId: 's1', sellerName: 'Shop 1', ...pointNorthOf(CUSTOMER_HOME, 1.5) };

    // Missing customer coordinates
    const missingCustomer = evaluateDeliveryCharge({
      customerLocation: { latitude: undefined, longitude: undefined },
      shops: [validShop],
      config,
      now: NOW,
    });
    expect(missingCustomer.ok).toBe(false);
    if (!missingCustomer.ok) expect(missingCustomer.code).toBe('CUSTOMER_LOCATION_INVALID');

    // Out-of-range latitude
    const invalidCustomer = evaluateDeliveryCharge({
      customerLocation: { latitude: 120, longitude: 79.4 },
      shops: [validShop],
      config,
      now: NOW,
    });
    expect(invalidCustomer.ok).toBe(false);
    if (!invalidCustomer.ok) expect(invalidCustomer.code).toBe('CUSTOMER_LOCATION_INVALID');

    // Missing shop coordinates
    const missingShopLoc = evaluateDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [{ sellerId: 's-no-coords', sellerName: 'No GPS Shop', latitude: null, longitude: null }],
      config,
      now: NOW,
    });
    expect(missingShopLoc.ok).toBe(false);
    if (!missingShopLoc.ok) expect(missingShopLoc.code).toBe('SHOP_LOCATION_INVALID');

    // Unset fees/payouts (default initial state before business owner enters values)
    const unsetConfig = evaluateDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [validShop],
      config: {
        baseDistanceKm: 3,
        baseCustomerFeePaise: null,
        basePartnerPayoutPaise: null,
        additionalSlabs: [],
        isActive: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      },
      now: NOW,
    });
    expect(unsetConfig.ok).toBe(false);
    if (!unsetConfig.ok) expect(unsetConfig.code).toBe('DELIVERY_PRICING_UNSET');

    // Inactive config
    const inactive = evaluateDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [validShop],
      config: makeFixtureConfig({ isActive: false }),
      now: NOW,
    });
    expect(inactive.ok).toBe(false);
    if (!inactive.ok) expect(inactive.code).toBe('DELIVERY_CONFIG_INACTIVE');

    // Future effectiveFrom timestamp
    const notEffectiveYet = evaluateDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [validShop],
      config: makeFixtureConfig({ effectiveFrom: '2027-01-01T00:00:00.000Z' }),
      now: NOW,
    });
    expect(notEffectiveYet.ok).toBe(false);
    if (!notEffectiveYet.ok) expect(notEffectiveYet.code).toBe('DELIVERY_CONFIG_NOT_EFFECTIVE');

    // Distance beyond all configured slabs
    const tooFar = evaluateDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [{ sellerId: 's-far', sellerName: 'Very Far Shop', ...pointNorthOf(CUSTOMER_HOME, 25) }],
      config,
      now: NOW,
    });
    expect(tooFar.ok).toBe(false);
    if (!tooFar.ok) expect(tooFar.code).toBe('DELIVERY_SLAB_NOT_FOUND');
  });

  it('10. Delivery configuration changes immediately apply on recalculation with updated version traceability', () => {
    const shop = { sellerId: 'shop-1', sellerName: 'Shop 1', ...pointNorthOf(CUSTOMER_HOME, 4.2) };

    const v1 = makeFixtureConfig({ version: 1 });
    const quoteV1 = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shop],
      config: v1,
      now: NOW,
    });
    expect(quoteV1.customerDeliveryFeePaise).toBe(3400);
    expect(quoteV1.deliveryPartnerPayoutPaise).toBe(2500);
    expect(quoteV1.configVersion).toBe(1);

    // Owner updates slab pricing in v2
    const v2 = makeFixtureConfig({
      version: 2,
      additionalSlabs: [
        { label: '3–5 km (Revised)', minDistanceKm: 3, maxDistanceKm: 5, customerFeePaise: 3900, partnerPayoutPaise: 2900 },
      ],
    });
    const quoteV2 = calculateCombinedDeliveryCharge({
      customerLocation: CUSTOMER_HOME,
      shops: [shop],
      config: v2,
      now: NOW,
    });
    expect(quoteV2.customerDeliveryFeePaise).toBe(3900);
    expect(quoteV2.deliveryPartnerPayoutPaise).toBe(2900);
    expect(quoteV2.applicableSlab.label).toBe('3–5 km (Revised)');
    expect(quoteV2.configVersion).toBe(2);
  });
});

describe('Independent Rider Pickup Route Calculation', () => {
  it('orders pickup stops nearest-first from rider location -> shops -> customer and stays independent of delivery charge', () => {
    const config = makeFixtureConfig();
    const customer = CUSTOMER_HOME;

    // Rider is 3.8 km north of customer (very close to Shop C, farthest from Shop A)
    const riderLocation = pointNorthOf(customer, 3.8);
    const shopA = { sellerId: 'shop-a', sellerName: 'Shop A (1 km from customer)', ...pointNorthOf(customer, 1.0) };
    const shopB = { sellerId: 'shop-b', sellerName: 'Shop B (2 km from customer)', ...pointNorthOf(customer, 2.0) };
    const shopC = { sellerId: 'shop-c', sellerName: 'Shop C (4 km from customer)', ...pointNorthOf(customer, 4.0) };

    // 1. Customer delivery charge uses farthest shop-to-customer distance (~4.0 km)
    const charge = calculateCombinedDeliveryCharge({
      customerLocation: customer,
      shops: [shopA, shopB, shopC],
      config,
      now: NOW,
    });
    expect(charge.farthestShopSellerId).toBe('shop-c');
    expect(charge.applicableSlab.label).toBe('3–5 km');
    expect(charge.customerDeliveryFeePaise).toBe(3400);

    // 2. Rider pickup route independently starts from rider -> nearest shop (Shop C) -> next nearest (Shop B) -> Shop A -> customer
    const route = calculateRiderPickupRoute({
      riderLocation,
      shops: [shopA, shopB, shopC],
      customerLocation: customer,
    });

    expect(route.orderedStops.map((s) => s.stop.sellerId)).toEqual(['shop-c', 'shop-b', 'shop-a']);
    expect(route.orderedStops.map((s) => s.stopIndex)).toEqual([1, 2, 3]);
    expect(route.finalDeliveryLegKm).toBeCloseTo(
      haversineDistanceKm(shopA.latitude, shopA.longitude, customer.latitude, customer.longitude),
      2,
    );
    // Total rider travel distance (~0.2 + 2.0 + 1.0 + 1.0 = ~4.2 km) is separate from delivery charge slab calculation
    expect(route.totalRouteDistanceKm).toBeGreaterThan(0);
    // Even if rider starts 12 km away, customer delivery charge stays anchored ONLY to farthest shop-to-customer (4 km)
    const distantRiderRoute = calculateRiderPickupRoute({
      riderLocation: pointNorthOf(customer, 12.0),
      shops: [shopA, shopB, shopC],
      customerLocation: customer,
    });
    expect(distantRiderRoute.totalRouteDistanceKm).toBeGreaterThan(10);
    expect(charge.customerDeliveryFeePaise).toBe(3400);
  });
});

describe('Admin Delivery Pricing Schema & Authorization', () => {
  it('allows unset draft fees while inactive, and requires explicit fees/payouts and effectiveFrom when active', () => {
    // Valid inactive draft with unset amounts (owner has not entered final amounts yet)
    const draft = deliveryPricingConfigSchema.safeParse({
      baseDistanceKm: 3,
      baseCustomerFeePaise: null,
      basePartnerPayoutPaise: null,
      additionalSlabs: [],
      isActive: false,
      effectiveFrom: null,
    });
    expect(draft.success).toBe(true);

    // Invalid: attempting to activate with unset fees/payouts or missing effectiveFrom
    const invalidActive = deliveryPricingConfigSchema.safeParse({
      baseDistanceKm: 3,
      baseCustomerFeePaise: null,
      basePartnerPayoutPaise: null,
      additionalSlabs: [],
      isActive: true,
      effectiveFrom: null,
    });
    expect(invalidActive.success).toBe(false);

    // Invalid: overlapping slabs
    const overlapping = deliveryPricingConfigSchema.safeParse({
      baseDistanceKm: 3,
      baseCustomerFeePaise: 2400,
      basePartnerPayoutPaise: 1700,
      additionalSlabs: [
        { minDistanceKm: 3, maxDistanceKm: 6, customerFeePaise: 3400, partnerPayoutPaise: 2500 },
        { minDistanceKm: 5, maxDistanceKm: 9, customerFeePaise: 4400, partnerPayoutPaise: 3500 },
      ],
      isActive: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(overlapping.success).toBe(false);
  });

  it('blocks unauthenticated access to admin delivery pricing endpoints', async () => {
    const getRes = await request(app).get('/api/v1/admin/settings/delivery-pricing');
    expect(getRes.status).toBe(401);

    const putRes = await request(app)
      .put('/api/v1/admin/settings/delivery-pricing')
      .send({ baseDistanceKm: 3, isActive: false });
    expect(putRes.status).toBe(401);
  });
});
