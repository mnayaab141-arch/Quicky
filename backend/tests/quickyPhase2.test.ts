import { createHmac } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { computeShopOperatingStatus, formatTime12Hour } from '../src/modules/catalog/shopStatus.js';
import { QUICKY_CATEGORIES } from '../src/modules/catalog/quickyCategories.js';
import { calculateCombinedDeliveryCharge } from '../src/modules/orders/deliveryPricing.service.js';
import {
  changePhoneSchema,
  emailLoginSchema,
  emailRegisterSchema,
  notificationPrefsSchema,
  updateProfileSchema,
} from '../src/modules/auth/auth.schemas.js';
import { productListQuerySchema } from '../src/modules/catalog/product.schemas.js';
import {
  addCartItemSchema,
  cartQuoteSchema,
  updateCartItemSchema,
} from '../src/modules/cart/cart.schemas.js';

let app: typeof import('../src/app.js').app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/quicky_test';
  process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'a'.repeat(128);
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'b'.repeat(128);
  process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_quicky';
  const { connectDatabase } = await import('../src/config/db.js');
  await connectDatabase();
  ({ app } = await import('../src/app.js'));
});

describe('Quicky Phase 2 — Shop Operating Hours', () => {
  it('formats 24h times to 12h labels', () => {
    expect(formatTime12Hour('09:30')).toBe('09:30 AM');
    expect(formatTime12Hour('20:30')).toBe('08:30 PM');
    expect(formatTime12Hour('00:00')).toBe('12:00 AM');
    expect(formatTime12Hour('12:00')).toBe('12:00 PM');
  });

  it('marks shop open during IST operating hours and closed outside them', () => {
    const hours = { openTime: '09:30', closeTime: '20:30', weeklyOffDays: ['Sunday'] };
    // 2026-12-01 is Tuesday; 06:00 UTC = 11:30 IST (open)
    const openTimeIst = new Date('2026-12-01T06:00:00Z');
    expect(computeShopOperatingStatus(hours, 'ACTIVE', openTimeIst).isOpen).toBe(true);

    // 16:00 UTC = 21:30 IST (closed)
    const closedTimeIst = new Date('2026-12-01T16:00:00Z');
    const closedResult = computeShopOperatingStatus(hours, 'ACTIVE', closedTimeIst);
    expect(closedResult.isOpen).toBe(false);
    expect(closedResult.nextOpenTime).toBe('09:30 AM');
  });

  it('blocks closed override, weekly off, mid-day split shift, and suspended sellers', () => {
    const tuesdayNoonUtc = new Date('2026-12-01T08:30:00Z'); // 14:00 IST
    expect(computeShopOperatingStatus({ openTime: '09:30', closeTime: '20:30', isClosedOverride: true }, 'ACTIVE', tuesdayNoonUtc).isOpen).toBe(false);
    expect(computeShopOperatingStatus({ openTime: '09:30', closeTime: '20:30' }, 'SUSPENDED', tuesdayNoonUtc).isOpen).toBe(false);
    const split = computeShopOperatingStatus(
      { openTime: '09:30', closeTime: '20:30', splitShift: { enabled: true, breakStart: '13:30', breakEnd: '15:00' } },
      'ACTIVE',
      tuesdayNoonUtc,
    );
    expect(split.isOpen).toBe(false);
    expect(split.nextOpenTime).toBe('03:00 PM');

    // Sunday 2026-12-06 at 06:00 UTC = 11:30 IST
    const sundayIst = new Date('2026-12-06T06:00:00Z');
    expect(computeShopOperatingStatus({ openTime: '09:30', closeTime: '20:30', weeklyOffDays: ['Sunday'] }, 'ACTIVE', sundayIst).isOpen).toBe(false);
  });
});

describe('Quicky Phase 2 — Configurable 0-3 km Delivery Fee Slabs', () => {
  it('calculates base and additional slabs from explicit configured rules', () => {
    const customer = { latitude: 23.8342, longitude: 79.4385 };
    const config = {
      baseDistanceKm: 3,
      baseCustomerFeePaise: 2400,
      basePartnerPayoutPaise: 1700,
      additionalSlabs: [
        { minDistanceKm: 3, maxDistanceKm: 5, customerFeePaise: 3400, partnerPayoutPaise: 2500 },
      ],
      isActive: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    };
    const within3 = calculateCombinedDeliveryCharge({
      customerLocation: customer,
      shops: [{ sellerId: 's1', latitude: 23.845, longitude: 79.4385 }], // ~1.2 km
      config,
      now: new Date('2026-12-02T00:00:00.000Z'),
    });
    expect(within3.customerDeliveryFeePaise).toBe(2400);
    expect(within3.deliveryPartnerPayoutPaise).toBe(1700);

    const beyond3 = calculateCombinedDeliveryCharge({
      customerLocation: customer,
      shops: [{ sellerId: 's2', latitude: 23.872, longitude: 79.4385 }], // ~4.2 km
      config,
      now: new Date('2026-12-02T00:00:00.000Z'),
    });
    expect(beyond3.customerDeliveryFeePaise).toBe(3400);
    expect(beyond3.deliveryPartnerPayoutPaise).toBe(2500);
  });
});

describe('Quicky Phase 2 — Schemas & Validation', () => {
  it('validates email registration/login and notification preferences', () => {
    expect(emailRegisterSchema.safeParse({
      name: 'Nayaab Mirza',
      phone: '9876543210',
      email: 'nayaab@example.com',
      password: 'Password123',
    }).success).toBe(true);
    expect(emailRegisterSchema.safeParse({
      name: 'N',
      phone: '123',
      email: 'bad',
      password: 'short',
    }).success).toBe(false);
    expect(emailLoginSchema.safeParse({ email: 'a@b.com', password: 'secret' }).success).toBe(true);
    expect(notificationPrefsSchema.safeParse({ orderUpdates: true, offersPromotions: false }).success).toBe(true);
  });

  it('validates location-aware catalog discovery & cart schemas', () => {
    const parsed = productListQuerySchema.parse({
      quickyCategory: 'groceries',
      browseMode: 'my_area',
      sort: 'nearby',
      lat: '23.8342',
      lng: '79.4385',
      locality: 'Futera Ward',
    });
    expect(parsed.browseMode).toBe('my_area');
    expect(parsed.sort).toBe('nearby');
    expect(parsed.lat).toBeCloseTo(23.8342);

    expect(addCartItemSchema.safeParse({ productId: '64a1b2c3d4e5f6a7b8c9d0e1', quantity: 2 }).success).toBe(true);
    expect(updateCartItemSchema.safeParse({ productId: '64a1b2c3d4e5f6a7b8c9d0e1', quantity: 0 }).success).toBe(true);
    expect(cartQuoteSchema.safeParse({ latitude: 23.83, longitude: 79.44, postalCode: '470661' }).success).toBe(true);
  });
});

describe('Quicky Phase 2 — HTTP Routes & Security Guards', () => {
  it('returns the 8 official Quicky navigation categories', async () => {
    const res = await request(app).get('/api/v1/products/quicky-categories');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(8);
    expect(res.body.data.map((c: { label: string }) => c.label)).toEqual(QUICKY_CATEGORIES.map((c) => c.label));
  });

  it.each([
    ['GET', '/api/v1/cart'],
    ['POST', '/api/v1/cart/items'],
    ['POST', '/api/v1/cart/quote'],
    ['GET', '/api/v1/notifications'],
    ['POST', '/api/v1/notifications/read-all'],
    ['GET', '/api/v1/auth/me/notifications/prefs'],
    ['PATCH', '/api/v1/auth/me/notifications/prefs'],
    ['POST', '/api/v1/auth/me/phone/verify-change'],
    ['GET', '/api/v1/auth/me/saved-products'],
    ['POST', '/api/v1/products/64a1b2c3d4e5f6a7b8c9d0e1/notify-me'],
  ])('requires authentication for %s %s', async (method, path) => {
    const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method.toLowerCase()]!(path);
    expect(res.status).toBe(401);
  });

  it('rejects Razorpay webhooks with missing or invalid signatures', async () => {
    const missing = await request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .send({ event: 'payment.captured' });
    expect(missing.status).toBe(400);

    const badSig = await request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .set('x-razorpay-signature', 'invalid_sig')
      .send({ event: 'payment.captured' });
    expect(badSig.status).toBe(400);

    // Valid signature on non-DB event succeeds
    const payload = JSON.stringify({ event: 'ping.ignored' });
    const validSig = createHmac('sha256', 'test_webhook_secret_quicky').update(payload).digest('hex');
    const okRes = await request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', validSig)
      .send(payload);
    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({ status: 'ok' });
  });

  it('enforces mandatory profile completion fields, optional profile fields, and phone change OTP schema', async () => {
    const { isCustomerProfileCompleted } = await import('../src/modules/auth/auth.controller.js');
    expect(isCustomerProfileCompleted({ name: 'User 3210', phoneE164: '+919876543210', email: 'a@b.com', savedAddresses: [{ addressLine1: '12 Civil Lines' }] })).toBe(false);
    expect(isCustomerProfileCompleted({ name: 'Nayaab Mirza', phoneE164: '+919876543210', email: '', savedAddresses: [{ addressLine1: '12 Civil Lines' }] })).toBe(false);
    expect(isCustomerProfileCompleted({ name: 'Nayaab Mirza', phoneE164: '+919876543210', email: 'nayaab@example.com', savedAddresses: [] })).toBe(false);
    expect(isCustomerProfileCompleted({ name: 'Nayaab Mirza', phoneE164: '+919876543210', email: 'nayaab@example.com', savedAddresses: [{ addressLine1: '12 Civil Lines' }] })).toBe(true);

    expect(updateProfileSchema.safeParse({
      name: 'Nayaab Mirza',
      email: 'nayaab@example.com',
      gender: 'female',
      dateOfBirth: '1999-05-14',
      profilePhotoUrl: 'https://example.com/avatar.jpg',
    }).success).toBe(true);
    expect(changePhoneSchema.safeParse({ phone: '9876543210', otp: '246810' }).success).toBe(true);
    expect(changePhoneSchema.safeParse({ phone: '9876543210', otp: '12' }).success).toBe(false);
  });

  it('temporarily locks OTP verification after 5 repeated wrong attempts', async () => {
    const { resetOtpLockoutsForTests } = await import('../src/modules/auth/auth.controller.js');
    resetOtpLockoutsForTests();

    const phone = '+919876500099';
    for (let i = 0; i < 4; i++) {
      const attempt = await request(app).post('/api/auth/verify-otp').send({ phone, otp: '000000' });
      expect(attempt.status).toBe(400);
      expect(attempt.body.error?.code).toBe('INVALID_OTP');
    }

    const fifth = await request(app).post('/api/auth/verify-otp').send({ phone, otp: '000000' });
    expect(fifth.status).toBe(429);
    expect(fifth.body.error?.code).toBe('OTP_LOCKED');

    // Even valid OTP and new OTP requests are blocked while temporarily locked
    const blockedVerify = await request(app).post('/api/auth/verify-otp').send({ phone, otp: '246810' });
    expect(blockedVerify.status).toBe(429);
    expect(blockedVerify.body.error?.code).toBe('OTP_LOCKED');

    const blockedRequest = await request(app).post('/api/auth/send-otp').send({ phone });
    expect(blockedRequest.status).toBe(429);
    expect(blockedRequest.body.error?.code).toBe('OTP_LOCKED');

    resetOtpLockoutsForTests();
  }, 20000);

  it('enforces mandatory refund details (full name, registered mobile, and bank details or UPI ID)', async () => {
    const { customerBankAccountSchema } = await import('../src/modules/orders/order.schemas.js');
    const { evaluateCustomerRefundDetails } = await import('../src/modules/orders/order.controller.js');

    expect(customerBankAccountSchema.safeParse({
      accountHolderName: 'Nayaab Mirza',
      accountNumber: '123456789012',
      ifscCode: 'SBIN0001234',
    }).success).toBe(true);
    expect(customerBankAccountSchema.safeParse({ upiId: 'nayaab@sbi' }).success).toBe(true);
    expect(customerBankAccountSchema.safeParse({ accountHolderName: 'Nayaab Mirza' }).success).toBe(false);

    expect(evaluateCustomerRefundDetails({
      name: 'User 3210',
      phoneE164: '+919876543210',
      bankAccount: { upiId: 'nayaab@sbi' },
    }).complete).toBe(false);

    expect(evaluateCustomerRefundDetails({
      name: 'Nayaab Mirza',
      phoneE164: '+919876543210',
      bankAccount: { accountHolderName: 'Nayaab Mirza', accountNumber: '123456789012', ifscCode: 'SBIN0001234' },
    }).complete).toBe(true);

    expect(evaluateCustomerRefundDetails({
      name: 'Nayaab Mirza',
      phoneE164: '+919876543210',
      bankAccount: { upiId: 'nayaab@sbi' },
    }).complete).toBe(true);

    expect(evaluateCustomerRefundDetails({
      name: 'Nayaab Mirza',
      phoneE164: '+919876543210',
      bankAccount: { accountHolderName: 'Nayaab Mirza', accountNumber: '123456789012' },
    }).complete).toBe(false);
  });
});
