import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AuditLog } from '../audit/auditLog.model.js';
import { CityAdminProductFlag } from '../cityAdmin/cityAdminProductFlag.model.js';
import { User } from '../auth/user.model.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { Order } from '../orders/order.model.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { Seller } from '../../models/Seller.js';
import { Settings } from '../settings/settings.model.js';
import { calculateProductFinancials, FIVE_LAKH_THRESHOLD_PAISE, getIndianFinancialYearBounds } from './pricingTaxEngine.js';
import { getCategoryCommissionDefinition, getEffectiveCommissionRates } from './commissionRates.js';
import { generateIndianBarcode, generateMasterSku, generateVariantSku } from './skuGenerator.js';
import { MASTER_PRODUCT_CATALOG } from './masterProductCatalog.js';
import { resolveSellerHsnCode } from './hsnCode.js';
import { categoryMaster, detectFoodProduct, getCategoryHierarchy, getCategorySelection, isKnownProductType } from './categoryMaster.js';
import { Product } from './product.model.js';
import { ShopNotifyRequest } from './shopNotify.model.js';
import { computeShopOperatingStatus } from './shopStatus.js';
import { QUICKY_CATEGORIES, getQuickyCategoryById } from './quickyCategories.js';
import { haversineDistanceKm } from '../orders/order.transitions.js';
import { bestSellerQuerySchema, bulkProductActionSchema, idParamsSchema, productCreateSchema, productListQuerySchema, productUpdateSchema, sellerProductCreateSchema, slugParamsSchema } from './product.schemas.js';
import { assertSellerUniqueSkus, makeUniqueSkuInSet } from './productVariants.js';
import { generateCatalogueExportBuffer } from './bulkImport.service.js';

const publishedProductFilter = {
  isActive: true,
  isArchived: false,
  status: { $nin: ['draft', 'inactive', 'archived'] as ('draft' | 'inactive' | 'archived')[] },
  approvalStatus: 'approved' as const,
  classificationStatus: 'classified' as const,
  $or: [
    { isFoodProduct: { $ne: true } },
    { isFoodProduct: true, foodComplianceStatus: 'verified' as const },
  ],
};

const productSorts = {
  nearby: { createdAt: -1, _id: -1 },
  newest: { createdAt: -1, _id: -1 },
  price_asc: { pricePaise: 1, _id: 1 },
  price_desc: { pricePaise: -1, _id: -1 },
} as const;

type SellerLinkedProduct = {
  _id: unknown;
  sellerId?: unknown;
  pricePaise?: number;
  minOrderQuantity?: number;
  stock?: number;
  variants?: Array<{ stock?: number }>;
  [key: string]: unknown;
};

type LocationContext = {
  lat?: number | undefined;
  lng?: number | undefined;
};

type EnrichedShopFields = {
  totalStock: number;
  isOutOfStock: boolean;
  effectiveMinQuantity: number;
  productId: string;
  sellerName: string | null;
  shopName: string | null;
  shopLocality: string | null;
  shopCity: string | null;
  shopLatitude: number | null;
  shopLongitude: number | null;
  distanceKm: number | null;
  isShopOpen: boolean;
  nextOpenTime: string | null;
  operatingHoursLabel: string;
  shopClosedReason?: string;
};

const MIN_LINE_SUBTOTAL_PAISE = 3000;

function compactDataImageList(productId: string, urls: unknown, variantIdx?: number): string[] {
  if (!Array.isArray(urls)) return [];
  return urls
    .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    .map((url, idx) => {
      if (!url.trim().startsWith('data:')) return url;
      const vPart = variantIdx !== undefined ? `&vi=${variantIdx}` : '';
      return `/api/v1/products/${encodeURIComponent(productId)}/image?i=${idx}${vPart}`;
    });
}

function compactProductListImages<T extends SellerLinkedProduct>(product: T): T {
  const pid = String(product._id ?? '');
  if (!pid) return product;
  const imageUrls = compactDataImageList(pid, product.imageUrls);
  const variants = Array.isArray(product.variants)
    ? product.variants.map((v, vIdx) => ({
        ...v,
        ...('imageUrls' in v ? { imageUrls: compactDataImageList(pid, (v as { imageUrls?: unknown }).imageUrls, vIdx) } : {}),
      }))
    : product.variants;
  return {
    ...product,
    imageUrls,
    ...(variants !== undefined ? { variants } : {}),
  };
}

async function computeSellerDistanceMap(sellerIds: string[], loc?: LocationContext): Promise<Map<string, number | null>> {
  const distances = new Map<string, number | null>();
  if (!sellerIds.length || loc?.lat === undefined || loc?.lng === undefined) return distances;

  const [users, sellerDocs] = await Promise.all([
    User.find({ _id: { $in: sellerIds } }).select('phoneE164 currentLocation').lean(),
    Seller.find({ userId: { $in: sellerIds } }).select('userId pickupAddress').lean(),
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const sellerDocByUserId = new Map(sellerDocs.map((s) => [String(s.userId), s]));
  const phoneNumbers = users.map((u) => u.phoneE164);
  const applications = await SellerApplication.find({
    status: 'approved',
    $or: [
      { sellerId: { $in: sellerIds } },
      { phoneE164: { $in: phoneNumbers } },
    ],
  }).select('sellerId phoneE164 latitude longitude').sort({ reviewedAt: -1 }).lean();
  const appBySellerId = new Map<string, (typeof applications)[number]>();
  const sellerIdByPhone = new Map(users.map((u) => [u.phoneE164, String(u._id)]));
  for (const app of applications) {
    const sid = app.sellerId ? String(app.sellerId) : sellerIdByPhone.get(app.phoneE164);
    if (sid && !appBySellerId.has(sid)) appBySellerId.set(sid, app);
  }

  for (const sid of sellerIds) {
    const u = userById.get(sid);
    const s = sellerDocByUserId.get(sid);
    const app = appBySellerId.get(sid);
    const shopLat = s?.pickupAddress?.latitude ?? app?.latitude ?? u?.currentLocation?.latitude ?? null;
    const shopLng = s?.pickupAddress?.longitude ?? app?.longitude ?? u?.currentLocation?.longitude ?? null;
    distances.set(
      sid,
      shopLat !== null && shopLng !== null
        ? Math.round(haversineDistanceKm(loc.lat, loc.lng, shopLat, shopLng) * 10) / 10
        : null,
    );
  }
  return distances;
}

async function addPublicSellerNames<T extends SellerLinkedProduct>(products: T[], loc?: LocationContext): Promise<Array<T & EnrichedShopFields>> {
  const sellerIds = [...new Set(products.flatMap((product) => product.sellerId ? [String(product.sellerId)] : []))];
  const computeStockFields = (product: T) => {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const totalStock = variants.length > 0
      ? variants.reduce((sum, v) => sum + ((v as { isAvailable?: boolean }).isAvailable === false ? 0 : Math.max(0, Number(v.stock ?? 0))), 0)
      : Math.max(0, Number(product.stock ?? 0));
    const unitPrice = Math.max(1, Number(product.pricePaise ?? 1));
    const effectiveMinQuantity = Math.max(1, Math.ceil(MIN_LINE_SUBTOTAL_PAISE / unitPrice));
    return {
      totalStock,
      isOutOfStock: totalStock <= 0,
      effectiveMinQuantity,
    };
  };

  if (!sellerIds.length) {
    return products.map((product) => ({
      ...product,
      ...computeStockFields(product),
      productId: String(product._id),
      sellerName: null,
      shopName: null,
      shopLocality: null,
      shopCity: null,
      shopLatitude: null,
      shopLongitude: null,
      distanceKm: null,
      isShopOpen: true,
      nextOpenTime: null,
      operatingHoursLabel: '09:30 AM – 08:30 PM',
    }));
  }

  const [users, sellerDocs] = await Promise.all([
    User.find({ _id: { $in: sellerIds } }).select('name phoneE164 assignedCity currentLocation').lean(),
    Seller.find({ userId: { $in: sellerIds } })
      .select('userId status pickupAddress supplierDetails operatingHours')
      .lean(),
  ]);
  const userById = new Map(users.map((seller) => [String(seller._id), seller]));
  const sellerDocByUserId = new Map(sellerDocs.map((s) => [String(s.userId), s]));
  const phoneNumbers = users.map((seller) => seller.phoneE164);
  const applications = await SellerApplication.find({
    status: 'approved',
    $or: [
      { sellerId: { $in: sellerIds } },
      { phoneE164: { $in: phoneNumbers } },
    ],
  }).select('sellerId phoneE164 shgName registeredAddress city latitude longitude').sort({ reviewedAt: -1 }).lean();
  const appBySellerId = new Map<string, (typeof applications)[number]>();
  const sellerIdByPhone = new Map(users.map((seller) => [seller.phoneE164, String(seller._id)]));
  for (const application of applications) {
    const sid = application.sellerId ? String(application.sellerId) : sellerIdByPhone.get(application.phoneE164);
    if (sid && !appBySellerId.has(sid)) appBySellerId.set(sid, application);
  }

  return products.map((product) => {
    const sellerId = product.sellerId ? String(product.sellerId) : null;
    const user = sellerId ? userById.get(sellerId) : undefined;
    const sellerDoc = sellerId ? sellerDocByUserId.get(sellerId) : undefined;
    const app = sellerId ? appBySellerId.get(sellerId) : undefined;

    const shopName = sellerId
      ? (sellerDoc?.supplierDetails?.storeDisplayName
          || sellerDoc?.supplierDetails?.shgName
          || app?.shgName
          || user?.name
          || null)
      : null;
    const shopLocality = sellerDoc?.pickupAddress?.locality || app?.registeredAddress || null;
    const shopCity = sellerDoc?.pickupAddress?.city || app?.city || user?.assignedCity || null;
    const shopLatitude = sellerDoc?.pickupAddress?.latitude ?? app?.latitude ?? user?.currentLocation?.latitude ?? null;
    const shopLongitude = sellerDoc?.pickupAddress?.longitude ?? app?.longitude ?? user?.currentLocation?.longitude ?? null;
    const distanceKm = (loc?.lat !== undefined && loc?.lng !== undefined && shopLatitude !== null && shopLongitude !== null)
      ? Math.round(haversineDistanceKm(loc.lat, loc.lng, shopLatitude, shopLongitude) * 10) / 10
      : null;
    const shopStatus = computeShopOperatingStatus(sellerDoc?.operatingHours, sellerDoc?.status);

    return {
      ...product,
      ...computeStockFields(product),
      productId: String(product._id),
      sellerName: shopName,
      shopName,
      shopLocality,
      shopCity,
      shopLatitude,
      shopLongitude,
      distanceKm,
      isShopOpen: shopStatus.isOpen,
      nextOpenTime: shopStatus.nextOpenTime,
      operatingHoursLabel: shopStatus.operatingHoursLabel,
      ...(shopStatus.closedReason ? { shopClosedReason: shopStatus.closedReason } : {}),
    };
  });
}

async function resolveVerifiedSellerFssai(sellerId: string | mongoose.Types.ObjectId | null | undefined, session?: mongoose.ClientSession): Promise<string | null> {
  if (!sellerId) return null;
  const seller = await User.findById(sellerId).select('phoneE164').session(session ?? null).lean();
  const appQuery = SellerApplication.findOne({
    $or: [
      { sellerId },
      ...(seller?.phoneE164 ? [{ phoneE164: seller.phoneE164 }] : []),
    ],
    status: 'approved',
    fssaiStatus: 'verified',
    fssaiRegistrationNumber: /^\d{14}$/,
  }).select('fssaiRegistrationNumber');
  if (session) appQuery.session(session);
  const application = await appQuery.lean();
  if (application?.fssaiRegistrationNumber && /^\d{14}$/.test(application.fssaiRegistrationNumber)) {
    return application.fssaiRegistrationNumber;
  }
  const sellerProfileQuery = Seller.findOne({
    userId: sellerId,
    'supplierDetails.fssaiNumber': /^\d{14}$/,
  }).select('supplierDetails.fssaiNumber');
  if (session) sellerProfileQuery.session(session);
  const sellerProfile = await sellerProfileQuery.lean();
  const profileFssai = sellerProfile?.supplierDetails?.fssaiNumber?.trim();
  return profileFssai && /^\d{14}$/.test(profileFssai) ? profileFssai : null;
}

async function isFoodSellerVerified(sellerId: string | mongoose.Types.ObjectId | null | undefined, session?: mongoose.ClientSession): Promise<boolean> {
  return Boolean(await resolveVerifiedSellerFssai(sellerId, session));
}

async function syncSellerFssaiNumber(sellerId: string, fssaiNumber: string, session: mongoose.ClientSession): Promise<void> {
  const sellerObjectId = new mongoose.Types.ObjectId(sellerId);
  await Promise.all([
    Seller.updateOne(
      { userId: sellerObjectId },
      { $set: { 'supplierDetails.fssaiNumber': fssaiNumber, 'supplierDetails.isFoodSeller': true } },
    ).session(session),
    SellerApplication.updateOne(
      { sellerId: sellerObjectId },
      { $set: { fssaiRegistrationNumber: fssaiNumber, fssaiStatus: 'verified' } },
    ).session(session),
  ]);
}

async function resolveUniqueProductSlug(baseSlug: string, session?: mongoose.ClientSession, excludeId?: string): Promise<string> {
  const normalizedBase = baseSlug.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
  let candidate = normalizedBase.slice(0, 180);
  let counter = 2;
  while (true) {
    const filter: Record<string, unknown> = { slug: candidate };
    if (excludeId) filter._id = { $ne: excludeId };
    const query = Product.findOne(filter).select('_id');
    if (session) query.session(session);
    const existing = await query.lean();
    if (!existing) return candidate;
    const suffix = `-${counter}`;
    candidate = `${normalizedBase.slice(0, Math.max(1, 180 - suffix.length)).replace(/-+$/, '')}${suffix}`;
    counter += 1;
  }
}

function assertFoodPublicationAllowed(isFoodProduct: boolean, foodComplianceStatus: string, isActive: boolean): void {
  if (isActive && isFoodProduct && foodComplianceStatus !== 'verified') {
    throw new AppError(409, 'FSSAI_VERIFICATION_REQUIRED', 'Verify the seller’s FSSAI details before publishing a food product.');
  }
}

export const listProducts: RequestHandler = async (req, res) => {
  const query = productListQuerySchema.parse(req.query);
  const escapedQ = query.q ? query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';

  const andClauses: Record<string, unknown>[] = [publishedProductFilter];
  if (query.categoryId) andClauses.push({ categoryId: query.categoryId });
  if (query.subcategoryId) andClauses.push({ subcategoryId: query.subcategoryId });
  if (query.sellerId) andClauses.push({ sellerId: new mongoose.Types.ObjectId(query.sellerId) });

  if (query.quickyCategory) {
    const qc = getQuickyCategoryById(query.quickyCategory);
    if (!qc) {
      sendPage(res, [], query.page, query.limit, 0);
      return;
    }
    const catOr: Record<string, unknown>[] = [{ categoryId: { $in: qc.mappedCategoryIds } }];
    if (qc.mappedSubcategoryIds?.length) {
      catOr.push({ subcategoryId: { $in: qc.mappedSubcategoryIds } });
    }
    andClauses.push({ $or: catOr });
  }

  if (escapedQ) {
    const regex = new RegExp(escapedQ, 'i');
    const [matchedSellers, matchedApps, matchedUsers] = await Promise.all([
      Seller.find({
        $or: [
          { 'supplierDetails.storeDisplayName': regex },
          { 'supplierDetails.shgName': regex },
          { 'taxDetails.businessName': regex },
        ],
      }).select('userId').lean(),
      SellerApplication.find({ status: 'approved', shgName: regex }).select('sellerId').lean(),
      User.find({ role: 'seller', name: regex }).select('_id').lean(),
    ]);
    const matchedSellerIds = [
      ...matchedSellers.map((s) => s.userId),
      ...matchedApps.flatMap((a) => (a.sellerId ? [a.sellerId] : [])),
      ...matchedUsers.map((u) => u._id),
    ];
    andClauses.push({
      $or: [
        { name: { $regex: escapedQ, $options: 'i' } },
        { brand: { $regex: escapedQ, $options: 'i' } },
        { productType: { $regex: escapedQ, $options: 'i' } },
        { description: { $regex: escapedQ, $options: 'i' } },
        { categoryName: { $regex: escapedQ, $options: 'i' } },
        { subcategoryName: { $regex: escapedQ, $options: 'i' } },
        { masterSku: { $regex: escapedQ, $options: 'i' } },
        { barcode: { $regex: escapedQ, $options: 'i' } },
        { hsnCode: { $regex: escapedQ, $options: 'i' } },
        { 'variants.sku': { $regex: escapedQ, $options: 'i' } },
        ...(matchedSellerIds.length ? [{ sellerId: { $in: matchedSellerIds } }] : []),
      ],
    });
  }

  const filter = andClauses.length === 1 ? andClauses[0]! : { $and: andClauses };
  const projection = 'sellerId productGroupId name slug brand description specifications variationAttributes useVariantPricing shippingWeightGrams shippingDimensionsCm category categoryId categoryName subcategoryId subcategoryName productType isFoodProduct returnAllowed returnPolicyRuleVersion pricePaise printedUnitMrpPaise minOrderQuantity masterSku barcode hsnCode productGstRate taxLedgerSnapshot imageUrls variants batches stock createdAt';
  const loc: LocationContext = {
    ...(query.lat !== undefined ? { lat: query.lat } : {}),
    ...(query.lng !== undefined ? { lng: query.lng } : {}),
  };

  const needsInMemoryGeoSortOrFilter =
    query.sort === 'nearby' || (query.browseMode === 'my_area' && Boolean(query.locality || (query.lat !== undefined && query.lng !== undefined)));

  if (!needsInMemoryGeoSortOrFilter) {
    const [products, total] = await Promise.all([
      Product.find(filter)
        .select(projection)
        .sort(productSorts[query.sort])
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<SellerLinkedProduct[]>(),
      Product.countDocuments(filter),
    ]);
    const enriched = await addPublicSellerNames(products, loc);
    sendPage(res, enriched.map(compactProductListImages), query.page, query.limit, total);
    return;
  }

  // Two-phase geo filter/sort: fetch only lightweight metadata first (never pull 500x base64 images over Atlas)
  const lightProducts = await Product.find(filter)
    .select('_id sellerId pricePaise createdAt')
    .sort(productSorts[query.sort])
    .limit(500)
    .lean<SellerLinkedProduct[]>();

  const uniqueSellerIds = [...new Set(lightProducts.flatMap((p) => (p.sellerId ? [String(p.sellerId)] : [])))];
  const distanceBySellerId = await computeSellerDistanceMap(uniqueSellerIds, loc);

  let candidates = lightProducts.map((p) => ({
    ...p,
    distanceKm: p.sellerId ? (distanceBySellerId.get(String(p.sellerId)) ?? null) : null,
  }));

  if (query.browseMode === 'my_area') {
    const hasCoords = query.lat !== undefined && query.lng !== undefined;
    candidates = candidates.filter((item) => {
      if (hasCoords && item.distanceKm !== null) {
        return item.distanceKm <= query.radiusKm;
      }
      // Keep approved local-city sellers whose GPS coordinates have not been pinned yet
      // instead of silently hiding their approved products in My Area mode.
      return true;
    });
  }

  if (query.sort === 'nearby') {
    candidates.sort((a, b) => {
      const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
      const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return Number(a.pricePaise ?? 0) - Number(b.pricePaise ?? 0);
    });
  } else if (query.sort === 'price_asc') {
    candidates.sort((a, b) => Number(a.pricePaise ?? 0) - Number(b.pricePaise ?? 0));
  } else if (query.sort === 'price_desc') {
    candidates.sort((a, b) => Number(b.pricePaise ?? 0) - Number(a.pricePaise ?? 0));
  }

  const total = candidates.length;
  const start = (query.page - 1) * query.limit;
  const pageIds = candidates.slice(start, start + query.limit).map((item) => item._id);

  if (!pageIds.length) {
    sendPage(res, [], query.page, query.limit, total);
    return;
  }

  const fullPageProducts = await Product.find({ _id: { $in: pageIds } })
    .select(projection)
    .lean<SellerLinkedProduct[]>();
  const productById = new Map(fullPageProducts.map((p) => [String(p._id), p]));
  const orderedPage = pageIds
    .map((id) => productById.get(String(id)))
    .filter((p): p is SellerLinkedProduct => Boolean(p));

  const enrichedPage = await addPublicSellerNames(orderedPage, loc);
  sendPage(res, enrichedPage.map(compactProductListImages), query.page, query.limit, total);
};

export const listBestSellingProducts: RequestHandler = async (req, res) => {
  const { limit } = bestSellerQuerySchema.parse(req.query);
  const bestSellers = await Order.aggregate<SellerLinkedProduct>([
    { $match: { paymentStatus: 'confirmed', fulfilmentStatus: { $ne: 'cancelled' } } },
    { $unwind: '$items' },
    { $group: { _id: '$items.productId', unitsPurchased: { $sum: '$items.quantity' } } },
    { $sort: { unitsPurchased: -1, _id: 1 } },
    {
      $lookup: {
        from: Product.collection.name,
        localField: '_id',
        foreignField: '_id',
        as: 'product',
      },
    },
    { $unwind: '$product' },
    {
      $match: {
        'product.isActive': true,
        'product.isArchived': false,
        'product.approvalStatus': 'approved',
        'product.classificationStatus': 'classified',
        $or: [
          { 'product.isFoodProduct': false },
          { 'product.isFoodProduct': true, 'product.foodComplianceStatus': 'verified' },
        ],
      },
    },
    {
      $project: {
        _id: '$product._id',
        sellerId: '$product.sellerId',
        name: '$product.name',
        slug: '$product.slug',
        description: '$product.description',
        category: '$product.category',
        categoryId: '$product.categoryId',
        categoryName: '$product.categoryName',
        subcategoryId: '$product.subcategoryId',
        subcategoryName: '$product.subcategoryName',
        productType: '$product.productType',
        isFoodProduct: '$product.isFoodProduct',
        pricePaise: '$product.pricePaise',
        imageUrls: '$product.imageUrls',
        variants: '$product.variants',
        stock: '$product.stock',
      },
    },
    { $limit: limit },
  ]);
  const remaining = limit - bestSellers.length;
  const recentProducts = remaining > 0
    ? await Product.find({
      ...publishedProductFilter,
      ...(bestSellers.length ? { _id: { $nin: bestSellers.map((product) => product._id) } } : {}),
    })
      .select('sellerId name slug description category categoryId categoryName subcategoryId subcategoryName productType isFoodProduct pricePaise imageUrls variants stock')
      .sort({ createdAt: -1, _id: -1 })
      .limit(remaining)
      .lean<SellerLinkedProduct[]>()
    : [];
  const enrichedBest = await addPublicSellerNames([...bestSellers, ...recentProducts]);
  sendData(res, enrichedBest.map(compactProductListImages));
};

export const getProductImageController: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const idx = Math.max(0, Number.parseInt(String(req.query.i ?? '0'), 10) || 0);
  const viRaw = req.query.vi;
  const variantIdx = viRaw !== undefined ? Number.parseInt(String(viRaw), 10) : undefined;

  const product = await Product.findById(id).select('imageUrls variants.imageUrls').lean();
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Product image not found.');
  }

  const rawUrl = variantIdx !== undefined && Number.isFinite(variantIdx) && variantIdx >= 0
    ? product.variants?.[variantIdx]?.imageUrls?.[idx]
    : product.imageUrls?.[idx];

  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new AppError(404, 'NOT_FOUND', 'Product image not found.');
  }

  const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(rawUrl.trim());
  if (dataMatch?.[1] && dataMatch[2]) {
    const buf = Buffer.from(dataMatch[2], 'base64');
    res.setHeader('Content-Type', dataMatch[1]);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buf);
    return;
  }

  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('/')) {
    res.redirect(302, rawUrl);
    return;
  }

  throw new AppError(404, 'NOT_FOUND', 'Product image format unsupported.');
};

export const getProductBySlug: RequestHandler = async (req, res) => {
  const { slug } = slugParamsSchema.parse(req.params);
  const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
  const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
  const loc: LocationContext = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : {};
  const product = await Product.findOne({ ...publishedProductFilter, slug })
    .select('sellerId productGroupId name slug brand description specifications variationAttributes useVariantPricing shippingWeightGrams shippingDimensionsCm category categoryId categoryName subcategoryId subcategoryName productType isFoodProduct returnAllowed returnPolicyRuleVersion pricePaise printedUnitMrpPaise minOrderQuantity masterSku barcode hsnCode productGstRate taxLedgerSnapshot imageUrls variants batches stock')
    .lean<SellerLinkedProduct | null>();
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found.');
  const [withSellerName] = await addPublicSellerNames([product], loc);
  sendData(res, withSellerName);
};

export const listQuickyCategoriesController: RequestHandler = (_req, res) => {
  sendData(res, QUICKY_CATEGORIES);
};

export const listPublicShopsController: RequestHandler = async (req, res) => {
  const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
  const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
  const browseMode = req.query.browseMode === 'my_area' ? 'my_area' : 'entire_city';
  const radiusKm = req.query.radiusKm !== undefined && Number.isFinite(Number(req.query.radiusKm))
    ? Math.max(0.5, Math.min(50, Number(req.query.radiusKm)))
    : 10;

  const grouped = await Product.aggregate<{
    _id: mongoose.Types.ObjectId;
    productCount: number;
    sampleImageUrl?: string;
    primaryCategoryName?: string;
  }>([
    { $match: { ...publishedProductFilter, sellerId: { $ne: null } } },
    {
      $group: {
        _id: '$sellerId',
        productCount: { $sum: 1 },
        sampleImageUrl: { $first: { $arrayElemAt: ['$imageUrls', 0] } },
        primaryCategoryName: { $first: '$categoryName' },
      },
    },
    { $sort: { productCount: -1 } },
    { $limit: 40 },
  ]);

  if (!grouped.length) {
    sendData(res, []);
    return;
  }

  const sellerIds = grouped.map((g) => g._id);
  const [users, sellerDocs, apps] = await Promise.all([
    User.find({ _id: { $in: sellerIds }, status: 'active' }).select('name phoneE164 assignedCity currentLocation').lean(),
    Seller.find({ userId: { $in: sellerIds } }).select('userId status pickupAddress supplierDetails operatingHours').lean(),
    SellerApplication.find({ sellerId: { $in: sellerIds }, status: 'approved' })
      .select('sellerId shgName registeredAddress city latitude longitude')
      .sort({ reviewedAt: -1 })
      .lean(),
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const sellerMap = new Map(sellerDocs.map((s) => [String(s.userId), s]));
  const appMap = new Map<string, (typeof apps)[number]>();
  for (const a of apps) {
    const sid = a.sellerId ? String(a.sellerId) : '';
    if (sid && !appMap.has(sid)) appMap.set(sid, a);
  }

  let shops = grouped
    .map((g) => {
      const sid = String(g._id);
      const user = userMap.get(sid);
      const sellerDoc = sellerMap.get(sid);
      const app = appMap.get(sid);
      if (!user && !sellerDoc && !app) return null;

      const shopName = sellerDoc?.supplierDetails?.storeDisplayName
        || sellerDoc?.supplierDetails?.shgName
        || app?.shgName
        || user?.name
        || 'Local Shop';
      const locality = sellerDoc?.pickupAddress?.locality || app?.registeredAddress || 'Local Market';
      const city = sellerDoc?.pickupAddress?.city || app?.city || user?.assignedCity || 'Damoh';
      const shopLat = sellerDoc?.pickupAddress?.latitude ?? app?.latitude ?? user?.currentLocation?.latitude ?? null;
      const shopLng = sellerDoc?.pickupAddress?.longitude ?? app?.longitude ?? user?.currentLocation?.longitude ?? null;
      const distanceKm = (Number.isFinite(lat) && Number.isFinite(lng) && shopLat !== null && shopLng !== null)
        ? Math.round(haversineDistanceKm(lat!, lng!, shopLat, shopLng) * 10) / 10
        : null;
      const status = computeShopOperatingStatus(sellerDoc?.operatingHours, sellerDoc?.status);

      return {
        sellerId: sid,
        shopName,
        category: g.primaryCategoryName || sellerDoc?.supplierDetails?.category || 'Local Essentials',
        locality,
        city,
        distanceKm,
        isShopOpen: status.isOpen,
        nextOpenTime: status.nextOpenTime,
        operatingHoursLabel: status.operatingHoursLabel,
        closedReason: status.closedReason ?? null,
        productCount: g.productCount,
        imageUrl: sellerDoc?.pickupAddress?.storefrontPhotoUrl || g.sampleImageUrl || null,
      };
    })
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  if (browseMode === 'my_area') {
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
    shops = shops.filter((s) => {
      if (hasCoords && s.distanceKm !== null) return s.distanceKm <= radiusKm;
      // Do not drop approved local shops whose GPS coordinates are not pinned yet
      return true;
    });
  }

  shops.sort((a, b) => {
    if (a.isShopOpen !== b.isShopOpen) return a.isShopOpen ? -1 : 1;
    const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
    const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return b.productCount - a.productCount;
  });

  sendData(res, shops);
};

export const subscribeProductNotifyMeController: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const userId = authenticatedUserId(req);
  const product = await Product.findOne({ _id: id, isArchived: false }).select('_id sellerId name').lean();
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found.');
  await ShopNotifyRequest.findOneAndUpdate(
    { userId, productId: product._id },
    { $set: { sellerId: product.sellerId ?? null, status: 'pending' } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  sendData(res, { subscribed: true, productId: String(product._id) }, 201);
};

export const listAllProductsForAdmin: RequestHandler = async (req, res) => {
  const query = productListQuerySchema.extend({
    active: zBooleanQuery.active.optional(),
    archived: zBooleanQuery.archived.optional(),
    sellerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  }).parse(req.query);
  const escapedQ = query.q ? query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const filter = {
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.subcategoryId ? { subcategoryId: query.subcategoryId } : {}),
    ...(escapedQ ? {
      $or: [
        { name: { $regex: escapedQ, $options: 'i' } },
        { brand: { $regex: escapedQ, $options: 'i' } },
        { slug: { $regex: escapedQ, $options: 'i' } },
        { productGroupId: { $regex: escapedQ, $options: 'i' } },
        { productType: { $regex: escapedQ, $options: 'i' } },
        { description: { $regex: escapedQ, $options: 'i' } },
        { categoryName: { $regex: escapedQ, $options: 'i' } },
        { subcategoryName: { $regex: escapedQ, $options: 'i' } },
        { masterSku: { $regex: escapedQ, $options: 'i' } },
        { barcode: { $regex: escapedQ, $options: 'i' } },
        { hsnCode: { $regex: escapedQ, $options: 'i' } },
        { 'variants.sku': { $regex: escapedQ, $options: 'i' } },
      ],
    } : {}),
    ...(query.active === undefined ? {} : { isActive: query.active }),
    ...(query.archived === undefined ? {} : { isArchived: query.archived }),
    ...(query.sellerId ? { sellerId: new mongoose.Types.ObjectId(query.sellerId) } : {}),
  };
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort(productSorts[query.sort])
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Product.countDocuments(filter),
  ]);
  sendPage(res, products, query.page, query.limit, total);
};

export const getAdminProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const product = await Product.findById(id).lean();
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found.');
  sendData(res, product);
};

const zBooleanQuery = {
  active: z.enum(['true', 'false']).transform((value) => value === 'true'),
  archived: z.enum(['true', 'false']).transform((value) => value === 'true'),
};

export const createProduct: RequestHandler = async (req, res) => {
  const input = productCreateSchema.parse(req.body);
  const selection = getCategorySelection(input.categoryId, input.subcategoryId, input.productType);
  if (!selection) throw new AppError(400, 'INVALID_CATEGORY_HIERARCHY', 'Choose a category and subcategory from the shared category master.');
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let product: InstanceType<typeof Product> | null = null;
  try {
    product = await session.withTransaction(async () => {
      const { sellerId, categoryId, subcategoryId, productType, isActive, basePricePaise, ...productFields } = input;
      const basePrice = basePricePaise ?? Math.round(productFields.pricePaise / 1.10);
      const platformFee = Math.round(basePrice * 0.05);
      const cityAdminFee = Math.round(basePrice * 0.05);
      const baseSlug = productFields.slug || productFields.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
      const uniqueSlug = await resolveUniqueProductSlug(baseSlug, session);
      const foodComplianceStatus = selection.isFoodProduct
        ? (await isFoodSellerVerified(sellerId, session) ? 'verified' : 'pending')
        : 'not_required';
      assertFoodPublicationAllowed(selection.isFoodProduct, foodComplianceStatus, isActive);

      const effectiveMasterSku = productFields.masterSku?.trim() || generateMasterSku({
        categoryId: selection.categoryId,
        brandOrShg: 'ESK',
        productName: productFields.name,
        sellerId: sellerId || actorId,
      });
      const effectiveBarcode = productFields.barcode?.trim() || generateIndianBarcode(effectiveMasterSku);
      const enrichedVariants = (productFields.variants || []).map((v, idx) => ({
        ...v,
        sku: v.sku?.trim() || generateVariantSku(effectiveMasterSku, v.attributes, idx),
      }));

      const [created] = await Product.create([{
        ...productFields,
        masterSku: effectiveMasterSku,
        barcode: effectiveBarcode,
        variants: enrichedVariants,
        basePricePaise: basePrice,
        platformFeePaise: platformFee,
        cityAdminFeePaise: cityAdminFee,
        slug: uniqueSlug,
        category: selection.categoryName,
        ...selection,
        sellerId: sellerId ? new mongoose.Types.ObjectId(sellerId) : null,
        isActive,
        classificationStatus: 'classified',
        approvalStatus: isActive ? 'approved' : 'pending',
        foodComplianceStatus,
      } as any], { session });
      if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'The product could not be created.');
      await AuditLog.create([{
        actorId,
        action: 'product.created',
        resourceType: 'product',
        resourceId: String(created.id),
        metadata: { categoryId: selection.categoryId, subcategoryId: selection.subcategoryId, isFoodProduct: selection.isFoodProduct, masterSku: effectiveMasterSku },
      }], { session });
      return created;
    });
  } finally {
    await session.endSession();
  }
  if (!product) throw new AppError(500, 'INTERNAL_ERROR', 'The product could not be created.');
  sendData(res, product, 201);
};

export const createSellerProduct: RequestHandler = async (req, res) => {
  const input = sellerProductCreateSchema.parse(req.body);
  const selection = getCategorySelection(input.categoryId, input.subcategoryId, input.productType);
  if (!selection) throw new AppError(400, 'INVALID_CATEGORY_HIERARCHY', 'Choose a category and subcategory from the shared category master.');
  const sellerId = authenticatedUserId(req);
  const actorId = sellerId;
  const session = await mongoose.startSession();
  let product: InstanceType<typeof Product> | null = null;
  try {
    product = await session.withTransaction(async () => {
      const isDraft = input.status === 'draft';
      const isFoodProduct = Boolean(
        selection.isFoodProduct || detectFoodProduct({ name: input.name, description: input.description ?? '' }),
      );
      const submittedFssai = input.fssaiNumber?.trim() || '';
      const existingSellerFssai = isFoodProduct ? await resolveVerifiedSellerFssai(sellerId, session) : null;
      const resolvedFssai = isFoodProduct
        ? (/^\d{14}$/.test(submittedFssai) ? submittedFssai : existingSellerFssai)
        : (/^\d{14}$/.test(submittedFssai) ? submittedFssai : null);
      if (isFoodProduct && !resolvedFssai) {
        throw new AppError(409, 'FSSAI_VERIFICATION_REQUIRED', 'A valid 14-digit FSSAI license number is mandatory for all food products.');
      }
      if (isFoodProduct && resolvedFssai && !existingSellerFssai) {
        await syncSellerFssaiNumber(sellerId, resolvedFssai, session);
      }
      const baseSlug = input.slug || input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
      const uniqueSlug = await resolveUniqueProductSlug(baseSlug, session);
      const { basePricePaise: inputBasePrice, pricePaise: _ignoredPrice, status: inputStatus, ...sellerFields } = input;
      const enabledVariantPrices = (sellerFields.variants || [])
        .filter((v) => v.isAvailable !== false)
        .map((v) => (sellerFields.useVariantPricing && v.pricePaise ? v.pricePaise : input.pricePaise))
        .filter((p) => p > 0);
      const effectivePricePaise = enabledVariantPrices.length > 0 ? Math.min(...enabledVariantPrices) : input.pricePaise;
      const basePricePaise = inputBasePrice ?? Math.round(effectivePricePaise / 1.10);
      const platformFeePaise = Math.round(basePricePaise * 0.05);
      const cityAdminFeePaise = Math.round(basePricePaise * 0.05);
      const finalPricePaise = effectivePricePaise || (basePricePaise + platformFeePaise + cityAdminFeePaise);

      // Determine seller's tax registration status (GSTIN vs Enrolment ID) & FY Gross Sales (> ₹5,00,000 check)
      const sellerObjectId = new mongoose.Types.ObjectId(sellerId);
      const { fyStart, fyEnd } = getIndianFinancialYearBounds();
      const [sellerProfile, fySalesAgg] = await Promise.all([
        Seller.findOne({ userId: sellerId }).session(session).lean(),
        Order.aggregate([
          {
            $match: {
              paymentStatus: 'confirmed',
              fulfilmentStatus: { $ne: 'cancelled' },
              createdAt: { $gte: fyStart, $lte: fyEnd },
              $or: [
                { 'items.sellerId': sellerObjectId },
                { 'sellerPickup.sellerId': sellerObjectId },
              ],
            },
          },
          { $group: { _id: null, totalPaise: { $sum: '$subtotalPaise' } } },
        ]).session(session),
      ]);
      const fyGrossSalesPaise = fySalesAgg[0]?.totalPaise ?? 0;
      const sellerAnnualSalesExceeds5Lakh = fyGrossSalesPaise > FIVE_LAKH_THRESHOLD_PAISE;

      const isSellerGst = Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin);
      const effectiveTaxProfile = isSellerGst ? 'GST_REGISTERED' : 'NON_GST_ENROLMENT';
      const effectiveGstRate = isSellerGst ? (input.productGstRate ?? 5) : 0;
      const effectiveHsn = resolveSellerHsnCode(isSellerGst, sellerFields.name, input.hsnCode);
      if (!isDraft && isSellerGst && !effectiveHsn) {
        throw new AppError(400, 'HSN_CODE_REQUIRED', 'Provide an HSN code or use a product that matches the catalog.');
      }
      if (effectiveHsn && !/^\d{4}(?:\d{2}){0,2}$/.test(effectiveHsn)) {
        throw new AppError(400, 'INVALID_HSN_CODE', 'HSN code must contain 4, 6, or 8 digits.');
      }
      const commissionSettings = await Settings.findOne({ key: 'global' }).session(session).lean();
      const effectiveCommission = getEffectiveCommissionRates(commissionSettings, new Date());
      const commissionCategory = getCategoryCommissionDefinition(selection.categoryId, selection.subcategoryId);
      if (!commissionCategory) {
        throw new AppError(400, 'COMMISSION_RATE_NOT_CONFIGURED', 'No commission rate is configured for this product category.');
      }
      const commissionRate = effectiveCommission.rates[commissionCategory.key]!;

      // Auto-generate standardized Master SKU, Barcode, and unique Variant SKUs if not provided
      const brandOrShg = sellerFields.brand?.trim() || sellerProfile?.supplierDetails?.shgName || 'QKY';
      const existingSellerProds = await Product.find({ sellerId: sellerObjectId, isArchived: false })
        .select('masterSku variants.sku')
        .session(session)
        .lean();
      const existingSkuSet = new Set<string>();
      for (const p of existingSellerProds) {
        if (p.masterSku) existingSkuSet.add(p.masterSku.toLowerCase());
        for (const v of p.variants ?? []) {
          if (v.sku) existingSkuSet.add(v.sku.toLowerCase());
        }
      }

      const rawMasterSku = sellerFields.masterSku?.trim() || generateMasterSku({
        categoryId: selection.categoryId,
        brandOrShg,
        productName: sellerFields.name,
        sellerId,
      });
      const effectiveMasterSku = sellerFields.masterSku?.trim()
        ? sellerFields.masterSku.trim()
        : makeUniqueSkuInSet(rawMasterSku, existingSkuSet);
      if (sellerFields.masterSku?.trim()) existingSkuSet.add(effectiveMasterSku.toLowerCase());

      const effectiveBarcode = sellerFields.barcode?.trim() || generateIndianBarcode(effectiveMasterSku);
      const enrichedVariants = (sellerFields.variants || []).map((v, idx) => {
        const explicitSku = v.sku?.trim();
        const variantSku = explicitSku || makeUniqueSkuInSet(generateVariantSku(effectiveMasterSku, v.attributes, idx), existingSkuSet);
        if (explicitSku) existingSkuSet.add(explicitSku.toLowerCase());
        return {
          ...v,
          sku: variantSku,
          pricePaise: sellerFields.useVariantPricing && v.pricePaise ? v.pricePaise : finalPricePaise,
          reservedStock: 0,
          isAvailable: v.isAvailable !== false,
        };
      });

      const candidateSkus = [
        ...(enrichedVariants.length === 0 || sellerFields.masterSku?.trim() ? [effectiveMasterSku] : []),
        ...enrichedVariants.map((v) => v.sku),
      ];
      await assertSellerUniqueSkus({ sellerId: sellerObjectId, skus: candidateSkus, session });

      const financials = calculateProductFinancials({
        sellerBasePrice: basePricePaise / 100,
        printedUnitMrp: input.printedUnitMrpPaise ? input.printedUnitMrpPaise / 100 : finalPricePaise / 100,
        category: selection.categoryId,
        categoryCommissionRate: commissionRate,
        productGstRate: effectiveGstRate,
        sellerTaxProfile: effectiveTaxProfile,
        minOrderQuantity: input.minOrderQuantity || 1,
        sellerAnnualSalesExceeds5Lakh,
      });

      const commissionPaise = Math.round((finalPricePaise * commissionRate) / 100);
      const taxLedgerSnapshot = {
        taxableValuePaise: Math.round(financials.taxableValue * 100),
        productGstPaise: Math.round(financials.productGstAmount * 100),
        cgstPaise: Math.round(financials.cgst * 100),
        sgstPaise: Math.round(financials.sgst * 100),
        igstPaise: Math.round(financials.igst * 100),
        commissionRatePercent: commissionRate,
        commissionPaise,
        commissionGstPaise: Math.round(commissionPaise * 0.18),
        commissionCategoryKey: commissionCategory.key,
        commissionRateVersion: effectiveCommission.version,
        commissionEffectiveFrom: effectiveCommission.effectiveFrom,
        tcsGstPaise: Math.round(financials.gstTcsAmount * 100),
        tdsPaise: Math.round(financials.incomeTaxTdsAmount * 100),
        netBankPayoutPaise: Math.max(0, finalPricePaise - commissionPaise),
        sellerTaxProfile: effectiveTaxProfile,
        calculatedAt: new Date(),
      };

      const now = new Date();
      const processedBatches = (sellerFields.batches || []).map((b) => {
        const expTime = new Date(b.expiryDate).getTime();
        const isExpired = Number.isFinite(expTime) && expTime < now.getTime();
        return {
          ...b,
          isExpiredDisabled: isExpired,
          ...(isExpired ? { disabledAt: now } : {}),
          createdAt: now,
        };
      });
      if (selection.isFoodProduct && input.bestBeforeDate) {
        const expTime = new Date(input.bestBeforeDate).getTime();
        if (Number.isFinite(expTime) && expTime < now.getTime()) {
          throw new AppError(400, 'EXPIRED_BATCH_NOT_ALLOWED', 'Cannot list a food product with an already expired best-before date.');
        }
      }

      const effectiveStatus: 'draft' | 'active' | 'inactive' = inputStatus ?? 'active';
      const [created] = await Product.create([{
        pricePaise: finalPricePaise,
        basePricePaise,
        platformFeePaise,
        cityAdminFeePaise,
        ...sellerFields,
        minOrderQuantity: Math.max(input.minOrderQuantity || 1, Math.ceil(MIN_LINE_SUBTOTAL_PAISE / Math.max(finalPricePaise, 1))),
        batches: processedBatches,
        masterSku: effectiveMasterSku,
        barcode: effectiveBarcode,
        variants: enrichedVariants,
        hsnCode: effectiveHsn,
        productGstRate: effectiveGstRate,
        taxLedgerSnapshot,
        slug: uniqueSlug,
        category: selection.categoryName,
        ...selection,
        isFoodProduct,
        sellerId: new mongoose.Types.ObjectId(sellerId),
        status: effectiveStatus,
        // PRD §2.2 & Seller Policy §7.4-7.5: Products cannot go live without City Admin approval & explicit Return ON/OFF decision
        isActive: false,
        classificationStatus: 'classified',
        approvalStatus: 'pending',
        returnAllowed: null,
        foodComplianceStatus: isFoodProduct ? 'verified' : 'not_required',
        ...(resolvedFssai ? { fssaiNumber: resolvedFssai } : {}),
      } as any], { session });
      if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'The seller product could not be created.');
      await AuditLog.create([{
        actorId,
        action: isDraft ? 'product.seller_draft_saved' : 'product.seller_submitted',
        resourceType: 'product',
        resourceId: String(created.id),
        metadata: { categoryId: selection.categoryId, subcategoryId: selection.subcategoryId, isFoodProduct: selection.isFoodProduct, masterSku: effectiveMasterSku, status: effectiveStatus },
      }], { session });
      return created;
    });
  } finally {
    await session.endSession();
  }
  if (!product) throw new AppError(500, 'INTERNAL_ERROR', 'The seller product could not be created.');
  sendData(res, product, 201);
};

export const updateProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const input = productUpdateSchema.parse(req.body);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let product;
  try {
    product = await session.withTransaction(async () => {
      const existing = await Product.findOne({ _id: id, isArchived: false }).session(session);
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Product not found.');
      if (req.user?.role === 'seller' && String(existing.sellerId) !== String(actorId)) {
        throw new AppError(403, 'FORBIDDEN', 'You can only update your own products.');
      }
      const sellerId = input.sellerId ?? (existing.sellerId ? String(existing.sellerId) : undefined);
      const hierarchyChanged = input.categoryId !== undefined || input.subcategoryId !== undefined || input.productType !== undefined;
      let selection;
      if (hierarchyChanged) {
        selection = getCategorySelection(
          input.categoryId ?? existing.categoryId ?? '',
          input.subcategoryId ?? existing.subcategoryId ?? '',
          input.productType ?? existing.productType ?? '',
        );
        if (!selection) throw new AppError(400, 'INVALID_CATEGORY_HIERARCHY', 'Choose a category and subcategory from the shared category master.');
      }
      const isFoodProduct = Boolean(
        (selection?.isFoodProduct ?? existing.isFoodProduct)
        || detectFoodProduct({ name: input.name ?? existing.name, description: input.description ?? existing.description ?? '' }),
      );
      const submittedFssai = input.fssaiNumber?.trim() || '';
      const existingAccountFssai = isFoodProduct ? await resolveVerifiedSellerFssai(sellerId, session) : null;
      const existingProductFssai = (existing as any).fssaiNumber && /^\d{14}$/.test(String((existing as any).fssaiNumber))
        ? String((existing as any).fssaiNumber)
        : null;
      const resolvedFssai = isFoodProduct
        ? (/^\d{14}$/.test(submittedFssai) ? submittedFssai : existingProductFssai || existingAccountFssai)
        : (/^\d{14}$/.test(submittedFssai) ? submittedFssai : null);
      if (req.user?.role === 'seller' && isFoodProduct && !resolvedFssai) {
        throw new AppError(409, 'FSSAI_VERIFICATION_REQUIRED', 'A valid 14-digit FSSAI license number is mandatory for all food products.');
      }
      if (req.user?.role === 'seller' && isFoodProduct && resolvedFssai && !existingAccountFssai && sellerId) {
        await syncSellerFssaiNumber(sellerId, resolvedFssai, session);
      }
      const foodComplianceStatus = isFoodProduct
        ? (resolvedFssai ? 'verified' : existing.foodComplianceStatus)
        : 'not_required';
      // PRD Seller Policy §9.1: Expired batch cannot be edited to reactivate; must add a new batch
      const now = new Date();
      if (input.batches && existing.batches?.length) {
        for (const existingBatch of existing.batches) {
          const wasExpired =
            existingBatch.isExpiredDisabled ||
            (Number.isFinite(new Date(existingBatch.expiryDate).getTime()) &&
              new Date(existingBatch.expiryDate).getTime() < now.getTime());
          if (wasExpired) {
            const matchingUpdate = input.batches.find((b) => b.batchNumber === existingBatch.batchNumber);
            if (matchingUpdate && matchingUpdate.expiryDate !== existingBatch.expiryDate) {
              throw new AppError(
                409,
                'EXPIRED_BATCH_LOCKED',
                `Batch "${existingBatch.batchNumber}" has expired and cannot have its expiry date edited to reactivate. Add a new batch instead.`,
              );
            }
          }
        }
      }
      if (input.bestBeforeDate !== undefined && existing.bestBeforeDate) {
        const oldExp = new Date(existing.bestBeforeDate).getTime();
        if (Number.isFinite(oldExp) && oldExp < now.getTime() && input.bestBeforeDate !== existing.bestBeforeDate) {
          throw new AppError(
            409,
            'EXPIRED_BATCH_LOCKED',
            'An expired food batch cannot be reactivated by editing its expiry date. Enter new stock as a new batch.',
          );
        }
      }
      const targetStatus = input.status ?? existing.status ?? 'active';
      const isPublishingFromDraft = existing.status === 'draft' && targetStatus !== 'draft';
      const isSellerDraft = req.user?.role === 'seller' && targetStatus === 'draft';

      if (req.user?.role === 'seller' && !isSellerDraft) {
        const nextCommonImages = input.imageUrls ?? existing.imageUrls ?? [];
        const nextVariantImages = (input.variants ?? existing.variants ?? []).flatMap((v: any) => v.imageUrls ?? []);
        const totalUniqueImages = new Set([...nextCommonImages, ...nextVariantImages]).size;
        if ((input.imageUrls !== undefined || isPublishingFromDraft) && totalUniqueImages < 3) {
          throw new AppError(400, 'MIN_3_PHOTOS_REQUIRED', 'Minimum 3 actual product photos are required before publishing (or keep as Draft).');
        }
        const nextDescription = (input.description ?? existing.description ?? '').trim();
        if (isPublishingFromDraft && !nextDescription) {
          throw new AppError(400, 'DESCRIPTION_REQUIRED', 'Add a product description before submitting for approval.');
        }
      }

      // Permanent SKU Best Practice: once a product has been submitted (non-draft),
      // existing Master SKU, Barcode, and existing Variant SKUs are immutable so SKU search,
      // bills, dispatch slips, inventory history, and return verification never break.
      const skusLocked = existing.status !== 'draft';
      if (skusLocked) {
        if (
          existing.masterSku?.trim() &&
          input.masterSku !== undefined &&
          input.masterSku.trim() !== existing.masterSku.trim()
        ) {
          throw new AppError(
            400,
            'SKU_IMMUTABLE',
            `Master SKU "${existing.masterSku}" is permanently locked after submission and cannot be changed.`,
          );
        }
        if (
          existing.barcode?.trim() &&
          input.barcode !== undefined &&
          input.barcode.trim() !== existing.barcode.trim()
        ) {
          throw new AppError(
            400,
            'BARCODE_IMMUTABLE',
            `Barcode "${existing.barcode}" is permanently locked after submission and cannot be changed.`,
          );
        }
      }

      // Preserve variant IDs, permanent SKUs, and server-managed reservedStock when variants are edited
      let preparedVariants: unknown[] | undefined;
      let computedPricePaise: number | undefined;
      if (input.variants !== undefined) {
        const existingById = new Map(existing.variants.map((v) => [String(v._id), v]));
        const effectiveMasterSku = (
          (skusLocked && existing.masterSku?.trim())
            ? existing.masterSku
            : (input.masterSku ?? existing.masterSku ?? 'QKY-ITEM')
        ).trim();
        const usedLocalSkus = new Set<string>();
        const effectiveUseVariantPricing = input.useVariantPricing ?? existing.useVariantPricing ?? false;
        const baseProductPrice = input.pricePaise ?? existing.pricePaise;

        preparedVariants = input.variants.map((v, idx) => {
          const matched = v._id ? existingById.get(v._id) : undefined;
          if (
            skusLocked &&
            matched?.sku?.trim() &&
            v.sku?.trim() &&
            v.sku.trim() !== matched.sku.trim()
          ) {
            throw new AppError(
              400,
              'SKU_IMMUTABLE',
              `Variant SKU "${matched.sku}" is permanently locked after submission and cannot be changed.`,
            );
          }
          const rawSku = (skusLocked && matched?.sku?.trim())
            ? matched.sku.trim()
            : (v.sku?.trim() || matched?.sku?.trim() || generateVariantSku(effectiveMasterSku, v.attributes, idx));
          const stableSku = makeUniqueSkuInSet(rawSku, usedLocalSkus);
          return {
            ...(matched?._id ? { _id: matched._id } : {}),
            ...(v.colorGroupId !== undefined ? { colorGroupId: v.colorGroupId } : (matched as any)?.colorGroupId ? { colorGroupId: (matched as any).colorGroupId } : {}),
            ...(v.colorGroupName !== undefined ? { colorGroupName: v.colorGroupName } : (matched as any)?.colorGroupName ? { colorGroupName: (matched as any).colorGroupName } : {}),
            ...(v.optionLabel !== undefined ? { optionLabel: v.optionLabel } : (matched as any)?.optionLabel ? { optionLabel: (matched as any).optionLabel } : {}),
            ...(v.optionValue !== undefined ? { optionValue: v.optionValue } : (matched as any)?.optionValue ? { optionValue: (matched as any).optionValue } : {}),
            sku: stableSku,
            attributes: v.attributes,
            pricePaise: effectiveUseVariantPricing && v.pricePaise ? v.pricePaise : baseProductPrice,
            ...(v.mrpPaise ? { mrpPaise: v.mrpPaise } : {}),
            imageUrls: v.imageUrls ?? [],
            stock: v.stock,
            // Never trust frontend reservedStock; preserve server-tracked value
            reservedStock: matched?.reservedStock ?? 0,
            isAvailable: v.isAvailable !== false,
          };
        });

        const candidateSkus = preparedVariants.map((v: any) => String(v.sku || '')).filter(Boolean);
        await assertSellerUniqueSkus({
          sellerId: existing.sellerId,
          skus: candidateSkus,
          excludeProductId: existing._id,
          session,
        });

        const enabledPrices = (preparedVariants as Array<{ isAvailable?: boolean; pricePaise?: number }>)
          .filter((v) => v.isAvailable !== false)
          .map((v) => v.pricePaise ?? baseProductPrice)
          .filter((p) => p > 0);
        if (enabledPrices.length > 0) {
          computedPricePaise = Math.min(...enabledPrices);
        }
      } else if (input.masterSku && input.masterSku.trim() !== existing.masterSku) {
        await assertSellerUniqueSkus({
          sellerId: existing.sellerId,
          skus: [input.masterSku.trim()],
          excludeProductId: existing._id,
          session,
        });
      }

      const isActive = targetStatus === 'draft' || targetStatus === 'inactive'
        ? false
        : (input.isActive ?? existing.isActive);
      assertFoodPublicationAllowed(isFoodProduct, foodComplianceStatus, isActive);
      const uniqueSlug = input.slug !== undefined && input.slug !== existing.slug
        ? await resolveUniqueProductSlug(input.slug, session, String(existing._id))
        : undefined;
      const changes: Record<string, unknown> = {
        ...input,
        ...(preparedVariants !== undefined ? { variants: preparedVariants, stock: preparedVariants.length > 0 ? 0 : (input.stock ?? existing.stock) } : {}),
        ...(computedPricePaise !== undefined ? { pricePaise: computedPricePaise } : {}),
        ...(uniqueSlug ? { slug: uniqueSlug } : {}),
        ...(sellerId ? { sellerId: new mongoose.Types.ObjectId(sellerId) } : {}),
        ...(selection ? {
          category: selection.categoryName,
          categoryId: selection.categoryId,
          categoryName: selection.categoryName,
          subcategoryId: selection.subcategoryId,
          subcategoryName: selection.subcategoryName,
          productType: selection.productType,
          isFoodProduct: selection.isFoodProduct,
          classificationStatus: 'classified',
          classificationNote: null,
        } : {}),
        status: targetStatus,
        isActive,
        isFoodProduct,
        foodComplianceStatus,
        ...(resolvedFssai ? { fssaiNumber: resolvedFssai } : {}),
        ...(input.isActive === true && req.user?.role !== 'seller' ? { approvalStatus: 'approved' } : {}),
      };
      if (input.batches) {
        changes.batches = input.batches.map((b) => {
          const exp = new Date(b.expiryDate).getTime();
          const isExpired = Number.isFinite(exp) && exp < now.getTime();
          return { ...b, isExpiredDisabled: isExpired, ...(isExpired ? { disabledAt: now } : {}), createdAt: now };
        });
      }
      const trackedFields = ['name', 'brand', 'productType', 'pricePaise', 'printedUnitMrpPaise', 'stock', 'isActive', 'categoryId', 'subcategoryId', 'description', 'hsnCode', 'fssaiNumber', 'bestBeforeDate'] as const;
      const fieldChanges: Array<{ field: string; previousValue: unknown; newValue: unknown }> = [];
      for (const key of trackedFields) {
        if (changes[key] !== undefined && (existing as any)[key] !== changes[key]) {
          fieldChanges.push({
            field: key,
            previousValue: (existing as any)[key] ?? null,
            newValue: changes[key],
          });
        }
      }
      if (input.imageUrls !== undefined && JSON.stringify(existing.imageUrls || []) !== JSON.stringify(input.imageUrls)) {
        fieldChanges.push({
          field: 'imageUrls',
          previousValue: `${(existing.imageUrls || []).length} image(s)`,
          newValue: `${input.imageUrls.length} image(s)`,
        });
      }
      if (preparedVariants !== undefined) {
        const simplifyVariants = (arr: any[]) =>
          arr.map((v) => ({
            sku: v.sku || '',
            pricePaise: v.pricePaise ?? null,
            mrpPaise: v.mrpPaise ?? null,
            stock: v.stock ?? 0,
            isAvailable: v.isAvailable !== false,
            imageUrls: v.imageUrls ?? [],
            attributes: v.attributes instanceof Map ? Object.fromEntries(v.attributes.entries()) : (v.attributes ?? {}),
          }));
        if (JSON.stringify(simplifyVariants(existing.variants || [])) !== JSON.stringify(simplifyVariants(preparedVariants as any[]))) {
          fieldChanges.push({
            field: 'variants',
            previousValue: `${(existing.variants || []).length} variant(s)`,
            newValue: `${preparedVariants.length} variant(s)`,
          });
        }
      }
      // If City Admin requested changes or rejected the product, Seller MUST make real edits before resubmitting;
      // the product stays offline (isActive: false) until City Admin reviews and approves the corrected listing.
      const isCorrectionResubmission =
        req.user?.role === 'seller' &&
        !isSellerDraft &&
        (existing.approvalStatus === 'correction_required' || existing.approvalStatus === 'rejected');
      if (isCorrectionResubmission && fieldChanges.length === 0) {
        throw new AppError(
          400,
          'CHANGES_REQUIRED',
          existing.correctionReason
            ? `No changes detected. Please fix the issue requested by City Admin ("${existing.correctionReason}") before resubmitting — this product will not go live until updated and approved.`
            : 'No changes detected. Please make the necessary updates requested by City Admin before resubmitting — this product will not go live until updated and approved.',
        );
      }
      // Important product detail changes, draft publication, or correction resubmissions by a Seller require City Admin approval
      const requiresReapproval =
        req.user?.role === 'seller' &&
        !isSellerDraft &&
        (isPublishingFromDraft ||
          isCorrectionResubmission ||
          fieldChanges.some((c) => ['name', 'description', 'categoryId', 'subcategoryId', 'imageUrls'].includes(c.field)));
      if (requiresReapproval) {
        changes.approvalStatus = 'pending';
        changes.correctionReason = null;
        changes.isActive = false;
      }
      // Never allow a seller to force an unapproved product live
      if (req.user?.role === 'seller' && (changes.approvalStatus ?? existing.approvalStatus) !== 'approved') {
        changes.isActive = false;
      }

      existing.set(changes);
      await existing.save({ session });
      await AuditLog.create([{
        actorId,
        action: 'product.updated',
        resourceType: 'product',
        resourceId: String(existing.id),
        metadata: {
          productName: existing.name,
          sellerId: existing.sellerId ? String(existing.sellerId) : null,
          changedFields: Object.keys(changes),
          fieldChanges,
          approvalStatus: existing.approvalStatus,
        },
      }], { session });
      return existing;
    });
  } finally {
    await session.endSession();
  }
  if (!product) throw new AppError(500, 'INTERNAL_ERROR', 'The product could not be updated.');
  sendData(res, product);
};

export const archiveProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const actorId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let product;
  try {
    product = await session.withTransaction(async () => {
      const archived = await Product.findOneAndUpdate(
        { _id: id, isArchived: false },
        { $set: { isArchived: true, isActive: false } },
        { new: true, session },
      );
      if (!archived) throw new AppError(404, 'NOT_FOUND', 'Product not found.');
      await AuditLog.create([{
        actorId,
        action: 'product.archived',
        resourceType: 'product',
        resourceId: String(archived.id),
      }], { session });
      return archived;
    });
  } finally {
    await session.endSession();
  }
  if (!product) throw new AppError(500, 'INTERNAL_ERROR', 'The product could not be archived.');
  sendData(res, { id: product.id, isArchived: true });
};

export const categoriesController: RequestHandler = (_req, res) => {
  sendData(res, getCategoryHierarchy());
};

const generateSkuPreviewSchema = z.object({
  categoryId: z.string().trim().optional(),
  brandOrShg: z.string().trim().optional(),
  productName: z.string().trim().min(1).max(160),
  variantLabels: z.array(z.string().trim()).max(50).optional(),
}).strict();

export const generateSkuPreviewController: RequestHandler = async (req, res) => {
  const input = generateSkuPreviewSchema.parse(req.body);
  const sellerId = req.user?.id || 'QKY';
  const masterSku = generateMasterSku({
    categoryId: input.categoryId,
    brandOrShg: input.brandOrShg,
    productName: input.productName,
    sellerId,
  });
  const barcode = generateIndianBarcode(masterSku);
  const variantSkus = (input.variantLabels || []).map((label, idx) => ({
    label,
    sku: generateVariantSku(masterSku, label, idx),
  }));
  sendData(res, {
    masterSku,
    barcode,
    variantSkus,
  });
};

export const lookupMasterCatalogBySkuController: RequestHandler = async (req, res) => {
  const q = String(req.query.q || req.params.sku || '').trim().toLowerCase();
  if (!q) throw new AppError(400, 'INVALID_QUERY', 'Provide a SKU, barcode, or product name.');
  const masterMatch = MASTER_PRODUCT_CATALOG.find(
    (p) =>
      p.masterSku.toLowerCase() === q ||
      p.barcode.toLowerCase() === q ||
      p.name.toLowerCase().includes(q),
  );
  const dbMatch = await Product.findOne({
    isArchived: false,
    $or: [
      { masterSku: { $regex: `^${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
      { barcode: q },
      { 'variants.sku': { $regex: `^${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
    ],
  }).lean();
  sendData(res, {
    masterTemplate: masterMatch || null,
    existingProduct: dbMatch || null,
  });
};

export const backfillSellerProductSkusController: RequestHandler = async (req, res) => {
  const actorId = authenticatedUserId(req);
  const role = req.user?.role;
  const filter: Record<string, unknown> = { isArchived: false };
  if (role === 'seller') {
    filter.sellerId = new mongoose.Types.ObjectId(actorId);
  }
  const products = await Product.find(filter);
  let updatedCount = 0;

  for (const prod of products) {
    let changed = false;
    const masterSku = prod.masterSku?.trim() || generateMasterSku({
      categoryId: prod.categoryId || prod.category,
      brandOrShg: 'SHG',
      productName: prod.name,
      sellerId: prod.sellerId ? String(prod.sellerId) : String(prod._id),
    });
    if (prod.masterSku !== masterSku) {
      prod.masterSku = masterSku;
      changed = true;
    }
    if (!prod.barcode?.trim()) {
      prod.barcode = generateIndianBarcode(masterSku);
      changed = true;
    }
    if (prod.variants && prod.variants.length > 0) {
      prod.variants.forEach((v, idx) => {
        if (!v.sku?.trim()) {
          v.sku = generateVariantSku(masterSku, v.attributes, idx);
          changed = true;
        }
      });
    }
    if (changed) {
      await prod.save();
      updatedCount += 1;
    }
  }

  sendData(res, {
    scannedCount: products.length,
    updatedCount,
    message: updatedCount > 0
      ? `Standardized Master SKUs, EAN-13 Barcodes & Variant SKUs generated for ${updatedCount} product(s).`
      : `All ${products.length} product(s) already have valid Master & Variant SKUs.`,
  });
};

export const getSellerProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const sellerId = authenticatedUserId(req);
  const product = await Product.findOne({ _id: id, sellerId, isArchived: false }).lean();
  if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found in your seller catalogue.');

  const [openFlags, latestReviewLog] = await Promise.all([
    CityAdminProductFlag.find({ productId: product._id, status: 'open' })
      .sort({ createdAt: -1 })
      .select('reason status createdAt')
      .lean(),
    (product.approvalStatus === 'correction_required' || product.approvalStatus === 'rejected') && !product.correctionReason?.trim()
      ? AuditLog.findOne({
          resourceType: 'product',
          resourceId: String(product._id),
          action: { $in: ['product.city_admin_correction_required', 'product.city_admin_rejected'] },
        })
          .sort({ createdAt: -1 })
          .select('metadata')
          .lean()
      : Promise.resolve(null),
  ]);

  const fallbackNote = typeof (latestReviewLog?.metadata as Record<string, unknown> | undefined)?.note === 'string'
    ? String((latestReviewLog?.metadata as Record<string, unknown>).note).trim()
    : '';

  sendData(res, {
    ...product,
    correctionReason: product.correctionReason?.trim() || fallbackNote || null,
    cityAdminFlags: openFlags.map((flag) => ({
      _id: String(flag._id),
      reason: flag.reason,
      status: flag.status,
      createdAt: flag.createdAt,
    })),
  });
};

export const duplicateSellerProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const sellerId = authenticatedUserId(req);
  const sellerObjectId = new mongoose.Types.ObjectId(sellerId);
  const session = await mongoose.startSession();
  let duplicated: InstanceType<typeof Product> | null = null;
  try {
    duplicated = await session.withTransaction(async () => {
      const source = await Product.findOne({ _id: id, sellerId: sellerObjectId, isArchived: false }).session(session).lean();
      if (!source) throw new AppError(404, 'NOT_FOUND', 'Product not found in your seller catalogue.');

      const existingSellerProds = await Product.find({ sellerId: sellerObjectId, isArchived: false })
        .select('masterSku variants.sku')
        .session(session)
        .lean();
      const usedSkus = new Set<string>();
      for (const p of existingSellerProds) {
        if (p.masterSku) usedSkus.add(p.masterSku.toLowerCase());
        for (const v of p.variants ?? []) {
          if (v.sku) usedSkus.add(v.sku.toLowerCase());
        }
      }

      const copyName = `${source.name} (Copy)`.slice(0, 160);
      const uniqueSlug = await resolveUniqueProductSlug(`${source.slug}-copy`, session);
      const nextMasterSku = makeUniqueSkuInSet(
        generateMasterSku({
          categoryId: source.categoryId ?? undefined,
          brandOrShg: source.brand || 'QKY',
          productName: copyName,
          sellerId: `${sellerId}-${Date.now()}`,
        }),
        usedSkus,
      );
      const nextBarcode = generateIndianBarcode(nextMasterSku);

      const clonedVariants = (source.variants ?? []).map((v, idx) => {
        const nextSku = makeUniqueSkuInSet(generateVariantSku(nextMasterSku, v.attributes as any, idx), usedSkus);
        return {
          sku: nextSku,
          attributes: v.attributes ?? {},
          ...(v.pricePaise ? { pricePaise: v.pricePaise } : {}),
          ...(v.mrpPaise ? { mrpPaise: v.mrpPaise } : {}),
          imageUrls: [...(v.imageUrls ?? [])],
          stock: v.stock ?? 0,
          reservedStock: 0,
          isAvailable: v.isAvailable !== false,
        };
      });

      const {
        _id: _ignoredId,
        createdAt: _ignoredCreated,
        updatedAt: _ignoredUpdated,
        __v: _ignoredV,
        productGroupId: _ignoredGroup,
        returnPolicyHistory: _ignoredHist,
        ...rest
      } = source as Record<string, unknown>;

      const [created] = await Product.create([{
        ...rest,
        name: copyName,
        slug: uniqueSlug,
        productGroupId: null,
        masterSku: nextMasterSku,
        barcode: nextBarcode,
        variants: clonedVariants,
        status: 'draft',
        isActive: false,
        isArchived: false,
        approvalStatus: 'pending',
        returnAllowed: null,
      } as any], { session });

      if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'Could not duplicate product.');
      await AuditLog.create([{
        actorId: sellerId,
        action: 'product.duplicated',
        resourceType: 'product',
        resourceId: String(created._id),
        metadata: { sourceProductId: String(source._id), masterSku: nextMasterSku },
      }], { session });
      return created;
    });
  } finally {
    await session.endSession();
  }
  sendData(res, duplicated, 201);
};

export const archiveSellerProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const sellerId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let archivedId = '';
  try {
    await session.withTransaction(async () => {
      const archived = await Product.findOneAndUpdate(
        { _id: id, sellerId, isArchived: false },
        { $set: { isArchived: true, isActive: false, status: 'archived' } },
        { new: true, session },
      );
      if (!archived) throw new AppError(404, 'NOT_FOUND', 'Product not found in your seller catalogue.');
      archivedId = String(archived._id);
      await AuditLog.create([{
        actorId: sellerId,
        action: 'product.seller_archived',
        resourceType: 'product',
        resourceId: archivedId,
        metadata: { productName: archived.name },
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  sendData(res, { id: archivedId, isArchived: true });
};

export const deleteSellerProduct: RequestHandler = async (req, res) => {
  const { id } = idParamsSchema.parse(req.params);
  const sellerId = authenticatedUserId(req);
  const session = await mongoose.startSession();
  let deletedName = '';
  try {
    await session.withTransaction(async () => {
      const existing = await Product.findOne({ _id: id, sellerId }).session(session);
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Product not found in your seller catalogue.');

      const hasActiveOrder = await Order.exists({
        'items.productId': existing._id,
        fulfilmentStatus: { $nin: ['delivered', 'completed', 'cancelled', 'delivery_failed', 'refund_completed'] },
      }).session(session);
      if (hasActiveOrder) {
        throw new AppError(
          409,
          'PRODUCT_HAS_ACTIVE_ORDERS',
          'This product cannot be deleted because it has active/undelivered orders. Complete those orders first or Archive it instead.',
        );
      }

      deletedName = existing.name;
      await Promise.all([
        Product.deleteOne({ _id: existing._id, sellerId }).session(session),
        CityAdminProductFlag.deleteMany({ productId: existing._id }).session(session),
        ShopNotifyRequest.deleteMany({ productId: existing._id }).session(session),
      ]);
      await AuditLog.create([{
        actorId: sellerId,
        action: 'product.seller_deleted',
        resourceType: 'product',
        resourceId: String(existing._id),
        metadata: { productName: existing.name, masterSku: existing.masterSku ?? null },
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  sendData(res, { id, deleted: true, name: deletedName });
};

export const bulkSellerProductAction: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const { productIds, action } = bulkProductActionSchema.parse(req.body);
  const sellerObjectId = new mongoose.Types.ObjectId(sellerId);
  const objectIds = productIds.map((id) => new mongoose.Types.ObjectId(id));

  const products = await Product.find(
    action === 'delete'
      ? { _id: { $in: objectIds }, sellerId: sellerObjectId }
      : { _id: { $in: objectIds }, sellerId: sellerObjectId, isArchived: false },
  );
  let affectedCount = 0;
  const skipped: Array<{ productId: string; name: string; reason: string }> = [];

  for (const prod of products) {
    if (action === 'delete') {
      const hasActiveOrder = await Order.exists({
        'items.productId': prod._id,
        fulfilmentStatus: { $nin: ['delivered', 'completed', 'cancelled', 'delivery_failed', 'refund_completed'] },
      });
      if (hasActiveOrder) {
        skipped.push({ productId: String(prod._id), name: prod.name, reason: 'Has active/undelivered orders.' });
        continue;
      }
      await Promise.all([
        Product.deleteOne({ _id: prod._id, sellerId: sellerObjectId }),
        CityAdminProductFlag.deleteMany({ productId: prod._id }),
        ShopNotifyRequest.deleteMany({ productId: prod._id }),
      ]);
      affectedCount += 1;
    } else if (action === 'archive') {
      prod.isArchived = true;
      prod.isActive = false;
      prod.status = 'archived';
      await prod.save();
      affectedCount += 1;
    } else if (action === 'deactivate') {
      prod.isActive = false;
      if (prod.status !== 'draft') prod.status = 'inactive';
      await prod.save();
      affectedCount += 1;
    } else if (action === 'activate') {
      if (prod.status === 'draft') {
        skipped.push({ productId: String(prod._id), name: prod.name, reason: 'Draft products must be published/submitted for review first.' });
        continue;
      }
      if (prod.approvalStatus !== 'approved') {
        skipped.push({ productId: String(prod._id), name: prod.name, reason: 'Product is awaiting City Admin approval.' });
        continue;
      }
      prod.status = 'active';
      prod.isActive = true;
      await prod.save();
      affectedCount += 1;
    } else if (action === 'publish_drafts') {
      if (prod.status !== 'draft') {
        skipped.push({ productId: String(prod._id), name: prod.name, reason: 'Not a draft.' });
        continue;
      }
      const uniqueImgs = new Set([
        ...(prod.imageUrls ?? []),
        ...(prod.variants ?? []).flatMap((v) => v.imageUrls ?? []),
      ]);
      if (uniqueImgs.size < 3 || !prod.description?.trim()) {
        skipped.push({ productId: String(prod._id), name: prod.name, reason: 'Requires at least 3 product photos and a description.' });
        continue;
      }
      prod.status = 'active';
      prod.approvalStatus = 'pending';
      prod.isActive = false;
      await prod.save();
      affectedCount += 1;
    }
  }

  await AuditLog.create({
    actorId: sellerId,
    action: `product.bulk_${action}`,
    resourceType: 'product',
    resourceId: sellerId,
    metadata: { requestedCount: productIds.length, affectedCount, skippedCount: skipped.length },
  });

  sendData(res, { action, affectedCount, skipped });
};

export const exportSellerCatalogue: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
  const products = await Product.find({ sellerId, isArchived: false }).sort({ createdAt: -1 }).lean();
  const buffer = await generateCatalogueExportBuffer(products as any, format);
  res.setHeader(
    'Content-Type',
    format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv; charset=utf-8',
  );
  res.setHeader('Content-Disposition', `attachment; filename="quicky-catalogue-export.${format}"`);
  res.send(buffer);
};

