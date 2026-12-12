import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { sendData, sendPage } from '../../utils/apiResponse.js';
import { authenticatedUserId } from '../../utils/authenticatedUser.js';
import { AuditLog } from '../audit/auditLog.model.js';
import { User } from '../auth/user.model.js';
import { InventoryAdjustment } from '../inventory/inventoryAdjustment.model.js';
import { Order } from '../orders/order.model.js';
import { Seller } from '../../models/Seller.js';
import { SellerApplication } from '../seller/sellerApplication.model.js';
import { Settings } from '../settings/settings.model.js';
import { BulkImport } from './bulkImport.model.js';
import {
  buildInventoryUpdatePreview,
  buildProductImportPreview,
  extractZipImages,
  generateInventoryTemplateBuffer,
  generateImportReportBuffer,
  generateProductTemplateBuffer,
  generateSampleImagesZipBuffer,
  parseSpreadsheetBuffer,
  type ExistingSellerSkuTarget,
  type StagedBulkProductGroup,
  type StagedInventoryUpdateRow,
} from './bulkImport.service.js';
import { getCategoryCommissionDefinition, getEffectiveCommissionRates } from './commissionRates.js';
import { resolveSellerHsnCode } from './hsnCode.js';
import { calculateProductFinancials, FIVE_LAKH_THRESHOLD_PAISE, getIndianFinancialYearBounds } from './pricingTaxEngine.js';
import { Product } from './product.model.js';
import { validateAndStoreImageBuffer } from './productImageUpload.js';
import { assertSellerUniqueSkus, normalizeVariantAttributes } from './productVariants.js';

const MIN_LINE_SUBTOTAL_PAISE = 3000;

export const receiveBulkUploadFiles = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 55 * 1024 * 1024, files: 2 },
  fileFilter(_req, file, callback) {
    const lower = file.originalname.toLowerCase();
    if (file.fieldname === 'file') {
      if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
        callback(new AppError(400, 'UNSUPPORTED_FILE_FORMAT', 'Upload a valid Excel (.xlsx) or CSV (.csv) file.'));
        return;
      }
      callback(null, true);
      return;
    }
    if (file.fieldname === 'imagesZip') {
      if (!lower.endsWith('.zip')) {
        callback(new AppError(400, 'UNSUPPORTED_ZIP_FORMAT', 'Upload product images in a .zip archive.'));
        return;
      }
      callback(null, true);
      return;
    }
    callback(new AppError(400, 'UNEXPECTED_FILE_FIELD', `Unexpected upload field "${file.fieldname}".`));
  },
}).fields([
  { name: 'file', maxCount: 1 },
  { name: 'imagesZip', maxCount: 1 },
]);

const templateQuerySchema = z.object({
  type: z.enum(['products', 'inventory', 'images']).default('products'),
  format: z.enum(['xlsx', 'csv', 'zip']).default('xlsx'),
});

const inventoryPreviewBodySchema = z.object({
  stockUpdateMode: z.enum(['replace', 'add']),
});

const confirmImportBodySchema = z.object({
  publishMode: z.enum(['draft', 'submit_for_review']).default('draft'),
  stockUpdateMode: z.enum(['replace', 'add']).optional(),
}).strict();

const importParamsSchema = z.object({
  importId: z.string().regex(/^[a-f\d]{24}$/i),
});

const listImportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  importType: z.enum(['products', 'inventory']).optional(),
});

async function isSellerFoodVerified(sellerId: string): Promise<boolean> {
  const seller = await User.findById(sellerId).select('phoneE164').lean();
  const [app, sellerProfile] = await Promise.all([
    SellerApplication.findOne({
      $or: [
        { sellerId },
        ...(seller?.phoneE164 ? [{ phoneE164: seller.phoneE164 }] : []),
      ],
      status: 'approved',
      fssaiStatus: 'verified',
      fssaiRegistrationNumber: /^\d{14}$/,
    }).select('_id').lean(),
    Seller.findOne({
      userId: sellerId,
      'supplierDetails.fssaiNumber': /^\d{14}$/,
    }).select('_id').lean(),
  ]);
  return Boolean(app || sellerProfile);
}

async function resolveUniqueSlug(base: string, session?: mongoose.ClientSession): Promise<string> {
  const normalizedBase = base.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
  let candidate = normalizedBase.slice(0, 180);
  let counter = 2;
  while (true) {
    const query = Product.findOne({ slug: candidate }).select('_id');
    if (session) query.session(session);
    const exists = await query.lean();
    if (!exists) return candidate;
    const suffix = `-${counter}`;
    candidate = `${normalizedBase.slice(0, Math.max(1, 180 - suffix.length)).replace(/-+$/, '')}${suffix}`;
    counter += 1;
  }
}

export const downloadBulkTemplate: RequestHandler = async (req, res) => {
  const { type, format } = templateQuerySchema.parse(req.query);
  if (type === 'images' || format === 'zip') {
    const buffer = await generateSampleImagesZipBuffer();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="quicky-sample-photos.zip"');
    res.send(buffer);
    return;
  }
  const sheetFormat: 'xlsx' | 'csv' = format === 'csv' ? 'csv' : 'xlsx';
  const buffer = type === 'inventory'
    ? await generateInventoryTemplateBuffer(sheetFormat)
    : await generateProductTemplateBuffer(sheetFormat);
  const fileName = type === 'inventory'
    ? `quicky-inventory-update-template.${sheetFormat}`
    : `quicky-bulk-products-template.${sheetFormat}`;
  res.setHeader(
    'Content-Type',
    sheetFormat === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv; charset=utf-8',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(buffer);
};

export const previewBulkProductImport: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const spreadsheetFile = files?.file?.[0];
  const zipFile = files?.imagesZip?.[0];
  if (!spreadsheetFile) {
    throw new AppError(400, 'FILE_REQUIRED', 'Choose an Excel (.xlsx) or CSV (.csv) spreadsheet to preview.');
  }

  let parsedRows;
  try {
    parsedRows = await parseSpreadsheetBuffer(spreadsheetFile.buffer, spreadsheetFile.originalname);
  } catch (err) {
    if (err instanceof AppError) throw err;
    const detail = err instanceof Error ? err.message : 'Unable to read spreadsheet.';
    throw new AppError(400, 'INVALID_SPREADSHEET', `Could not read "${spreadsheetFile.originalname}": ${detail}. Please re-save as standard .xlsx or .csv and try again.`);
  }
  const zipResult = zipFile ? await extractZipImages(zipFile.buffer) : null;

  const [existingProducts, sellerDoc, foodVerified] = await Promise.all([
    Product.find({ sellerId, isArchived: false }).select('masterSku productGroupId variants.sku').lean(),
    Seller.findOne({ userId: sellerId }).select('supplierDetails.shgName supplierDetails.storeDisplayName').lean(),
    isSellerFoodVerified(sellerId),
  ]);

  const existingSellerSkusLower = new Set<string>();
  const existingProductGroupIdsLower = new Set<string>();
  for (const prod of existingProducts) {
    if (prod.masterSku) existingSellerSkusLower.add(prod.masterSku.toLowerCase());
    if (prod.productGroupId) existingProductGroupIdsLower.add(prod.productGroupId.toLowerCase());
    for (const v of prod.variants ?? []) {
      if (v.sku) existingSellerSkusLower.add(v.sku.toLowerCase());
    }
  }

  const preview = buildProductImportPreview({
    rows: parsedRows,
    existingSellerSkusLower,
    existingProductGroupIdsLower,
    sellerId,
    sellerBrandFallback: sellerDoc?.supplierDetails?.storeDisplayName || sellerDoc?.supplierDetails?.shgName || 'QKY',
    sellerFoodVerified: foodVerified,
    zipResult,
  });

  // Store only referenced, validated ZIP images so preview thumbnails and confirmed products share the exact verified assets
  const storedUrlByZipKey = new Map<string, string>();
  if (zipResult && preview.referencedZipKeys.length > 0) {
    for (const zipKey of preview.referencedZipKeys) {
      const entry = zipResult.imagesByKey.get(zipKey);
      if (!entry) continue;
      const storedUrl = await validateAndStoreImageBuffer(entry.buffer, entry.mime);
      storedUrlByZipKey.set(zipKey, storedUrl);
    }
  }

  const resolveRefToUrl = (ref: string): string => {
    const trimmed = ref.trim();
    if (trimmed.startsWith('https://') || trimmed.startsWith('/uploads/product-images/') || trimmed.startsWith('data:image/')) {
      return trimmed;
    }
    const normPath = trimmed.replace(/\\/g, '/').toLowerCase();
    const baseKey = normPath.split('/').pop() ?? normPath;
    return storedUrlByZipKey.get(normPath) ?? storedUrlByZipKey.get(baseKey) ?? '';
  };

  for (const group of preview.groups) {
    group.resolvedCommonImageUrls = Array.from(new Set(group.commonImageRefs.map(resolveRefToUrl).filter(Boolean))).slice(0, 12);
    for (const variant of group.variants) {
      variant.resolvedImageUrls = Array.from(new Set(variant.imageRefs.map(resolveRefToUrl).filter(Boolean))).slice(0, 8);
    }
  }

  const safeIssues = preview.issues.map((issue) => ({
    ...issue,
    productName: issue.productName ? String(issue.productName).slice(0, 200) : null,
    reasonCode: issue.reasonCode ? String(issue.reasonCode).slice(0, 75) : null,
    message: String(issue.message || 'Validation issue').slice(0, 950),
    howToFix: issue.howToFix ? String(issue.howToFix).slice(0, 580) : null,
  }));

  const importDoc = await BulkImport.create({
    sellerId: new mongoose.Types.ObjectId(sellerId),
    importType: 'products',
    fileName: spreadsheetFile.originalname.slice(0, 250),
    zipFileName: zipFile?.originalname ? zipFile.originalname.slice(0, 250) : null,
    status: 'previewed',
    totalProducts: preview.totalProducts,
    totalVariants: preview.totalVariants,
    totalRows: preview.totalRows,
    validRows: preview.validRows,
    successfulRows: 0,
    failedRows: preview.failedRows,
    warningsCount: preview.warningsCount,
    duplicateCount: preview.duplicateCount,
    issues: safeIssues,
    stagedPayload: { groups: preview.groups },
    reportRows: [],
  });

  sendData(res, {
    importId: String(importDoc._id),
    importType: 'products',
    fileName: importDoc.fileName,
    zipFileName: importDoc.zipFileName,
    totalRows: preview.totalRows,
    totalProducts: preview.totalProducts,
    totalVariants: preview.totalVariants,
    validRows: preview.validRows,
    failedRows: preview.failedRows,
    warningsCount: preview.warningsCount,
    duplicateCount: preview.duplicateCount,
    issues: preview.issues,
    groups: preview.groups.map((g) => {
      const uniqueImageCount = new Set([
        ...g.resolvedCommonImageUrls,
        ...g.variants.flatMap((v) => v.resolvedImageUrls),
      ]).size;
      const draftReasons = [...(g.draftReasons ?? [])];
      if (uniqueImageCount < 3 && draftReasons.length === 0) {
        draftReasons.push(`Only ${uniqueImageCount}/3 unique photos — add ${3 - uniqueImageCount} more different photo(s)`);
      }
      if (!g.description.trim() && !draftReasons.some((r) => r.toLowerCase().includes('description'))) {
        draftReasons.push('Description is empty — add a short product description');
      }
      return {
        productGroupId: g.productGroupId,
        name: g.name,
        categoryName: g.categoryName,
        subcategoryName: g.subcategoryName,
        brand: g.brand ?? '',
        masterSku: g.masterSku,
        pricePaise: g.pricePaise,
        useVariantPricing: g.useVariantPricing,
        variationAttributes: g.variationAttributes,
        commonImageCount: g.resolvedCommonImageUrls.length,
        uniqueImageCount,
        commonImageUrls: g.resolvedCommonImageUrls.slice(0, 4),
        variantCount: g.variants.length,
        totalStock: g.variants.reduce((s, v) => s + v.stock, 0),
        canSubmitForReview: uniqueImageCount >= 3 && Boolean(g.description.trim()),
        draftReasons,
        variants: g.variants.map((v) => ({
          rowNumber: v.rowNumber,
          sku: v.sku,
          attributes: v.attributes,
          pricePaise: v.pricePaise,
          mrpPaise: v.mrpPaise,
          stock: v.stock,
          isAvailable: v.isAvailable,
          imageCount: v.resolvedImageUrls.length,
          previewImageUrl: v.resolvedImageUrls[0] ?? g.resolvedCommonImageUrls[0] ?? null,
        })),
      };
    }),
  }, 201);
};

export const previewBulkInventoryUpdate: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const spreadsheetFile = files?.file?.[0];
  if (!spreadsheetFile) {
    throw new AppError(400, 'FILE_REQUIRED', 'Choose an Excel (.xlsx) or CSV (.csv) inventory file.');
  }
  const { stockUpdateMode } = inventoryPreviewBodySchema.parse(req.body);
  let parsedRows;
  try {
    parsedRows = await parseSpreadsheetBuffer(spreadsheetFile.buffer, spreadsheetFile.originalname);
  } catch (err) {
    if (err instanceof AppError) throw err;
    const detail = err instanceof Error ? err.message : 'Unable to read spreadsheet.';
    throw new AppError(400, 'INVALID_SPREADSHEET', `Could not read "${spreadsheetFile.originalname}": ${detail}.`);
  }

  const products = await Product.find({ sellerId, isArchived: false })
    .select('name masterSku pricePaise printedUnitMrpPaise stock variants')
    .lean();

  const targetsBySkuLower = new Map<string, ExistingSellerSkuTarget>();
  for (const prod of products) {
    if (prod.variants && prod.variants.length > 0) {
      for (const v of prod.variants) {
        if (!v.sku) continue;
        const attrs = normalizeVariantAttributes(v.attributes);
        const variantLabel = Object.entries(attrs)
          .filter(([k]) => !['sellingprice', 'mrp'].includes(k.toLowerCase()))
          .map(([k, val]) => `${k}: ${val}`)
          .join(' / ');
        const resolvedMrp = v.mrpPaise ?? prod.printedUnitMrpPaise;
        targetsBySkuLower.set(v.sku.toLowerCase(), {
          productId: String(prod._id),
          productName: prod.name,
          variantId: String(v._id),
          variantLabel: variantLabel || v.sku,
          sku: v.sku,
          currentStock: v.stock ?? 0,
          currentPricePaise: v.pricePaise ?? prod.pricePaise,
          ...(resolvedMrp != null ? { currentMrpPaise: resolvedMrp } : {}),
        });
      }
    } else if (prod.masterSku) {
      targetsBySkuLower.set(prod.masterSku.toLowerCase(), {
        productId: String(prod._id),
        productName: prod.name,
        sku: prod.masterSku,
        currentStock: prod.stock ?? 0,
        currentPricePaise: prod.pricePaise,
        ...(prod.printedUnitMrpPaise ? { currentMrpPaise: prod.printedUnitMrpPaise } : {}),
      });
    }
  }

  const preview = buildInventoryUpdatePreview({
    rows: parsedRows,
    stockUpdateMode,
    sellerTargetsBySkuLower: targetsBySkuLower,
  });

  const importDoc = await BulkImport.create({
    sellerId: new mongoose.Types.ObjectId(sellerId),
    importType: 'inventory',
    stockUpdateMode,
    fileName: spreadsheetFile.originalname,
    status: 'previewed',
    totalProducts: new Set(preview.updates.map((u) => u.productId)).size,
    totalVariants: preview.updates.length,
    totalRows: preview.totalRows,
    validRows: preview.validRows,
    successfulRows: 0,
    failedRows: preview.failedRows,
    warningsCount: preview.warningsCount,
    duplicateCount: preview.duplicateCount,
    issues: preview.issues,
    stagedPayload: { updates: preview.updates },
    reportRows: [],
  });

  sendData(res, {
    importId: String(importDoc._id),
    importType: 'inventory',
    stockUpdateMode,
    fileName: importDoc.fileName,
    totalRows: preview.totalRows,
    validRows: preview.validRows,
    failedRows: preview.failedRows,
    warningsCount: preview.warningsCount,
    duplicateCount: preview.duplicateCount,
    issues: preview.issues,
    updates: preview.updates,
  }, 201);
};

export const confirmBulkImport: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const { importId } = importParamsSchema.parse(req.params);
  const body = confirmImportBodySchema.parse(req.body ?? {});

  const lockedImport = await BulkImport.findOneAndUpdate(
    { _id: importId, sellerId, status: 'previewed' },
    { $set: { status: 'processing', ...(body.publishMode ? { publishMode: body.publishMode } : {}) } },
    { new: true },
  );
  if (!lockedImport) {
    const existing = await BulkImport.findOne({ _id: importId, sellerId }).select('status').lean();
    if (!existing) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Bulk import session not found.');
    throw new AppError(409, 'IMPORT_ALREADY_PROCESSED', `This bulk import is already in "${existing.status}" state.`);
  }

  const reportRows: Array<Record<string, unknown>> = [];
  let successfulRows = 0;
  let failedExtraRows = 0;
  let importedProductsCount = 0;
  let importedVariantsCount = 0;

  try {
    if (lockedImport.importType === 'products') {
      const staged = (lockedImport.stagedPayload as { groups?: StagedBulkProductGroup[] } | null)?.groups ?? [];
      if (!staged.length) {
        throw new AppError(400, 'NO_VALID_ROWS', 'There are no valid product rows to import.');
      }

      const sellerObjectId = new mongoose.Types.ObjectId(sellerId);
      const { fyStart, fyEnd } = getIndianFinancialYearBounds();
      const [sellerProfile, commissionSettings, fySalesAgg] = await Promise.all([
        Seller.findOne({ userId: sellerId }).lean(),
        Settings.findOne({ key: 'global' }).lean(),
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
        ]),
      ]);
      const isSellerGst = Boolean(sellerProfile?.taxDetails?.hasGst || sellerProfile?.taxDetails?.gstin);
      const effectiveTaxProfile = isSellerGst ? 'GST_REGISTERED' : 'NON_GST_ENROLMENT';
      const sellerAnnualSalesExceeds5Lakh = (fySalesAgg[0]?.totalPaise ?? 0) > FIVE_LAKH_THRESHOLD_PAISE;
      const effectiveCommission = getEffectiveCommissionRates(commissionSettings, new Date());

      for (const group of staged) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            // Re-check duplicate productGroupId & SKUs inside transaction to guarantee idempotency & data integrity
            const existingGroup = await Product.exists({
              sellerId: sellerObjectId,
              productGroupId: group.productGroupId,
              isArchived: false,
            }).session(session);
            if (existingGroup) {
              throw new AppError(409, 'DUPLICATE_PRODUCT_GROUP', `Product Group ID "${group.productGroupId}" was already imported.`);
            }

            const candidateSkus = [group.masterSku, ...group.variants.map((v) => v.sku)];
            await assertSellerUniqueSkus({ sellerId: sellerObjectId, skus: candidateSkus, session });

            const allImages = new Set<string>([
              ...group.resolvedCommonImageUrls,
              ...group.variants.flatMap((v) => v.resolvedImageUrls),
            ]);
            const canSubmitForReview = allImages.size >= 3 && Boolean(group.description.trim());
            const effectiveStatus: 'draft' | 'active' =
              body.publishMode === 'submit_for_review' && canSubmitForReview ? 'active' : 'draft';

            const commissionCategory = getCategoryCommissionDefinition(group.categoryId, group.subcategoryId);
            const commissionRate = commissionCategory ? (effectiveCommission.rates[commissionCategory.key] ?? 10) : 10;
            const effectiveGstRate = isSellerGst ? (group.productGstRate ?? 5) : 0;
            const effectiveHsn = resolveSellerHsnCode(isSellerGst, group.name, group.hsnCode);
            const basePricePaise = Math.round(group.pricePaise / 1.10);
            const financials = calculateProductFinancials({
              sellerBasePrice: basePricePaise / 100,
              printedUnitMrp: (group.printedUnitMrpPaise ?? group.pricePaise) / 100,
              category: group.categoryId,
              categoryCommissionRate: commissionRate,
              productGstRate: effectiveGstRate,
              sellerTaxProfile: effectiveTaxProfile,
              minOrderQuantity: 1,
              sellerAnnualSalesExceeds5Lakh,
            });
            const commissionPaise = Math.round((group.pricePaise * commissionRate) / 100);
            const slug = await resolveUniqueSlug(group.name, session);

            const hasExplicitVariants =
              group.variants.length > 1 ||
              group.variants.some((v) => Object.keys(v.attributes).length > 0);

            const [created] = await Product.create([{
              productGroupId: group.productGroupId,
              name: group.name,
              slug,
              ...(group.brand ? { brand: group.brand } : {}),
              description: group.description,
              category: group.categoryName,
              categoryId: group.categoryId,
              categoryName: group.categoryName,
              subcategoryId: group.subcategoryId,
              subcategoryName: group.subcategoryName,
              productType: group.productType,
              isFoodProduct: group.isFoodProduct,
              classificationStatus: 'classified',
              approvalStatus: 'pending',
              returnAllowed: null,
              foodComplianceStatus: group.isFoodProduct ? 'verified' : 'not_required',
              sellerId: sellerObjectId,
              pricePaise: group.pricePaise,
              basePricePaise,
              platformFeePaise: Math.round(basePricePaise * 0.05),
              cityAdminFeePaise: Math.round(basePricePaise * 0.05),
              ...(group.printedUnitMrpPaise ? { printedUnitMrpPaise: group.printedUnitMrpPaise } : {}),
              minOrderQuantity: Math.max(1, Math.ceil(MIN_LINE_SUBTOTAL_PAISE / Math.max(group.pricePaise, 1))),
              masterSku: group.masterSku,
              barcode: group.barcode,
              ...(effectiveHsn ? { hsnCode: effectiveHsn } : {}),
              productGstRate: effectiveGstRate,
              ...(group.bestBeforeDate ? { bestBeforeDate: group.bestBeforeDate } : {}),
              useVariantPricing: group.useVariantPricing,
              variationAttributes: group.variationAttributes,
              ...(group.shippingWeightGrams !== undefined ? { shippingWeightGrams: group.shippingWeightGrams } : {}),
              ...(group.shippingDimensionsCm ? { shippingDimensionsCm: group.shippingDimensionsCm } : {}),
              status: effectiveStatus,
              // Quicky PRD: seller submissions stay isActive: false until City Admin approves & sets Return ON/OFF
              isActive: false,
              isArchived: false,
              imageUrls: group.resolvedCommonImageUrls,
              variants: hasExplicitVariants
                ? group.variants.map((v) => {
                    const attrEntries = Object.entries(v.attributes ?? {}).filter(
                      ([k, val]) => !['sellingprice', 'mrp'].includes(k.toLowerCase()) && Boolean(val),
                    );
                    const colorEntry = attrEntries.find(([k]) => ['colour', 'color', 'design', 'pattern'].includes(k.toLowerCase()));
                    const optionEntry = attrEntries.find(([k]) => !['colour', 'color', 'design', 'pattern'].includes(k.toLowerCase()));
                    const colorName = colorEntry?.[1]?.trim();
                    const colorGroupId = colorName
                      ? `grp-${colorName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'color'}`
                      : 'grp-standard';
                    return {
                      colorGroupId,
                      ...(colorName ? { colorGroupName: colorName } : {}),
                      ...(optionEntry ? { optionLabel: optionEntry[0], optionValue: optionEntry[1] } : {}),
                      sku: v.sku,
                      attributes: v.attributes,
                      pricePaise: v.pricePaise,
                      ...(v.mrpPaise ? { mrpPaise: v.mrpPaise } : {}),
                      imageUrls: v.resolvedImageUrls,
                      stock: v.stock,
                      reservedStock: 0,
                      isAvailable: v.isAvailable,
                    };
                  })
                : [],
              stock: hasExplicitVariants ? 0 : (group.variants[0]?.stock ?? 0),
              taxLedgerSnapshot: {
                taxableValuePaise: Math.round(financials.taxableValue * 100),
                productGstPaise: Math.round(financials.productGstAmount * 100),
                cgstPaise: Math.round(financials.cgst * 100),
                sgstPaise: Math.round(financials.sgst * 100),
                igstPaise: Math.round(financials.igst * 100),
                commissionRatePercent: commissionRate,
                commissionPaise,
                commissionGstPaise: Math.round(commissionPaise * 0.18),
                commissionCategoryKey: commissionCategory?.key,
                commissionRateVersion: effectiveCommission.version,
                commissionEffectiveFrom: effectiveCommission.effectiveFrom,
                tcsGstPaise: Math.round(financials.gstTcsAmount * 100),
                tdsPaise: Math.round(financials.incomeTaxTdsAmount * 100),
                netBankPayoutPaise: Math.max(0, group.pricePaise - commissionPaise),
                sellerTaxProfile: effectiveTaxProfile,
                calculatedAt: new Date(),
              },
            } as any], { session });

            if (!created) throw new Error('Product creation returned empty document.');

            await AuditLog.create([{
              actorId: sellerId,
              action: 'product.bulk_imported',
              resourceType: 'product',
              resourceId: String(created._id),
              metadata: {
                importId: String(lockedImport._id),
                productGroupId: group.productGroupId,
                productName: group.name,
                status: effectiveStatus,
                variantCount: created.variants.length,
              },
            }], { session });

            importedProductsCount += 1;
            importedVariantsCount += group.variants.length;
            successfulRows += group.rowNumbers.length;
            for (const v of group.variants) {
              reportRows.push({
                rowNumber: v.rowNumber,
                status: 'imported',
                productGroupId: group.productGroupId,
                sku: v.sku,
                action: effectiveStatus === 'draft' ? 'SAVED_AS_DRAFT' : 'SUBMITTED_FOR_REVIEW',
                detail:
                  effectiveStatus === 'draft' && body.publishMode === 'submit_for_review'
                    ? `Saved as Draft (${allImages.size}/3 images or missing description).`
                    : `Imported "${group.name}" (${effectiveStatus === 'draft' ? 'Draft' : 'Pending City Admin Approval'}).`,
              });
            }
          });
        } catch (err) {
          failedExtraRows += group.rowNumbers.length;
          const reason = err instanceof Error ? err.message : 'Failed to import product group.';
          for (const v of group.variants) {
            reportRows.push({
              rowNumber: v.rowNumber,
              status: 'failed',
              productGroupId: group.productGroupId,
              sku: v.sku,
              action: 'IMPORT_FAILED',
              detail: reason,
            });
          }
        } finally {
          await session.endSession();
        }
      }
    } else {
      // Bulk Inventory & Price Update (SKU-matched only — never creates products)
      const stagedUpdates = (lockedImport.stagedPayload as { updates?: StagedInventoryUpdateRow[] } | null)?.updates ?? [];
      const effectiveMode = lockedImport.stockUpdateMode ?? body.stockUpdateMode ?? 'replace';
      if (!stagedUpdates.length) {
        throw new AppError(400, 'NO_VALID_ROWS', 'There are no valid inventory update rows to apply.');
      }

      const sellerObjectId = new mongoose.Types.ObjectId(sellerId);
      for (const row of stagedUpdates) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const prod = await Product.findOne({ _id: row.productId, sellerId: sellerObjectId, isArchived: false }).session(session);
            if (!prod) throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product for SKU ${row.sku} no longer exists.`);

            let actualDelta = 0;
            let finalStock = row.newStock;

            if (row.variantId) {
              const variant = prod.variants.id(row.variantId);
              if (!variant) throw new AppError(404, 'VARIANT_NOT_FOUND', `Variant for SKU ${row.sku} no longer exists.`);
              if (row.stockChanged) {
                const liveBefore = variant.stock ?? 0;
                finalStock = effectiveMode === 'add' ? liveBefore + row.stockDelta : row.newStock;
                if (finalStock < 0) throw new AppError(409, 'NEGATIVE_STOCK', 'Resulting stock cannot be negative.');
                actualDelta = finalStock - liveBefore;
                variant.stock = finalStock;
              }
              if (row.priceChanged) {
                variant.pricePaise = row.newPricePaise;
                prod.useVariantPricing = true;
              }
              if (row.newMrpPaise !== undefined) {
                variant.mrpPaise = row.newMrpPaise;
              }
              // Sync product base pricePaise to minimum enabled variant price
              const activePrices = prod.variants
                .filter((v) => v.isAvailable !== false)
                .map((v) => v.pricePaise ?? prod.pricePaise)
                .filter((p) => p > 0);
              if (activePrices.length > 0) {
                prod.pricePaise = Math.min(...activePrices);
              }
            } else {
              if (row.stockChanged) {
                const liveBefore = prod.stock ?? 0;
                finalStock = effectiveMode === 'add' ? liveBefore + row.stockDelta : row.newStock;
                if (finalStock < 0) throw new AppError(409, 'NEGATIVE_STOCK', 'Resulting stock cannot be negative.');
                actualDelta = finalStock - liveBefore;
                prod.stock = finalStock;
              }
              if (row.priceChanged) {
                prod.pricePaise = row.newPricePaise;
              }
              if (row.newMrpPaise !== undefined) {
                prod.printedUnitMrpPaise = row.newMrpPaise;
              }
            }

            await prod.save({ session });

            if (actualDelta !== 0) {
              await InventoryAdjustment.create([{
                productId: prod._id,
                ...(row.variantId ? { variantId: new mongoose.Types.ObjectId(row.variantId) } : {}),
                quantityChange: actualDelta,
                reason: `Bulk inventory update (${effectiveMode}) — ${lockedImport.fileName}`,
                actorId: sellerObjectId,
              }], { session });
            }

            await AuditLog.create([{
              actorId: sellerId,
              action: 'product.bulk_inventory_updated',
              resourceType: 'product',
              resourceId: String(prod._id),
              metadata: {
                importId: String(lockedImport._id),
                sku: row.sku,
                stockUpdateMode: effectiveMode,
                stockDelta: actualDelta,
                finalStock,
                priceChanged: row.priceChanged,
                newPricePaise: row.newPricePaise,
              },
            }], { session });

            successfulRows += 1;
            importedVariantsCount += 1;
            reportRows.push({
              rowNumber: row.rowNumber,
              status: 'updated',
              sku: row.sku,
              action: effectiveMode === 'add' ? 'STOCK_ADDED' : 'STOCK_REPLACED',
              detail: `${row.productName}${row.variantLabel ? ` (${row.variantLabel})` : ''}: stock -> ${finalStock}, price -> ₹${(row.newPricePaise / 100).toFixed(2)}`,
            });
          });
        } catch (err) {
          failedExtraRows += 1;
          reportRows.push({
            rowNumber: row.rowNumber,
            status: 'failed',
            sku: row.sku,
            action: 'UPDATE_FAILED',
            detail: err instanceof Error ? err.message : 'Inventory update failed.',
          });
        } finally {
          await session.endSession();
        }
      }
      importedProductsCount = new Set(stagedUpdates.map((u) => u.productId)).size;
    }

    const totalFailed = lockedImport.failedRows + failedExtraRows;
    lockedImport.successfulRows = successfulRows;
    lockedImport.failedRows = totalFailed;
    lockedImport.totalProducts = importedProductsCount;
    lockedImport.totalVariants = importedVariantsCount;
    lockedImport.status =
      successfulRows === 0
        ? 'failed'
        : totalFailed > 0
          ? 'completed_with_errors'
          : 'completed';
    lockedImport.stagedPayload = null;
    lockedImport.reportRows = reportRows;
    lockedImport.completedAt = new Date();
    await lockedImport.save();

    sendData(res, {
      importId: String(lockedImport._id),
      importType: lockedImport.importType,
      status: lockedImport.status,
      stockUpdateMode: lockedImport.stockUpdateMode,
      publishMode: lockedImport.publishMode,
      totalProducts: lockedImport.totalProducts,
      totalVariants: lockedImport.totalVariants,
      successfulRows: lockedImport.successfulRows,
      failedRows: lockedImport.failedRows,
      warningsCount: lockedImport.warningsCount,
      reportRows,
    });
  } catch (err) {
    lockedImport.status = 'failed';
    lockedImport.stagedPayload = null;
    lockedImport.reportRows = reportRows;
    lockedImport.completedAt = new Date();
    await lockedImport.save();
    throw err;
  }
};

export const listSellerBulkImports: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const { page, limit, importType } = listImportsQuerySchema.parse(req.query);
  const filter: Record<string, unknown> = {
    sellerId: new mongoose.Types.ObjectId(sellerId),
    ...(importType ? { importType } : {}),
  };
  const [rows, total] = await Promise.all([
    BulkImport.find(filter)
      .select('-stagedPayload')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    BulkImport.countDocuments(filter),
  ]);
  sendPage(res, rows, page, limit, total);
};

export const downloadBulkImportReport: RequestHandler = async (req, res) => {
  const sellerId = authenticatedUserId(req);
  const { importId } = importParamsSchema.parse(req.params);
  const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
  const importDoc = await BulkImport.findOne({ _id: importId, sellerId }).select('-stagedPayload').lean();
  if (!importDoc) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Bulk import record not found.');

  const buffer = await generateImportReportBuffer(importDoc, format);
  res.setHeader(
    'Content-Type',
    format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv; charset=utf-8',
  );
  res.setHeader('Content-Disposition', `attachment; filename="quicky-import-report-${importId.slice(-6)}.${format}"`);
  res.send(buffer);
};
