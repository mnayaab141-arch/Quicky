import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { sendPage } from '../../utils/apiResponse.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { Product } from '../catalog/product.model.js';
import { Seller } from '../../models/Seller.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';

function cityScope(req: Parameters<RequestHandler>[0]): string {
  const city = req.user?.assignedCity?.trim();
  if (!city) throw new AppError(403, 'CITY_SCOPE_REQUIRED', 'This City Admin account has no assigned city.');
  return city;
}

export function cityRegex(city: string): RegExp {
  return new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

const DISTRICT_SELLERS_CACHE_TTL_MS = 15_000;
const districtSellersCache = new Map<
  string,
  { expiresAt: number; sellerIds: mongoose.Types.ObjectId[]; sellerShopNames: Map<string, string> }
>();

export function invalidateDistrictSellerCache(city?: string): void {
  if (city) {
    districtSellersCache.delete(city.trim().toLowerCase());
  } else {
    districtSellersCache.clear();
  }
}

export async function getDistrictSellerIds(city: string): Promise<{
  sellerIds: mongoose.Types.ObjectId[];
  sellerShopNames: Map<string, string>;
}> {
  const cacheKey = city.trim().toLowerCase();
  const cached = districtSellersCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      sellerIds: cached.sellerIds,
      sellerShopNames: new Map(cached.sellerShopNames),
    };
  }

  const cFilter = cityRegex(city);
  const [users, apps, sellers] = await Promise.all([
    User.find({ role: 'seller', assignedCity: cFilter }).select('_id name phoneE164').lean(),
    SellerApplication.find({ city: cFilter, status: 'approved' }).select('sellerId shgName representative phoneE164').lean(),
    Seller.find({ 'pickupAddress.city': cFilter }).select('userId shgName supplierDetails.shgName').lean(),
  ]);

  const idSet = new Set<string>();
  const shopNames = new Map<string, string>();

  for (const u of users) {
    const sid = String(u._id);
    idSet.add(sid);
    shopNames.set(sid, u.name || u.phoneE164 || 'Seller');
  }
  for (const s of sellers as any[]) {
    if (s.userId) {
      const sid = String(s.userId);
      idSet.add(sid);
      const label = s.shgName || s.supplierDetails?.shgName;
      if (label) shopNames.set(sid, label);
    }
  }
  for (const a of apps) {
    if (a.sellerId) {
      const sid = String(a.sellerId);
      idSet.add(sid);
      const label = a.shgName || a.representative;
      if (label) shopNames.set(sid, label);
    }
  }

  const sellerIds = Array.from(idSet)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  districtSellersCache.set(cacheKey, {
    expiresAt: Date.now() + DISTRICT_SELLERS_CACHE_TTL_MS,
    sellerIds,
    sellerShopNames: shopNames,
  });

  return { sellerIds, sellerShopNames: new Map(shopNames) };
}

/**
 * Builds a comprehensive District order filter so orders are NEVER hidden if
 * reverse-geocoding wrote a nearby town name (e.g. "Saugor" for PIN 470661)
 * while the district, postal code, seller pickup, or participating sellers belong to `city`.
 */
export async function buildDistrictOrderScope(city: string): Promise<{
  scopeFilter: Record<string, unknown>;
  sellerIds: mongoose.Types.ObjectId[];
  sellerShopNames: Map<string, string>;
}> {
  const cFilter = cityRegex(city);
  const { sellerIds, sellerShopNames } = await getDistrictSellerIds(city);

  const orClauses: Array<Record<string, unknown>> = [
    { 'address.city': cFilter },
    { 'address.district': cFilter },
    { 'sellerPickup.city': cFilter },
    { 'pickupStops.city': cFilter },
  ];

  if (city.trim().toLowerCase() === 'damoh') {
    orClauses.push({ 'address.postalCode': /^4706\d\d$/ });
  }

  if (sellerIds.length > 0) {
    orClauses.push({ 'items.sellerId': { $in: sellerIds } });
    orClauses.push({ 'subOrders.sellerId': { $in: sellerIds } });
    orClauses.push({ 'sellerPickup.sellerId': { $in: sellerIds } });
  }

  return {
    scopeFilter: { $or: orClauses },
    sellerIds,
    sellerShopNames,
  };
}

function fmtAuditVal(field: string, val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (field === 'pricePaise' && typeof val === 'number') {
    return `₹${(val / 100).toFixed(2)}`;
  }
  if (typeof val === 'boolean') return val ? 'Active' : 'Inactive';
  return String(val);
}

const activityQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().optional(),
  sellerId: z.string().trim().optional(),
  field: z.string().trim().optional(),
  category: z.string().trim().optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});

export const listCityAdminProductChanges: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = activityQuerySchema.parse(req.query);
  const { sellerIds, sellerShopNames } = await getDistrictSellerIds(city);

  const districtProducts = await Product.find(
    sellerIds.length > 0
      ? { sellerId: { $in: sellerIds }, status: { $ne: 'draft' }, isArchived: false }
      : { _id: { $in: [] } },
  )
    .select('_id name sellerId pricePaise stock approvalStatus status imageUrls updatedAt')
    .lean();

  const productMap = new Map<string, any>();
  for (const p of districtProducts) {
    productMap.set(String(p._id), p);
  }
  const productIds = Array.from(productMap.keys());

  const logFilter: Record<string, unknown> = {
    resourceType: 'product',
    ...(productIds.length > 0 ? { resourceId: { $in: productIds } } : { resourceId: '__none__' }),
  };
  if (query.from || query.to) {
    logFilter.createdAt = {
      ...(query.from ? { $gte: new Date(query.from) } : {}),
      ...(query.to ? { $lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
    };
  }

  const logs = await AuditLog.find(logFilter).sort({ createdAt: -1 }).limit(300).lean();
  const actorIds = Array.from(
    new Set(logs.map((l) => (l.actorId ? String(l.actorId) : '')).filter((id) => mongoose.Types.ObjectId.isValid(id))),
  );
  const actors = actorIds.length
    ? await User.find({ _id: { $in: actorIds } }).select('_id name role').lean()
    : [];
  const actorMap = new Map(actors.map((a) => [String(a._id), a]));

  const rows: Array<{
    id: string;
    productId: string;
    productName: string;
    productImage?: string;
    sellerId: string;
    sellerName: string;
    field: string;
    previousValue: string;
    newValue: string;
    updatedBy: string;
    approvalStatus: string;
    createdAt: Date;
  }> = [];

  for (const log of logs) {
    const prod = productMap.get(String(log.resourceId));
    const meta = (log.metadata || {}) as Record<string, any>;
    if (!prod || prod.status === 'draft' || meta.status === 'draft') continue;
    const sid = prod?.sellerId ? String(prod.sellerId) : String(meta.sellerId || '');
    if (query.sellerId && sid !== query.sellerId) continue;

    const productName = prod?.name || meta.productName || 'Product';
    const productImage = prod?.imageUrls?.[0] || undefined;
    const sellerName = sellerShopNames.get(sid) || 'District Seller';
    const actor = log.actorId ? actorMap.get(String(log.actorId)) : undefined;
    const updatedBy = actor?.name || sellerName;
    const approvalStatus = meta.approvalStatus || prod?.approvalStatus || 'approved';

    if (Array.isArray(meta.fieldChanges) && meta.fieldChanges.length > 0) {
      for (const ch of meta.fieldChanges) {
        rows.push({
          id: `${log._id}:${ch.field}`,
          productId: String(log.resourceId),
          productName,
          ...(productImage ? { productImage } : {}),
          sellerId: sid,
          sellerName,
          field: ch.field === 'pricePaise' ? 'Price' : ch.field === 'stock' ? 'Stock' : ch.field,
          previousValue: fmtAuditVal(ch.field, ch.previousValue),
          newValue: fmtAuditVal(ch.field, ch.newValue),
          updatedBy,
          approvalStatus,
          createdAt: log.createdAt,
        });
      }
    } else if (log.action === 'seller.inventory.adjusted') {
      const prev = meta.previousValue !== undefined ? String(meta.previousValue) : '—';
      const next =
        meta.newValue !== undefined
          ? String(meta.newValue)
          : meta.quantityChange !== undefined
            ? `${meta.quantityChange >= 0 ? '+' : ''}${meta.quantityChange}`
            : 'Adjusted';
      rows.push({
        id: String(log._id),
        productId: String(log.resourceId),
        productName,
        ...(productImage ? { productImage } : {}),
        sellerId: sid,
        sellerName,
        field: 'Stock',
        previousValue: prev,
        newValue: next,
        updatedBy,
        approvalStatus,
        createdAt: log.createdAt,
      });
    } else {
      rows.push({
        id: String(log._id),
        productId: String(log.resourceId),
        productName,
        ...(productImage ? { productImage } : {}),
        sellerId: sid,
        sellerName,
        field:
          log.action === 'product.seller_submitted' || log.action === 'product.created'
            ? 'New Listing'
            : log.action.includes('review')
              ? 'Moderation'
              : Array.isArray(meta.changedFields)
                ? meta.changedFields.join(', ')
                : log.action,
        previousValue: '—',
        newValue:
          log.action === 'product.seller_submitted'
            ? `Submitted (${fmtAuditVal('pricePaise', prod?.pricePaise)})`
            : approvalStatus,
        updatedBy,
        approvalStatus,
        createdAt: log.createdAt,
      });
    }
  }

  const filtered = rows.filter((r) => {
    if (query.field && query.field !== 'all') {
      if (query.field.toLowerCase() !== r.field.toLowerCase()) return false;
    }
    if (query.q) {
      const q = query.q.toLowerCase();
      const hay = `${r.productName} ${r.productId} ${r.sellerName} ${r.field}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const paged = filtered.slice((query.page - 1) * query.limit, query.page * query.limit);
  sendPage(res, paged, query.page, query.limit, total);
};

export const listCityAdminSellerActivity: RequestHandler = async (req, res) => {
  const city = cityScope(req);
  const query = activityQuerySchema.parse(req.query);
  const { sellerIds, sellerShopNames } = await getDistrictSellerIds(city);
  const sellerIdStrings = sellerIds.map((id) => String(id));

  const logFilter: Record<string, unknown> = sellerIds.length > 0
    ? {
        $or: [
          { actorId: { $in: sellerIds } },
          { resourceType: 'seller', resourceId: { $in: sellerIdStrings } },
          { 'metadata.sellerId': { $in: sellerIdStrings } },
        ],
      }
    : { actorId: '__none__' };

  if (query.from || query.to) {
    logFilter.createdAt = {
      ...(query.from ? { $gte: new Date(query.from) } : {}),
      ...(query.to ? { $lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
    };
  }

  const [logs, recentApps] = await Promise.all([
    AuditLog.find(logFilter).sort({ createdAt: -1 }).limit(250).lean(),
    SellerApplication.find({ city: cityRegex(city) })
      .sort({ updatedAt: -1 })
      .limit(50)
      .select('_id sellerId shgName representative status createdAt reviewedAt')
      .lean(),
  ]);

  const events: Array<{
    id: string;
    sellerId: string;
    sellerName: string;
    category: 'orders' | 'products' | 'shop' | 'onboarding';
    description: string;
    relatedRef: string;
    previousValue: string;
    newValue: string;
    status: string;
    timestamp: Date;
  }> = [];

  for (const app of recentApps) {
    const sid = app.sellerId ? String(app.sellerId) : String(app._id);
    const shopName = app.shgName || app.representative || sellerShopNames.get(sid) || 'Seller Applicant';
    events.push({
      id: `app:${app._id}`,
      sellerId: sid,
      sellerName: shopName,
      category: 'onboarding',
      description: app.status === 'approved' ? 'Seller registration approved' : `Seller onboarding application (${app.status})`,
      relatedRef: String(app._id).slice(-8).toUpperCase(),
      previousValue: app.status === 'approved' ? 'pending' : '—',
      newValue: app.status,
      status: app.status,
      timestamp: (app.reviewedAt || app.createdAt) as Date,
    });
  }

  for (const log of logs) {
    const meta = (log.metadata || {}) as Record<string, any>;
    const sid = log.actorId ? String(log.actorId) : String(meta.sellerId || log.resourceId || '');
    const shopName = sellerShopNames.get(sid) || 'District Seller';

    let category: 'orders' | 'products' | 'shop' | 'onboarding' = 'orders';
    let description = log.action.replaceAll('.', ' ').replaceAll('_', ' ');
    let relatedRef = meta.orderReference || meta.productName || String(log.resourceId || '').slice(-8);
    let prev = meta.previousValue !== undefined ? String(meta.previousValue) : meta.priorStatus || '—';
    let next = meta.newValue !== undefined ? String(meta.newValue) : meta.sellerStatus || meta.status || '—';
    let status = meta.parentStatus || meta.approvalStatus || next || 'recorded';

    if (log.action === 'seller.order.status_updated') {
      category = 'orders';
      const st = String(meta.sellerStatus || meta.status || '').replaceAll('_', ' ');
      description =
        meta.totalSellers && meta.totalSellers > 1
          ? `Marked sub-order "${st}" (${meta.readySellers}/${meta.totalSellers} sellers ready)`
          : `Updated order status to "${st}"`;
    } else if (log.action === 'seller.shop.availability_changed') {
      category = 'shop';
      description = meta.isOpen ? 'Opened shop for live orders' : 'Temporarily closed shop';
      status = meta.isOpen ? 'open' : 'closed';
    } else if (log.resourceType === 'product' || log.action.includes('product') || log.action.includes('inventory')) {
      category = 'products';
      if (Array.isArray(meta.fieldChanges) && meta.fieldChanges.length > 0) {
        const first = meta.fieldChanges[0];
        description = `Updated ${meta.productName || 'product'} (${meta.fieldChanges.map((c: any) => c.field).join(', ')})`;
        prev = fmtAuditVal(first.field, first.previousValue);
        next = fmtAuditVal(first.field, first.newValue);
      } else if (log.action === 'seller.inventory.adjusted') {
        description = `Adjusted stock for ${meta.productName || 'product'}`;
      } else if (log.action === 'product.seller_submitted') {
        description = `Submitted new product listing`;
      }
    }

    events.push({
      id: String(log._id),
      sellerId: sid,
      sellerName: shopName,
      category,
      description,
      relatedRef: String(relatedRef || '—'),
      previousValue: String(prev),
      newValue: String(next),
      status: String(status),
      timestamp: log.createdAt,
    });
  }

  events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const filtered = events.filter((ev) => {
    if (query.sellerId && ev.sellerId !== query.sellerId) return false;
    if (query.category && query.category !== 'all' && ev.category !== query.category) return false;
    if (query.q) {
      const q = query.q.toLowerCase();
      const hay = `${ev.sellerName} ${ev.description} ${ev.relatedRef} ${ev.status}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const paged = filtered.slice((query.page - 1) * query.limit, query.page * query.limit);
  sendPage(res, paged, query.page, query.limit, total);
};
