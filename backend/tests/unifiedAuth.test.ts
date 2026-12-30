import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { User } from '../src/modules/auth/user.model.js';
import { OtpChallenge } from '../src/modules/auth/otpChallenge.model.js';
import { resetOtpLockoutsForTests } from '../src/modules/auth/auth.controller.js';
import { SellerApplication } from '../src/modules/seller/sellerApplication.model.js';
import { Seller } from '../src/models/Seller.js';

const FIXED_LOGIN_CODE = (process.env.FIXED_LOGIN_CODE || '246810').trim();
const DEV_OTP = (process.env.DEV_OTP_CODE || '246810').trim();

describe('Quicky Unified Authentication, Account Linking & Seller Access (Tests A–H)', () => {
  const testPhones = ['+919876501111', '+919876502222', '+919876503333', '+919876504444'];
  const testEmails = ['unified.a@quicky.test', 'unified.b@quicky.test', 'unverified@quicky.test'];

  beforeAll(async () => {
    await connectDatabase();
  });

  beforeEach(async () => {
    resetOtpLockoutsForTests();
    await User.deleteMany({ $or: [{ phoneE164: { $in: testPhones } }, { email: { $in: testEmails } }] });
    await OtpChallenge.deleteMany({ identifier: { $in: [...testPhones, ...testEmails] } });
    await SellerApplication.deleteMany({ phoneE164: { $in: testPhones } });
  });

  afterAll(async () => {
    resetOtpLockoutsForTests();
    await User.deleteMany({ $or: [{ phoneE164: { $in: testPhones } }, { email: { $in: testEmails } }] });
    await OtpChallenge.deleteMany({ identifier: { $in: [...testPhones, ...testEmails] } });
    await SellerApplication.deleteMany({ phoneE164: { $in: testPhones } });
  });

  it('Test A & B: New mobile OTP creates basic customer account; returning mobile OTP opens same account and preserves profile', async () => {
    const phone = testPhones[0]!;

    const sendRes = await request(app).post('/api/v1/auth/send-otp').send({ phone });
    expect(sendRes.status).toBe(200);
    expect(JSON.stringify(sendRes.body)).not.toContain(FIXED_LOGIN_CODE);
    expect(sendRes.body.message).toContain('ready');

    const verifyRes = await request(app).post('/api/v1/auth/verify-otp').send({ phone, otp: FIXED_LOGIN_CODE });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.isNewUser).toBe(true);
    expect(verifyRes.body.user.role).toBe('customer');
    expect(verifyRes.body.user.phoneVerified).toBe(true);
    const firstUserId = verifyRes.body.user.id;
    const token = verifyRes.body.accessToken;

    // Update customer profile name
    const patchRes = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ananya Verma' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.name).toBe('Ananya Verma');

    // Returning login with same mobile number opens the exact same account
    await request(app).post('/api/v1/auth/send-otp').send({ phone });
    const secondLogin = await request(app).post('/api/v1/auth/verify-otp').send({ phone, otp: FIXED_LOGIN_CODE });
    expect(secondLogin.status).toBe(200);
    expect(secondLogin.body.isNewUser).toBe(false);
    expect(secondLogin.body.user.id).toBe(firstUserId);
    expect(secondLogin.body.user.name).toBe('Ananya Verma');

    const count = await User.countDocuments({ phoneE164: phone });
    expect(count).toBe(1);

    const authAgent = request.agent(app);
    await authAgent.post('/api/v1/auth/send-otp').send({ phone });
    const agentLogin = await authAgent
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: FIXED_LOGIN_CODE });
    expect(agentLogin.status).toBe(200);

    const logout = await authAgent.post('/api/v1/auth/logout');
    expect(logout.status).toBe(200);

    await authAgent.post('/api/v1/auth/send-otp').send({ phone });
    const loginAfterLogout = await authAgent
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: FIXED_LOGIN_CODE });
    expect(loginAfterLogout.status).toBe(200);
    expect(loginAfterLogout.body.user.id).toBe(firstUserId);
  });

  it('Test C & F: Verified email linking and Email OTP login open the exact same account and prevent duplicate linking', async () => {
    const phoneA = testPhones[0]!;
    const phoneB = testPhones[1]!;
    const emailA = testEmails[0]!;

    // Sign in User A via mobile OTP
    await request(app).post('/api/v1/auth/send-otp').send({ phone: phoneA });
    const loginA = await request(app).post('/api/v1/auth/verify-otp').send({ phone: phoneA, otp: FIXED_LOGIN_CODE });
    const userAId = loginA.body.user.id;
    const tokenA = loginA.body.accessToken;

    // Link & verify emailA on User A
    const linkReq = await request(app)
      .post('/api/v1/auth/me/email/request-otp')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: emailA });
    expect(linkReq.status).toBe(200);

    const linkVerify = await request(app)
      .post('/api/v1/auth/me/email/verify-link')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: emailA, otp: DEV_OTP });
    expect(linkVerify.status).toBe(200);
    expect(linkVerify.body.data.email).toBe(emailA);
    expect(linkVerify.body.data.emailVerified).toBe(true);

    // Log in via Email OTP -> must open exact same User A account
    const emailOtpReq = await request(app).post('/api/v1/auth/send-otp').send({ channel: 'email', email: emailA });
    expect(emailOtpReq.status).toBe(200);

    const emailLogin = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ channel: 'email', email: emailA, otp: DEV_OTP, signIn: true });
    expect(emailLogin.status).toBe(200);
    expect(emailLogin.body.user.id).toBe(userAId);
    expect(emailLogin.body.user.phoneE164).toBe(phoneA);

    // Sign in User B and attempt to link emailA -> blocked (duplicate prevention)
    await request(app).post('/api/v1/auth/send-otp').send({ phone: phoneB });
    const loginB = await request(app).post('/api/v1/auth/verify-otp').send({ phone: phoneB, otp: FIXED_LOGIN_CODE });
    const tokenB = loginB.body.accessToken;

    const dupLink = await request(app)
      .post('/api/v1/auth/me/email/request-otp')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ email: emailA });
    expect(dupLink.status).toBe(409);

    const emailCount = await User.countDocuments({ email: emailA });
    expect(emailCount).toBe(1);
  });

  it('Test D, E & H: Seller registration links to existing user (pending), City Admin approval activates Seller role, both mobile & email open same Seller account', async () => {
    const sellerPhone = testPhones[2]!;
    const sellerEmail = testEmails[1]!;
    const cityAdminPhone = testPhones[3]!;

    // 1. User enters via Mobile OTP as basic customer
    await request(app).post('/api/v1/auth/send-otp').send({ phone: sellerPhone });
    const loginRes = await request(app).post('/api/v1/auth/verify-otp').send({ phone: sellerPhone, otp: FIXED_LOGIN_CODE });
    const userId = loginRes.body.user.id;
    const customerToken = loginRes.body.accessToken;

    // Link & verify email on same account
    await request(app)
      .post('/api/v1/auth/me/email/request-otp')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ email: sellerEmail });
    await request(app)
      .post('/api/v1/auth/me/email/verify-link')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ email: sellerEmail, otp: DEV_OTP });

    // Customer cannot access Seller dashboard before approval
    const blockedSellerRes = await request(app)
      .get('/api/v1/seller/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(blockedSellerRes.status).toBe(403);

    // 2. Customer self-registration for Seller is blocked (City Admin only)
    const blockedSelfApply = await request(app)
      .post('/api/v1/seller-applications')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        shgName: 'Quicky Crafts Studio',
        representative: 'Meera Patel',
        phone: sellerPhone,
        city: 'Damoh',
        address: 'Main Market Road, Damoh',
        categoryId: 'home-and-living',
        subcategoryId: 'home-decor-handicrafts',
        productType: 'Terracotta decorative item',
      });
    expect(blockedSelfApply.status).toBe(403);

    const blockedSelfOnboard = await request(app)
      .post('/api/v1/seller/onboard')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ phone: sellerPhone });
    expect(blockedSelfOnboard.status).toBe(403);

    // 3. Only City Admin can onboard and activate a new Seller (linking to the same unified user account)
    await User.create({
      phoneE164: cityAdminPhone,
      name: 'Damoh City Admin',
      role: 'city_admin',
      assignedCity: 'Damoh',
      status: 'active',
    });
    await request(app).post('/api/v1/auth/send-otp').send({ phone: cityAdminPhone });
    const adminLogin = await request(app).post('/api/v1/auth/verify-otp').send({ phone: cityAdminPhone, otp: FIXED_LOGIN_CODE });
    const adminToken = adminLogin.body.accessToken;

    const createSellerRes = await request(app)
      .post('/api/v1/city-admin/sellers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Meera Patel',
        phone: sellerPhone,
        email: sellerEmail,
        shgName: 'Quicky Crafts Studio',
        category: 'HANDICRAFT',
        address: 'Main Market Road, Damoh',
      });
    expect(createSellerRes.status).toBe(201);
    expect(createSellerRes.body.data.seller.id).toBe(userId);
    expect(createSellerRes.body.data.seller.role).toBe('seller');

    // 4. Approved Seller signs in via Mobile OTP -> same account, role=seller
    await request(app).post('/api/v1/auth/send-otp').send({ phone: sellerPhone });
    const sellerMobileLogin = await request(app).post('/api/v1/auth/verify-otp').send({ phone: sellerPhone, otp: FIXED_LOGIN_CODE });
    expect(sellerMobileLogin.status).toBe(200);
    expect(sellerMobileLogin.body.user.id).toBe(userId);
    expect(sellerMobileLogin.body.user.role).toBe('seller');

    // 5. Approved Seller signs in via Verified Email OTP -> exact same account, role=seller
    await request(app).post('/api/v1/auth/send-otp').send({ channel: 'email', email: sellerEmail });
    const sellerEmailLogin = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ channel: 'email', email: sellerEmail, otp: DEV_OTP, signIn: true });
    expect(sellerEmailLogin.status).toBe(200);
    expect(sellerEmailLogin.body.user.id).toBe(userId);
    expect(sellerEmailLogin.body.user.role).toBe('seller');

    // Verify Seller document is active and linked to the same userId
    const sellerDoc = await Seller.findOne({ userId: new mongoose.Types.ObjectId(userId) }).lean();
    expect(sellerDoc?.status).toBe('ACTIVE');
  }, 15_000);

  it('Test G: Invalid OTP, OTP reuse, unverified email, invalid phone, and temporary lockout are handled securely', async () => {
    const phone = testPhones[0]!;
    const lockPhone = testPhones[1]!;
    const unverifiedEmail = testEmails[2]!;

    // Invalid phone rejected
    const emptyPhone = await request(app).post('/api/v1/auth/send-otp').send({ phone: '' });
    expect(emptyPhone.status).toBe(400);

    const badPhone = await request(app).post('/api/v1/auth/send-otp').send({ phone: '12345' });
    expect(badPhone.status).toBe(400);

    // New/unregistered email can request Email OTP and create a new customer account (profileCompleted=false until name/mobile/email/address are saved)
    const openEmailOtp = await request(app).post('/api/v1/auth/send-otp').send({ channel: 'email', email: unverifiedEmail });
    expect(openEmailOtp.status).toBe(200);

    const openEmailVerify = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ channel: 'email', email: unverifiedEmail, otp: DEV_OTP, signIn: true });
    expect(openEmailVerify.status).toBe(200);
    expect(openEmailVerify.body.isNewUser).toBe(true);
    expect(openEmailVerify.body.user.email).toBe(unverifiedEmail);
    expect(openEmailVerify.body.user.emailVerified).toBe(true);
    expect(openEmailVerify.body.user.profileCompleted).toBe(false);

    // Returning login with same email opens the exact same account
    await request(app).post('/api/v1/auth/send-otp').send({ channel: 'email', email: unverifiedEmail });
    const returningEmailVerify = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ channel: 'email', email: unverifiedEmail, otp: DEV_OTP, signIn: true });
    expect(returningEmailVerify.status).toBe(200);
    expect(returningEmailVerify.body.isNewUser).toBe(false);
    expect(returningEmailVerify.body.user.id).toBe(openEmailVerify.body.user.id);

    // Issue OTP and verify once
    await request(app).post('/api/v1/auth/send-otp').send({ phone });
    const ok = await request(app).post('/api/v1/auth/verify-otp').send({ phone, otp: FIXED_LOGIN_CODE });
    expect(ok.status).toBe(200);

    // Reuse of the exact same OTP must fail (single-use invalidation)
    const reuse = await request(app).post('/api/v1/auth/verify-otp').send({ phone, otp: FIXED_LOGIN_CODE });
    expect(reuse.status).toBe(400);

    // 5 consecutive wrong OTPs trigger temporary lockout (429)
    await request(app).post('/api/v1/auth/send-otp').send({ phone: lockPhone });
    for (let i = 0; i < 4; i++) {
      const fail = await request(app).post('/api/v1/auth/verify-otp').send({ phone: lockPhone, otp: '000000' });
      expect(fail.status).toBe(400);
    }
    const locked = await request(app).post('/api/v1/auth/verify-otp').send({ phone: lockPhone, otp: '000000' });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('OTP_LOCKED');
  }, 15_000);
});
