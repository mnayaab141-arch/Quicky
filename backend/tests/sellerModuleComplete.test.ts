import { describe, it, expect, vi, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import mongoose from 'mongoose';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/esakhi_test';
  process.env.JWT_ACCESS_SECRET = 'a'.repeat(128);
  process.env.JWT_REFRESH_SECRET = 'b'.repeat(128);
});

import { app } from '../src/app.js';
import { User } from '../src/modules/auth/user.model.js';
import {
  computeRotatingHandoverPin,
  verifyRotatingHandoverPin,
  OFFICIAL_GST_ENROLMENT_URL,
} from '../src/modules/seller/sellerExtended.controller.js';

const testUsers = new Map<string, { _id: string; id: string; role: string; status: string; phoneE164: string }>();

function makeToken(role: 'customer' | 'seller' | 'city_admin' | 'delivery_partner', userId?: string): string {
  const id = userId || new mongoose.Types.ObjectId().toString();
  testUsers.set(id, { _id: id, id, role, status: 'active', phoneE164: '+919876543210' });
  return jwt.sign({ sub: id, role }, process.env.JWT_ACCESS_SECRET!, {
    algorithm: 'HS256',
    issuer: 'esakhi-api',
    audience: 'esakhi-client',
    expiresIn: '1h',
  });
}

describe('Quicky Seller Module — Complete API, Business Rules & Security Tests', () => {
  beforeEach(() => {
    const resolveMockUser = (query: any) => {
      const id = String(typeof query === 'string' ? query : query?._id || '');
      const u = testUsers.get(id) ?? null;
      return {
        select: () => ({ lean: async () => u }),
        lean: async () => u,
        then: (resolve: (v: any) => void) => resolve(u),
      } as any;
    };
    vi.spyOn(User, 'findOne').mockImplementation(resolveMockUser);
    vi.spyOn(User, 'findById').mockImplementation(resolveMockUser);
  });

  describe('1. Authentication & Role-Based Authorization (Test K)', () => {
    const protectedSellerRoutes: Array<[string, 'get' | 'post' | 'patch' | 'delete']> = [
      ['/api/v1/seller/profile', 'get'],
      ['/api/v1/seller/dashboard', 'get'],
      ['/api/v1/seller/products', 'get'],
      ['/api/v1/seller/inventory', 'get'],
      ['/api/v1/seller/orders', 'get'],
      ['/api/v1/seller/returns', 'get'],
      ['/api/v1/seller/settlements', 'get'],
      ['/api/v1/seller/notifications', 'get'],
      ['/api/v1/seller/support-tickets', 'get'],
      ['/api/v1/seller/security/temp-access', 'get'],
      ['/api/v1/seller/account/deletion-request', 'post'],
      ['/api/v1/seller/profile/compliance-change', 'post'],
    ];

    it.each(protectedSellerRoutes)('rejects unauthenticated %s (%s) with 401', async (path, method) => {
      const res = await request(app)[method](path);
      expect(res.status).toBe(401);
    });

    it.each(protectedSellerRoutes)('rejects customer role on %s (%s) with 403', async (path, method) => {
      const customerToken = makeToken('customer');
      const res = await request(app)[method](path).set('Authorization', `Bearer ${customerToken}`);
      expect(res.status).toBe(403);
    });

    it('blocks Seller from calling City Admin direct registration & mobile-change endpoints (403)', async () => {
      const sellerToken = makeToken('seller');
      const fakeId = new mongoose.Types.ObjectId().toString();

      const r1 = await request(app)
        .post('/api/v1/city-admin/sellers/direct-register')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({});
      expect(r1.status).toBe(403);

      const r2 = await request(app)
        .post(`/api/v1/city-admin/sellers/${fakeId}/mobile-change/initiate`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ channel: 'mobile' });
      expect(r2.status).toBe(403);

      const r3 = await request(app)
        .patch(`/api/v1/city-admin/products/${fakeId}/review-v2`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ status: 'approved' });
      expect(r3.status).toBe(403);
    });

    it('blocks Seller from marking customer orders as delivered (403)', async () => {
      const sellerToken = makeToken('seller');
      const fakeOrderId = new mongoose.Types.ObjectId().toString();
      const res = await request(app)
        .patch(`/api/v1/seller/orders/${fakeOrderId}/workflow`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ action: 'delivered' });
      expect(res.status).toBe(403);
    });
  });

  describe('2. Registration Validation & Official GST Enrolment Link (Tests A & B)', () => {
    it('exposes official GST enrolment URL', () => {
      expect(OFFICIAL_GST_ENROLMENT_URL).toContain('gst.gov.in');
    });

    it('rejects Seller registration submission missing mandatory bank details (400)', async () => {
      const res = await request(app).post('/api/v1/seller/registration/submit').send({
        ownerName: 'Asha Devi',
        phone: '9876543210',
        email: 'asha@example.com',
        shopName: 'Asha Crafts',
        shopDescription: 'Handmade bamboo baskets and home decor',
        shopCategory: 'Handicrafts',
        houseNumber: '12A',
        streetArea: 'Station Road',
        locality: 'Civil Lines',
        city: 'Damoh',
        district: 'Damoh',
        state: 'Madhya Pradesh',
        pinCode: '470661',
      });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('rejects invalid 6-digit PIN code and invalid IFSC on registration submit (400)', async () => {
      const res = await request(app).post('/api/v1/seller/registration/submit').send({
        ownerName: 'Asha Devi',
        phone: '9876543210',
        email: 'asha@example.com',
        shopName: 'Asha Crafts',
        shopDescription: 'Handmade bamboo baskets and home decor',
        shopCategory: 'Handicrafts',
        houseNumber: '12A',
        streetArea: 'Station Road',
        locality: 'Civil Lines',
        city: 'Damoh',
        district: 'Damoh',
        state: 'Madhya Pradesh',
        pinCode: '4706',
        bankDetails: {
          accountHolderName: 'Asha Devi',
          accountNumber: '123456789012',
          ifscCode: 'INVALID',
        },
      });
      expect(res.status).toBe(400);
    });

    it('rejects City Admin application review without reason for correction_required / rejected (400)', async () => {
      const adminToken = makeToken('city_admin');
      const fakeAppId = new mongoose.Types.ObjectId().toString();
      const r1 = await request(app)
        .patch(`/api/v1/city-admin/seller-applications/${fakeAppId}/review-v2`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'correction_required' });
      expect(r1.status).toBe(400);

      const r2 = await request(app)
        .patch(`/api/v1/city-admin/seller-applications/${fakeAppId}/review-v2`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'rejected', reason: 'no' });
      expect(r2.status).toBe(400);
    });
  });

  describe('3. Rotating Handover Handshake PIN Verification (Test F)', () => {
    it('generates valid 6-digit rotating PIN and validates current & previous window only', () => {
      const secret = 'test-handover-secret-key-123456';
      const now = 1_750_000_000_000;
      const current = computeRotatingHandoverPin(secret, now);
      const prev = computeRotatingHandoverPin(secret, now - 5 * 60 * 1000);
      const oldExpired = computeRotatingHandoverPin(secret, now - 15 * 60 * 1000);

      expect(current.pin).toMatch(/^\d{6}$/);
      expect(current.expiresInSeconds).toBeGreaterThan(0);
      expect(verifyRotatingHandoverPin(secret, current.pin, now)).toBe(true);
      expect(verifyRotatingHandoverPin(secret, prev.pin, now)).toBe(true);
      expect(verifyRotatingHandoverPin(secret, oldExpired.pin, now)).toBe(false);
      expect(verifyRotatingHandoverPin(secret, '00000', now)).toBe(false);
      expect(verifyRotatingHandoverPin(secret, 'abcdef', now)).toBe(false);
    });

    it('rejects malformed handover PIN on verify endpoint (400)', async () => {
      const sellerToken = makeToken('seller');
      const fakeOrderId = new mongoose.Types.ObjectId().toString();
      const res = await request(app)
        .post(`/api/v1/seller/orders/${fakeOrderId}/handover/verify`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ pin: '123' });
      expect(res.status).toBe(400);
    });
  });

  describe('4. Input Validation Across Seller Security, Support, Returns & Compliance Endpoints', () => {
    it('validates email format on Seller email change request (400)', async () => {
      const sellerToken = makeToken('seller');
      const res = await request(app)
        .post('/api/v1/seller/security/email-change/request')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ newEmail: 'not-an-email' });
      expect(res.status).toBe(400);
    });

    it('validates support ticket subject and description length (400)', async () => {
      const sellerToken = makeToken('seller');
      const res = await request(app)
        .post('/api/v1/seller/support-tickets')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ category: 'payout_query', subject: 'Hi', description: 'Short' });
      expect(res.status).toBe(400);
    });

    it('validates compliance change requires at least one Bank/GST field (400)', async () => {
      const sellerToken = makeToken('seller');
      const res = await request(app)
        .post('/api/v1/seller/profile/compliance-change')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({});
      expect(res.status).toBe(400);
    });

    it('validates account deletion request requires a reason (400)', async () => {
      const sellerToken = makeToken('seller');
      const res = await request(app)
        .post('/api/v1/seller/account/deletion-request')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ reason: '' });
      expect(res.status).toBe(400);
    });

    it('validates return refusal requires a reason (400)', async () => {
      const sellerToken = makeToken('seller');
      const fakeOrderId = new mongoose.Types.ObjectId().toString();
      const res = await request(app)
        .post(`/api/v1/seller/returns/${fakeOrderId}/refuse`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ reason: 'no' });
      expect(res.status).toBe(400);
    });
  });
});
