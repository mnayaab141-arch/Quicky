import { beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';

let encryptBankAccountNumber: typeof import('../src/utils/bankCrypto.js').encryptBankAccountNumber;
let computeCityAdminRemuneration: typeof import('../src/modules/superAdmin/settlementPayout.controller.js').computeCityAdminRemuneration;
let computeSellerReturnAdjustmentForOrder: typeof import('../src/modules/superAdmin/settlementPayout.controller.js').computeSellerReturnAdjustmentForOrder;
let resolveSuperAdminBankAccount: typeof import('../src/modules/superAdmin/settlementPayout.controller.js').resolveSuperAdminBankAccount;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/esakhi_test';
  process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'a'.repeat(128);
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'b'.repeat(128);
  ({ encryptBankAccountNumber } = await import('../src/utils/bankCrypto.js'));
  ({
    computeCityAdminRemuneration,
    computeSellerReturnAdjustmentForOrder,
    resolveSuperAdminBankAccount,
  } = await import('../src/modules/superAdmin/settlementPayout.controller.js'));
});

describe('Super Admin Financials, Remuneration & Bank Resolution (Quicky PRD)', () => {
  it('computes City Admin remuneration using ₹100/eligible day + rating incentive (PRD example: 30d @ 4★ = ₹3,120)', () => {
    const res4 = computeCityAdminRemuneration({
      joiningDate: new Date('2026-10-01T00:00:00Z'),
      eligibleDays: 30,
      ratingStars: 4,
      ratingLocked: true,
    });
    expect(res4.baseRemunerationPaise).toBe(300_000);
    expect(res4.incentivePercent).toBe(4);
    expect(res4.incentivePaise).toBe(12_000);
    expect(res4.totalRemunerationPaise).toBe(312_000);
    expect(res4.ratingLocked).toBe(true);

    expect(computeCityAdminRemuneration({ eligibleDays: 10, ratingStars: 1 }).incentivePercent).toBe(0);
    expect(computeCityAdminRemuneration({ eligibleDays: 10, ratingStars: 2 }).incentivePercent).toBe(0);
    expect(computeCityAdminRemuneration({ eligibleDays: 10, ratingStars: 3 }).incentivePercent).toBe(2);
    expect(computeCityAdminRemuneration({ eligibleDays: 10, ratingStars: 5 }).totalRemunerationPaise).toBe(105_000);
  });

  it('resolves unmasked decrypted bank details for Super Admin and marks missing accounts pending without placeholders', () => {
    const enc = encryptBankAccountNumber('309812349876');
    const sellerBank = resolveSuperAdminBankAccount(
      [
        null,
        {
          accountHolderName: 'Meera SHG',
          bankName: 'State Bank of India',
          accountNumberEncrypted: enc.encrypted,
          ifscCode: 'sbin0000364',
        },
      ],
      'Fallback Name',
    );
    expect(sellerBank.isPending).toBe(false);
    expect(sellerBank.accountNumber).toBe('309812349876');
    expect(sellerBank.ifscCode).toBe('SBIN0000364');
    expect(sellerBank.accountNumberMasked.endsWith('9876')).toBe(true);

    const upiOnly = resolveSuperAdminBankAccount([{ upiId: 'customer@upi' }], 'Riya');
    expect(upiOnly.isPending).toBe(false);
    expect(upiOnly.upiId).toBe('customer@upi');
    expect(upiOnly.accountNumber).toBeNull();

    const missing = resolveSuperAdminBankAccount([undefined, {}], 'No Bank User');
    expect(missing.isPending).toBe(true);
    expect(missing.accountNumber).toBeNull();
    expect(missing.ifscCode).toBe('PENDING');
  });

  it('computes Seller negative return adjustment only for the returned product and reverses its commission (PRD §16)', () => {
    const sellerA = new mongoose.Types.ObjectId();
    const sellerB = new mongoose.Types.ObjectId();
    const prodA = new mongoose.Types.ObjectId();
    const prodB = new mongoose.Types.ObjectId();

    const order = {
      _id: new mongoose.Types.ObjectId(),
      orderReference: 'QKY-TEST-1',
      fulfilmentStatus: 'refund_completed',
      paymentStatus: 'refunded',
      createdAt: new Date(),
      items: [
        { productId: prodA, sellerId: sellerA, productName: 'Item A', lineTotalPaise: 50_000, commissionPaise: 5_000, quantity: 1 },
        { productId: prodB, sellerId: sellerB, productName: 'Item B', lineTotalPaise: 30_000, commissionPaise: 1_500, quantity: 1 },
      ],
      returnRequest: {
        productId: prodA,
        sellerId: sellerA,
        eligibleAmountPaise: 50_000,
        status: 'refund_completed',
      },
    };

    const adjA = computeSellerReturnAdjustmentForOrder(order, String(sellerA));
    expect(adjA.returnedGrossPaise).toBe(50_000);
    expect(adjA.reversedCommissionPaise).toBe(5_000);
    expect(adjA.netReturnAdjustmentPaise).toBe(45_000);

    const adjB = computeSellerReturnAdjustmentForOrder(order, String(sellerB));
    expect(adjB.netReturnAdjustmentPaise).toBe(0);
  });
});
