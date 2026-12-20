import { randomBytes } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE } from '../../config/serviceability.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { InventoryAdjustment } from '../inventory/inventoryAdjustment.model.js';
import { Product } from '../catalog/product.model.js';
import {
  calculateSellerCommissionPaise,
  getCategoryCommissionDefinition,
  getEffectiveCommissionRates,
} from '../catalog/commissionRates.js';
import { resolveVariantPricePaise } from '../catalog/productVariants.js';
import { Settings } from '../settings/settings.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { Seller } from '../../models/Seller.js';
import { Order, type OrderRecord } from './order.model.js';
import { User } from '../auth/user.model.js';
import type { z } from 'zod';
import { createOrderSchema } from './order.schemas.js';
import { enqueueOrderStatusNotification } from '../notifications/orderNotification.service.js';
import { computeShopOperatingStatus } from '../catalog/shopStatus.js';
import { Cart } from '../cart/cart.model.js';
import { CustomerNotification } from '../notifications/customerNotification.model.js';
import {
  calculateCombinedDeliveryCharge,
  isValidCoordinatePair,
  resolveEffectiveDeliveryPricing,
  type DeliveryCalculationResult,
} from './deliveryPricing.service.js';
import { searchAddress } from '../auth/geocoding.service.js';

type Checkout = z.infer<typeof createOrderSchema>;

export const PARTNER_PAYOUT_FULFILMENT_STATUSES = [
  'delivered',
  'completed',
  'return_requested',
  'return_cancelled',
  'return_rejected',
  'return_accepted',
  'return_partner_assigned',
  'return_picked_up',
  'return_delivered_to_seller',
  'return_seller_refused',
  'ready_for_refund',
  'refund_completed',
] as const;

export function resolveOrderPartnerPayoutPaise(order: {
  deliveryPartnerPayoutPaise?: number | null | undefined;
  deliveryPricingSnapshot?: { deliveryPartnerPayoutPaise?: number | null | undefined } | null | undefined;
}): number {
  if (
    typeof order.deliveryPartnerPayoutPaise === 'number' &&
    Number.isFinite(order.deliveryPartnerPayoutPaise) &&
    order.deliveryPartnerPayoutPaise >= 0
  ) {
    return order.deliveryPartnerPayoutPaise;
  }
  const snapPayout = order.deliveryPricingSnapshot?.deliveryPartnerPayoutPaise;
  if (typeof snapPayout === 'number' && Number.isFinite(snapPayout) && snapPayout >= 0) {
    return snapPayout;
  }
  return 0;
}

export function computePartnerTripPayoutPaise(order: {
  deliveryPartnerPayoutPaise?: number | null | undefined;
  deliveryPricingSnapshot?: { deliveryPartnerPayoutPaise?: number | null | undefined } | null | undefined;
  fulfilmentStatus?: string | null | undefined;
}): number {
  const basePayout = resolveOrderPartnerPayoutPaise(order);
  const reverseBonus =
    order.fulfilmentStatus === 'return_delivered_to_seller' ||
    order.fulfilmentStatus === 'ready_for_refund' ||
    order.fulfilmentStatus === 'refund_completed'
      ? 3500
      : 0;
  return basePayout + reverseBonus;
}

function orderReference(): string {
  const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `QKY-${date}-${randomBytes(8).toString('hex').toUpperCase()}`;
}

async function reserveItem(
  item: Checkout['items'][number],
  actorId: string,
  session: ClientSession,
): Promise<{
  productName: string;
  imageUrl?: string;
  sellerId: string | null;
  unitPricePaise: number;
  variantAttributes: Map<string, string>;
  colorGroupId?: string;
  colorGroupName?: string;
  optionValue?: string;
  sku?: string;
  hsnCode?: string;
  gstRate?: number;
  categoryId?: string;
  subcategoryId?: string;
  returnAllowed: boolean;
  returnPolicyRuleVersion: string;
}> {
  const product = await Product.findOne({
    _id: item.productId,
    isActive: true,
    isArchived: false,
    status: { $nin: ['draft', 'inactive', 'archived'] },
    approvalStatus: 'approved',
    classificationStatus: 'classified',
    $or: [
      { isFoodProduct: false },
      { isFoodProduct: true, foodComplianceStatus: 'verified' },
    ],
  }).session(session);
  if (!product) throw new AppError(409, 'PRODUCT_UNAVAILABLE', 'A selected product is no longer available.');
  if (!product.sellerId) {
    throw new AppError(409, 'SELLER_NOT_FOUND', 'This product is not assigned to a seller yet.');
  }

  const hsnCode = product.hsnCode || '09024020';
  const gstRate = product.productGstRate ?? 0;

  if (product.variants.length > 0) {
    if (!item.variantId) throw new AppError(400, 'VARIANT_REQUIRED', 'Select an available product option.');
    const variant = product.variants.id(item.variantId);
    if (!variant || variant.isAvailable === false) {
      throw new AppError(409, 'VARIANT_UNAVAILABLE', 'A selected product option is no longer available.');
    }
    const update = await Product.updateOne(
      {
        _id: product._id,
        isActive: true,
        isArchived: false,
        status: { $nin: ['draft', 'inactive', 'archived'] },
        approvalStatus: 'approved',
        classificationStatus: 'classified',
        variants: { $elemMatch: { _id: item.variantId, isAvailable: { $ne: false }, stock: { $gte: item.quantity } } },
      },
      { $inc: { 'variants.$.stock': -item.quantity, 'variants.$.reservedStock': item.quantity } },
      { session },
    );
    if (update.modifiedCount !== 1) throw new AppError(409, 'INSUFFICIENT_STOCK', 'The selected product option has insufficient stock.');
    await InventoryAdjustment.create([{
      productId: product._id,
      variantId: variant._id,
      quantityChange: -item.quantity,
      reason: 'Order stock reservation',
      actorId,
    }], { session });
    const resolvedSku = variant.sku || product.masterSku || undefined;
    const primaryImageUrl = variant.imageUrls?.[0] || product.imageUrls?.[0] || undefined;
    const vAny = variant as any;
    const attrMap = variant.attributes instanceof Map ? variant.attributes : new Map(Object.entries(variant.attributes || {}));
    const resolvedColorGroupId = vAny.colorGroupId || undefined;
    const resolvedColorGroupName = vAny.colorGroupName || attrMap.get('Colour') || attrMap.get('Color') || undefined;
    const resolvedOptionValue = vAny.optionValue || attrMap.get('Size') || attrMap.get('Unit') || attrMap.get('Weight') || attrMap.get('Volume') || undefined;
    return {
      productName: product.name,
      ...(primaryImageUrl ? { imageUrl: primaryImageUrl } : {}),
      sellerId: product.sellerId ? product.sellerId.toString() : null,
      unitPricePaise: resolveVariantPricePaise(product.pricePaise, variant.pricePaise),
      variantAttributes: variant.attributes,
      ...(resolvedColorGroupId ? { colorGroupId: resolvedColorGroupId } : {}),
      ...(resolvedColorGroupName ? { colorGroupName: resolvedColorGroupName } : {}),
      ...(resolvedOptionValue ? { optionValue: resolvedOptionValue } : {}),
      ...(resolvedSku ? { sku: resolvedSku } : {}),
      hsnCode,
      gstRate,
      categoryId: product.categoryId || product.category,
      ...(product.subcategoryId ? { subcategoryId: product.subcategoryId } : {}),
      returnAllowed: Boolean(product.returnAllowed),
      returnPolicyRuleVersion: product.returnPolicyRuleVersion || 'v1.5',
    };
  }

  if (item.variantId) throw new AppError(400, 'VARIANT_INVALID', 'This product does not have selectable options.');
  const update = await Product.updateOne(
    { _id: product._id, isActive: true, isArchived: false, approvalStatus: 'approved', classificationStatus: 'classified', stock: { $gte: item.quantity } },
    { $inc: { stock: -item.quantity } },
    { session },
  );
  if (update.modifiedCount !== 1) throw new AppError(409, 'INSUFFICIENT_STOCK', 'A selected product has insufficient stock.');
  await InventoryAdjustment.create([{
    productId: product._id,
    quantityChange: -item.quantity,
    reason: 'Order stock reservation',
    actorId,
  }], { session });
  const primaryImageUrl = product.imageUrls?.[0] || undefined;
  return {
    productName: product.name,
    ...(primaryImageUrl ? { imageUrl: primaryImageUrl } : {}),
    sellerId: product.sellerId ? product.sellerId.toString() : null,
    unitPricePaise: product.pricePaise,
    variantAttributes: new Map(),
    ...(product.masterSku ? { sku: product.masterSku } : {}),
    hsnCode,
    gstRate,
    categoryId: product.categoryId || product.category,
    ...(product.subcategoryId ? { subcategoryId: product.subcategoryId } : {}),
    returnAllowed: Boolean(product.returnAllowed),
    returnPolicyRuleVersion: product.returnPolicyRuleVersion || 'v1.5',
  };
}

export async function createOrder(actorId: string, input: Checkout): Promise<{ order: mongoose.HydratedDocument<OrderRecord>; created: boolean }> {
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const existing = await Order.findOne({ customerId: actorId, idempotencyKey: input.idempotencyKey }).session(session);
      if (existing) {
        return { order: existing, created: false };
      }

      const settings = await Settings.findOne({ key: 'global' }).session(session);
      if (!settings) throw new AppError(503, 'CHECKOUT_NOT_CONFIGURED', 'Checkout is not configured yet.');
      const customer = await User.findById(actorId).select('phoneE164 phone name email role status').session(session);
      if (!customer || customer.status !== 'active') {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is unavailable.');
      }
      const resolvedCustomerPhone = (customer.phoneE164 || customer.phone || '').trim();
      if (customer.role === 'customer') {
        const isRealName = (val?: string | null) => {
          const t = (val || '').trim();
          return Boolean(t && !/^User \d{4}$/.test(t));
        };
        const candidateName = [customer.name, input.customerName, input.address?.name].find(isRealName)?.trim() || '';
        if (candidateName && !isRealName(customer.name)) {
          customer.name = candidateName;
          await customer.save({ session });
        }
        const hasRealName = isRealName(customer.name);
        const hasValidEmail = Boolean(customer.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim()));
        const missing: string[] = [];
        if (!hasRealName) missing.push('full name');
        if (!resolvedCustomerPhone) missing.push('verified mobile number');
        if (!hasValidEmail) missing.push('email address');
        if (missing.length > 0) {
          throw new AppError(
            409,
            'PROFILE_INCOMPLETE',
            `Please complete your mandatory profile details (${missing.join(', ')}) before purchasing.`,
          );
        }
      }
      if (resolvedCustomerPhone !== input.customerPhone) {
        throw new AppError(400, 'PHONE_MISMATCH', 'The order contact must match the verified account phone number.');
      }
      if (input.fulfilmentMethod === 'pickup' && !settings.pickupEnabled) {
        throw new AppError(400, 'FULFILMENT_UNAVAILABLE', 'Pickup is not currently available.');
      }
      if (input.fulfilmentMethod === 'delivery' && !settings.deliveryEnabled) {
        throw new AppError(400, 'FULFILMENT_UNAVAILABLE', 'Local delivery is not currently available.');
      }
      if ((input.paymentMethod === 'upi' && !settings.upiEnabled) ||
          (input.paymentMethod === 'cash' && !settings.cashEnabled)) {
        throw new AppError(400, 'PAYMENT_METHOD_UNAVAILABLE', 'The selected payment method is not currently available.');
      }

      const minLineSubtotalPaise = settings.minLineSubtotalPaise ?? 3000;

      let deliveryFeePaise = 0;
      let deliveryDistanceKm = 0;
      let deliveryPartnerPayoutPaise = 0;
      let deliveryCalc: DeliveryCalculationResult | null = null;
      if (input.fulfilmentMethod === 'delivery') {
        const address = input.address;
        if (!address) throw new AppError(400, 'ADDRESS_REQUIRED', 'A delivery address is required.');
        if (!isServiceablePincode(address.postalCode)) {
          throw new AppError(400, 'OUTSIDE_SERVICE_AREA', PINCODE_NOT_SERVICEABLE_MESSAGE);
        }
        const locality = settings.serviceableLocalities.find((candidate) =>
          candidate.name.toLocaleLowerCase() === address.locality.toLocaleLowerCase() &&
          candidate.postalCodes.includes(address.postalCode))
          || settings.serviceableLocalities.find((candidate) => candidate.postalCodes.includes(address.postalCode))
          || settings.serviceableLocalities.find((candidate) => candidate.name.toLocaleLowerCase() === (address.city || '').toLocaleLowerCase())
          || settings.serviceableLocalities[0];
        if (!locality && settings.serviceableLocalities.length > 0) {
          throw new AppError(400, 'OUTSIDE_SERVICE_AREA', PINCODE_NOT_SERVICEABLE_MESSAGE);
        }
      }

      const orderCreatedAt = new Date();
      const effectiveCommission = getEffectiveCommissionRates(settings, orderCreatedAt);
      const itemSnapshots: Array<{
        productId: string;
        sellerId?: string | null;
        variantId?: string;
        colorGroupId?: string;
        colorGroupName?: string;
        optionValue?: string;
        sku?: string;
        productName: string;
        imageUrl?: string;
        variantAttributes: Map<string, string>;
        unitPricePaise: number;
        quantity: number;
        lineTotalPaise: number;
        hsnCode?: string;
        gstRate?: number;
        cgstPaise?: number;
        sgstPaise?: number;
        igstPaise?: number;
        commissionCategoryKey: string;
        commissionRatePercent: number;
        commissionPaise: number;
        commissionRateVersion: number;
        commissionEffectiveFrom: Date | null;
        policySnapshot: {
          productId: string;
          categoryId?: string;
          subcategoryId?: string;
          returnAllowed: boolean;
          appliedRuleLevel: string;
          ruleVersion: string;
          returnWindowHours: number;
          complaintWindowHours: number;
          orderCreatedAt: Date;
        };
        itemStatus: 'pending_confirmation';
        stockRestored: boolean;
        itemStatusHistory: Array<{
          status: 'pending_confirmation';
          changedAt: Date;
          actorType: 'user';
          actorId: mongoose.Types.ObjectId;
          note: string;
        }>;
      }> = [];
      let subtotalPaise = 0;
      for (const item of input.items) {
        const reserved = await reserveItem(item, actorId, session);
        const lineTotalPaise = reserved.unitPricePaise * item.quantity;
        if (minLineSubtotalPaise > 0 && lineTotalPaise < minLineSubtotalPaise) {
          const minQty = Math.ceil(minLineSubtotalPaise / Math.max(reserved.unitPricePaise, 1));
          throw new AppError(
            400,
            'MIN_SUBTOTAL_NOT_MET',
            `${reserved.productName} requires a minimum quantity of ${minQty} (₹${(minLineSubtotalPaise / 100).toFixed(0)} minimum item subtotal).`,
          );
        }
        const commissionCategory = getCategoryCommissionDefinition(reserved.categoryId, reserved.subcategoryId);
        if (!commissionCategory) {
          throw new AppError(409, 'COMMISSION_RATE_NOT_CONFIGURED', 'A selected product has no configured commission category.');
        }
        const commissionRatePercent = effectiveCommission.rates[commissionCategory.key]!;
        subtotalPaise += lineTotalPaise;
        itemSnapshots.push({
          productId: item.productId,
          ...(reserved.sellerId ? { sellerId: reserved.sellerId } : { sellerId: null }),
          ...(item.variantId ? { variantId: item.variantId } : {}),
          ...(reserved.colorGroupId ? { colorGroupId: reserved.colorGroupId } : {}),
          ...(reserved.colorGroupName ? { colorGroupName: reserved.colorGroupName } : {}),
          ...(reserved.optionValue ? { optionValue: reserved.optionValue } : {}),
          ...(reserved.sku ? { sku: reserved.sku } : {}),
          productName: reserved.productName,
          ...(reserved.imageUrl ? { imageUrl: reserved.imageUrl } : {}),
          variantAttributes: reserved.variantAttributes,
          unitPricePaise: reserved.unitPricePaise,
          quantity: item.quantity,
          lineTotalPaise,
          commissionCategoryKey: commissionCategory.key,
          commissionRatePercent,
          commissionPaise: Math.round((lineTotalPaise * commissionRatePercent) / 100),
          commissionRateVersion: effectiveCommission.version,
          commissionEffectiveFrom: effectiveCommission.effectiveFrom,
          ...(reserved.hsnCode ? { hsnCode: reserved.hsnCode } : {}),
          ...(reserved.gstRate != null ? { gstRate: reserved.gstRate } : {}),
          policySnapshot: {
            productId: item.productId,
            ...(reserved.categoryId ? { categoryId: reserved.categoryId } : {}),
            ...(reserved.subcategoryId ? { subcategoryId: reserved.subcategoryId } : {}),
            returnAllowed: reserved.returnAllowed,
            appliedRuleLevel: 'product',
            ruleVersion: reserved.returnPolicyRuleVersion,
            returnWindowHours: 48,
            complaintWindowHours: 48,
            orderCreatedAt,
          },
          itemStatus: 'pending_confirmation' as const,
          stockRestored: false,
          itemStatusHistory: [
            {
              status: 'pending_confirmation' as const,
              changedAt: orderCreatedAt,
              actorType: 'user' as const,
              actorId: new mongoose.Types.ObjectId(actorId),
              note: 'Awaiting Seller availability confirmation.',
            },
          ],
        });
      }
      if (!Number.isSafeInteger(subtotalPaise + deliveryFeePaise)) {
        throw new AppError(400, 'INVALID_TOTAL', 'The order total exceeds the supported amount.');
      }

      const primarySellerId = itemSnapshots.find((item) => item.sellerId)?.sellerId;
      const sellerProfile = primarySellerId ? await Seller.findOne({ userId: primarySellerId }).session(session).lean() : null;
      const isSellerGst = Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin);

      // Re-populate exact item GST breakdown based on seller's registration
      for (const snap of itemSnapshots) {
        const effectiveGst = isSellerGst ? (snap.gstRate || 0) : 0;
        snap.gstRate = effectiveGst;
        if (isSellerGst && effectiveGst > 0) {
          const taxablePaise = Math.round(snap.lineTotalPaise / (1 + effectiveGst / 100));
          const totalGstPaise = snap.lineTotalPaise - taxablePaise;
          snap.cgstPaise = Math.round(totalGstPaise / 2);
          snap.sgstPaise = totalGstPaise - snap.cgstPaise;
          snap.igstPaise = 0;
        } else {
          snap.cgstPaise = 0;
          snap.sgstPaise = 0;
          snap.igstPaise = 0;
        }
      }

      let sellerPickup:
        | {
            sellerId: mongoose.Types.ObjectId;
            sellerName: string;
            ownerName?: string;
            phoneE164?: string;
            address: string;
            locality?: string;
            city: string;
            pincode?: string;
            latitude: number;
            longitude: number;
            hasGst?: boolean;
            taxType?: 'GSTIN' | 'ENROLMENT_ID';
            gstin?: string;
            enrolmentId?: string;
            panNumber?: string;
          }
        | undefined;
      if (primarySellerId) {
        const [sellerUser, sellerApp] = await Promise.all([
          User.findById(primarySellerId).select('name phoneE164 assignedCity currentLocation').session(session).lean(),
          SellerApplication.findOne({
            $or: [
              { sellerId: primarySellerId, status: 'approved' },
            ],
          }).sort({ reviewedAt: -1, createdAt: -1 }).session(session).lean(),
        ]);
        const fallbackApp = !sellerApp && sellerUser?.phoneE164
          ? await SellerApplication.findOne({ phoneE164: sellerUser.phoneE164, status: 'approved' })
            .sort({ reviewedAt: -1, createdAt: -1 })
            .session(session)
            .lean()
          : sellerApp;
        const resolvedPhone = fallbackApp?.phoneE164 || sellerUser?.phoneE164;
        const resolvedOwnerName =
          sellerProfile?.supplierDetails?.shgLeaderName
          || fallbackApp?.representative
          || sellerUser?.name
          || undefined;
        const resolvedShopAddress = sellerProfile?.pickupAddress
          ? [
              sellerProfile.pickupAddress.streetAddress,
              sellerProfile.pickupAddress.locality,
              sellerProfile.pickupAddress.city,
              sellerProfile.pickupAddress.state,
              sellerProfile.pickupAddress.pincode,
            ].filter(Boolean).join(', ')
          : fallbackApp?.registeredAddress || `${settings.city} Local Shop, ${settings.city}, ${settings.state}`;
        sellerPickup = {
          sellerId: new mongoose.Types.ObjectId(primarySellerId),
          sellerName:
            sellerProfile?.supplierDetails?.storeDisplayName
            || sellerProfile?.supplierDetails?.shgName
            || fallbackApp?.shgName
            || sellerUser?.name
            || fallbackApp?.representative
            || 'Quicky Local Shop',
          ...(resolvedOwnerName ? { ownerName: resolvedOwnerName } : {}),
          ...(resolvedPhone ? { phoneE164: resolvedPhone } : {}),
          address: resolvedShopAddress,
          ...(sellerProfile?.pickupAddress?.locality ? { locality: sellerProfile.pickupAddress.locality } : {}),
          city: sellerProfile?.pickupAddress?.city || fallbackApp?.city || sellerUser?.assignedCity || settings.city,
          ...(sellerProfile?.pickupAddress?.pincode ? { pincode: sellerProfile.pickupAddress.pincode } : {}),
          latitude: sellerProfile?.pickupAddress?.latitude ?? fallbackApp?.latitude ?? sellerUser?.currentLocation?.latitude ?? 23.8388,
          longitude: sellerProfile?.pickupAddress?.longitude ?? fallbackApp?.longitude ?? sellerUser?.currentLocation?.longitude ?? 79.4422,
          hasGst: isSellerGst,
          taxType: isSellerGst ? 'GSTIN' : 'ENROLMENT_ID',
          ...(isSellerGst ? { gstin: sellerProfile?.taxDetails?.gstin || '23AAAAA0000A1Z5' } : {}),
          ...(!isSellerGst ? { enrolmentId: sellerProfile?.taxDetails?.enrolmentId || 'ENR-MP-470661-0012' } : {}),
          panNumber: sellerProfile?.taxDetails?.panNumber || (sellerProfile?.taxDetails?.gstin ? sellerProfile.taxDetails.gstin.slice(2, 12) : 'AAAAA0000A'),
        };
      }

      // Resolve multi-seller pickup manifest (all distinct sellers contributing items)
      const uniqueSellerIds = Array.from(
        new Set(
          itemSnapshots
            .map((item) => item.sellerId?.toString())
            .filter((id): id is string => Boolean(id))
        )
      );

      const confirmationDeadlineAt = new Date(orderCreatedAt.getTime() + 10 * 60 * 1000);

      const pickupStops: Array<{
        stopIndex: number;
        sellerId: mongoose.Types.ObjectId;
        sellerName: string;
        ownerName?: string;
        phoneE164?: string;
        address: string;
        locality?: string;
        city: string;
        pincode?: string;
        latitude?: number;
        longitude?: number;
        items: Array<{
          productId?: mongoose.Types.ObjectId;
          variantId?: mongoose.Types.ObjectId;
          sku?: string;
          imageUrl?: string;
          variantAttributes?: Record<string, string>;
          productName: string;
          quantity: number;
        }>;
        pickedUp: boolean;
      }> = [];

      const subOrders: Array<{
        sellerId: mongoose.Types.ObjectId;
        sellerName: string;
        ownerName?: string;
        phoneE164?: string;
        shopAddress: string;
        locality?: string;
        city?: string;
        pincode?: string;
        latitude?: number;
        longitude?: number;
        subtotalPaise: number;
        itemCount: number;
        prepStatus: 'placed';
        confirmationDeadlineAt: Date;
      }> = [];

      for (let i = 0; i < uniqueSellerIds.length; i++) {
        const sId = uniqueSellerIds[i]!;
        const sObjId = new mongoose.Types.ObjectId(sId);
        const [sUser, sApp, sSeller]: [any, any, any] = await Promise.all([
          User.findById(sObjId).select('name phoneE164 assignedCity currentLocation').session(session).lean(),
          SellerApplication.findOne({ sellerId: sObjId, status: 'approved' })
            .sort({ reviewedAt: -1, createdAt: -1 })
            .session(session)
            .lean(),
          Seller.findOne({ userId: sObjId }).session(session).lean(),
        ]);

        // All-or-nothing check: block combined checkout if ANY participating shop is currently closed or suspended
        const shopStatus = computeShopOperatingStatus(sSeller?.operatingHours, sSeller?.status);
        if (!shopStatus.isOpen) {
          const closedShopName = sSeller?.supplierDetails?.storeDisplayName
            || sSeller?.supplierDetails?.shgName
            || sApp?.shgName
            || sUser?.name
            || 'A selected shop';
          throw new AppError(
            409,
            'SHOP_CLOSED',
            `${closedShopName} is currently closed (${shopStatus.closedReason || shopStatus.operatingHoursLabel}). Remove its items to complete checkout.`,
          );
        }

        const sFallbackApp: any = !sApp && sUser?.phoneE164
          ? await SellerApplication.findOne({ phoneE164: sUser.phoneE164, status: 'approved' })
            .sort({ reviewedAt: -1, createdAt: -1 })
            .session(session)
            .lean()
          : sApp;
        const sPhone = sFallbackApp?.phoneE164 || sUser?.phoneE164;
        const sOwnerName =
          sSeller?.supplierDetails?.shgLeaderName
          || sFallbackApp?.representative
          || sUser?.name
          || undefined;
        const sellerLineSnapshots = itemSnapshots.filter((item) => item.sellerId?.toString() === sId);
        const sellerItems = sellerLineSnapshots.map((item) => ({
          productId: new mongoose.Types.ObjectId(item.productId),
          ...(item.variantId ? { variantId: new mongoose.Types.ObjectId(item.variantId) } : {}),
          ...(item.sku ? { sku: item.sku } : {}),
          ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
          ...(item.variantAttributes ? { variantAttributes: Object.fromEntries(item.variantAttributes) } : {}),
          productName: item.productName,
          quantity: item.quantity,
        }));
        const sellerName = sSeller?.supplierDetails?.storeDisplayName
          || sSeller?.supplierDetails?.shgName
          || sFallbackApp?.shgName
          || sUser?.name
          || sFallbackApp?.representative
          || `Seller Hub ${i + 1}`;
        const shopAddress = sSeller?.pickupAddress
          ? [sSeller.pickupAddress.streetAddress, sSeller.pickupAddress.locality, sSeller.pickupAddress.city, sSeller.pickupAddress.state, sSeller.pickupAddress.pincode].filter(Boolean).join(', ')
          : (sFallbackApp?.registeredAddress || `${settings.city} Local Shop, ${settings.city}, ${settings.state}`);
        const shopCity = sSeller?.pickupAddress?.city || sFallbackApp?.city || sUser?.assignedCity || settings.city;
        const shopLocality = sSeller?.pickupAddress?.locality || undefined;
        const shopPincode = sSeller?.pickupAddress?.pincode || undefined;
        const resolvedLat = sSeller?.pickupAddress?.latitude ?? sFallbackApp?.latitude ?? sUser?.currentLocation?.latitude;
        const resolvedLng = sSeller?.pickupAddress?.longitude ?? sFallbackApp?.longitude ?? sUser?.currentLocation?.longitude;

        subOrders.push({
          sellerId: sObjId,
          sellerName,
          ...(sOwnerName ? { ownerName: sOwnerName } : {}),
          ...(sPhone ? { phoneE164: sPhone } : {}),
          shopAddress,
          ...(shopLocality ? { locality: shopLocality } : {}),
          city: shopCity,
          ...(shopPincode ? { pincode: shopPincode } : {}),
          ...(typeof resolvedLat === 'number' ? { latitude: resolvedLat } : {}),
          ...(typeof resolvedLng === 'number' ? { longitude: resolvedLng } : {}),
          subtotalPaise: sellerLineSnapshots.reduce((sum, line) => sum + line.lineTotalPaise, 0),
          itemCount: sellerLineSnapshots.reduce((sum, line) => sum + line.quantity, 0),
          prepStatus: 'placed',
          confirmationDeadlineAt,
        });

        pickupStops.push({
          stopIndex: i + 1,
          sellerId: sObjId,
          sellerName,
          ...(sOwnerName ? { ownerName: sOwnerName } : {}),
          ...(sPhone ? { phoneE164: sPhone } : {}),
          address: shopAddress,
          ...(shopLocality ? { locality: shopLocality } : {}),
          city: shopCity,
          ...(shopPincode ? { pincode: shopPincode } : {}),
          ...(typeof resolvedLat === 'number' ? { latitude: resolvedLat } : {}),
          ...(typeof resolvedLng === 'number' ? { longitude: resolvedLng } : {}),
          items: sellerItems,
          pickedUp: false,
        });
      }

      let resolvedCustomerLat = input.address?.latitude;
      let resolvedCustomerLng = input.address?.longitude;

      if (input.fulfilmentMethod === 'delivery') {
        if (!isValidCoordinatePair(resolvedCustomerLat, resolvedCustomerLng) && input.address) {
          const queries = [
            [input.address.addressLine1, input.address.area, input.address.locality, input.address.city, input.address.state, input.address.postalCode].filter(Boolean).join(', '),
            [input.address.locality, input.address.city || settings.city, input.address.state || settings.state, input.address.postalCode].filter(Boolean).join(', '),
            [input.address.city || settings.city, input.address.state || settings.state, input.address.postalCode].filter(Boolean).join(', '),
          ].filter((q, idx, arr) => q.length >= 3 && arr.indexOf(q) === idx);
          for (const q of queries) {
            try {
              const matches = await searchAddress(q);
              const first = matches[0];
              if (first && isValidCoordinatePair(first.latitude, first.longitude)) {
                resolvedCustomerLat = first.latitude;
                resolvedCustomerLng = first.longitude;
                break;
              }
            } catch {
              break;
            }
          }
        }

        deliveryCalc = calculateCombinedDeliveryCharge({
          customerLocation: {
            latitude: resolvedCustomerLat,
            longitude: resolvedCustomerLng,
          },
          shops: pickupStops.map((stop) => ({
            sellerId: stop.sellerId.toString(),
            sellerName: stop.sellerName,
            latitude: stop.latitude,
            longitude: stop.longitude,
          })),
          config: resolveEffectiveDeliveryPricing(settings.deliveryPricing),
        });
        if (
          input.expectedDeliveryFeePaise !== undefined &&
          input.expectedDeliveryFeePaise !== deliveryCalc.customerDeliveryFeePaise
        ) {
          throw new AppError(
            409,
            'DELIVERY_CHARGE_CHANGED',
            'Delivery charges were updated based on your latest address, cart, or active delivery pricing rules. Please review the refreshed total before placing your order.',
          );
        }
        deliveryDistanceKm = deliveryCalc.farthestShopDistanceKm;
        deliveryFeePaise = deliveryCalc.customerDeliveryFeePaise;
        deliveryPartnerPayoutPaise = deliveryCalc.deliveryPartnerPayoutPaise;
      }

      if (!Number.isSafeInteger(subtotalPaise + deliveryFeePaise)) {
        throw new AppError(400, 'INVALID_TOTAL', 'The order total exceeds the supported amount.');
      }

      const [order] = await Order.create([{
        orderReference: orderReference(),
        idempotencyKey: input.idempotencyKey,
        customerId: actorId,
        customerName: input.customerName,
        customerPhoneE164: input.customerPhone,
        ...(input.deliveryInstructions ? { deliveryInstructions: input.deliveryInstructions } : {}),
        ...(sellerPickup ? { sellerPickup } : {}),
        subOrders,
        pickupStops,
        ...(input.fulfilmentMethod === 'delivery' && input.address ? {
          address: {
            name: input.address.name,
            phoneE164: input.address.phone,
            addressLine1: input.address.addressLine1 || [input.address.houseNumber, input.address.street, input.address.area].filter(Boolean).join(', '),
            ...(input.address.addressLine2 ? { addressLine2: input.address.addressLine2 } : {}),
            locality: settings.serviceableLocalities.find((candidate) =>
              candidate.name.toLocaleLowerCase() === input.address?.locality.toLocaleLowerCase() &&
              candidate.postalCodes.includes(input.address.postalCode))?.name ?? input.address.locality,
            city: settings.city,
            state: settings.state,
            postalCode: input.address.postalCode,
            ...(input.address.houseNumber ? { houseNumber: input.address.houseNumber } : {}),
            ...(input.address.street ? { street: input.address.street } : {}),
            ...(input.address.area ? { area: input.address.area } : {}),
            ...(input.address.landmark ? { landmark: input.address.landmark } : {}),
            ...(input.address.villageOrCity ? { villageOrCity: input.address.villageOrCity } : {}),
            ...(input.address.district ? { district: input.address.district } : {}),
            ...(resolvedCustomerLat !== undefined && resolvedCustomerLng !== undefined
              ? { latitude: resolvedCustomerLat, longitude: resolvedCustomerLng }
              : {}),
            ...(input.address.locationAccuracyMeters !== undefined
              ? { locationAccuracyMeters: input.address.locationAccuracyMeters }
              : {}),
            ...(input.address.deliveryInstructions ? { deliveryInstructions: input.address.deliveryInstructions } : {}),
            formattedAddress: [
              input.address.houseNumber,
              input.address.street,
              input.address.area,
              input.address.landmark ? `Near ${input.address.landmark}` : undefined,
              input.address.villageOrCity,
              input.address.district,
              input.address.city && input.address.city.toLocaleLowerCase() !== settings.city.toLocaleLowerCase()
                ? input.address.city
                : undefined,
              input.address.state && input.address.state.toLocaleLowerCase() !== settings.state.toLocaleLowerCase()
                ? input.address.state
                : settings.state,
              input.address.postalCode,
            ].filter(Boolean).join(', '),
          },
        } : {}),
        fulfilmentMethod: input.fulfilmentMethod,
        items: itemSnapshots,
        subtotalPaise,
        originalSubtotalPaise: subtotalPaise,
        rejectedItemsSubtotalPaise: 0,
        deliveryFeePaise,
        deliveryDistanceKm,
        deliveryPartnerPayoutPaise,
        ...(deliveryCalc ? {
          deliveryPricingSnapshot: {
            farthestShopDistanceKm: deliveryCalc.farthestShopDistanceKm,
            farthestShopSellerId: new mongoose.Types.ObjectId(deliveryCalc.farthestShopSellerId),
            ...(deliveryCalc.farthestShopName ? { farthestShopName: deliveryCalc.farthestShopName } : {}),
            shopCount: deliveryCalc.shopCount,
            applicableSlabLabel: deliveryCalc.applicableSlab.label,
            applicableSlabType: deliveryCalc.applicableSlab.type,
            slabMinDistanceKm: deliveryCalc.applicableSlab.minDistanceKm,
            slabMaxDistanceKm: deliveryCalc.applicableSlab.maxDistanceKm,
            customerDeliveryFeePaise: deliveryCalc.customerDeliveryFeePaise,
            deliveryPartnerPayoutPaise: deliveryCalc.deliveryPartnerPayoutPaise,
            configVersion: deliveryCalc.configVersion,
            configEffectiveFrom: deliveryCalc.configEffectiveFrom ? new Date(deliveryCalc.configEffectiveFrom) : null,
            calculatedAt: new Date(deliveryCalc.calculatedAt),
          },
        } : {}),
        totalPaise: subtotalPaise + deliveryFeePaise,
        originalTotalPaise: subtotalPaise + deliveryFeePaise,
        confirmationDeadlineAt,
        ...(settings.stockReservationHours
          ? { reservationExpiresAt: new Date(Date.now() + settings.stockReservationHours * 60 * 60 * 1000) }
          : {}),
        paymentMethod: input.paymentMethod,
        // Online Razorpay & COD/Doorstep UPI remain pending_verification until server-side Razorpay signature/webhook or doorstep collection confirms payment
        paymentStatus: input.paymentMethod === 'razorpay' || input.paymentMethod === 'cash' || input.paymentMethod === 'doorstep_upi'
          ? 'pending_verification'
          : 'confirmed',
        fulfilmentStatus: 'placed',
        statusHistory: [{
          status: 'placed',
          changedAt: new Date(),
          actorType: 'user',
          actorId,
          note: 'Order Confirmed — sent to Seller dashboard for preparation.',
        }],
        paymentEvents: [{ status: 'pending_verification', actorId, note: 'Order placed' }],
      }], { session });
      if (!order) throw new AppError(500, 'INTERNAL_ERROR', 'The order could not be created.');
      await enqueueOrderStatusNotification(order, 'placed', session);
      await CustomerNotification.create([{
        userId: actorId,
        category: 'order',
        title: 'Order Placed',
        body: `Your Quicky order ${order.orderReference} (${order.items.length} item${order.items.length > 1 ? 's' : ''}) has been placed.`,
        orderId: order._id,
        orderReference: order.orderReference,
      }], { session });
      // Clear ordered items from server-persisted cart if present
      const orderedProductIds = input.items.map((i) => new mongoose.Types.ObjectId(i.productId));
      await Cart.updateOne(
        { userId: actorId },
        { $pull: { items: { productId: { $in: orderedProductIds } } } },
        { session },
      );
      await AuditLog.create([{
        actorId,
        action: 'order.placed',
        resourceType: 'order',
        resourceId: order.id,
        metadata: { orderReference: order.orderReference, itemCount: order.items.length },
      }], { session });
      return { order, created: true };
    });
    if (!result) throw new AppError(500, 'INTERNAL_ERROR', 'The order could not be created.');
    return result;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await Order.findOne({ customerId: actorId, idempotencyKey: input.idempotencyKey });
      if (existing) return { order: existing, created: false };
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}
