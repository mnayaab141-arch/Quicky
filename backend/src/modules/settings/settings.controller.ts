import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { sendData } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { Settings } from './settings.model.js';
import { commissionRatesUpdateSchema, deliveryPricingConfigSchema, settingsUpdateSchema } from './settings.schemas.js';
import {
  CONFIRMED_CATEGORY_COMMISSIONS,
  getEffectiveCommissionRates,
  getLatestCommissionRates,
  normalizeCommissionRateMap,
} from '../catalog/commissionRates.js';
import {
  DEFAULT_CONFIRMED_DELIVERY_PRICING,
  resolveEffectiveDeliveryPricing,
} from '../orders/deliveryPricing.service.js';

function defaultDeliveryPricing() {
  return {
    baseDistanceKm: DEFAULT_CONFIRMED_DELIVERY_PRICING.baseDistanceKm,
    baseCustomerFeePaise: DEFAULT_CONFIRMED_DELIVERY_PRICING.baseCustomerFeePaise ?? 2000,
    basePartnerPayoutPaise: DEFAULT_CONFIRMED_DELIVERY_PRICING.basePartnerPayoutPaise ?? 1500,
    perAdditionalKmCustomerFeePaise: DEFAULT_CONFIRMED_DELIVERY_PRICING.perAdditionalKmCustomerFeePaise ?? 500,
    perAdditionalKmPartnerPayoutPaise: DEFAULT_CONFIRMED_DELIVERY_PRICING.perAdditionalKmPartnerPayoutPaise ?? 500,
    additionalSlabs: [] as Array<{
      label?: string;
      minDistanceKm: number;
      maxDistanceKm: number | null;
      customerFeePaise: number;
      partnerPayoutPaise: number;
    }>,
    isActive: true,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z') as Date | null,
    version: 1,
    updatedBy: null as unknown,
    updatedAt: null as Date | null,
  };
}

function commissionRatesResponse(settings: {
  categoryCommissionRates?: Map<string, number> | Record<string, number>;
  categoryCommissionRateVersions?: Array<{
    version: number;
    rates: Map<string, number> | Record<string, number>;
    effectiveFrom: Date | string;
    updatedBy?: unknown;
    createdAt?: Date | string;
  }>;
}, at = new Date()) {
  const effective = getEffectiveCommissionRates(settings, at);
  const categories = CONFIRMED_CATEGORY_COMMISSIONS.map(({ key, label, aliases }) => ({
    key,
    label,
    aliases: [key, ...aliases],
    ratePercent: effective.rates[key]!,
  }));
  const ratesByCategory: Record<string, number> = {};
  for (const category of categories) {
    for (const alias of category.aliases) ratesByCategory[alias] = category.ratePercent;
  }
  return {
    version: effective.version,
    effectiveFrom: effective.effectiveFrom?.toISOString() ?? null,
    rates: effective.rates,
    ratesByCategory,
    categories,
  };
}

function adminCommissionRatesResponse(settings: Parameters<typeof commissionRatesResponse>[0]) {
  const latest = getLatestCommissionRates(settings);
  const versions = [...(settings.categoryCommissionRateVersions ?? [])]
    .sort((a, b) => new Date(a.effectiveFrom).getTime() - new Date(b.effectiveFrom).getTime() || a.version - b.version);
  const active = commissionRatesResponse(settings);
  return {
    ...active,
    draftRates: latest,
    nextVersion: Math.max(1, ...versions.map((entry) => entry.version + 1)),
    versions: versions.map((entry) => ({
      version: entry.version,
      rates: normalizeCommissionRateMap(entry.rates),
      effectiveFrom: new Date(entry.effectiveFrom).toISOString(),
      updatedBy: entry.updatedBy ? String(entry.updatedBy) : null,
      createdAt: entry.createdAt ? new Date(entry.createdAt).toISOString() : null,
    })),
  };
}

export const getPublicServiceArea: RequestHandler = async (_req, res) => {
  const settings = await Settings.findOne({ key: 'global' }).lean();
  if (!settings) {
    sendData(res, {
      configured: false,
      city: 'Damoh',
      state: 'Madhya Pradesh',
      deliveryEnabled: false,
      serviceableLocalities: [],
    });
    return;
  }
  const pricing = resolveEffectiveDeliveryPricing(settings.deliveryPricing);
  const effectiveNow = Boolean(
    pricing.isActive &&
    pricing.baseCustomerFeePaise != null &&
    pricing.basePartnerPayoutPaise != null &&
    pricing.effectiveFrom &&
    new Date(pricing.effectiveFrom).getTime() <= Date.now(),
  );
  sendData(res, {
    configured: settings.pickupEnabled || settings.deliveryEnabled,
    businessName: settings.businessName,
    phone: settings.phone,
    whatsapp: settings.whatsapp,
    address: settings.address,
    city: settings.city,
    state: settings.state,
    deliveryEnabled: settings.deliveryEnabled,
    pickupEnabled: settings.pickupEnabled,
    serviceableLocalities: settings.deliveryEnabled ? settings.serviceableLocalities : [],
    pickupInstructions: settings.pickupEnabled ? settings.pickupInstructions : undefined,
    paymentMethods: {
      upi: settings.upiEnabled ? { upiId: settings.upiId, qrImageUrl: settings.upiQrUrl, instructions: settings.upiInstructions } : undefined,
      cash: settings.cashEnabled ? { instructions: settings.cashInstructions } : undefined,
      razorpay: { enabled: true },
      doorstepUpi: { enabled: true },
    },
    deliveryPricingSummary: {
      configured: effectiveNow,
      isActive: Boolean(pricing.isActive),
      baseDistanceKm: pricing.baseDistanceKm ?? 3,
      effectiveFrom: pricing.effectiveFrom ?? null,
      slabCount: pricing.additionalSlabs?.length ?? 0,
      version: pricing.version ?? 1,
    },
    minLineSubtotalPaise: settings.minLineSubtotalPaise ?? 3000,
    support: {
      cityAdminPhone: settings.phone || null,
      whatsapp: settings.whatsapp || null,
      inAppEnabled: settings.inAppSupportEnabled ?? true,
    },
    policies: settings.policies,
  });
};

export const getPublicCommissionRates: RequestHandler = async (_req, res) => {
  const settings = await Settings.findOne({ key: 'global' })
    .select('categoryCommissionRates categoryCommissionRateVersions')
    .lean();
  sendData(res, commissionRatesResponse(settings ?? {}));
};

export const getAdminCommissionRates: RequestHandler = async (_req, res) => {
  const settings = await Settings.findOne({ key: 'global' })
    .select('categoryCommissionRates categoryCommissionRateVersions')
    .lean();
  sendData(res, adminCommissionRatesResponse(settings ?? {}));
};

export const updateAdminCommissionRates: RequestHandler = async (req, res) => {
  const input = commissionRatesUpdateSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let savedSettings;
  try {
    savedSettings = await session.withTransaction(async () => {
      const existing = await Settings.findOne({ key: 'global' }).session(session).lean();
      const previous = commissionRatesResponse(existing ?? {});
      const nextVersion = Math.max(
        1,
        ...(existing?.categoryCommissionRateVersions ?? []).map((entry) => entry.version + 1),
      );
      const version = {
        version: nextVersion,
        rates: input.rates,
        effectiveFrom: new Date(input.effectiveFrom),
        updatedBy: new mongoose.Types.ObjectId(actorId),
        createdAt: new Date(),
      };
      const updated = await Settings.findOneAndUpdate(
        { key: 'global' },
        { $push: { categoryCommissionRateVersions: version }, $setOnInsert: { key: 'global' } },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true, session },
      );
      if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'Unable to save category commission rates.');
      await AuditLog.create([{
        actorId,
        action: 'settings.category_commission_rates_updated',
        resourceType: 'settings',
        resourceId: String(updated.id),
        metadata: { previousVersion: previous.version, nextVersion, effectiveFrom: version.effectiveFrom, rates: input.rates },
      }], { session });
      return updated;
    });
  } finally {
    await session.endSession();
  }
  if (!savedSettings) throw new AppError(500, 'INTERNAL_ERROR', 'Unable to save category commission rates.');
  sendData(res, adminCommissionRatesResponse(savedSettings));
};

export const getAdminSettings: RequestHandler = async (_req, res) => {
  const settings = await Settings.findOne({ key: 'global' }).lean();
  if (!settings) {
    sendData(res, null);
    return;
  }
  sendData(res, {
    ...settings,
    deliveryPricing: settings.deliveryPricing ?? defaultDeliveryPricing(),
  });
};

export const getAdminDeliveryPricing: RequestHandler = async (_req, res) => {
  const settings = await Settings.findOne({ key: 'global' }).select('deliveryPricing').lean();
  sendData(res, settings?.deliveryPricing ?? defaultDeliveryPricing());
};

export const updateAdminDeliveryPricing: RequestHandler = async (req, res) => {
  const input = deliveryPricingConfigSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const sortedSlabs = [...input.additionalSlabs].sort((a, b) => a.minDistanceKm - b.minDistanceKm);
  const session = await mongoose.startSession();
  let savedPricing;
  try {
    savedPricing = await session.withTransaction(async () => {
      const existing = await Settings.findOne({ key: 'global' }).session(session).lean();
      const previousPricing = existing?.deliveryPricing ?? defaultDeliveryPricing();
      const nextVersion = (previousPricing.version ?? 0) + 1;
      const nextPricing = {
        baseDistanceKm: input.baseDistanceKm,
        baseCustomerFeePaise: input.baseCustomerFeePaise,
        basePartnerPayoutPaise: input.basePartnerPayoutPaise,
        perAdditionalKmCustomerFeePaise: input.perAdditionalKmCustomerFeePaise ?? null,
        perAdditionalKmPartnerPayoutPaise: input.perAdditionalKmPartnerPayoutPaise ?? null,
        additionalSlabs: sortedSlabs,
        isActive: input.isActive,
        effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : null,
        version: nextVersion,
        updatedBy: new mongoose.Types.ObjectId(actorId),
        updatedAt: new Date(),
      };
      const updated = await Settings.findOneAndUpdate(
        { key: 'global' },
        { $set: { deliveryPricing: nextPricing }, $setOnInsert: { key: 'global' } },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true, session },
      );
      if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'Unable to save delivery pricing settings.');
      await AuditLog.create([{
        actorId,
        action: 'settings.delivery_pricing_updated',
        resourceType: 'settings',
        resourceId: String(updated.id),
        metadata: {
          previousVersion: previousPricing.version ?? 1,
          nextVersion,
          previous: previousPricing,
          next: nextPricing,
        },
      }], { session });
      return updated.deliveryPricing;
    });
  } finally {
    await session.endSession();
  }
  if (!savedPricing) throw new AppError(500, 'INTERNAL_ERROR', 'Unable to save delivery pricing settings.');
  sendData(res, savedPricing);
};

export const updateAdminSettings: RequestHandler = async (req, res) => {
  const input = settingsUpdateSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let settings;
  try {
    settings = await session.withTransaction(async () => {
      const existing = await Settings.findOne({ key: 'global' }).session(session).lean();
      const previousPricing = existing?.deliveryPricing ?? null;
      const updatePayload: Record<string, unknown> = { ...input };
      if (input.deliveryPricing) {
        const sortedSlabs = [...input.deliveryPricing.additionalSlabs].sort((a, b) => a.minDistanceKm - b.minDistanceKm);
        updatePayload.deliveryPricing = {
          baseDistanceKm: input.deliveryPricing.baseDistanceKm,
          baseCustomerFeePaise: input.deliveryPricing.baseCustomerFeePaise,
          basePartnerPayoutPaise: input.deliveryPricing.basePartnerPayoutPaise,
          perAdditionalKmCustomerFeePaise: input.deliveryPricing.perAdditionalKmCustomerFeePaise ?? null,
          perAdditionalKmPartnerPayoutPaise: input.deliveryPricing.perAdditionalKmPartnerPayoutPaise ?? null,
          additionalSlabs: sortedSlabs,
          isActive: input.deliveryPricing.isActive,
          effectiveFrom: input.deliveryPricing.effectiveFrom ? new Date(input.deliveryPricing.effectiveFrom) : null,
          version: (previousPricing?.version ?? 0) + 1,
          updatedBy: new mongoose.Types.ObjectId(actorId),
          updatedAt: new Date(),
        };
      }
      const updated = await Settings.findOneAndUpdate(
        { key: 'global' },
        { $set: updatePayload, $setOnInsert: { key: 'global' } },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true, session },
      );
      if (!updated) throw new AppError(500, 'INTERNAL_ERROR', 'Unable to save business settings.');
      await AuditLog.create([{
        actorId,
        action: input.deliveryPricing ? 'settings.delivery_pricing_updated' : 'settings.updated',
        resourceType: 'settings',
        resourceId: String(updated.id),
        metadata: {
          changedFields: Object.keys(input),
          ...(input.deliveryPricing
            ? { previousDeliveryPricing: previousPricing, nextDeliveryPricing: updatePayload.deliveryPricing }
            : {}),
        },
      }], { session });
      return updated;
    });
  } finally {
    await session.endSession();
  }
  if (!settings) throw new AppError(500, 'INTERNAL_ERROR', 'Unable to save business settings.');
  sendData(res, settings);
};
