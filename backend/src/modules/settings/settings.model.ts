import { Schema, model } from 'mongoose';
import {
  CONFIRMED_BASE_CUSTOMER_FEE_PAISE,
  CONFIRMED_BASE_DISTANCE_KM,
  CONFIRMED_BASE_PARTNER_PAYOUT_PAISE,
  CONFIRMED_PER_KM_CUSTOMER_FEE_PAISE,
  CONFIRMED_PER_KM_PARTNER_PAYOUT_PAISE,
} from '../orders/deliveryPricing.service.js';
import { getDefaultCommissionRateMap } from '../catalog/commissionRates.js';

const serviceLocalitySchema = new Schema(
  {
    name: { type: String, trim: true, required: true, maxlength: 100 },
    postalCodes: { type: [String], default: [] },
    deliveryFeePaise: { type: Number, min: 0 },
    coveredLocalities: { type: [String], default: [] },
  },
  { _id: false },
);

const deliveryPricingSlabSchema = new Schema(
  {
    label: { type: String, trim: true, maxlength: 80 },
    minDistanceKm: { type: Number, min: 0, max: 500, required: true },
    maxDistanceKm: { type: Number, min: 0, max: 500, default: null },
    customerFeePaise: { type: Number, min: 0, max: 100_000_000, required: true },
    partnerPayoutPaise: { type: Number, min: 0, max: 100_000_000, required: true },
  },
  { _id: false },
);

const deliveryPricingSchema = new Schema(
  {
    baseDistanceKm: { type: Number, min: 0.1, max: 100, default: CONFIRMED_BASE_DISTANCE_KM, required: true },
    baseCustomerFeePaise: { type: Number, min: 0, max: 100_000_000, default: CONFIRMED_BASE_CUSTOMER_FEE_PAISE },
    basePartnerPayoutPaise: { type: Number, min: 0, max: 100_000_000, default: CONFIRMED_BASE_PARTNER_PAYOUT_PAISE },
    perAdditionalKmCustomerFeePaise: { type: Number, min: 0, max: 100_000_000, default: CONFIRMED_PER_KM_CUSTOMER_FEE_PAISE },
    perAdditionalKmPartnerPayoutPaise: { type: Number, min: 0, max: 100_000_000, default: CONFIRMED_PER_KM_PARTNER_PAYOUT_PAISE },
    additionalSlabs: { type: [deliveryPricingSlabSchema], default: [] },
    isActive: { type: Boolean, default: true, required: true },
    effectiveFrom: { type: Date, default: () => new Date('2026-01-01T00:00:00.000Z') },
    version: { type: Number, min: 1, default: 1, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: null },
  },
  { _id: false },
);

const categoryCommissionRateVersionSchema = new Schema(
  {
    version: { type: Number, min: 1, required: true },
    rates: { type: Map, of: { type: Number, min: 0, max: 50 }, required: true },
    effectiveFrom: { type: Date, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { _id: false },
);

const settingsSchema = new Schema(
  {
    key: { type: String, default: 'global', unique: true, required: true },
    businessName: { type: String, trim: true, maxlength: 120, default: 'Quicky' },
    phone: { type: String, trim: true, maxlength: 30 },
    whatsapp: { type: String, trim: true, maxlength: 30 },
    inAppSupportEnabled: { type: Boolean, default: true, required: true },
    address: { type: String, trim: true, maxlength: 500 },
    city: { type: String, trim: true, maxlength: 100, default: 'Damoh' },
    state: { type: String, trim: true, maxlength: 100, default: 'Madhya Pradesh' },
    deliveryPricing: {
      type: deliveryPricingSchema,
      default: () => ({
        baseDistanceKm: CONFIRMED_BASE_DISTANCE_KM,
        baseCustomerFeePaise: CONFIRMED_BASE_CUSTOMER_FEE_PAISE,
        basePartnerPayoutPaise: CONFIRMED_BASE_PARTNER_PAYOUT_PAISE,
        perAdditionalKmCustomerFeePaise: CONFIRMED_PER_KM_CUSTOMER_FEE_PAISE,
        perAdditionalKmPartnerPayoutPaise: CONFIRMED_PER_KM_PARTNER_PAYOUT_PAISE,
        additionalSlabs: [],
        isActive: true,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        version: 1,
      }),
    },
    minLineSubtotalPaise: { type: Number, min: 0, max: 100_000, default: 3000, required: true },
    serviceableLocalities: { type: [serviceLocalitySchema], default: [] },
    pickupEnabled: { type: Boolean, default: false, required: true },
    deliveryEnabled: { type: Boolean, default: false, required: true },
    staffEnabled: { type: Boolean, default: false, required: true },
    upiEnabled: { type: Boolean, default: false, required: true },
    upiId: { type: String, trim: true, maxlength: 100 },
    upiQrUrl: { type: String, trim: true, maxlength: 500 },
    upiInstructions: { type: String, trim: true, maxlength: 1000 },
    cashEnabled: { type: Boolean, default: false, required: true },
    cashInstructions: { type: String, trim: true, maxlength: 1000 },
    pickupInstructions: { type: String, trim: true, maxlength: 1000 },
    stockReservationHours: { type: Number, min: 1, max: 720, default: null },
    policies: {
      type: Map,
      of: { type: String, maxlength: 5000 },
      default: {},
    },
    lowStockThreshold: { type: Number, min: 0, default: 5, required: true },
    categoryCommissionRates: {
      type: Map,
      of: { type: Number, min: 0, max: 50 },
      default: () => getDefaultCommissionRateMap(),
    },
    categoryCommissionRateVersions: { type: [categoryCommissionRateVersionSchema], default: [] },
  },
  { timestamps: true },
);

export const Settings = model('Settings', settingsSchema);
