import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { AuditLog } from '../modules/audit/auditLog.model.js';
import { OtpChallenge } from '../modules/auth/otpChallenge.model.js';
import { User } from '../modules/auth/user.model.js';
import { Cart } from '../modules/cart/cart.model.js';
import { BulkImport } from '../modules/catalog/bulkImport.model.js';
import { categoryMaster } from '../modules/catalog/categoryMaster.js';
import {
  getCategoryCommissionDefinition,
  getDefaultCommissionRateMap,
  resolveCategoryCommissionRate,
} from '../modules/catalog/commissionRates.js';
import { Product } from '../modules/catalog/product.model.js';
import { ShopNotifyRequest } from '../modules/catalog/shopNotify.model.js';
import { CityAdminCashCollection, CityAdminDailySettlement } from '../modules/cityAdmin/cashSettlement.model.js';
import { CityAdminProductFlag } from '../modules/cityAdmin/cityAdminProductFlag.model.js';
import { DailyClosingReport } from '../modules/cityAdmin/dailyClosingReport.model.js';
import { DeliveryPartnerApplication } from '../modules/cityAdmin/deliveryPartnerApplication.model.js';
import { ServiceZoneChangeRequest } from '../modules/cityAdmin/serviceZoneChangeRequest.model.js';
import { InventoryAdjustment } from '../modules/inventory/inventoryAdjustment.model.js';
import { CustomerNotification } from '../modules/notifications/customerNotification.model.js';
import { NotificationEvent } from '../modules/notifications/notificationEvent.model.js';
import { PushToken } from '../modules/notifications/pushToken.model.js';
import { CashRemittance } from '../modules/orders/cashRemittance.model.js';
import {
  CONFIRMED_BASE_CUSTOMER_FEE_PAISE,
  CONFIRMED_BASE_DISTANCE_KM,
  CONFIRMED_BASE_PARTNER_PAYOUT_PAISE,
  CONFIRMED_PER_KM_CUSTOMER_FEE_PAISE,
  CONFIRMED_PER_KM_PARTNER_PAYOUT_PAISE,
} from '../modules/orders/deliveryPricing.service.js';
import { Order } from '../modules/orders/order.model.js';
import { OrderDocument } from '../modules/orders/orderReceipt.model.js';
import { PenaltyLedger } from '../modules/orders/penaltyLedger.model.js';
import { PaymentTransaction } from '../modules/payments/paymentTransaction.model.js';
import { SellerApplication } from '../modules/seller/sellerApplication.model.js';
import { EnrolmentRecord } from '../modules/seller/enrolmentRecord.model.js';
import { Settings } from '../modules/settings/settings.model.js';
import { PayoutRecord } from '../modules/superAdmin/payoutRecord.model.js';
import { SupportTicket } from '../modules/support/supportTicket.model.js';
import { DeliveryPartner } from '../models/DeliveryPartner.js';
import { Seller } from '../models/Seller.js';

function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  const last10 = digits.slice(-10);
  if (!/^[6-9]\d{9}$/.test(last10)) {
    throw new Error(`Invalid Indian mobile number: ${raw}`);
  }
  return `+91${last10}`;
}

const superAdminPhone = normalizeIndianPhone(process.argv[2] ?? '9201395049');
const cityAdminPhone = normalizeIndianPhone(process.argv[3] ?? '9399716375');
const launchCity = (process.argv[4] ?? 'Damoh').trim();
const launchState = 'Madhya Pradesh';

const DAMOH_LOCALITIES = [
  'Civil Ward',
  'Collectorate',
  'Station Road',
  'Purana Bazar',
  'Futera Ward',
  'Pathani Mohalla',
  'Nuri Nagar',
  'Aam Chopda',
  'Killai Naka',
  'Maganj Ward',
  'Jabalpur Naka',
  'Gajanan Pahadi',
  'Sagar Naka',
  'Bada Mandir',
  'Ghantaghar',
];

try {
  await connectDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database connection handle unavailable.');

  // 1. Remove previous temporary test Super Admin if different from the configured numbers
  const tempSeedPhone = '+919926717530';
  if (tempSeedPhone !== superAdminPhone && tempSeedPhone !== cityAdminPhone) {
    await User.deleteOne({ phoneE164: tempSeedPhone, role: 'super_admin' });
  }

  // 2. Provision official Super Admin & City Admin accounts
  const superAdmin = await User.findOneAndUpdate(
    { phoneE164: superAdminPhone },
    {
      $set: {
        role: 'super_admin',
        status: 'active',
        name: 'Quicky Super Admin',
        assignedCity: launchCity,
      },
      $setOnInsert: { phoneE164: superAdminPhone },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
  );

  const cityAdmin = await User.findOneAndUpdate(
    { phoneE164: cityAdminPhone },
    {
      $set: {
        role: 'city_admin',
        status: 'active',
        name: `${launchCity} City Admin`,
        assignedCity: launchCity,
      },
      $setOnInsert: { phoneE164: cityAdminPhone },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
  );

  if (!superAdmin || !cityAdmin) {
    throw new Error('Failed to provision Super Admin or City Admin account.');
  }

  // 3. Configure platform Settings (key: 'global') per Quicky PRD
  const commissionRates = getDefaultCommissionRateMap();
  const upiId = `${cityAdminPhone.slice(-10)}@axl`;
  const upiQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(`upi://pay?pa=${upiId}&pn=Quicky`)}`;

  await Settings.findOneAndUpdate(
    { key: 'global' },
    {
      $set: {
        key: 'global',
        businessName: 'Quicky',
        phone: cityAdminPhone,
        whatsapp: cityAdminPhone,
        inAppSupportEnabled: true,
        address: `Quicky Local Operations Hub, ${launchCity}, ${launchState} - 470661`,
        city: launchCity,
        state: launchState,
        minLineSubtotalPaise: 3000,
        lowStockThreshold: 5,
        deliveryEnabled: true,
        pickupEnabled: true,
        staffEnabled: false,
        cashEnabled: true,
        cashInstructions: 'Pay cash or scan Quicky UPI QR at your doorstep when the Delivery Partner arrives.',
        upiEnabled: true,
        upiId,
        upiQrUrl,
        upiInstructions: `Scan the QR code or pay to ${upiId} using Google Pay, PhonePe, Paytm, BHIM, or any UPI app.`,
        pickupInstructions: 'Collect your packed order directly from the local shop after receiving Ready for Pickup confirmation.',
        serviceableLocalities: [
          {
            name: launchCity,
            postalCodes: ['470661'],
            deliveryFeePaise: CONFIRMED_BASE_CUSTOMER_FEE_PAISE,
            coveredLocalities: DAMOH_LOCALITIES,
          },
        ],
        deliveryPricing: {
          baseDistanceKm: CONFIRMED_BASE_DISTANCE_KM,
          baseCustomerFeePaise: CONFIRMED_BASE_CUSTOMER_FEE_PAISE,
          basePartnerPayoutPaise: CONFIRMED_BASE_PARTNER_PAYOUT_PAISE,
          perAdditionalKmCustomerFeePaise: CONFIRMED_PER_KM_CUSTOMER_FEE_PAISE,
          perAdditionalKmPartnerPayoutPaise: CONFIRMED_PER_KM_PARTNER_PAYOUT_PAISE,
          additionalSlabs: [],
          isActive: true,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          version: 1,
          updatedBy: superAdmin._id,
          updatedAt: new Date(),
        },
        categoryCommissionRates: commissionRates,
        categoryCommissionRateVersions: [
          {
            version: 1,
            rates: commissionRates,
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            updatedBy: superAdmin._id,
            createdAt: new Date(),
          },
        ],
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
  );

  // 4. Arrange structured category master collection (`categories`) in the cluster
  const categoriesCol = db.collection('categories');
  await categoriesCol.createIndex({ categoryId: 1 }, { unique: true });
  await categoriesCol.createIndex({ sortOrder: 1 });

  const now = new Date();
  for (let i = 0; i < categoryMaster.length; i += 1) {
    const cat = categoryMaster[i]!;
    const def = getCategoryCommissionDefinition(cat.categoryId);
    const ratePercent = resolveCategoryCommissionRate(cat.categoryId, undefined, commissionRates) ?? def?.ratePercent ?? 10;
    await categoriesCol.updateOne(
      { categoryId: cat.categoryId },
      {
        $set: {
          categoryId: cat.categoryId,
          categoryName: cat.categoryName,
          icon: cat.icon,
          commissionKey: def?.key ?? cat.categoryId,
          commissionRatePercent: ratePercent,
          requiresFssai: cat.categoryId === 'food-items',
          subcategories: cat.subcategories.map((sub, subIdx) => ({
            subcategoryId: sub.subcategoryId,
            subcategoryName: sub.subcategoryName,
            commissionRatePercent:
              resolveCategoryCommissionRate(cat.categoryId, sub.subcategoryId, commissionRates) ?? ratePercent,
            sortOrder: subIdx + 1,
          })),
          isActive: true,
          sortOrder: i + 1,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
  }

  // 5. Ensure every Quicky core collection & its indexes exist cleanly in the cluster
  const coreModels = [
    User,
    Settings,
    Seller,
    SellerApplication,
    EnrolmentRecord,
    DeliveryPartner,
    DeliveryPartnerApplication,
    Product,
    Cart,
    Order,
    OrderDocument,
    PaymentTransaction,
    CashRemittance,
    CityAdminCashCollection,
    CityAdminDailySettlement,
    PayoutRecord,
    PenaltyLedger,
    InventoryAdjustment,
    BulkImport,
    CityAdminProductFlag,
    DailyClosingReport,
    ServiceZoneChangeRequest,
    ShopNotifyRequest,
    CustomerNotification,
    NotificationEvent,
    PushToken,
    SupportTicket,
    OtpChallenge,
    AuditLog,
  ];

  for (const Model of coreModels) {
    await Model.createCollection().catch(() => undefined);
    await Model.init().catch(() => undefined);
  }

  await AuditLog.create({
    actorType: 'system',
    action: 'cluster.quicky_initialized',
    resourceType: 'settings',
    resourceId: 'global',
    metadata: {
      database: db.databaseName,
      launchCity,
      superAdminPhone,
      cityAdminPhone,
      categoryCount: categoryMaster.length,
    },
  });

  const collections = (await db.listCollections().toArray()).map((c) => c.name).sort();
  console.info(
    JSON.stringify(
      {
        database: db.databaseName,
        superAdmin: { id: superAdmin.id, phone: superAdmin.phoneE164, role: superAdmin.role },
        cityAdmin: { id: cityAdmin.id, phone: cityAdmin.phoneE164, role: cityAdmin.role, assignedCity: cityAdmin.assignedCity },
        categoriesSeeded: categoryMaster.length,
        commissionCategoriesConfigured: Object.keys(commissionRates).length,
        collectionsCount: collections.length,
        collections,
      },
      null,
      2,
    ),
  );
} finally {
  await disconnectDatabase();
}
