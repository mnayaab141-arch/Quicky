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

const testUsers = new Map<string, { _id: string; id: string; role: string; status: string; phoneE164: string; assignedCity?: string }>();

function makeToken(role: 'customer' | 'seller' | 'city_admin' | 'delivery_partner' | 'super_admin' | 'admin', userId?: string): string {
  const id = userId || new mongoose.Types.ObjectId().toString();
  testUsers.set(id, {
    _id: id,
    id,
    role,
    status: 'active',
    phoneE164: '+919876543210',
    ...(role === 'city_admin' ? { assignedCity: 'Damoh' } : {}),
  });
  return jwt.sign({ sub: id, role }, process.env.JWT_ACCESS_SECRET!, {
    algorithm: 'HS256',
    issuer: 'esakhi-api',
    audience: 'esakhi-client',
    expiresIn: '1h',
  });
}

describe('City Admin–Only Seller Creation Enforcement', () => {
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

  it('rejects unauthenticated requests to all seller registration / creation endpoints with 401', async () => {
    for (const path of [
      '/api/v1/seller-applications',
      '/api/v1/seller-applications/onboard',
      '/api/v1/seller/onboard',
      '/api/v1/city-admin/sellers',
      '/api/v1/super-admin/sellers',
    ]) {
      const res = await request(app).post(path).send({});
      expect(res.status).toBe(401);
    }
  });

  it('blocks customers from self-registering as a seller on every onboarding route (403)', async () => {
    const customerToken = makeToken('customer');
    for (const path of [
      '/api/v1/seller-applications',
      '/api/v1/seller-applications/onboard',
      '/api/v1/seller/onboard',
      '/api/v1/city-admin/sellers',
    ]) {
      const res = await request(app)
        .post(path)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({});
      expect(res.status).toBe(403);
    }
  });

  it('blocks Super Admin from creating sellers directly or promoting users to seller (403 CITY_ADMIN_ONLY)', async () => {
    const superAdminToken = makeToken('super_admin');
    const targetUserId = new mongoose.Types.ObjectId().toString();

    const directCreate = await request(app)
      .post('/api/v1/super-admin/sellers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ name: 'Test Shop', phone: '+919876543211', city: 'Damoh' });
    expect(directCreate.status).toBe(403);
    expect(directCreate.body?.error?.code).toBe('CITY_ADMIN_ONLY');

    const rolePromotion = await request(app)
      .patch(`/api/v1/admin/users/${targetUserId}/role`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ role: 'seller' });
    expect(rolePromotion.status).toBe(403);
    expect(rolePromotion.body?.error?.code).toBe('CITY_ADMIN_ONLY');

    const cityAdminEndpoint = await request(app)
      .post('/api/v1/city-admin/sellers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ name: 'Test Shop', phone: '+919876543211' });
    expect(cityAdminEndpoint.status).toBe(403);
  });

  it('allows City Admin past role guards on POST /api/v1/city-admin/sellers (reaches schema validation 400)', async () => {
    const cityAdminToken = makeToken('city_admin');
    const res = await request(app)
      .post('/api/v1/city-admin/sellers')
      .set('Authorization', `Bearer ${cityAdminToken}`)
      .send({});
    expect(res.status).toBe(400);
  });
});
