import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { User } from '../src/modules/auth/user.model.js';
import * as authService from '../src/modules/auth/auth.service.js';
import { Seller } from '../src/models/Seller.js';
import { SellerApplication } from '../src/modules/seller/sellerApplication.model.js';
import { AuditLog } from '../src/modules/audit/auditLog.model.js';
import { completeSellerOnboarding } from '../src/modules/seller/seller.controller.js';
import { reviewSellerApplication } from '../src/modules/seller/sellerApplication.controller.js';

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      body = payload;
      return this;
    },
  };
  return { res, getStatus: () => statusCode, getBody: () => body };
}

describe('Seller role activates only after City Admin approval', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps self-registered user as customer and pending until City Admin approves', async () => {
    const userId = new mongoose.Types.ObjectId();
    const userDoc: any = {
      _id: userId,
      id: userId.toString(),
      phoneE164: '+919876543210',
      role: 'customer',
      status: 'active',
      savedAddresses: [],
      save: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(User, 'findById').mockResolvedValue(userDoc);
    vi.spyOn(SellerApplication, 'findOne').mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    } as any);

    const sellerUpdateSpy = vi.spyOn(Seller, 'findOneAndUpdate').mockImplementation((async (_q: any, update: any) => ({
      _id: new mongoose.Types.ObjectId(),
      ...update,
      toObject: () => ({ ...update }),
    })) as any);
    const appUpdateSpy = vi.spyOn(SellerApplication, 'findOneAndUpdate').mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as any);
    vi.spyOn(AuditLog, 'create').mockResolvedValue([] as any);
    const issueSessionSpy = vi.spyOn(authService, 'issueSession').mockResolvedValue({
      accessToken: 'mock-access-token',
      refreshToken: 'mock-refresh-token',
    } as any);

    const req: any = {
      user: { id: userId.toString(), role: 'customer', status: 'active' },
      body: {
        commissionPolicyAccepted: true,
        taxDetails: {
          hasGst: false,
          hasEnrolmentId: true,
          enrolmentId: 'ENR-MP-470661-0099',
          panNumber: 'ABCDE1234F',
          businessName: 'Damoh Fresh Kirana',
          email: 'fresh@example.com',
        },
        pickupAddress: {
          streetAddress: 'Main Bazar Road',
          city: 'Damoh',
          state: 'Madhya Pradesh',
          pincode: '470661',
        },
        bankDetails: {
          accountHolderName: 'Damoh Fresh Kirana',
          accountNumber: '123456789012',
          ifscCode: 'SBIN0000364',
          accountType: 'SAVINGS',
        },
        supplierDetails: {
          shgName: 'Damoh Fresh Kirana',
          shgLeaderName: 'Owner',
          category: 'FOOD',
          isFoodSeller: true,
          fssaiNumber: '11423850000123',
          district: 'Damoh',
        },
      },
    };
    const { res, getStatus, getBody } = createMockRes();

    await completeSellerOnboarding(req, res, vi.fn());

    expect(getStatus()).toBe(201);
    expect(userDoc.role).toBe('customer');
    expect(issueSessionSpy).toHaveBeenCalledWith(userId.toString(), 'customer');
    expect(sellerUpdateSpy).toHaveBeenCalledWith(
      { userId },
      expect.objectContaining({ status: 'PENDING_VERIFICATION', isOnboardingComplete: false }),
      expect.any(Object),
    );
    expect(appUpdateSpy).toHaveBeenCalledWith(
      { sellerId: userId },
      expect.objectContaining({ status: 'pending', fssaiStatus: 'pending', primaryCategoryId: 'food-items' }),
      expect.any(Object),
    );
    expect(getBody().data.user.role).toBe('customer');
    expect(getBody().data.pendingApproval).toBe(true);
    expect(getBody().data.applicationStatus).toBe('pending');
  });

  it('activates seller role only when City Admin approves (and requires FSSAI verification for food sellers)', async () => {
    const appId = new mongoose.Types.ObjectId();
    const applicantId = new mongoose.Types.ObjectId();
    const cityAdminId = new mongoose.Types.ObjectId();

    const makeSession = () => ({
      withTransaction: async (fn: () => Promise<any>) => fn(),
      endSession: vi.fn().mockResolvedValue(undefined),
    });

    const applicationDoc: any = {
      _id: appId,
      id: appId.toString(),
      sellerId: applicantId,
      shgName: 'Damoh Fresh Kirana',
      representative: 'Owner',
      phoneE164: '+919876543210',
      city: 'Damoh',
      primaryCategoryId: 'food-items',
      primaryCategoryName: 'FOOD',
      fssaiRegistrationNumber: '11423850000123',
      fssaiStatus: 'pending',
      status: 'pending',
      save: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(mongoose, 'startSession').mockImplementation((async () => makeSession()) as any);
    vi.spyOn(SellerApplication, 'findOne').mockReturnValue({
      session: vi.fn().mockResolvedValue(applicationDoc),
    } as any);

    // 1. Without FSSAI verification, City Admin cannot approve food seller
    const { res: failRes } = createMockRes();
    await expect(
      reviewSellerApplication(
        {
          user: { id: cityAdminId.toString(), role: 'city_admin', status: 'active', assignedCity: 'Damoh' },
          params: { applicationId: appId.toString() },
          body: { decision: 'approved' },
        } as any,
        failRes,
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'FSSAI_VERIFICATION_REQUIRED' });

    // 2. With FSSAI verified, City Admin approval activates role = 'seller' and Seller.status = 'ACTIVE'
    vi.spyOn(Seller, 'findOne').mockReturnValue({
      select: vi.fn().mockReturnValue({
        session: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ supplierDetails: { fssaiNumber: '11423850000123' } }),
        }),
      }),
    } as any);
    vi.spyOn(User, 'findById').mockReturnValue({
      session: vi.fn().mockResolvedValue({ _id: applicantId, role: 'customer', status: 'active' }),
    } as any);
    const userActivateSpy = vi.spyOn(User, 'findByIdAndUpdate').mockResolvedValue({
      _id: applicantId,
      id: applicantId.toString(),
      role: 'seller',
    } as any);
    const sellerActivateSpy = vi.spyOn(Seller, 'findOneAndUpdate').mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as any);
    vi.spyOn(AuditLog, 'create').mockResolvedValue([] as any);

    const { res: okRes, getBody } = createMockRes();
    await reviewSellerApplication(
      {
        user: { id: cityAdminId.toString(), role: 'city_admin', status: 'active', assignedCity: 'Damoh' },
        params: { applicationId: appId.toString() },
        body: { decision: 'approved', fssaiDecision: 'verified', note: 'Verified shop & FSSAI' },
      } as any,
      okRes,
      vi.fn(),
    );

    expect(userActivateSpy).toHaveBeenCalledWith(
      applicantId,
      { $set: { role: 'seller', assignedCity: 'Damoh' } },
      expect.any(Object),
    );
    expect(sellerActivateSpy).toHaveBeenCalledWith(
      { userId: applicantId },
      { $set: { userId: applicantId, status: 'ACTIVE', isOnboardingComplete: true } },
      expect.any(Object),
    );
    expect(applicationDoc.status).toBe('approved');
    expect(applicationDoc.fssaiStatus).toBe('verified');
    expect(getBody().data).toMatchObject({ status: 'approved', sellerId: applicantId.toString() });
  });
});
