import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import nodemailer from 'nodemailer';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { User } from '../src/modules/auth/user.model.js';
import { OtpChallenge } from '../src/modules/auth/otpChallenge.model.js';
import { resetOtpLockoutsForTests } from '../src/modules/auth/auth.controller.js';
import { verifyCodVerificationToken } from '../src/modules/auth/otpChallenge.service.js';
import {
  notifyOrderCancelledEmails,
  notifyOrderPlacedEmails,
  notifyOrderReturnedEmails,
  notifyRiderOrderStatusEmails,
} from '../src/modules/notifications/orderEmail.service.js';
import { canPartnerTransitionOrder } from '../src/modules/orders/order.transitions.js';
import { resetMailerForTests } from '../src/utils/mailer.js';

describe('Email OTP (Gmail SMTP) & Buyer/Seller Order Email Alerts', () => {
  const sentMessages: Array<{ from?: unknown; to?: unknown; subject?: unknown; text?: unknown }> = [];
  const originalEmail = process.env.PLATFORM_EMAIL;
  const originalPass = process.env.PLATFORM_APP_PASS;

  const testPhones = ['+919876511101', '+919876511102', '+919876511103'];
  const testEmails = [
    'buyer.alerts@quicky.test',
    'seller.alerts@quicky.test',
    'signup.otp@quicky.test',
    'cod.otp@quicky.test',
  ];

  beforeAll(async () => {
    await connectDatabase();
  });

  beforeEach(async () => {
    sentMessages.length = 0;
    resetOtpLockoutsForTests();
    resetMailerForTests();

    process.env.ALLOW_TEST_EMAIL_SMTP = 'true';
    process.env.PLATFORM_EMAIL = 'platform@quicky.test';
    process.env.PLATFORM_APP_PASS = 'test-app-password-16ch';

    vi.restoreAllMocks();
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail: vi.fn(async (mailOptions: Record<string, unknown>) => {
        sentMessages.push({
          from: mailOptions.from,
          to: mailOptions.to,
          subject: mailOptions.subject,
          text: mailOptions.text,
        });
        return { messageId: 'mock-msg-id' };
      }),
    } as unknown as ReturnType<typeof nodemailer.createTransport>);

    await User.deleteMany({ $or: [{ phoneE164: { $in: testPhones } }, { email: { $in: testEmails } }] });
    await OtpChallenge.deleteMany({ identifier: { $in: [...testPhones, ...testEmails] } });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    resetMailerForTests();
    resetOtpLockoutsForTests();
    delete process.env.ALLOW_TEST_EMAIL_SMTP;
    if (originalEmail === undefined) delete process.env.PLATFORM_EMAIL;
    else process.env.PLATFORM_EMAIL = originalEmail;
    if (originalPass === undefined) delete process.env.PLATFORM_APP_PASS;
    else process.env.PLATFORM_APP_PASS = originalPass;

    await User.deleteMany({ $or: [{ phoneE164: { $in: testPhones } }, { email: { $in: testEmails } }] });
    await OtpChallenge.deleteMany({ identifier: { $in: [...testPhones, ...testEmails] } });
  });

  it('sends a 6-digit COD Email OTP with 5-minute expiry, verifies once, returns signed token, and blocks reuse', async () => {
    const codEmail = testEmails[3]!;

    const sendRes = await request(app)
      .post('/api/v1/auth/send-otp')
      .send({ channel: 'email', email: codEmail, purpose: 'cod_verification' });

    expect(sendRes.status).toBe(200);
    expect(sendRes.body.data.expiresInSeconds).toBe(300);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]?.to).toBe(codEmail);
    expect(String(sentMessages[0]?.subject)).toContain('COD');

    const codeMatch = String(sentMessages[0]?.text ?? '').match(/\b(\d{6})\b/);
    expect(codeMatch).not.toBeNull();
    const otpCode = codeMatch![1]!;

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ channel: 'email', email: codEmail, otp: otpCode, purpose: 'cod_verification' });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(typeof verifyRes.body.codVerificationToken).toBe('string');

    const tokenCheck = verifyCodVerificationToken(verifyRes.body.codVerificationToken, codEmail);
    expect(tokenCheck.valid).toBe(true);
    expect(tokenCheck.email).toBe(codEmail);

    // One-time use: reusing the same OTP must fail
    const replayRes = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ channel: 'email', email: codEmail, otp: otpCode, purpose: 'cod_verification' });
    expect(replayRes.status).toBe(400);
  });

  it('supports Email OTP signup flow and creates a verified customer account', async () => {
    const signupEmail = testEmails[2]!;
    const signupPhone = testPhones[2]!;

    const sendRes = await request(app)
      .post('/api/v1/auth/send-otp')
      .send({ channel: 'email', email: signupEmail, purpose: 'signup' });

    expect(sendRes.status).toBe(200);
    expect(sentMessages).toHaveLength(1);

    const otpCode = String(sentMessages[0]?.text ?? '').match(/\b(\d{6})\b/)?.[1];
    expect(otpCode).toBeDefined();

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({
        channel: 'email',
        email: signupEmail,
        phone: signupPhone,
        name: 'Signup Customer',
        otp: otpCode,
        purpose: 'signup',
        signIn: true,
      });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.isNewUser).toBe(true);
    expect(verifyRes.body.user.email).toBe(signupEmail);
    expect(verifyRes.body.user.emailVerified).toBe(true);
  });

  it('emails both Buyer and Seller for Order Placed (COD & Prepaid), Cancelled, Returned, and Rider Status updates', async () => {
    const buyer = await User.create({
      phoneE164: testPhones[0]!,
      name: 'Test Buyer',
      email: testEmails[0]!,
      emailVerified: true,
      role: 'customer',
      status: 'active',
    });
    const seller = await User.create({
      phoneE164: testPhones[1]!,
      name: 'Test Seller',
      email: testEmails[1]!,
      emailVerified: true,
      role: 'seller',
      status: 'active',
    });

    const mockOrder = {
      orderReference: 'QKY-TEST-9001',
      customerId: buyer._id,
      customerName: buyer.name ?? 'Test Buyer',
      paymentMethod: 'cash',
      totalPaise: 49900,
      items: [
        {
          productName: 'Handwoven Cotton Bag',
          quantity: 2,
          lineTotalPaise: 49900,
          sellerId: seller._id,
        },
      ],
      address: {
        addressLine1: '12 Civil Lines',
        locality: 'Damoh',
        city: 'Damoh',
        postalCode: '470661',
      },
    };

    // 1. Order Placed (COD)
    await notifyOrderPlacedEmails(mockOrder);
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages.map((m) => m.to).sort()).toEqual([testEmails[0], testEmails[1]].sort());
    expect(sentMessages.every((m) => String(m.subject).includes('QKY-TEST-9001'))).toBe(true);

    // 2. Order Placed (Prepaid)
    sentMessages.length = 0;
    await notifyOrderPlacedEmails({ ...mockOrder, paymentMethod: 'razorpay' });
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages.every((m) => String(m.subject).includes('Prepaid'))).toBe(true);

    // 3. Order Cancelled
    sentMessages.length = 0;
    await notifyOrderCancelledEmails(mockOrder, { reason: 'Changed mind', parentCancelled: true });
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages.every((m) => String(m.subject).includes('Cancelled'))).toBe(true);

    // 4. Order Returned
    sentMessages.length = 0;
    await notifyOrderReturnedEmails(mockOrder, {
      returnRequestId: 'RET-9001',
      productName: 'Handwoven Cotton Bag',
      quantity: 2,
      reason: 'Damaged item',
      sellerId: seller._id,
    });
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages.every((m) => String(m.subject).includes('Return'))).toBe(true);

    // 5. Rider Status Panel: Picked Up, Out for Delivery, Delivered
    for (const status of ['picked_up', 'out_for_delivery', 'delivered'] as const) {
      sentMessages.length = 0;
      await notifyRiderOrderStatusEmails(mockOrder, status, { riderName: 'Ravi Rider' });
      expect(sentMessages).toHaveLength(2);
      expect(sentMessages.map((m) => m.to).sort()).toEqual([testEmails[0], testEmails[1]].sort());
    }
  });

  it('allows direct rider status panel transitions (Picked Up, Out for Delivery, Delivered)', () => {
    expect(canPartnerTransitionOrder('delivery_partner_assigned', 'picked_up')).toBe(true);
    expect(canPartnerTransitionOrder('picked_up', 'out_for_delivery')).toBe(true);
    expect(canPartnerTransitionOrder('out_for_delivery', 'delivered')).toBe(true);
  });
});
