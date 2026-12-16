import { beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';

let encryptBankAccountNumber: typeof import('../src/utils/bankCrypto.js').encryptBankAccountNumber;
let computeCityAdminRemuneration: typeof import('../src/modules/superAdmin/settlementPayout.controller.js').computeCityAdminRemuneration;
let computeSellerReturnAdjustmentForOrder: typeof import('../src/modules/superAdmin/settlementPayout.controller.js').computeSellerReturnAdjustmentForOrder;
let resolveSuperAdminBankAccount: typeof import('../src/modules/superAdmin/settlementPayout.controller.js').resolveSuperAdminBankAccount;
let computeSellerSettlement: typeof import('../src/modules/superAdmin/settlementCalculator.js').computeSellerSettlement;
let computePartnerSettlement: typeof import('../src/modules/superAdmin/settlementCalculator.js').computePartnerSettlement;
let computePlatformRevenueSummary: typeof import('../src/modules/superAdmin/settlementCalculator.js').computePlatformRevenueSummary;
let resolveReturnFault: typeof import('../src/modules/superAdmin/settlementCalculator.js').resolveReturnFault;
let computeDirectPhysicalShopReturnRefund: typeof import('../src/modules/orders/returnPolicy.js').computeDirectPhysicalShopReturnRefund;
let generateReceiptPdfBuffer: typeof import('../src/modules/orders/receiptPdf.service.js').generateReceiptPdfBuffer;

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
  ({
    computeSellerSettlement,
    computePartnerSettlement,
    computePlatformRevenueSummary,
    resolveReturnFault,
  } = await import('../src/modules/superAdmin/settlementCalculator.js'));
  ({ computeDirectPhysicalShopReturnRefund } = await import('../src/modules/orders/returnPolicy.js'));
  ({ generateReceiptPdfBuffer } = await import('../src/modules/orders/receiptPdf.service.js'));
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

  it('nets a fully refunded item to ₹0 payable (no commission double-credit) and deducts seller-fault return pickup fee', () => {
    const sellerId = new mongoose.Types.ObjectId();
    const prodA = new mongoose.Types.ObjectId();
    const prodB = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();
    const penaltyId = new mongoose.Types.ObjectId();

    const order = {
      _id: orderId,
      orderReference: 'QKY-TEST-2',
      fulfilmentStatus: 'delivered',
      paymentStatus: 'confirmed',
      deliveryDistanceKm: 4, // ₹10 up to 3 km + ₹5 for 4th km = ₹15 (1500 paise)
      createdAt: new Date(),
      items: [
        { productId: prodA, sellerId, productName: 'Returned Shirt', lineTotalPaise: 50_000, commissionPaise: 6_000, quantity: 1 },
        { productId: prodB, sellerId, productName: 'Kept Shoes', lineTotalPaise: 100_000, commissionPaise: 10_000, quantity: 1 },
      ],
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          productId: prodA,
          sellerId,
          eligibleAmountPaise: 50_000,
          status: 'refund_completed',
          arbitration: {
            decision: 'approved',
            faultAttribution: 'seller_fault',
            penaltyAmountPaise: 1_500,
            penaltyLedgerId: penaltyId,
          },
          refund: { refundAmountPaise: 50_000, deductionAmountPaise: 0 },
        },
      ],
    };

    const loggedPenalties = [
      {
        _id: penaltyId,
        orderId,
        partyType: 'seller',
        partyId: sellerId,
        penaltyAmountPaise: 1_500,
        faultType: 'seller_fault',
        settlementStatus: 'SETTLED',
      },
    ];

    const calcWithLoggedPenalty = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [order],
      penalties: loggedPenalties,
      disbursedPayouts: [],
    });

    // Returned Shirt (₹500, comm ₹60) nets to ₹0; Kept Shoes (₹1000, comm ₹100) nets to ₹900; seller-fault pickup fee −₹15 => ₹885
    expect(calcWithLoggedPenalty.netSalesPaise).toBe(100_000);
    expect(calcWithLoggedPenalty.commissionDeductionsPaise).toBe(10_000);
    expect(calcWithLoggedPenalty.penaltyDeductionsPaise).toBe(1_500);
    expect(calcWithLoggedPenalty.unloggedSellerFaultFeePaise).toBe(0);
    expect(calcWithLoggedPenalty.netLockedPayablePaise).toBe(88_500);

    // Even if legacy order never logged PenaltyLedger, pickup fee ₹15 is still automatically deducted once
    const legacyOrder = {
      ...order,
      returnRequests: [
        {
          ...order.returnRequests[0]!,
          arbitration: { decision: 'approved', faultAttribution: 'seller_fault', penaltyAmountPaise: 0 },
        },
      ],
    };
    const calcLegacy = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [legacyOrder],
      penalties: [],
      disbursedPayouts: [],
    });
    expect(calcLegacy.unloggedSellerFaultFeePaise).toBe(1_500);
    expect(calcLegacy.netLockedPayablePaise).toBe(88_500);

    // If Super Admin explicitly WAIVED the penalty, respect waiver (₹900 payable)
    const calcWaived = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [order],
      penalties: [{ ...loggedPenalties[0]!, settlementStatus: 'WAIVED' }],
      disbursedPayouts: [],
    });
    expect(calcWaived.penaltyDeductionsPaise).toBe(0);
    expect(calcWaived.netLockedPayablePaise).toBe(90_000);
  });

  it('holds in-flight returns from immediate seller payout and claws back already-disbursed refunded items', () => {
    const sellerId = new mongoose.Types.ObjectId();
    const prodA = new mongoose.Types.ObjectId();
    const prodB = new mongoose.Types.ObjectId();

    const orderInFlight = {
      _id: new mongoose.Types.ObjectId(),
      orderReference: 'QKY-TEST-HOLD',
      fulfilmentStatus: 'ready_for_refund',
      paymentStatus: 'confirmed',
      createdAt: new Date(),
      items: [
        { productId: prodA, sellerId, productName: 'Pending Refund Item', lineTotalPaise: 50_000, commissionPaise: 5_000, quantity: 1 },
        { productId: prodB, sellerId, productName: 'Kept Item', lineTotalPaise: 30_000, commissionPaise: 3_000, quantity: 1 },
      ],
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          productId: prodA,
          sellerId,
          eligibleAmountPaise: 50_000,
          status: 'ready_for_refund',
          arbitration: { decision: 'approved', faultAttribution: 'customer_fault' },
        },
      ],
    };

    const heldCalc = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [orderInFlight],
      penalties: [],
      disbursedPayouts: [],
    });
    expect(heldCalc.heldReturnGrossPaise).toBe(50_000);
    expect(heldCalc.netSalesPaise).toBe(30_000);
    expect(heldCalc.commissionDeductionsPaise).toBe(3_000);
    expect(heldCalc.netLockedPayablePaise).toBe(27_000);

    // Clawback check: item ₹500 (comm ₹50) was paid ₹450 earlier, then returned & refunded -> carry-forward debit ₹450
    const refundedOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderReference: 'QKY-TEST-CLAWBACK',
      fulfilmentStatus: 'refund_completed',
      paymentStatus: 'refunded',
      createdAt: new Date(),
      items: [{ productId: prodA, sellerId, productName: 'Refunded Item', lineTotalPaise: 50_000, commissionPaise: 5_000, quantity: 1 }],
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          productId: prodA,
          sellerId,
          eligibleAmountPaise: 50_000,
          status: 'refund_completed',
          arbitration: { decision: 'approved', faultAttribution: 'customer_fault' },
          refund: { refundAmountPaise: 48_500, deductionAmountPaise: 1_500 },
        },
      ],
    };

    const clawback = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [refundedOrder],
      penalties: [],
      disbursedPayouts: [{ beneficiaryType: 'seller', beneficiaryId: sellerId, netPaidPaise: 45_000 }],
    });
    expect(clawback.netLockedPayablePaise).toBe(0);
    expect(clawback.negativeCarryForwardPaise).toBe(45_000);
  });

  it('splits forward and reverse delivery partner payouts without double-paying and deducts partner penalties', () => {
    const forwardPartner = new mongoose.Types.ObjectId();
    const reversePartner = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const order = {
      _id: orderId,
      orderReference: 'QKY-TEST-PARTNERS',
      fulfilmentStatus: 'delivered',
      deliveryPartnerPayoutPaise: 2_000,
      deliveryPartner: { userId: forwardPartner },
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          status: 'refund_completed',
          reverseDeliveryPartner: { userId: reversePartner },
        },
      ],
    };

    const fwd = computePartnerSettlement({
      partnerId: String(forwardPartner),
      orders: [order],
      penalties: [],
      disbursedPayouts: [],
    });
    const rev = computePartnerSettlement({
      partnerId: String(reversePartner),
      orders: [order],
      penalties: [
        {
          _id: new mongoose.Types.ObjectId(),
          orderId,
          partyType: 'delivery_partner',
          partyId: reversePartner,
          penaltyAmountPaise: 500,
          settlementStatus: 'DELIVERY_PARTNER_PENALTY_PENDING',
        },
      ],
      disbursedPayouts: [],
    });

    expect(fwd.grossEarningsPaise).toBe(2_000);
    expect(fwd.netLockedPayablePaise).toBe(2_000);
    expect(rev.grossEarningsPaise).toBe(3_500);
    expect(rev.penaltyDeductionsPaise).toBe(500);
    expect(rev.netLockedPayablePaise).toBe(3_000);
  });

  it('computes net Quicky platform income across all streams with exact cash conservation', () => {
    const sellerId = new mongoose.Types.ObjectId();
    const partnerId = new mongoose.Types.ObjectId();
    const prodA = new mongoose.Types.ObjectId();
    const prodB = new mongoose.Types.ObjectId();
    const prodC = new mongoose.Types.ObjectId();
    const order1Id = new mongoose.Types.ObjectId();
    const order2Id = new mongoose.Types.ObjectId();
    const pen1Id = new mongoose.Types.ObjectId();

    // Order 1: Item A ₹500 (10% comm = ₹50, returned & refunded, seller_fault 2 km -> ₹10 pickup fee to seller)
    //          Item B ₹1,000 (10% comm = ₹100, kept)
    //          Customer delivery fee ₹29, forward partner pay ₹15, reverse partner bonus ₹35
    const order1 = {
      _id: order1Id,
      orderReference: 'QKY-REV-1',
      fulfilmentStatus: 'delivered',
      paymentStatus: 'confirmed',
      subtotalPaise: 150_000,
      deliveryFeePaise: 2_900,
      deliveryDistanceKm: 2,
      deliveryPartnerPayoutPaise: 1_500,
      deliveryPartner: { userId: partnerId },
      items: [
        { productId: prodA, sellerId, lineTotalPaise: 50_000, commissionPaise: 5_000, quantity: 1 },
        { productId: prodB, sellerId, lineTotalPaise: 100_000, commissionPaise: 10_000, quantity: 1 },
      ],
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          productId: prodA,
          sellerId,
          eligibleAmountPaise: 50_000,
          status: 'refund_completed',
          arbitration: { decision: 'approved', faultAttribution: 'seller_fault', penaltyAmountPaise: 1_000, penaltyLedgerId: pen1Id },
          refund: { refundAmountPaise: 50_000, deductionAmountPaise: 0 },
          reverseDeliveryPartner: { userId: partnerId },
        },
      ],
    };

    // Order 2: Item C ₹600 (10% comm = ₹60, returned & refunded, customer_fault 2 km -> ₹10 pickup + ₹5 return comm deducted from customer)
    //          Customer delivery fee ₹29, forward partner pay ₹15, reverse partner bonus ₹35
    const order2 = {
      _id: order2Id,
      orderReference: 'QKY-REV-2',
      fulfilmentStatus: 'refund_completed',
      paymentStatus: 'refunded',
      subtotalPaise: 60_000,
      deliveryFeePaise: 2_900,
      deliveryDistanceKm: 2,
      deliveryPartnerPayoutPaise: 1_500,
      deliveryPartner: { userId: partnerId },
      items: [{ productId: prodC, sellerId, lineTotalPaise: 60_000, commissionPaise: 6_000, quantity: 1 }],
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          productId: prodC,
          sellerId,
          eligibleAmountPaise: 60_000,
          status: 'refund_completed',
          reasonCode: 'changed_mind',
          arbitration: { decision: 'approved', faultAttribution: 'customer_fault' },
          refund: { refundAmountPaise: 58_500, deductionAmountPaise: 1_500 },
          reverseDeliveryPartner: { userId: partnerId },
        },
      ],
    };

    const penalties = [
      {
        _id: pen1Id,
        orderId: order1Id,
        partyType: 'seller',
        partyId: sellerId,
        penaltyAmountPaise: 1_000,
        faultType: 'seller_fault',
        settlementStatus: 'SETTLED',
      },
    ];

    const rev = computePlatformRevenueSummary({ orders: [order1, order2], penalties });
    const seller = computeSellerSettlement({ sellerId: String(sellerId), orders: [order1, order2], penalties, disbursedPayouts: [] });
    const partner = computePartnerSettlement({ partnerId: String(partnerId), orders: [order1, order2], penalties, disbursedPayouts: [] });

    // Only Item B's ₹100 commission counts (Item A ₹50 and Item C ₹60 reversed!)
    expect(rev.productCommissionsPaise).toBe(10_000);
    // Customer-fault return on Order 2 earns ₹5 return commission
    expect(rev.returnCommissionPaise).toBe(500);
    // Delivery math: fees (2900+2900=5800) + pickup recoveries (1000 seller + 1000 customer = 2000) - partner pay (1500+3500+1500+3500 = 10000) = -2200
    expect(rev.deliveryMarginRawPaise).toBe(-2_200);
    expect(rev.deliveryMarginPaise).toBe(0);
    expect(rev.penaltyIncomePaise).toBe(0); // ₹10 pickup fee already inside deliveryMarginRawPaise (no double count!)
    expect(rev.quickyGrossRevenuePaise).toBe(10_000 + 500 - 2_200); // ₹83.00

    // Cash conservation check:
    // Customer paid: (150_000 + 2_900) + (60_000 + 2_900) = 215_800
    // Customer refunded: 50_000 + 58_500 = 108_500 -> Net kept from customers = 107_300
    // Seller payable: 100_000 - 10_000 - 1_000 = 89_000
    // Partner payable: 10_000
    // Remaining cash in Quicky = 107_300 - 89_000 - 10_000 = 8_300 === rev.quickyGrossRevenuePaise!
    expect(seller.netLockedPayablePaise).toBe(89_000);
    expect(partner.netLockedPayablePaise).toBe(10_000);
    expect(107_300 - seller.netLockedPayablePaise - partner.netLockedPayablePaise).toBe(rev.quickyGrossRevenuePaise);

    // Explicit City Admin seller_fault arbitration overrides changed_mind reason code
    expect(resolveReturnFault({ reasonCode: 'changed_mind', arbitration: { faultAttribution: 'seller_fault' } })).toBe('seller');
    expect(resolveReturnFault({ reasonCode: 'damaged', arbitration: { faultAttribution: 'customer_fault' } })).toBe('customer');
  });

  it('retains Quicky commission on physical store returns and reverses commission ONLY on in-app returns', () => {
    const directStoreCalc = computeDirectPhysicalShopReturnRefund(11_200, 1_200);
    expect(directStoreCalc.paidAmountPaise).toBe(11_200);
    expect(directStoreCalc.quickyCommissionRetainedPaise).toBe(1_200);
    expect(directStoreCalc.refundableAmountPaise).toBe(10_000);
    expect(directStoreCalc.commissionReversed).toBe(false);

    const sellerId = new mongoose.Types.ObjectId();
    const prodId = new mongoose.Types.ObjectId();

    const physicalStoreReturnOrder = {
      _id: new mongoose.Types.ObjectId(),
      orderReference: 'QKY-TEST-STORE-RET',
      fulfilmentStatus: 'delivered',
      paymentStatus: 'confirmed',
      deliveryFeePaise: 2_000,
      deliveryPartnerPayoutPaise: 1_500,
      createdAt: new Date(),
      items: [{ productId: prodId, sellerId, productName: 'Cotton Kurta', lineTotalPaise: 11_200, commissionPaise: 1_200, quantity: 1 }],
      returnRequests: [
        {
          _id: new mongoose.Types.ObjectId(),
          productId: prodId,
          sellerId,
          eligibleAmountPaise: 11_200,
          returnChannel: 'physical_store' as const,
          status: 'refund_completed',
          arbitration: { decision: 'approved', faultAttribution: 'seller_fault' },
        },
      ],
    };

    const sellerOnPhysical = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [physicalStoreReturnOrder],
      penalties: [],
      disbursedPayouts: [],
    });
    const revOnPhysical = computePlatformRevenueSummary({
      orders: [physicalStoreReturnOrder],
      penalties: [],
    });

    // Quicky commission is NOT reversed for physical store returns; Seller receives ₹100 (and refunds ₹100 at store)
    expect(sellerOnPhysical.reversedCommissionPaise).toBe(0);
    expect(sellerOnPhysical.commissionDeductionsPaise).toBe(1_200);
    expect(sellerOnPhysical.netLockedPayablePaise).toBe(10_000);
    expect(revOnPhysical.productCommissionsPaise).toBe(1_200);

    // Same return done via Quicky app DOES reverse Quicky commission
    const appReturnOrder = {
      ...physicalStoreReturnOrder,
      _id: new mongoose.Types.ObjectId(),
      orderReference: 'QKY-TEST-APP-RET',
      fulfilmentStatus: 'refund_completed',
      paymentStatus: 'refunded',
      returnRequests: [
        {
          ...physicalStoreReturnOrder.returnRequests[0]!,
          returnChannel: 'app' as const,
        },
      ],
    };
    const sellerOnApp = computeSellerSettlement({
      sellerId: String(sellerId),
      orders: [appReturnOrder],
      penalties: [],
      disbursedPayouts: [],
    });
    const revOnApp = computePlatformRevenueSummary({
      orders: [appReturnOrder],
      penalties: [],
    });

    expect(sellerOnApp.reversedCommissionPaise).toBe(1_200);
    expect(sellerOnApp.commissionDeductionsPaise).toBe(0);
    expect(revOnApp.productCommissionsPaise).toBe(0);
  });

  it('prints the physical store return commission-deduction notice on Customer and Seller PDF bills', () => {
    const baseItem = {
      productName: 'Cotton Kurta',
      quantity: 1,
      unitPricePaise: 11_200,
      discountPaise: 0,
      gstRate: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      lineTotalPaise: 11_200,
      amountBeforeCommissionPaise: 10_000,
      commissionRatePercent: 12,
      commissionPaise: 1_200,
      sellerNetPayablePaise: 10_000,
      physicalStoreReturnRefundPaise: 10_000,
    };

    const customerPdf = generateReceiptPdfBuffer({
      documentNumber: 'QKY-RCP-2026-0001',
      documentType: 'ORDER_RECEIPT',
      documentTitle: 'Quicky Order Receipt',
      documentSubtitle: 'Consolidated Customer Bill',
      issuedAt: new Date().toISOString(),
      brand: { name: 'Quicky', supportPhone: '+91 76270-49855', supportEmail: 'support@quicky.in' },
      order: {
        orderReference: 'QKY-2026-0001',
        placedAt: new Date().toISOString(),
        customerName: 'Asha Verma',
        customerPhone: '+919876543210',
        deliveryAddress: 'Civil Ward, Damoh',
        fulfilmentMethod: 'delivery',
        paymentMethod: 'upi',
        paymentStatus: 'confirmed',
        orderStatus: 'delivered',
      },
      sellers: [
        {
          sellerId: '507f1f77bcf86cd799439011',
          shopName: 'Damoh Looms',
          hasGst: false,
          taxStatusLabel: 'Non-GST Small Supplier',
          subtotalPaise: 11_200,
          taxPaise: 0,
          totalBeforeCommissionPaise: 10_000,
          totalCommissionPaise: 1_200,
          totalSellerNetPayablePaise: 10_000,
          totalPhysicalStoreReturnRefundPaise: 10_000,
          items: [baseItem],
        },
      ],
      summary: {
        subtotalPaise: 11_200,
        totalBeforeCommissionPaise: 10_000,
        totalCommissionPaise: 1_200,
        totalSellerNetPayablePaise: 10_000,
        totalPhysicalStoreReturnRefundPaise: 10_000,
        totalDiscountPaise: 0,
        totalTaxPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        deliveryFeePaise: 2_000,
        otherChargesPaise: 0,
        totalPayablePaise: 13_200,
        amountPaidPaise: 13_200,
        outstandingPaise: 0,
      },
      payment: {
        methodLabel: 'Prepaid UPI',
        statusLabel: 'Paid',
        isConfirmed: true,
        note: 'Paid online.',
      },
      disclaimer:
        'Direct Physical Store Return: If you physically visit the store to return a product, you will only receive the amount after deducting Quicky commission. Quicky commission is reversed only when you return the product via the Quicky app.',
      taxComplianceNotes: [],
    }).toString('utf8');

    expect(customerPdf).toContain('amount after deducting Quicky commission');
    expect(customerPdf).toContain('reversed ONLY when you return the product via the Quicky app');
    expect(customerPdf).toContain('Physical Store Return Refund');
    expect(customerPdf).not.toContain('FULL actual amount');
  });
});
