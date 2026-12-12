import { z } from 'zod';
import { categoryMaster } from './categoryMaster.js';

export const imageUrlSchema = z.string().refine(
  (value) => isHttpsUrl(value) || isUploadedProductImage(value),
  'Use an HTTPS image URL or upload an image through the workspace.',
);
// Allow custom attribute names (e.g. "Screen Size", "RAM", "Colour", "Capacity (L)") while blocking MongoDB Map reserved chars ($ and .)
const mapKeySchema = z.string().trim().min(1).max(80).refine(
  (value) => !value.includes('.') && !value.startsWith('$') && !/[\u0000-\u001f]/.test(value),
  'Attribute names cannot contain dots (.) or start with $.',
);
const categoryIdSchema = z.string().refine(
  (value) => categoryMaster.some((category) => category.categoryId === value),
  'Choose a category from the shared category master.',
);
const subcategoryIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export function isValidSubcategory(categoryId: string, subcategoryId: string): boolean {
  return categoryMaster.some((category) =>
    category.categoryId === categoryId
    && category.subcategories.some((subcategory) => subcategory.subcategoryId === subcategoryId));
}

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isUploadedProductImage(value: string): boolean {
  return /^\/uploads\/product-images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/i.test(value) || /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}

const variationAttributeSchema = z.object({
  name: mapKeySchema,
  values: z.array(z.string().trim().min(1).max(80)).min(1).max(50),
}).strict();

const shippingDimensionsSchema = z.object({
  length: z.number().min(0).max(10000).nullable().optional(),
  width: z.number().min(0).max(10000).nullable().optional(),
  height: z.number().min(0).max(10000).nullable().optional(),
}).strict();

export const variantInputSchema = z.object({
  _id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  colorGroupId: z.string().trim().max(80).nullable().optional(),
  colorGroupName: z.string().trim().max(80).nullable().optional(),
  optionLabel: z.string().trim().max(80).nullable().optional(),
  optionValue: z.string().trim().max(80).nullable().optional(),
  sku: z.string().trim().max(80).optional(),
  attributes: z.record(mapKeySchema, z.string().trim().min(1).max(80)).default({}),
  pricePaise: z.number().int().min(1).max(100_000_000).nullable().optional(),
  mrpPaise: z.number().int().min(1).max(100_000_000).nullable().optional(),
  imageUrls: z.array(imageUrlSchema).max(8).default([]),
  stock: z.number().int().min(0).default(0),
  isAvailable: z.boolean().default(true),
});

const batchInputSchema = z.object({
  batchNumber: z.string().trim().min(1).max(80),
  manufacturingDate: z.string().trim().max(40).optional(),
  expiryDate: z.string().trim().min(4).max(40),
  stock: z.number().int().min(0).default(0),
}).strict();

const productCreateBaseSchema = z.object({
  sellerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  productGroupId: z.string().trim().max(120).optional(),
  name: z.string().trim().min(1).max(160),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180).optional(),
  brand: z.string().trim().max(120).optional(),
  description: z.string().trim().max(5000).default(''),
  specifications: z.record(mapKeySchema, z.string().trim().min(1).max(240)).optional(),
  variationAttributes: z.array(variationAttributeSchema).max(10).optional(),
  useVariantPricing: z.boolean().default(false),
  shippingWeightGrams: z.number().min(0).max(500_000).nullable().optional(),
  shippingDimensionsCm: shippingDimensionsSchema.nullable().optional(),
  status: z.enum(['draft', 'active', 'inactive']).optional(),
  categoryId: categoryIdSchema,
  subcategoryId: subcategoryIdSchema,
  productType: z.string().trim().min(1).max(160),
  pricePaise: z.number().int().min(1).max(100_000_000),
  basePricePaise: z.number().int().min(1).max(100_000_000).optional(),
  imageUrls: z.array(imageUrlSchema).max(12).default([]),
  stock: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).max(100_000).default(5),
  variants: z.array(variantInputSchema).max(200).default([]),
  isActive: z.boolean().default(true),
  masterSku: z.string().trim().max(100).optional(),
  barcode: z.string().trim().max(30).optional(),
  hsnCode: z.string().trim().max(20).optional(),
  printedUnitMrpPaise: z.number().int().min(0).optional(),
  sellerBasePricePaise: z.number().int().min(0).optional(),
  customerUnitPricePaise: z.number().int().min(0).optional(),
  minOrderQuantity: z.number().int().min(1).optional(),
  productGstRate: z.number().optional(),
  bestBeforeDate: z.string().trim().optional(),
  fssaiNumber: z.string().trim().regex(/^\d{14}$/, 'FSSAI license number must be exactly 14 digits.').optional().or(z.literal('')),
  batches: z.array(batchInputSchema).max(30).optional(),
  returnAllowed: z.boolean().optional(),
}).strict();

type ProductVariantCheckValues = {
  variants: Array<{
    sku?: string | undefined;
    attributes: Record<string, string>;
    pricePaise?: number | null | undefined;
    mrpPaise?: number | null | undefined;
  }>;
  stock?: number | undefined;
  pricePaise?: number | undefined;
};

function validateVariantsIntegrity(value: ProductVariantCheckValues, context: z.RefinementCtx): void {
  if (value.variants.length > 0 && value.stock !== undefined && value.stock !== 0) {
    context.addIssue({ code: 'custom', path: ['stock'], message: 'Use variant stock when variants are configured.' });
  }
  const variantSkus = new Set<string>();
  const variantCombinations = new Set<string>();
  value.variants.forEach((variant, index) => {
    const sku = variant.sku?.trim().toLocaleLowerCase();
    if (sku && variantSkus.has(sku)) {
      context.addIssue({ code: 'custom', path: ['variants', index, 'sku'], message: 'Variant SKUs must be unique within a product.' });
    }
    if (sku) variantSkus.add(sku);

    const effectivePrice = variant.pricePaise ?? value.pricePaise;
    if (variant.mrpPaise && effectivePrice && variant.mrpPaise < effectivePrice) {
      context.addIssue({ code: 'custom', path: ['variants', index, 'mrpPaise'], message: 'Variant MRP must be at least its selling price.' });
    }

    const combination = JSON.stringify(Object.entries(variant.attributes)
      .filter(([key]) => !['sellingprice', 'mrp'].includes(key.toLocaleLowerCase()))
      .map(([key, attribute]) => [key.trim().toLocaleLowerCase(), attribute.trim().toLocaleLowerCase()] as const)
      .sort(([left], [right]) => left.localeCompare(right)));
    if (variantCombinations.has(combination)) {
      context.addIssue({ code: 'custom', path: ['variants', index, 'attributes'], message: 'Variant combinations must be unique within a product.' });
    }
    variantCombinations.add(combination);
  });
}

type ProductCreateValues = Pick<
  z.infer<typeof productCreateBaseSchema>,
  'categoryId' | 'subcategoryId' | 'stock' | 'variants' | 'pricePaise' | 'status' | 'description'
>;

function validateProductCreate(value: ProductCreateValues, context: z.RefinementCtx): void {
  if (!isValidSubcategory(value.categoryId, value.subcategoryId)) {
    context.addIssue({ code: 'custom', path: ['subcategoryId'], message: 'Choose a subcategory within the selected category.' });
  }
  if (value.status !== 'draft' && !value.description.trim()) {
    context.addIssue({ code: 'custom', path: ['description'], message: 'Product description is required before publishing.' });
  }
  validateVariantsIntegrity(value, context);
}

export const productCreateSchema = productCreateBaseSchema.superRefine(validateProductCreate);

export const productUpdateSchema = z.object({
  sellerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  productGroupId: z.string().trim().max(120).nullable().optional(),
  name: z.string().trim().min(1).max(160).optional(),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180).optional(),
  brand: z.string().trim().max(120).optional(),
  description: z.string().trim().max(5000).optional(),
  specifications: z.record(mapKeySchema, z.string().trim().min(1).max(240)).optional(),
  variationAttributes: z.array(variationAttributeSchema).max(10).optional(),
  useVariantPricing: z.boolean().optional(),
  shippingWeightGrams: z.number().min(0).max(500_000).nullable().optional(),
  shippingDimensionsCm: shippingDimensionsSchema.nullable().optional(),
  status: z.enum(['draft', 'active', 'inactive']).optional(),
  categoryId: categoryIdSchema.optional(),
  subcategoryId: subcategoryIdSchema.optional(),
  productType: z.string().trim().min(1).max(160).optional(),
  pricePaise: z.number().int().min(1).max(100_000_000).optional(),
  printedUnitMrpPaise: z.number().int().min(0).optional(),
  imageUrls: z.array(imageUrlSchema).max(12).optional(),
  variants: z.array(variantInputSchema).max(200).optional(),
  lowStockThreshold: z.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional(),
  stock: z.number().int().min(0).optional(),
  masterSku: z.string().trim().max(100).optional(),
  barcode: z.string().trim().max(30).optional(),
  hsnCode: z.string().trim().max(20).optional(),
  productGstRate: z.number().optional(),
  bestBeforeDate: z.string().trim().optional(),
  fssaiNumber: z.string().trim().regex(/^\d{14}$/, 'FSSAI license number must be exactly 14 digits.').optional().or(z.literal('')),
  batches: z.array(batchInputSchema).max(30).optional(),
}).strict().superRefine((value, context) => {
  if (Object.keys(value).length === 0) {
    context.addIssue({ code: 'custom', message: 'At least one field is required.' });
  }
  if (Boolean(value.categoryId) !== Boolean(value.subcategoryId)) {
    context.addIssue({ code: 'custom', path: ['subcategoryId'], message: 'Category and subcategory must be updated together.' });
  }
  if (value.categoryId && value.subcategoryId && !isValidSubcategory(value.categoryId, value.subcategoryId)) {
    context.addIssue({ code: 'custom', path: ['subcategoryId'], message: 'Choose a subcategory within the selected category.' });
  }
  if (value.variants) {
    validateVariantsIntegrity({ variants: value.variants, stock: value.stock, pricePaise: value.pricePaise }, context);
  }
});

export const productListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  categoryId: categoryIdSchema.optional(),
  subcategoryId: subcategoryIdSchema.optional(),
  quickyCategory: z.string().trim().min(1).max(60).optional(),
  sellerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['nearby', 'newest', 'price_asc', 'price_desc']).default('newest'),
  browseMode: z.enum(['my_area', 'entire_city']).default('entire_city'),
  locality: z.string().trim().max(100).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  radiusKm: z.coerce.number().min(0.5).max(50).default(10),
}).strict();

export const sellerProductCreateSchema = productCreateBaseSchema
  .omit({ sellerId: true, returnAllowed: true })
  .superRefine((value, context) => {
    validateProductCreate(value, context);
    if (value.status !== 'draft') {
      const uniqueImages = new Set<string>([
        ...(value.imageUrls ?? []),
        ...(value.variants ?? []).flatMap((v) => v.imageUrls ?? []),
      ]);
      if (uniqueImages.size < 3) {
        context.addIssue({
          code: 'custom',
          path: ['imageUrls'],
          message: 'Minimum 3 actual product photos are required before submitting for approval (or save as Draft first).',
        });
      }
    }
  });

export const bulkProductActionSchema = z.object({
  productIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(100),
  action: z.enum(['archive', 'delete', 'activate', 'deactivate', 'publish_drafts']),
}).strict();

export const bestSellerQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(12).default(5),
}).strict();

export const slugParamsSchema = z.object({ slug: z.string().min(1).max(180) });
export const idParamsSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
