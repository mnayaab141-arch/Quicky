import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  sellerProductCreateSchema,
  productUpdateSchema,
} from '../src/modules/catalog/product.schemas.js';
import {
  buildInventoryUpdatePreview,
  buildProductImportPreview,
  extractZipImages,
  generateCatalogueExportBuffer,
  generateImportReportBuffer,
  generateInventoryTemplateBuffer,
  generateProductTemplateBuffer,
  parseSpreadsheetBuffer,
  type ExistingSellerSkuTarget,
} from '../src/modules/catalog/bulkImport.service.js';
import { generateVariantSku } from '../src/modules/catalog/skuGenerator.js';
import { makeUniqueSkuInSet } from '../src/modules/catalog/productVariants.js';

// Minimal valid 1x1 PNG buffer (valid PNG magic bytes)
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

describe('Quicky Product Management: Custom Variants, Drafts & SKUs', () => {
  it('supports arbitrary non-clothing custom attributes, explicit combinations only, and draft vs publish validation', () => {
    const draftResult = sellerProductCreateSchema.safeParse({
      name: 'ProMax 5G Smartphone',
      brand: 'TechNova',
      description: '',
      status: 'draft',
      categoryId: 'electronics-mobile-accessories',
      subcategoryId: 'smartphones-tablets',
      productType: 'Smartphone',
      pricePaise: 1499900,
      stock: 0,
      useVariantPricing: true,
      variationAttributes: [
        { name: 'RAM', values: ['8GB', '12GB'] },
        { name: 'Storage', values: ['128GB', '256GB'] },
        { name: 'Colour', values: ['Midnight Blue', 'Graphite'] },
      ],
      imageUrls: ['https://example.com/phone-1.jpg'],
      variants: [
        {
          sku: 'PHN-8-128-BLU',
          attributes: { RAM: '8GB', Storage: '128GB', Colour: 'Midnight Blue' },
          pricePaise: 1499900,
          mrpPaise: 1799900,
          stock: 6,
          isAvailable: true,
          imageUrls: ['https://example.com/phone-blue.jpg'],
        },
        {
          sku: 'PHN-12-256-GRP',
          attributes: { RAM: '12GB', Storage: '256GB', Colour: 'Graphite' },
          pricePaise: 1799900,
          mrpPaise: 2099900,
          stock: 4,
          isAvailable: false,
          imageUrls: [],
        },
      ],
      shippingWeightGrams: 195,
      shippingDimensionsCm: { length: 16, width: 8, height: 1 },
    });
    expect(draftResult.success).toBe(true);

    // Publishing without 3 photos and description must fail
    const publishIncomplete = sellerProductCreateSchema.safeParse({
      ...(draftResult.success ? draftResult.data : {}),
      status: 'active',
    });
    expect(publishIncomplete.success).toBe(false);

    // Duplicate variant combinations must be rejected
    const dupCombo = sellerProductCreateSchema.safeParse({
      name: 'Cotton T-Shirt',
      description: 'Soft cotton',
      status: 'draft',
      categoryId: 'mens-apparel-accessories',
      subcategoryId: 'mens-clothing',
      productType: 'T-Shirt',
      pricePaise: 49900,
      stock: 0,
      variants: [
        { sku: 'SKU-1', attributes: { Colour: 'Red', Size: 'XL' }, stock: 10 },
        { sku: 'SKU-2', attributes: { Size: 'xl', Colour: 'red' }, stock: 5 },
      ],
    });
    expect(dupCombo.success).toBe(false);

    // Unsafe attribute keys (MongoDB Map injection protection) must be rejected
    const unsafeKey = productUpdateSchema.safeParse({
      variants: [{ sku: 'BAD-1', attributes: { '$set.hack': '1' }, stock: 1 }],
    });
    expect(unsafeKey.success).toBe(false);
  });

  it('generates readable multi-attribute variant SKUs and guarantees uniqueness', () => {
    const used = new Set<string>();
    const s1 = makeUniqueSkuInSet(
      generateVariantSku('ESK-ELC-TEC-PROMAX-101', { RAM: '8GB', Storage: '128GB', Colour: 'Blue' }, 0),
      used,
    );
    const s2 = makeUniqueSkuInSet(
      generateVariantSku('ESK-ELC-TEC-PROMAX-101', { RAM: '12GB', Storage: '256GB', Colour: 'Graphite' }, 1),
      used,
    );
    const s3 = makeUniqueSkuInSet(s1, used);
    expect(s1).toContain('BLUE');
    expect(s1).toContain('8GB');
    expect(s1).not.toBe(s2);
    expect(s3).toBe(`${s1}-2`);
  });
});

describe('Quicky Bulk Product Upload, ZIP Image Security & Inventory Update Engine', () => {
  it('generates and parses Excel (.xlsx) & CSV (.csv) templates and groups rows strictly by Product_Group_ID', async () => {
    const xlsxBuf = await generateProductTemplateBuffer('xlsx');
    const xlsxRows = await parseSpreadsheetBuffer(xlsxBuf, 'products.xlsx');
    expect(xlsxRows.length).toBe(5);

    const csvBuf = await generateProductTemplateBuffer('csv');
    const csvRows = await parseSpreadsheetBuffer(csvBuf, 'products.csv');
    expect(csvRows.length).toBe(5);

    // Verify identical names with DIFFERENT Product_Group_ID create separate products
    const sameNameCsv = Buffer.from([
      'Product_Group_ID,Product_Name,Description,Category,Subcategory,Brand,Attr1_Name,Attr1_Value,Attr2_Name,Attr2_Value,SKU,Price,MRP,Stock,Common_Images',
      'GRP-A,Cotton T-Shirt,Desc A,mens-apparel-accessories,mens-clothing,BrandA,Colour,Red,Size,XL,TSH-A-1,499,799,10,https://example.com/a1.jpg|https://example.com/a2.jpg|https://example.com/a3.jpg',
      'GRP-A,Cotton T-Shirt,Desc A,mens-apparel-accessories,mens-clothing,BrandA,Colour,Black,Size,M,TSH-A-2,549,799,12,https://example.com/a1.jpg',
      'GRP-B,Cotton T-Shirt,Desc B,mens-apparel-accessories,mens-clothing,BrandB,Colour,Red,Size,XL,TSH-B-1,599,899,8,https://example.com/b1.jpg|https://example.com/b2.jpg|https://example.com/b3.jpg',
    ].join('\r\n'), 'utf8');

    const parsed = await parseSpreadsheetBuffer(sameNameCsv, 'same-name.csv');
    const preview = buildProductImportPreview({
      rows: parsed,
      existingSellerSkusLower: new Set(),
      existingProductGroupIdsLower: new Set(),
      sellerId: '507f1f77bcf86cd799439011',
      sellerBrandFallback: 'QuickySeller',
      sellerFoodVerified: true,
    });

    expect(preview.failedRows).toBe(0);
    expect(preview.totalProducts).toBe(2);
    expect(preview.totalVariants).toBe(3);
    const grpA = preview.groups.find((g) => g.productGroupId === 'GRP-A');
    expect(grpA?.variants.length).toBe(2);
    expect(grpA?.useVariantPricing).toBe(true);
    expect(grpA?.pricePaise).toBe(49900);
  });

  it('extracts valid ZIP images, rejects zip-slip & disguised files, and fails missing image references cleanly', async () => {
    const zip = new JSZip();
    zip.file('common-1.png', VALID_PNG_BYTES);
    zip.file('red-front.png', VALID_PNG_BYTES);
    zip.file('../traversal.png', VALID_PNG_BYTES);
    zip.file('fake-script.jpg', Buffer.from('<script>alert(1)</script>', 'utf8'));
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const extracted = await extractZipImages(zipBuf);
    expect(extracted.imagesByKey.has('common-1.png')).toBe(true);
    expect(extracted.imagesByKey.has('red-front.png')).toBe(true);
    expect(extracted.imagesByKey.has('traversal.png')).toBe(false);
    expect(extracted.imagesByKey.has('fake-script.jpg')).toBe(false);
    expect(extracted.errors.some((e) => e.includes('path traversal'))).toBe(true);
    expect(extracted.errors.some((e) => e.includes('not a valid JPEG, PNG, or WebP'))).toBe(true);

    const csvBuf = Buffer.from([
      'Product_Group_ID,Product_Name,Description,Category,Subcategory,Attr1_Name,Attr1_Value,SKU,Price,Stock,Common_Images,Group_Images,Variant_Images',
      'GRP-1,Steel Bottle,Insulated bottle,home-and-living,kitchen-dining,Capacity,1L,STL-1L,399,15,common-1.png,red-front.png,',
      'GRP-2,Broken Ref Bottle,Missing image ref,home-and-living,kitchen-dining,Capacity,500ml,STL-500,299,5,missing-img.png,,',
      'GRP-DUP,Existing Group,Already imported,home-and-living,kitchen-dining,Capacity,750ml,STL-750,349,4,common-1.png,,',
      'GRP-BAD,Invalid Row,,unknown-cat,,Capacity,1L,EXISTING-SKU,-50,-3,common-1.png,,',
    ].join('\r\n'), 'utf8');

    const rows = await parseSpreadsheetBuffer(csvBuf, 'bulk.csv');
    const preview = buildProductImportPreview({
      rows,
      existingSellerSkusLower: new Set(['existing-sku']),
      existingProductGroupIdsLower: new Set(['grp-dup']),
      sellerId: '507f1f77bcf86cd799439011',
      sellerBrandFallback: 'Shop',
      sellerFoodVerified: false,
      zipResult: extracted,
    });

    expect(preview.validRows).toBe(1);
    expect(preview.failedRows).toBe(3);
    expect(preview.duplicateCount).toBeGreaterThanOrEqual(2);
    expect(preview.referencedZipKeys).toEqual(expect.arrayContaining(['common-1.png', 'red-front.png']));
    expect(preview.issues.some((i) => i.message.includes('missing-img.png'))).toBe(true);
    expect(preview.issues.some((i) => i.message.includes('already exists in your catalogue'))).toBe(true);
  });

  it('supports SKU-matched bulk inventory updates in both Replace and Add modes without creating new products', async () => {
    const invTemplate = await generateInventoryTemplateBuffer('xlsx');
    expect(invTemplate.byteLength).toBeGreaterThan(100);

    const targets = new Map<string, ExistingSellerSkuTarget>([
      [
        'tsh-red-xl',
        {
          productId: '507f1f77bcf86cd799439022',
          productName: 'Premium Cotton T-Shirt',
          variantId: '507f1f77bcf86cd799439033',
          variantLabel: 'Colour: Red / Size: XL',
          sku: 'TSH-RED-XL',
          currentStock: 10,
          currentPricePaise: 49900,
          currentMrpPaise: 79900,
        },
      ],
    ]);

    const csvBuf = Buffer.from([
      'SKU,Stock,Price,MRP',
      'TSH-RED-XL,25,549,799',
      'UNKNOWN-SKU-999,10,200,300',
      'TSH-RED-XL,5,549,799',
    ].join('\r\n'), 'utf8');
    const rows = await parseSpreadsheetBuffer(csvBuf, 'stock.csv');

    const replacePreview = buildInventoryUpdatePreview({
      rows,
      stockUpdateMode: 'replace',
      sellerTargetsBySkuLower: targets,
    });
    expect(replacePreview.validRows).toBe(1);
    expect(replacePreview.failedRows).toBe(2);
    expect(replacePreview.updates[0]?.newStock).toBe(25);
    expect(replacePreview.updates[0]?.newPricePaise).toBe(54900);
    expect(replacePreview.issues.some((i) => i.message.includes('never create new products'))).toBe(true);

    const addPreview = buildInventoryUpdatePreview({
      rows,
      stockUpdateMode: 'add',
      sellerTargetsBySkuLower: targets,
    });
    expect(addPreview.validRows).toBe(1);
    expect(addPreview.updates[0]?.currentStock).toBe(10);
    expect(addPreview.updates[0]?.newStock).toBe(35);
    expect(addPreview.updates[0]?.stockDelta).toBe(25);

    const exportBuf = await generateCatalogueExportBuffer(
      [
        {
          _id: '507f1f77bcf86cd799439022',
          productGroupId: 'GRP-1',
          name: 'Premium Cotton T-Shirt',
          categoryId: 'mens-apparel-accessories',
          subcategoryId: 'mens-clothing',
          pricePaise: 49900,
          stock: 0,
          variants: [
            { sku: 'TSH-RED-XL', attributes: { Colour: 'Red', Size: 'XL' }, pricePaise: 49900, stock: 10, reservedStock: 2, isAvailable: true },
          ],
        },
      ],
      'csv',
    );
    expect(exportBuf.toString('utf8')).toContain('TSH-RED-XL');

    const reportBuf = await generateImportReportBuffer(
      { importType: 'inventory', fileName: 'stock.csv', issues: replacePreview.issues, reportRows: [] },
      'csv',
    );
    expect(reportBuf.toString('utf8')).toContain('UNKNOWN-SKU-999');
  });
});
