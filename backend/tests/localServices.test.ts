import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { User } from '../src/modules/auth/user.model.js';
import { OtpChallenge } from '../src/modules/auth/otpChallenge.model.js';
import { resetOtpLockoutsForTests } from '../src/modules/auth/auth.controller.js';
import { ServiceRequest } from '../src/modules/services/serviceRequest.model.js';

const FIXED_LOGIN_CODE = (process.env.FIXED_LOGIN_CODE || '246810').trim();

describe('Quicky Local Services Catalog & City Admin Request Workflow', () => {
  const customerPhone = '+919876541101';
  const cityAdminPhone = '+919876541102';
  const testPhones = [customerPhone, cityAdminPhone];

  beforeAll(async () => {
    await connectDatabase();
  });

  beforeEach(async () => {
    resetOtpLockoutsForTests();
    await ServiceRequest.deleteMany({ customerPhoneE164: { $in: testPhones } });
    await User.deleteMany({ phoneE164: { $in: testPhones } });
    await OtpChallenge.deleteMany({ identifier: { $in: testPhones } });
  });

  afterAll(async () => {
    resetOtpLockoutsForTests();
    await ServiceRequest.deleteMany({ customerPhoneE164: { $in: testPhones } });
    await User.deleteMany({ phoneE164: { $in: testPhones } });
    await OtpChallenge.deleteMany({ identifier: { $in: testPhones } });
  });

  it('serves all 31 local services across 7 categories', async () => {
    const res = await request(app).get('/api/v1/services');
    expect(res.status).toBe(200);
    expect(res.body.data.totalServices).toBe(31);
    expect(res.body.data.categories).toHaveLength(7);
    expect(res.body.data.services).toHaveLength(31);
    expect(res.body.data.services[0].name).toBe('Electrician');
    expect(res.body.data.services[30].name).toBe('Printing & Publication');
  });

  it('submits a customer service request, routes it to City Admin, and shares provider details back to the customer', async () => {
    // 1. Customer logs in
    await request(app).post('/api/v1/auth/send-otp').send({ phone: customerPhone });
    const custLogin = await request(app).post('/api/v1/auth/verify-otp').send({ phone: customerPhone, otp: FIXED_LOGIN_CODE });
    const customerToken = custLogin.body.accessToken as string;

    // 2a. Non-470661 PIN code is rejected
    const badPinRes = await request(app)
      .post('/api/v1/services/requests')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        serviceSlug: 'electrician',
        customerName: 'Riya Verma',
        customerPhone,
        city: 'Damoh',
        pincode: '470001',
        locality: 'Civil Lines',
        address: 'House 24, Civil Lines',
      });
    expect(badPinRes.status).toBe(400);

    // 2b. Customer submits a service request for PIN 470661
    const createRes = await request(app)
      .post('/api/v1/services/requests')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        serviceSlug: 'electrician',
        customerName: 'Riya Verma',
        customerPhone,
        customerEmail: 'riya.service@quicky.test',
        city: 'Damoh',
        pincode: '470661',
        locality: 'Civil Lines',
        address: 'House 24, Civil Lines, Damoh',
        preferredDate: '2026-12-18',
        preferredTimeSlot: 'Morning (9 AM - 12 PM)',
        notes: 'Inverter wiring check needed',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.serviceName).toBe('Electrician');
    expect(createRes.body.data.status).toBe('pending');
    const requestId = createRes.body.data._id as string;

    // Customer cannot access City Admin queue
    const forbiddenRes = await request(app)
      .get('/api/v1/city-admin/service-requests')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbiddenRes.status).toBe(403);

    // 3. City Admin logs in and views the pending request
    await User.create({
      phoneE164: cityAdminPhone,
      name: 'Damoh City Admin',
      email: 'cityadmin.service@quicky.test',
      role: 'city_admin',
      assignedCity: 'Damoh',
      status: 'active',
    });
    await request(app).post('/api/v1/auth/send-otp').send({ phone: cityAdminPhone });
    const adminLogin = await request(app).post('/api/v1/auth/verify-otp').send({ phone: cityAdminPhone, otp: FIXED_LOGIN_CODE });
    const adminToken = adminLogin.body.accessToken as string;

    const listRes = await request(app)
      .get('/api/v1/city-admin/service-requests?status=pending')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items.some((r: { _id: string }) => r._id === requestId)).toBe(true);

    // 4. City Admin shares local provider details
    const updateRes = await request(app)
      .patch(`/api/v1/city-admin/service-requests/${requestId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'provider_shared',
        providerName: 'Ramesh Sharma Electricals',
        providerPhone: '+919876500099',
        providerAddress: 'Station Square, Damoh',
        providerNotes: 'Available at 10:30 AM tomorrow',
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.status).toBe('provider_shared');
    expect(updateRes.body.data.assignedProvider.name).toBe('Ramesh Sharma Electricals');
    expect(updateRes.body.data.assignedProvider.phone).toBe('+919876500099');

    // 5. Customer sees the shared provider details in My Requests
    const mineRes = await request(app)
      .get('/api/v1/services/requests/mine')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.data[0].assignedProvider.name).toBe('Ramesh Sharma Electricals');
    expect(mineRes.body.data[0].assignedProvider.phone).toBe('+919876500099');
  }, 15_000);
});
