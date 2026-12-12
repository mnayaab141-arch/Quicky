import type mongoose from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { Product } from './product.model.js';

export function resolveVariantPricePaise(
  productPricePaise: number,
  variantPricePaise?: number | null,
): number {
  return variantPricePaise ?? productPricePaise;
}

export function normalizeVariantAttributes(
  attributes?: Map<string, string> | Record<string, string> | null,
): Record<string, string> {
  const entries = attributes instanceof Map
    ? Array.from(attributes.entries())
    : Object.entries(attributes ?? {});
  const result: Record<string, string> = {};
  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey).trim();
    const val = String(rawVal ?? '').trim();
    if (!key || !val) continue;
    result[key] = val;
  }
  return result;
}

export function buildVariantCombinationKey(
  attributes?: Map<string, string> | Record<string, string> | null,
): string {
  const normalized = normalizeVariantAttributes(attributes);
  const pairs = Object.entries(normalized)
    .filter(([key]) => !['sellingprice', 'mrp'].includes(key.toLowerCase()))
    .map(([key, value]) => [key.toLowerCase(), value.toLowerCase()] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify(pairs);
}

export function escapeSkuRegex(sku: string): string {
  return sku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Ensures none of the candidate SKUs collide with each other or with any
 * other non-archived product owned by the same seller.
 */
export async function assertSellerUniqueSkus(params: {
  sellerId?: string | mongoose.Types.ObjectId | null | undefined;
  skus: string[];
  excludeProductId?: string | mongoose.Types.ObjectId | undefined;
  session?: mongoose.ClientSession | undefined;
}): Promise<void> {
  const cleaned = params.skus.map((s) => s.trim()).filter(Boolean);
  if (!cleaned.length) return;

  const seen = new Set<string>();
  const duplicatesInPayload: string[] = [];
  for (const sku of cleaned) {
    const key = sku.toLowerCase();
    if (seen.has(key)) duplicatesInPayload.push(sku);
    else seen.add(key);
  }
  if (duplicatesInPayload.length) {
    throw new AppError(
      409,
      'DUPLICATE_SKU',
      `Duplicate SKU(s) detected: ${[...new Set(duplicatesInPayload)].join(', ')}. Every variant SKU must be unique.`,
    );
  }

  if (!params.sellerId) return;

  const regexList = cleaned.map((s) => new RegExp(`^${escapeSkuRegex(s)}$`, 'i'));
  const filter: Record<string, unknown> = {
    sellerId: params.sellerId,
    isArchived: false,
    $or: [
      { masterSku: { $in: regexList } },
      { 'variants.sku': { $in: regexList } },
    ],
  };
  if (params.excludeProductId) {
    filter._id = { $ne: params.excludeProductId };
  }

  const query = Product.find(filter).select('name masterSku variants.sku');
  if (params.session) query.session(params.session);
  const conflicts = await query.lean();
  if (!conflicts.length) return;

  const wantedLower = new Set(cleaned.map((s) => s.toLowerCase()));
  const collidingSkus = new Set<string>();
  for (const prod of conflicts) {
    if (prod.masterSku && wantedLower.has(prod.masterSku.toLowerCase())) {
      collidingSkus.add(`${prod.masterSku} (in "${prod.name}")`);
    }
    for (const v of prod.variants ?? []) {
      if (v.sku && wantedLower.has(v.sku.toLowerCase())) {
        collidingSkus.add(`${v.sku} (in "${prod.name}")`);
      }
    }
  }
  if (collidingSkus.size > 0) {
    throw new AppError(
      409,
      'DUPLICATE_SKU',
      `SKU already exists in your catalogue: ${Array.from(collidingSkus).slice(0, 5).join(', ')}.`,
    );
  }
}

export function makeUniqueSkuInSet(baseSku: string, usedLower: Set<string>): string {
  const trimmed = baseSku.trim().slice(0, 80) || 'SKU';
  if (!usedLower.has(trimmed.toLowerCase())) {
    usedLower.add(trimmed.toLowerCase());
    return trimmed;
  }
  let suffix = 2;
  while (true) {
    const tag = `-${suffix}`;
    const candidate = `${trimmed.slice(0, Math.max(1, 80 - tag.length))}${tag}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    suffix += 1;
  }
}
