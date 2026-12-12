import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { AppError } from '../../utils/AppError.js';
import { categoryMaster, detectFoodProduct, resolveCategoryByInput } from './categoryMaster.js';
import {
  detectImageMimeFromBuffer,
  MAX_PRODUCT_IMAGE_BYTES,
  type AllowedImageMime,
} from './productImageUpload.js';
import { isHttpsUrl, isUploadedProductImage } from './product.schemas.js';
import { buildVariantCombinationKey, makeUniqueSkuInSet, normalizeVariantAttributes } from './productVariants.js';
import { generateIndianBarcode, generateMasterSku, generateVariantSku } from './skuGenerator.js';
import type { IBulkImportIssue } from './bulkImport.model.js';

export const MAX_BULK_ROWS = 1000;
export const MAX_ZIP_ENTRIES = 300;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

// Built-in sample template markers — blocks ONLY untouched rows from Quicky's built-in sample template
const SAMPLE_TEMPLATE_SKUS = new Set([
  'tsh-red-xl',
  'tsh-blk-m',
  'phn-8-128-blu',
  'phn-12-256-grp',
  'flk-500-ss',
]);
const SAMPLE_TEMPLATE_IMAGE_SIGNATURES = new Set([
  'tshirt-front.jpg',
  'tshirt-back.jpg',
  'tshirt-fabric.jpg',
  'phone-box.jpg',
  'phone-specs.jpg',
  'flask-1.jpg',
  'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?w=600',
]);

export interface ParsedSpreadsheetRow {
  rowNumber: number;
  values: Record<string, string>;
}

export interface ZipImageEntry {
  originalName: string;
  normalizedKey: string;
  mime: AllowedImageMime;
  buffer: Buffer;
}

export interface ZipExtractionResult {
  imagesByKey: Map<string, ZipImageEntry>;
  errors: string[];
  fileCount: number;
}

export interface StagedBulkVariant {
  rowNumber: number;
  sku: string;
  attributes: Record<string, string>;
  pricePaise: number;
  mrpPaise?: number | undefined;
  stock: number;
  isAvailable: boolean;
  imageRefs: string[];
  resolvedImageUrls: string[];
}

export interface StagedBulkProductGroup {
  productGroupId: string;
  name: string;
  description: string;
  brand?: string | undefined;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  productType: string;
  isFoodProduct: boolean;
  pricePaise: number;
  printedUnitMrpPaise?: number | undefined;
  useVariantPricing: boolean;
  variationAttributes: Array<{ name: string; values: string[] }>;
  commonImageRefs: string[];
  resolvedCommonImageUrls: string[];
  shippingWeightGrams?: number | undefined;
  shippingDimensionsCm?: { length?: number; width?: number; height?: number } | undefined;
  hsnCode?: string | undefined;
  productGstRate?: number | undefined;
  bestBeforeDate?: string | undefined;
  masterSku: string;
  barcode: string;
  variants: StagedBulkVariant[];
  rowNumbers: number[];
  draftReasons?: string[] | undefined;
}

export interface BulkProductPreviewResult {
  totalRows: number;
  totalProducts: number;
  totalVariants: number;
  validRows: number;
  failedRows: number;
  warningsCount: number;
  duplicateCount: number;
  issues: IBulkImportIssue[];
  groups: StagedBulkProductGroup[];
  referencedZipKeys: string[];
}

export interface ExistingSellerSkuTarget {
  productId: string;
  productName: string;
  variantId?: string | undefined;
  variantLabel?: string | undefined;
  sku: string;
  currentStock: number;
  currentPricePaise: number;
  currentMrpPaise?: number | undefined;
}

export interface StagedInventoryUpdateRow {
  rowNumber: number;
  productId: string;
  productName: string;
  variantId?: string | undefined;
  variantLabel?: string | undefined;
  sku: string;
  currentStock: number;
  newStock: number;
  stockDelta: number;
  currentPricePaise: number;
  newPricePaise: number;
  currentMrpPaise?: number | undefined;
  newMrpPaise?: number | undefined;
  priceChanged: boolean;
  stockChanged: boolean;
}

export interface BulkInventoryPreviewResult {
  stockUpdateMode: 'replace' | 'add';
  totalRows: number;
  validRows: number;
  failedRows: number;
  warningsCount: number;
  duplicateCount: number;
  issues: IBulkImportIssue[];
  updates: StagedInventoryUpdateRow[];
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function parseCsvMatrix(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < csv.length; i += 1) {
    const ch = csv[i]!;
    if (ch === '"' && quoted && csv[i + 1] === '"') {
      field += '"';
      i += 1;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && csv[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (quoted) throw new AppError(400, 'INVALID_CSV', 'CSV file has an unclosed quoted field.');
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('error' in val) return '';
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part?.text ?? '').join('').trim();
    }
    if ('text' in val) {
      if (typeof val.text === 'string') return val.text.trim();
      if (val.text && typeof val.text === 'object' && 'richText' in val.text && Array.isArray((val.text as { richText?: Array<{ text?: string }> }).richText)) {
        return ((val.text as { richText: Array<{ text?: string }> }).richText).map((p) => p?.text ?? '').join('').trim();
      }
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return val.hyperlink.trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      if (typeof val.result === 'object' && 'error' in val.result) return '';
      return String(val.result).trim();
    }
  }
  return String(val).trim();
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function excelColLettersToIndex(letters: string): number {
  let idx = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Fallback pure-JSZip XLSX parser for workbooks (e.g. openpyxl / Google Sheets / LibreOffice)
 * that trigger ExcelJS XML/style parsing crashes.
 */
async function parseXlsxFallbackWithZip(buffer: Buffer): Promise<string[][]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new AppError(400, 'INVALID_XLSX_FILE', 'This Excel (.xlsx) file appears corrupted or password-protected. Save it again as a normal .xlsx or .csv file.');
  }

  // 1. Parse sharedStrings.xml if present
  const sharedStrings: string[] = [];
  const sharedStringsEntry = zip.file('xl/sharedStrings.xml');
  if (sharedStringsEntry) {
    const sstXml = await sharedStringsEntry.async('string');
    const siMatches = sstXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const tMatches = [...si.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)];
      sharedStrings.push(decodeXmlEntities(tMatches.map((m) => m[1] ?? '').join('')));
    }
  }

  // 2. Pick first non-Instructions worksheet
  let sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const workbookEntry = zip.file('xl/workbook.xml');
  if (workbookEntry && sheetPaths.length > 1) {
    const wbXml = await workbookEntry.async('string');
    const sheets = [...wbXml.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*\/?>/gi)].map((m, idx) => ({
      name: decodeXmlEntities(m[1] ?? ''),
      path: `xl/worksheets/sheet${idx + 1}.xml`,
    }));
    const preferred = sheets.find((s) => s.name.toLowerCase() !== 'instructions' && zip.file(s.path));
    if (preferred) {
      sheetPaths = [preferred.path, ...sheetPaths.filter((p) => p !== preferred.path)];
    }
  }

  if (!sheetPaths.length) {
    throw new AppError(400, 'EMPTY_FILE', 'Excel workbook contains no worksheet.');
  }

  const sheetXml = await zip.file(sheetPaths[0]!)!.async('string');
  const matrix: string[][] = [];
  const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];

  for (const rowXml of rowMatches) {
    const rowCells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(rowXml)) !== null) {
      const attrs = cellMatch[1] ?? '';
      const inner = cellMatch[2] ?? '';
      if (!inner) continue;
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch ? excelColLettersToIndex(refMatch[1]!) : rowCells.length;
      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellType = (typeMatch?.[1] ?? '').toLowerCase();

      let cellVal = '';
      if (cellType === 's') {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        const sIdx = vMatch ? Number(vMatch[1]) : NaN;
        cellVal = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx]! : '';
      } else if (cellType === 'inlinestr') {
        const tMatches = [...inner.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)];
        cellVal = decodeXmlEntities(tMatches.map((m) => m[1] ?? '').join(''));
      } else if (cellType === 'b') {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        cellVal = vMatch?.[1]?.trim() === '1' ? 'true' : 'false';
      } else if (cellType === 'e') {
        cellVal = '';
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        cellVal = vMatch ? decodeXmlEntities(vMatch[1] ?? '') : '';
      }

      while (rowCells.length <= colIdx) rowCells.push('');
      rowCells[colIdx] = cellVal.trim();
    }

    if (rowCells.some((c) => c.trim() !== '')) {
      matrix.push(rowCells);
    }
  }

  return matrix;
}

const KNOWN_HEADER_HINTS = new Set([
  'product_group_id',
  'group_id',
  'product_name',
  'name',
  'title',
  'category',
  'category_id',
  'subcategory',
  'price',
  'selling_price',
  'stock',
  'quantity',
  'qty',
  'sku',
  'variant_sku',
  'master_sku',
]);

export async function parseSpreadsheetBuffer(buffer: Buffer, fileName: string): Promise<ParsedSpreadsheetRow[]> {
  const lower = fileName.trim().toLowerCase();
  let matrix: string[][] = [];

  if (lower.endsWith('.csv')) {
    matrix = parseCsvMatrix(buffer.toString('utf8'));
  } else if (lower.endsWith('.xlsx')) {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as any);
      const sheet = workbook.worksheets.find((ws) => ws.name.toLowerCase() !== 'instructions' && ws.rowCount > 0) ?? workbook.worksheets[0];
      if (!sheet) throw new AppError(400, 'EMPTY_FILE', 'Excel workbook contains no worksheet.');
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const cells: string[] = [];
        const colCount = Math.min(Math.max(row.cellCount, sheet.columnCount, 1), 100);
        for (let col = 1; col <= colCount; col += 1) {
          cells.push(cellToString(row.getCell(col).value));
        }
        if (cells.some((c) => c.trim() !== '')) {
          matrix.push(cells);
        }
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Fallback to direct JSZip XML reader if ExcelJS hits an openpyxl / styles XML quirk
      matrix = await parseXlsxFallbackWithZip(buffer);
    }
  } else {
    throw new AppError(400, 'UNSUPPORTED_FILE_FORMAT', 'Upload a valid Excel (.xlsx) or CSV (.csv) file.');
  }

  if (matrix.length < 2) {
    throw new AppError(400, 'EMPTY_SPREADSHEET', 'Spreadsheet must include a header row and at least one data row.');
  }

  // Locate the real header row (handles spreadsheets that have a title banner in row 1)
  let headerRowIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(matrix.length - 1, 8);
  for (let i = 0; i < maxScan; i += 1) {
    const normalizedRow = matrix[i]!.map(normalizeHeaderKey);
    const score = normalizedRow.filter((h) => KNOWN_HEADER_HINTS.has(h)).length;
    if (score > bestScore && score >= 2) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  const headers = matrix[headerRowIdx]!.map(normalizeHeaderKey);
  if (headers.every((h) => !h)) {
    throw new AppError(400, 'INVALID_HEADERS', 'Spreadsheet header row is empty.');
  }

  const rawDataRows = matrix.slice(headerRowIdx + 1);
  // Stop cleanly if a CSV accidentally concatenated trailing Instructions / Summary sheets at the bottom
  const dataRows: string[][] = [];
  for (const row of rawDataRows) {
    const firstCell = normalizeHeaderKey(row[0] ?? '');
    const secondCell = normalizeHeaderKey(row[1] ?? '');
    if (
      (firstCell === 'topic' && secondCell === 'instructions') ||
      (firstCell === 'product_group' && secondCell === 'product_group_id') ||
      firstCell === 'instructions'
    ) {
      break;
    }
    dataRows.push(row);
  }
  if (dataRows.length === 0) {
    throw new AppError(400, 'EMPTY_SPREADSHEET', 'Spreadsheet must include at least one product data row below the header.');
  }
  if (dataRows.length > MAX_BULK_ROWS) {
    throw new AppError(400, 'TOO_MANY_ROWS', `A single upload supports up to ${MAX_BULK_ROWS} rows. Split larger files into batches.`);
  }

  return dataRows.map((cells, idx) => {
    const values: Record<string, string> = {};
    headers.forEach((header, colIdx) => {
      if (!header) return;
      values[header] = (cells[colIdx] ?? '').trim();
    });
    return { rowNumber: headerRowIdx + idx + 2, values };
  });
}

function getField(row: Record<string, string>, aliases: string[]): string {
  for (const key of aliases) {
    const value = row[key];
    if (value !== undefined && value.trim() !== '') return value.trim();
  }
  return '';
}

function parseListField(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // Always split on | or newlines first
  if (trimmed.includes('|') || /[\r\n]/.test(trimmed)) {
    return trimmed
      .split(/[|\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  // Never split inside an https:// URL that contains commas or semicolons in its query/path
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
      .split(/[,;]\s*(?=https?:\/\/)/i)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (trimmed.includes(';')) {
    return trimmed.split(';').map((s) => s.trim()).filter(Boolean);
  }
  return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
}

function parseNumberStrict(raw: string): number | null {
  if (!raw.trim()) return null;
  const cleaned = raw.replace(/[₹,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isSafeAttributeName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length >= 1 && trimmed.length <= 80 && !trimmed.includes('.') && !trimmed.startsWith('$') && !/[\u0000-\u001f]/.test(trimmed);
}

export async function extractZipImages(zipBuffer: Buffer): Promise<ZipExtractionResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBuffer);
  } catch {
    throw new AppError(400, 'INVALID_ZIP_FILE', 'The uploaded ZIP archive is corrupted or not a valid ZIP file.');
  }

  const imagesByKey = new Map<string, ZipImageEntry>();
  const duplicateBasenames = new Set<string>();
  const errors: string[] = [];
  let fileCount = 0;
  let totalUncompressedBytes = 0;

  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) continue;
    const unsafeRaw = ((entry as unknown as { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name).replace(/\\/g, '/');
    const rawName = entry.name.replace(/\\/g, '/');
    if (
      rawName.startsWith('__MACOSX/') ||
      rawName.endsWith('/.DS_Store') ||
      rawName === '.DS_Store' ||
      rawName.toLowerCase().endsWith('thumbs.db')
    ) {
      continue;
    }

    // Security: block zip-slip path traversal on both raw ZIP header name and normalized entry name
    if (
      unsafeRaw.startsWith('/') ||
      unsafeRaw.includes('..') ||
      /^[a-zA-Z]:/.test(unsafeRaw) ||
      rawName.startsWith('/') ||
      rawName.includes('..') ||
      /^[a-zA-Z]:/.test(rawName)
    ) {
      errors.push(`ZIP entry "${unsafeRaw}" rejected: unsafe path traversal.`);
      continue;
    }

    fileCount += 1;
    if (fileCount > MAX_ZIP_ENTRIES) {
      errors.push(`ZIP archive exceeds the maximum of ${MAX_ZIP_ENTRIES} files.`);
      break;
    }

    const buffer = await entry.async('nodebuffer');
    totalUncompressedBytes += buffer.length;
    if (totalUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      errors.push(`ZIP uncompressed content exceeds the ${MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024)} MB safety limit.`);
      break;
    }

    if (buffer.length === 0) {
      errors.push(`ZIP image "${rawName}" is empty.`);
      continue;
    }
    if (buffer.length > MAX_PRODUCT_IMAGE_BYTES) {
      errors.push(`ZIP image "${rawName}" exceeds the 5 MB per-image limit.`);
      continue;
    }

    const detectedMime = detectImageMimeFromBuffer(buffer);
    if (!detectedMime) {
      errors.push(`ZIP file "${rawName}" is not a valid JPEG, PNG, or WebP image.`);
      continue;
    }

    const baseName = rawName.split('/').pop()?.trim() ?? rawName;
    const baseKey = baseName.toLowerCase();
    const fullKey = rawName.toLowerCase();

    if (imagesByKey.has(baseKey)) {
      duplicateBasenames.add(baseKey);
    } else {
      imagesByKey.set(baseKey, {
        originalName: baseName,
        normalizedKey: baseKey,
        mime: detectedMime,
        buffer,
      });
    }
    if (fullKey !== baseKey && !imagesByKey.has(fullKey)) {
      imagesByKey.set(fullKey, {
        originalName: rawName,
        normalizedKey: fullKey,
        mime: detectedMime,
        buffer,
      });
    }
  }

  for (const dup of duplicateBasenames) {
    imagesByKey.delete(dup);
    errors.push(`Duplicate filename "${dup}" found in multiple ZIP folders; rename images uniquely or reference full folder path to prevent mis-attachment.`);
  }

  return { imagesByKey, errors, fileCount };
}

function parseRowVariantAttributes(row: Record<string, string>): { attributes: Record<string, string>; errors: string[] } {
  const attributes: Record<string, string> = {};
  const errors: string[] = [];

  // Format A: Explicit Variant_Attributes / Variation_Attributes string e.g. "Colour:Red|Size:XL" or "RAM:8GB;Storage:256GB"
  const rawCombined = getField(row, ['variant_attributes', 'variation_attributes', 'attributes', 'variant_combination', 'variant_options']);
  if (rawCombined) {
    const segments = rawCombined.split(/[|;]/).map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      const sepIdx = seg.indexOf(':') !== -1 ? seg.indexOf(':') : seg.indexOf('=');
      if (sepIdx <= 0) {
        errors.push(`Invalid attribute entry "${seg}". Use "Attribute:Value" format (e.g. "Colour:Red|Size:XL" or "RAM:8GB|Storage:256GB").`);
        continue;
      }
      const key = seg.slice(0, sepIdx).trim();
      const val = seg.slice(sepIdx + 1).trim();
      if (!isSafeAttributeName(key)) {
        errors.push(`Attribute name "${key}" is invalid.`);
        continue;
      }
      if (!val || val.length > 80) {
        errors.push(`Attribute "${key}" must have a value between 1 and 80 characters.`);
        continue;
      }
      attributes[key] = val;
    }
  }

  // Format B: Numbered attribute columns Attr1_Name / Attr1_Value .. Attr5_Name / Attr5_Value
  for (let n = 1; n <= 5; n += 1) {
    const attrName = getField(row, [`attr${n}_name`, `attribute_${n}_name`, `variation_${n}_name`, `option${n}_name`]);
    const attrVal = getField(row, [`attr${n}_value`, `attribute_${n}_value`, `variation_${n}_value`, `option${n}_value`]);
    if (attrName && !attrVal) {
      errors.push(`Attribute "${attrName}" (column ${n}) is missing its value.`);
    } else if (!attrName && attrVal) {
      errors.push(`Attribute value "${attrVal}" (column ${n}) is missing its attribute name.`);
    } else if (attrName && attrVal) {
      if (!isSafeAttributeName(attrName)) {
        errors.push(`Attribute name "${attrName}" is invalid.`);
      } else if (attrVal.length > 80) {
        errors.push(`Attribute "${attrName}" value exceeds 80 characters.`);
      } else {
        attributes[attrName] = attrVal;
      }
    }
  }

  // Format C: Direct friendly columns (Colour/Color, Size, Weight, Volume, Capacity, Material, Fabric, Pattern, Model, RAM, Storage, Flavour)
  const directAttributeColumns: Array<{ label: string; aliases: string[] }> = [
    { label: 'Colour', aliases: ['colour', 'color', 'shade', 'variant_colour', 'variant_color'] },
    { label: 'Size', aliases: ['size', 'clothing_size', 'shoe_size', 'footwear_size', 'variant_size'] },
    { label: 'Weight', aliases: ['pack_weight', 'net_weight', 'unit_weight'] },
    { label: 'Volume', aliases: ['volume', 'liquid_volume'] },
    { label: 'Capacity', aliases: ['capacity'] },
    { label: 'Material', aliases: ['material', 'fabric'] },
    { label: 'Pattern', aliases: ['pattern', 'design'] },
    { label: 'RAM', aliases: ['ram'] },
    { label: 'Storage', aliases: ['storage'] },
    { label: 'Model', aliases: ['model'] },
    { label: 'Flavour', aliases: ['flavour', 'flavor'] },
  ];
  const existingKeysLower = new Set(Object.keys(attributes).map((k) => k.toLowerCase()));
  for (const col of directAttributeColumns) {
    if (existingKeysLower.has(col.label.toLowerCase())) continue;
    const val = getField(row, col.aliases);
    if (val && val.length <= 80) {
      attributes[col.label] = val;
      existingKeysLower.add(col.label.toLowerCase());
    }
  }

  return { attributes, errors };
}

function validateImageRef(
  ref: string,
  zipImages: Map<string, ZipImageEntry> | null,
  fieldLabel: string,
): { valid: boolean; zipKey?: string; directUrl?: string; error?: string; howToFix?: string } {
  const trimmed = ref.trim();
  if (!trimmed) return { valid: true };
  if (isHttpsUrl(trimmed) || isUploadedProductImage(trimmed)) {
    return { valid: true, directUrl: trimmed };
  }
  if (/^http:\/\//i.test(trimmed)) {
    return {
      valid: false,
      error: `${fieldLabel}: insecure "http://" image link "${trimmed}" is not allowed (HTTPS required).`,
      howToFix: `Use a secure "https://" image URL, or upload the photo file inside a .zip archive.`,
    };
  }
  const normalizedPath = trimmed.replace(/\\/g, '/').toLowerCase();
  if (normalizedPath.includes('..') || normalizedPath.startsWith('/')) {
    return {
      valid: false,
      error: `${fieldLabel}: unsafe image filename "${trimmed}".`,
      howToFix: `Use a plain filename (e.g. "photo1.jpg") inside your .zip file, or a valid "https://" image URL.`,
    };
  }
  if (!zipImages) {
    return {
      valid: false,
      error: `${fieldLabel}: filename "${trimmed}" was listed in your sheet, but no Photos .zip file was uploaded.`,
      howToFix: `Either attach your Photos .zip file containing "${trimmed}", replace it with a direct "https://" image URL, or leave the image cell blank and upload photos after importing as Draft.`,
    };
  }
  const baseKey = normalizedPath.split('/').pop() ?? normalizedPath;
  const entry = zipImages.get(normalizedPath) ?? zipImages.get(baseKey);
  if (!entry) {
    return {
      valid: false,
      error: `${fieldLabel}: image file "${trimmed}" was not found inside the uploaded .zip archive.`,
      howToFix: `Check the exact spelling/extension of "${trimmed}" in your sheet and make sure that JPEG/PNG/WebP file is inside your Photos .zip.`,
    };
  }
  return { valid: true, zipKey: entry.normalizedKey };
}

export function buildProductImportPreview(params: {
  rows: ParsedSpreadsheetRow[];
  existingSellerSkusLower: Set<string>;
  existingProductGroupIdsLower: Set<string>;
  sellerId: string;
  sellerBrandFallback: string;
  sellerFoodVerified: boolean;
  zipResult?: ZipExtractionResult | null;
}): BulkProductPreviewResult {
  const issues: IBulkImportIssue[] = [];
  const zipImages = params.zipResult ? params.zipResult.imagesByKey : null;

  if (params.zipResult?.errors.length) {
    for (const msg of params.zipResult.errors) {
      issues.push({
        rowNumber: 0,
        severity: 'error',
        field: 'imagesZip',
        reasonCode: 'INVALID_ZIP_IMAGE',
        message: msg,
        howToFix: 'Ensure all files inside your .zip are valid JPEG, PNG, or WebP images under 5 MB with unique filenames.',
      });
    }
  }

  const usedSkusLower = new Set<string>(params.existingSellerSkusLower);
  const seenFileSkus = new Map<string, number>();
  const duplicateGroupIds = new Set<string>();
  let failedRows = 0;
  let validRows = 0;
  let duplicateCount = 0;

  interface TempRow {
    rowNumber: number;
    productGroupId: string;
    name: string;
    description: string;
    brand?: string;
    selection: NonNullable<ReturnType<typeof resolveCategoryByInput>>;
    attributes: Record<string, string>;
    sku: string;
    pricePaise: number;
    mrpPaise?: number;
    stock: number;
    isAvailable: boolean;
    commonImageRefs: string[];
    groupImageRefs: string[];
    variantImageRefs: string[];
    shippingWeightGrams?: number;
    shippingDimensionsCm?: { length?: number; width?: number; height?: number };
    hsnCode?: string;
    productGstRate?: number;
    bestBeforeDate?: string;
  }

  const validTempRows: TempRow[] = [];
  const referencedZipKeys = new Set<string>();
  const combinationsByGroup = new Map<string, Map<string, number>>();

  for (const { rowNumber, values } of params.rows) {
    const rowErrors: IBulkImportIssue[] = [];
    const productGroupId = getField(values, ['product_group_id', 'group_id', 'product_group', 'groupid']);
    const name = getField(values, ['product_name', 'name', 'title']);
    const description = getField(values, ['description', 'product_description', 'desc']);
    const categoryRaw = getField(values, ['category', 'category_id', 'category_name']);
    const subcategoryRaw = getField(values, ['subcategory', 'subcategory_id', 'subcategory_name']);
    const productTypeRaw = getField(values, ['product_type', 'type']);
    const brand = getField(values, ['brand', 'brand_name']);
    const rawSku = getField(values, ['sku', 'variant_sku']);
    const rawPrice = getField(values, ['price', 'selling_price', 'price_inr', 'variant_price']);
    const rawMrp = getField(values, ['mrp', 'compare_price', 'printed_mrp']);
    const rawStock = getField(values, ['stock', 'quantity', 'available_stock', 'qty']);
    const rawAvailable = getField(values, ['available', 'is_available', 'enabled', 'status']);
    const commonImageList = parseListField(getField(values, ['common_images', 'product_images', 'images', 'image_filenames', 'image_url', 'image_urls', 'img_url', 'img_urls']));
    const groupImageList = parseListField(getField(values, ['colour_images', 'color_images', 'group_images']));
    const variantImageList = parseListField(getField(values, ['variant_images', 'variant_specific_images']));
    const rawWeight = getField(values, ['weight_g', 'weight_grams', 'shipping_weight_g', 'weight']);
    const rawLength = getField(values, ['length_cm', 'length']);
    const rawWidth = getField(values, ['width_cm', 'width']);
    const rawHeight = getField(values, ['height_cm', 'height']);
    const hsnCode = getField(values, ['hsn', 'hsn_code']);
    const rawGst = getField(values, ['gst', 'gst_rate', 'product_gst_rate']);
    const bestBeforeDate = getField(values, ['best_before', 'best_before_date', 'expiry_date']);

    const isUntouchedSampleRow =
      (rawSku && SAMPLE_TEMPLATE_SKUS.has(rawSku.toLowerCase())) ||
      commonImageList.some((img) => SAMPLE_TEMPLATE_IMAGE_SIGNATURES.has(img.toLowerCase()));
    if (isUntouchedSampleRow) {
      failedRows += 1;
      issues.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'sample_row',
        reasonCode: 'SAMPLE_TEMPLATE_ROW',
        message: 'This row still contains example data from Quicky’s sample sheet.',
        howToFix: 'Delete this sample row or replace its SKU, name, and image links with your own shop product.',
      });
      continue;
    }

    if (!productGroupId) {
      rowErrors.push({
        rowNumber,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Product_Group_ID',
        reasonCode: 'MISSING_GROUP_ID',
        message: 'Product_Group_ID is empty — Quicky needs it to group colours/sizes under one product.',
        howToFix: 'Enter a short ID like "TSH-01" (use the same ID for all colour/size rows of the same product).',
      });
    } else if (params.existingProductGroupIdsLower.has(productGroupId.toLowerCase())) {
      duplicateCount += 1;
      duplicateGroupIds.add(productGroupId.toLowerCase());
      rowErrors.push({
        rowNumber,
        productGroupId,
        productName: name || null,
        sku: rawSku || null,
        severity: 'duplicate',
        field: 'Product_Group_ID',
        reasonCode: 'DUPLICATE_GROUP_ID',
        message: `Product_Group_ID "${productGroupId}" already exists in your store catalogue (blocked to prevent duplicate product creation).`,
        howToFix: 'Use a new Product_Group_ID if this is a new product, or edit the existing product in Products & Stock (or use "Update Stock & Prices" tab to update stock/price).',
      });
    }

    if (!name) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Product_Name',
        reasonCode: 'MISSING_PRODUCT_NAME',
        message: 'Product_Name is empty.',
        howToFix: 'Enter the customer-facing product title (e.g. "Men’s Cotton T-Shirt").',
      });
    }

    const selection = resolveCategoryByInput(categoryRaw, subcategoryRaw, productTypeRaw || name);
    if (!selection) {
      const validCats = categoryMaster.map((c) => c.categoryId).join(', ');
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Category / Subcategory',
        reasonCode: 'INVALID_CATEGORY',
        message: `Unrecognized Category "${categoryRaw || '(blank)'}"${subcategoryRaw ? ` / Subcategory "${subcategoryRaw}"` : ''}.`,
        howToFix: `Use a valid Quicky Category ID such as: ${validCats}.`,
      });
    } else if ((selection.isFoodProduct || detectFoodProduct({ name, description })) && !params.sellerFoodVerified) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Category (FSSAI)',
        reasonCode: 'FSSAI_REQUIRED',
        message: 'Food product cannot be imported because your seller account does not have a verified 14-digit FSSAI license.',
        howToFix: 'Add and verify your 14-digit FSSAI number in Store Profile → Tax & Legal Compliance before listing food items.',
      });
    }

    const parsedPrice = parseNumberStrict(rawPrice);
    if (parsedPrice === null || parsedPrice < 1 || parsedPrice > 1_000_000) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Price',
        reasonCode: 'INVALID_PRICE',
        message: `Invalid Selling Price "${rawPrice || '(blank)'}". Price must be between ₹1 and ₹10,00,000.`,
        howToFix: 'Enter a plain positive number in rupees without symbols or text (e.g. 499).',
      });
    }

    const parsedMrp = rawMrp ? parseNumberStrict(rawMrp) : null;
    if (rawMrp && (parsedMrp === null || (parsedPrice !== null && parsedMrp < parsedPrice))) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'MRP',
        reasonCode: 'INVALID_MRP',
        message: `MRP "${rawMrp}" is invalid or lower than Selling Price (₹${parsedPrice ?? rawPrice}).`,
        howToFix: 'Make sure MRP is greater than or equal to Selling Price (or leave MRP blank).',
      });
    }

    const parsedStock = parseNumberStrict(rawStock);
    if (parsedStock === null || !Number.isInteger(parsedStock) || parsedStock < 0) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Stock',
        reasonCode: 'INVALID_STOCK',
        message: `Invalid Stock value "${rawStock || '(blank)'}". Stock must be a whole number (0 or more).`,
        howToFix: 'Enter a whole number such as 0, 5, 10, or 25 (no decimals or text).',
      });
    }

    if (hsnCode && !/^\d{4}(?:\d{2}){0,2}$/.test(hsnCode)) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'HSN_Code',
        reasonCode: 'INVALID_HSN',
        message: `Invalid HSN Code "${hsnCode}" — must be 4, 6, or 8 digits.`,
        howToFix: 'Enter a valid 4, 6, or 8-digit HSN code (e.g. 6109) or leave HSN_Code blank.',
      });
    }

    const { attributes, errors: attrErrors } = parseRowVariantAttributes(values);
    for (const msg of attrErrors) {
      rowErrors.push({
        rowNumber,
        productGroupId: productGroupId || null,
        productName: name || null,
        sku: rawSku || null,
        severity: 'error',
        field: 'Variant Attributes',
        reasonCode: 'INVALID_ATTRIBUTE',
        message: msg,
        howToFix: 'Fill both Attr Name & Attr Value (e.g. Colour / Size columns), or use "Colour:Black|Size:M".',
      });
    }

    if (rawSku) {
      const skuLower = rawSku.toLowerCase();
      if (rawSku.length > 80) {
        rowErrors.push({
          rowNumber,
          productGroupId: productGroupId || null,
          productName: name || null,
          sku: rawSku,
          severity: 'error',
          field: 'SKU',
          reasonCode: 'SKU_TOO_LONG',
          message: `SKU "${rawSku}" is longer than 80 characters.`,
          howToFix: 'Shorten the SKU to 80 characters or fewer (or leave SKU blank to auto-generate).',
        });
      } else if (seenFileSkus.has(skuLower)) {
        duplicateCount += 1;
        const firstSeenRow = seenFileSkus.get(skuLower);
        rowErrors.push({
          rowNumber,
          productGroupId: productGroupId || null,
          productName: name || null,
          sku: rawSku,
          severity: 'duplicate',
          field: 'SKU',
          reasonCode: 'DUPLICATE_SKU_IN_FILE',
          message: `Duplicate SKU "${rawSku}" — this exact SKU was already used on Row ${firstSeenRow} in this sheet.`,
          howToFix: 'Give every colour/size variant its own unique SKU (e.g. add colour + size suffix), or leave the SKU column blank so Quicky auto-generates unique permanent SKUs.',
        });
      } else if (params.existingSellerSkusLower.has(skuLower)) {
        duplicateCount += 1;
        rowErrors.push({
          rowNumber,
          productGroupId: productGroupId || null,
          productName: name || null,
          sku: rawSku,
          severity: 'duplicate',
          field: 'SKU',
          reasonCode: 'DUPLICATE_SKU_IN_CATALOGUE',
          message: `SKU "${rawSku}" already exists in your store catalogue.`,
          howToFix: 'Use a new unique SKU (or leave SKU blank) for a new product, or use the "Update Stock & Prices" tab to update this existing SKU.',
        });
      }
    }

    // Check duplicate combination inside the same Product Group ID
    if (productGroupId) {
      const groupKey = productGroupId.toLowerCase();
      const comboKey = buildVariantCombinationKey(attributes);
      const comboMap = combinationsByGroup.get(groupKey) ?? new Map<string, number>();
      if (comboMap.has(comboKey)) {
        duplicateCount += 1;
        const firstComboRow = comboMap.get(comboKey);
        const comboSummary = Object.entries(attributes).map(([k, v]) => `${k}: ${v}`).join(', ') || 'Default variant';
        rowErrors.push({
          rowNumber,
          productGroupId,
          productName: name || null,
          sku: rawSku || null,
          severity: 'duplicate',
          field: 'Colour / Size',
          reasonCode: 'DUPLICATE_VARIANT_COMBO',
          message: `Duplicate variant (${comboSummary}) inside Product Group "${productGroupId}" — already defined on Row ${firstComboRow}.`,
          howToFix: `Remove the duplicate row or change its Colour/Size so every row in "${productGroupId}" has a unique combination.`,
        });
      } else {
        comboMap.set(comboKey, rowNumber);
        combinationsByGroup.set(groupKey, comboMap);
      }
    }

    // Validate image references strictly
    const checkImages = (refs: string[], label: string) => {
      for (const ref of refs) {
        const res = validateImageRef(ref, zipImages, label);
        if (!res.valid && res.error) {
          rowErrors.push({
            rowNumber,
            productGroupId: productGroupId || null,
            productName: name || null,
            sku: rawSku || null,
            severity: 'error',
            field: label,
            reasonCode: 'INVALID_IMAGE_REF',
            message: res.error,
            howToFix: res.howToFix ?? 'Use valid https:// image URLs separated by "|" or attach matching photos in a .zip file.',
          });
        } else if (res.zipKey) {
          referencedZipKeys.add(res.zipKey);
        }
      }
    };
    checkImages(commonImageList, 'Common_Images');
    checkImages(groupImageList, 'Group_Images');
    checkImages(variantImageList, 'Variant_Images');

    if (rowErrors.length > 0) {
      failedRows += 1;
      issues.push(...rowErrors);
      continue;
    }

    if (rawSku) seenFileSkus.set(rawSku.toLowerCase(), rowNumber);
    validRows += 1;

    const pricePaise = Math.round(parsedPrice! * 100);
    const mrpPaise = parsedMrp ? Math.round(parsedMrp * 100) : undefined;
    const isAvailable = rawAvailable
      ? !['false', '0', 'no', 'disabled', 'inactive', 'off'].includes(rawAvailable.toLowerCase())
      : true;

    const weightVal = rawWeight ? parseNumberStrict(rawWeight) : null;
    const lengthVal = rawLength ? parseNumberStrict(rawLength) : null;
    const widthVal = rawWidth ? parseNumberStrict(rawWidth) : null;
    const heightVal = rawHeight ? parseNumberStrict(rawHeight) : null;
    const gstVal = rawGst ? parseNumberStrict(rawGst) : null;

    validTempRows.push({
      rowNumber,
      productGroupId,
      name,
      description,
      ...(brand ? { brand } : {}),
      selection: selection!,
      attributes,
      sku: rawSku,
      pricePaise,
      ...(mrpPaise ? { mrpPaise } : {}),
      stock: parsedStock!,
      isAvailable,
      commonImageRefs: commonImageList,
      groupImageRefs: groupImageList,
      variantImageRefs: variantImageList,
      ...(weightVal !== null && weightVal >= 0 ? { shippingWeightGrams: weightVal } : {}),
      ...(lengthVal !== null || widthVal !== null || heightVal !== null
        ? {
            shippingDimensionsCm: {
              ...(lengthVal !== null && lengthVal >= 0 ? { length: lengthVal } : {}),
              ...(widthVal !== null && widthVal >= 0 ? { width: widthVal } : {}),
              ...(heightVal !== null && heightVal >= 0 ? { height: heightVal } : {}),
            },
          }
        : {}),
      ...(hsnCode ? { hsnCode } : {}),
      ...(gstVal !== null && [0, 5, 12, 18, 28].includes(gstVal) ? { productGstRate: gstVal } : {}),
      ...(bestBeforeDate ? { bestBeforeDate } : {}),
    });
  }

  // Group valid rows strictly by Product Group ID
  const groupedMap = new Map<string, TempRow[]>();
  for (const row of validTempRows) {
    const key = row.productGroupId.toLowerCase();
    const list = groupedMap.get(key) ?? [];
    list.push(row);
    groupedMap.set(key, list);
  }

  const groups: StagedBulkProductGroup[] = [];
  for (const [, rows] of groupedMap.entries()) {
    const first = rows[0]!;
    const commonRefsSet = new Set<string>();
    const groupImagesByFirstAttr = new Map<string, string[]>();
    const attrValuesMap = new Map<string, Set<string>>();

    for (const r of rows) {
      r.commonImageRefs.forEach((img) => commonRefsSet.add(img));
      for (const [k, v] of Object.entries(r.attributes)) {
        const set = attrValuesMap.get(k) ?? new Set<string>();
        set.add(v);
        attrValuesMap.set(k, set);
      }
      // Colour / Group image mapping: associate Group_Images with primary grouping attribute (e.g. Colour / Color / Model / Flavour)
      if (r.groupImageRefs.length > 0) {
        const primaryEntry =
          Object.entries(r.attributes).find(([k]) => ['colour', 'color', 'model', 'flavour', 'flavor', 'material'].includes(k.toLowerCase())) ??
          Object.entries(r.attributes)[0];
        if (primaryEntry) {
          const gKey = `${primaryEntry[0].toLowerCase()}=${primaryEntry[1].toLowerCase()}`;
          const existingImgs = groupImagesByFirstAttr.get(gKey) ?? [];
          for (const img of r.groupImageRefs) {
            if (!existingImgs.includes(img)) existingImgs.push(img);
          }
          groupImagesByFirstAttr.set(gKey, existingImgs);
        } else {
          r.groupImageRefs.forEach((img) => commonRefsSet.add(img));
        }
      }
    }

    const rawMasterSku = generateMasterSku({
      categoryId: first.selection.categoryId,
      brandOrShg: first.brand || params.sellerBrandFallback || 'QKY',
      productName: first.name,
      sellerId: `${params.sellerId}-${first.productGroupId}`,
    });
    const masterSku = makeUniqueSkuInSet(rawMasterSku, usedSkusLower);
    const barcode = generateIndianBarcode(`${masterSku}-${first.productGroupId}`);

    const prices = rows.map((r) => r.pricePaise);
    const minPricePaise = Math.min(...prices);
    const useVariantPricing = new Set(prices).size > 1;

    const stagedVariants: StagedBulkVariant[] = rows.map((r, idx) => {
      const hasAttrs = Object.keys(r.attributes).length > 0;
      const candidateSku = r.sku || (hasAttrs ? generateVariantSku(masterSku, r.attributes, idx) : makeUniqueSkuInSet(`${masterSku}-STD`, usedSkusLower));
      const finalSku = r.sku ? (usedSkusLower.add(r.sku.toLowerCase()), r.sku) : makeUniqueSkuInSet(candidateSku, usedSkusLower);

      const primaryEntry =
        Object.entries(r.attributes).find(([k]) => ['colour', 'color', 'model', 'flavour', 'flavor', 'material'].includes(k.toLowerCase())) ??
        Object.entries(r.attributes)[0];
      const inheritedGroupImgs = primaryEntry
        ? (groupImagesByFirstAttr.get(`${primaryEntry[0].toLowerCase()}=${primaryEntry[1].toLowerCase()}`) ?? [])
        : [];
      const mergedVariantRefs = Array.from(new Set([...r.variantImageRefs, ...inheritedGroupImgs])).slice(0, 8);

      return {
        rowNumber: r.rowNumber,
        sku: finalSku,
        attributes: normalizeVariantAttributes(r.attributes),
        pricePaise: r.pricePaise,
        ...(r.mrpPaise ? { mrpPaise: r.mrpPaise } : {}),
        stock: r.stock,
        isAvailable: r.isAvailable,
        imageRefs: mergedVariantRefs,
        resolvedImageUrls: [],
      };
    });

    const commonRefs = Array.from(commonRefsSet).slice(0, 12);
    const allUniqueImgRefs = new Set<string>([
      ...commonRefs,
      ...stagedVariants.flatMap((v) => v.imageRefs),
    ]);
    // Detect whether the seller entered multiple image entries on a row that were actually the SAME repeated URL/filename
    let repeatedSameImageAcrossColumns = false;
    let maxRawEntriesOnSingleRow = 0;
    for (const r of rows) {
      const rowAll = [...r.commonImageRefs, ...r.groupImageRefs, ...r.variantImageRefs];
      if (rowAll.length > maxRawEntriesOnSingleRow) maxRawEntriesOnSingleRow = rowAll.length;
      if (rowAll.length > new Set(rowAll).size) {
        repeatedSameImageAcrossColumns = true;
      }
    }

    const draftReasons: string[] = [];
    if (allUniqueImgRefs.size < 3) {
      const missingCount = 3 - allUniqueImgRefs.size;
      let reasonMsg: string;
      let reasonCode: string;
      let howToFix: string;

      if (allUniqueImgRefs.size === 0) {
        reasonCode = 'NO_PHOTOS';
        reasonMsg = `No product photos were provided (0 of 3 required unique photos).`;
        howToFix = `Add 3 different photos separated by "|" in Common_Images (front | back | detail), OR import as Draft now and upload 3 photos from Products & Stock.`;
        draftReasons.push('0/3 photos added — needs 3 unique product photos');
      } else if (repeatedSameImageAcrossColumns) {
        reasonCode = 'REPEATED_IMAGE_URL';
        reasonMsg = `Only ${allUniqueImgRefs.size} unique photo found (${maxRawEntriesOnSingleRow} image entries were filled, but the exact same image URL/filename was repeated across columns). Quicky requires 3 DIFFERENT photos.`;
        howToFix = `Replace the repeated links with ${missingCount} more DIFFERENT photo(s) (e.g. front | back | detail) separated by "|" in Common_Images, OR import as Draft now and upload ${missingCount} more photo(s) in Products & Stock.`;
        draftReasons.push(`Only ${allUniqueImgRefs.size}/3 unique photos (same image URL was repeated across columns) — add ${missingCount} different photo(s)`);
      } else {
        reasonCode = 'LOW_UNIQUE_PHOTOS';
        reasonMsg = `Only ${allUniqueImgRefs.size} of 3 required unique product photo(s) provided (needs ${missingCount} more different photo${missingCount > 1 ? 's' : ''}).`;
        howToFix = `Add ${missingCount} more different image URL(s) or ZIP filename(s) separated by "|" in Common_Images / Group_Images, OR import as Draft now and upload them from Products & Stock.`;
        draftReasons.push(`Only ${allUniqueImgRefs.size}/3 unique photos — add ${missingCount} more different photo(s)`);
      }

      issues.push({
        rowNumber: first.rowNumber,
        productGroupId: first.productGroupId,
        productName: first.name,
        severity: 'warning',
        field: 'Images',
        reasonCode,
        message: reasonMsg,
        howToFix,
      });
    }
    if (!first.description) {
      draftReasons.push('Description is empty — add a short product description');
      issues.push({
        rowNumber: first.rowNumber,
        productGroupId: first.productGroupId,
        productName: first.name,
        severity: 'warning',
        field: 'Description',
        reasonCode: 'MISSING_DESCRIPTION',
        message: `Product description is empty. A description is required before submitting to City Admin.`,
        howToFix: `Fill the Description column in your sheet, OR import as Draft and click "Auto-Generate Description" in Edit Product.`,
      });
    }
    const groupTotalStock = stagedVariants.reduce((sum, v) => sum + v.stock, 0);
    if (groupTotalStock === 0) {
      issues.push({
        rowNumber: first.rowNumber,
        productGroupId: first.productGroupId,
        productName: first.name,
        severity: 'warning',
        field: 'Stock',
        reasonCode: 'ZERO_STOCK',
        message: `Total stock across all variants is 0 — customers will see this product as Out of Stock.`,
        howToFix: `Enter available stock (e.g. 5 or 10) in the Stock column, or update stock anytime from Products & Stock.`,
      });
    }

    const variationAttributes = Array.from(attrValuesMap.entries()).map(([name, valSet]) => ({
      name,
      values: Array.from(valSet),
    }));

    groups.push({
      productGroupId: first.productGroupId,
      name: first.name,
      description: first.description,
      ...(first.brand ? { brand: first.brand } : {}),
      categoryId: first.selection.categoryId,
      categoryName: first.selection.categoryName,
      subcategoryId: first.selection.subcategoryId,
      subcategoryName: first.selection.subcategoryName,
      productType: first.selection.productType,
      isFoodProduct: first.selection.isFoodProduct,
      pricePaise: minPricePaise,
      ...(first.mrpPaise ? { printedUnitMrpPaise: first.mrpPaise } : {}),
      useVariantPricing,
      variationAttributes,
      commonImageRefs: commonRefs,
      resolvedCommonImageUrls: [],
      ...(first.shippingWeightGrams !== undefined ? { shippingWeightGrams: first.shippingWeightGrams } : {}),
      ...(first.shippingDimensionsCm ? { shippingDimensionsCm: first.shippingDimensionsCm } : {}),
      ...(first.hsnCode ? { hsnCode: first.hsnCode } : {}),
      ...(first.productGstRate !== undefined ? { productGstRate: first.productGstRate } : {}),
      ...(first.bestBeforeDate ? { bestBeforeDate: first.bestBeforeDate } : {}),
      masterSku,
      barcode,
      variants: stagedVariants,
      rowNumbers: rows.map((r) => r.rowNumber),
      draftReasons,
    });
  }

  const warningsCount = issues.filter((i) => i.severity === 'warning').length;
  const totalVariants = groups.reduce((sum, g) => sum + g.variants.length, 0);

  return {
    totalRows: params.rows.length,
    totalProducts: groups.length,
    totalVariants,
    validRows,
    failedRows,
    warningsCount,
    duplicateCount,
    issues,
    groups,
    referencedZipKeys: Array.from(referencedZipKeys),
  };
}

export function buildInventoryUpdatePreview(params: {
  rows: ParsedSpreadsheetRow[];
  stockUpdateMode: 'replace' | 'add';
  sellerTargetsBySkuLower: Map<string, ExistingSellerSkuTarget>;
}): BulkInventoryPreviewResult {
  const issues: IBulkImportIssue[] = [];
  const updates: StagedInventoryUpdateRow[] = [];
  const seenSkus = new Set<string>();
  let validRows = 0;
  let failedRows = 0;
  let duplicateCount = 0;

  for (const { rowNumber, values } of params.rows) {
    const sku = getField(values, ['sku', 'variant_sku', 'master_sku']);
    const rawStock = getField(values, ['stock', 'quantity', 'qty', 'stock_quantity', 'add_stock', 'new_stock']);
    const rawPrice = getField(values, ['price', 'selling_price', 'new_price', 'price_inr']);
    const rawMrp = getField(values, ['mrp', 'new_mrp', 'printed_mrp']);

    if (!sku) {
      failedRows += 1;
      issues.push({
        rowNumber,
        severity: 'error',
        field: 'SKU',
        reasonCode: 'MISSING_SKU',
        message: 'SKU is blank — Quicky needs an existing SKU to know which product/variant to update.',
        howToFix: 'Click "Export My Products (.xlsx)" to get your real SKUs, then enter the exact SKU on each row.',
      });
      continue;
    }

    const skuLower = sku.toLowerCase();
    if (seenSkus.has(skuLower)) {
      failedRows += 1;
      duplicateCount += 1;
      issues.push({
        rowNumber,
        sku,
        severity: 'duplicate',
        field: 'SKU',
        reasonCode: 'DUPLICATE_SKU_IN_FILE',
        message: `Duplicate SKU "${sku}" appears more than once in this Stock & Price sheet.`,
        howToFix: 'Keep only one row per SKU in your Stock & Price update file.',
      });
      continue;
    }

    const target = params.sellerTargetsBySkuLower.get(skuLower);
    if (!target) {
      failedRows += 1;
      const isSampleSku = SAMPLE_TEMPLATE_SKUS.has(skuLower);
      issues.push({
        rowNumber,
        sku,
        severity: 'error',
        field: 'SKU',
        reasonCode: isSampleSku ? 'SAMPLE_TEMPLATE_ROW' : 'SKU_NOT_FOUND',
        message: isSampleSku
          ? `SKU "${sku}" is an example SKU from the sample template, not your real product.`
          : `SKU "${sku}" was not found in your store catalogue. Stock & Price updates only modify existing SKUs.`,
        howToFix: 'Click "Export My Products (.xlsx)" to download your real SKUs, edit Stock/Price, and re-upload.',
      });
      continue;
    }

    if (!rawStock && !rawPrice && !rawMrp) {
      failedRows += 1;
      issues.push({
        rowNumber,
        productName: target.productName,
        sku,
        severity: 'error',
        field: 'Stock / Price',
        reasonCode: 'NO_CHANGES_PROVIDED',
        message: 'Both Stock and Price cells are empty on this row — nothing to update.',
        howToFix: 'Enter a new Stock quantity, Selling Price, or MRP for this SKU (or remove the row).',
      });
      continue;
    }

    let newStock = target.currentStock;
    let stockChanged = false;
    if (rawStock) {
      const qty = parseNumberStrict(rawStock);
      if (qty === null || !Number.isInteger(qty)) {
        failedRows += 1;
        issues.push({
          rowNumber,
          productName: target.productName,
          sku,
          severity: 'error',
          field: 'Stock',
          reasonCode: 'INVALID_STOCK',
          message: `Stock "${rawStock}" is not a valid whole number.`,
          howToFix: 'Enter a plain whole number such as 0, 10, or 25.',
        });
        continue;
      }
      if (params.stockUpdateMode === 'replace') {
        if (qty < 0) {
          failedRows += 1;
          issues.push({
            rowNumber,
            productName: target.productName,
            sku,
            severity: 'error',
            field: 'Stock',
            reasonCode: 'NEGATIVE_STOCK',
            message: `Stock "${rawStock}" cannot be negative.`,
            howToFix: 'Enter 0 (for out of stock) or a positive whole number.',
          });
          continue;
        }
        newStock = qty;
      } else {
        // 'add' mode: add uploaded quantity to existing stock
        if (qty < 0) {
          failedRows += 1;
          issues.push({
            rowNumber,
            productName: target.productName,
            sku,
            severity: 'error',
            field: 'Stock',
            reasonCode: 'NEGATIVE_RESTOCK',
            message: `Added restock quantity "${rawStock}" cannot be negative.`,
            howToFix: 'Enter a positive number to add stock, or switch mode to "Set Exact Stock (Replace)" to reduce stock.',
          });
          continue;
        }
        newStock = target.currentStock + qty;
      }
      stockChanged = newStock !== target.currentStock;
    }

    let newPricePaise = target.currentPricePaise;
    let priceChanged = false;
    if (rawPrice) {
      const priceRupees = parseNumberStrict(rawPrice);
      if (priceRupees === null || priceRupees < 1 || priceRupees > 1_000_000) {
        failedRows += 1;
        issues.push({
          rowNumber,
          productName: target.productName,
          sku,
          severity: 'error',
          field: 'Price',
          reasonCode: 'INVALID_PRICE',
          message: `Invalid Selling Price "${rawPrice}". Must be between ₹1 and ₹10,00,000.`,
          howToFix: 'Enter a positive rupee amount (e.g. 499) without currency symbols.',
        });
        continue;
      }
      newPricePaise = Math.round(priceRupees * 100);
      priceChanged = newPricePaise !== target.currentPricePaise;
    }

    let newMrpPaise = target.currentMrpPaise;
    if (rawMrp) {
      const mrpRupees = parseNumberStrict(rawMrp);
      if (mrpRupees === null || Math.round(mrpRupees * 100) < newPricePaise) {
        failedRows += 1;
        issues.push({
          rowNumber,
          productName: target.productName,
          sku,
          severity: 'error',
          field: 'MRP',
          reasonCode: 'INVALID_MRP',
          message: `MRP "${rawMrp}" is lower than Selling Price (₹${(newPricePaise / 100).toFixed(0)}).`,
          howToFix: 'Ensure MRP is greater than or equal to Selling Price (or leave MRP blank).',
        });
        continue;
      }
      newMrpPaise = Math.round(mrpRupees * 100);
    }

    seenSkus.add(skuLower);
    validRows += 1;
    updates.push({
      rowNumber,
      productId: target.productId,
      productName: target.productName,
      ...(target.variantId ? { variantId: target.variantId } : {}),
      ...(target.variantLabel ? { variantLabel: target.variantLabel } : {}),
      sku: target.sku,
      currentStock: target.currentStock,
      newStock,
      stockDelta: newStock - target.currentStock,
      currentPricePaise: target.currentPricePaise,
      newPricePaise,
      ...(target.currentMrpPaise !== undefined ? { currentMrpPaise: target.currentMrpPaise } : {}),
      ...(newMrpPaise !== undefined ? { newMrpPaise } : {}),
      priceChanged,
      stockChanged,
    });
  }

  return {
    stockUpdateMode: params.stockUpdateMode,
    totalRows: params.rows.length,
    validRows,
    failedRows,
    warningsCount: issues.filter((i) => i.severity === 'warning').length,
    duplicateCount,
    issues,
    updates,
  };
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function matrixToCsvBuffer(headers: string[], rows: unknown[][]): Buffer {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

export const PRODUCT_BULK_HEADERS = [
  'Product_Group_ID',
  'Product_Name',
  'Description',
  'Category',
  'Subcategory',
  'Brand',
  'Attr1_Name',
  'Attr1_Value',
  'Attr2_Name',
  'Attr2_Value',
  'Attr3_Name',
  'Attr3_Value',
  'SKU',
  'Price',
  'MRP',
  'Stock',
  'Common_Images',
  'Group_Images',
  'Variant_Images',
  'Weight_Grams',
  'Length_cm',
  'Width_cm',
  'Height_cm',
  'HSN_Code',
  'Available',
];

export const INVENTORY_BULK_HEADERS = ['SKU', 'Stock', 'Price', 'MRP'];

export async function generateProductTemplateBuffer(format: 'xlsx' | 'csv'): Promise<Buffer> {
  // Multi-category example rows demonstrating clothing, electronics, and grocery/home
  const sampleRows: unknown[][] = [
    ['GRP-TSHIRT-01', 'Premium Cotton T-Shirt', 'Breathable 100% combed cotton crew neck t-shirt', 'mens-apparel-accessories', 'mens-clothing', 'UrbanWeave', 'Colour', 'Red', 'Size', 'XL', '', '', 'TSH-RED-XL', 499, 799, 10, 'tshirt-front.jpg|tshirt-back.jpg|tshirt-fabric.jpg', 'tshirt-red.jpg', '', 240, 28, 22, 3, '6109', 'true'],
    ['GRP-TSHIRT-01', 'Premium Cotton T-Shirt', 'Breathable 100% combed cotton crew neck t-shirt', 'mens-apparel-accessories', 'mens-clothing', 'UrbanWeave', 'Colour', 'Black', 'Size', 'M', '', '', 'TSH-BLK-M', 499, 799, 12, 'tshirt-front.jpg|tshirt-back.jpg|tshirt-fabric.jpg', 'tshirt-black.jpg', '', 240, 28, 22, 3, '6109', 'true'],
    ['GRP-PHONE-02', 'ProMax 5G Smartphone', '6.6 inch AMOLED display with 5000mAh battery and fast charging', 'electronics-mobile-accessories', 'smartphones-tablets', 'TechNova', 'RAM', '8GB', 'Storage', '128GB', 'Colour', 'Midnight Blue', 'PHN-8-128-BLU', 14999, 17999, 6, 'phone-box.jpg|phone-specs.jpg|phone-back.jpg', 'phone-blue.jpg', 'phone-blue-128.jpg', 195, 16, 8, 1, '8517', 'true'],
    ['GRP-PHONE-02', 'ProMax 5G Smartphone', '6.6 inch AMOLED display with 5000mAh battery and fast charging', 'electronics-mobile-accessories', 'smartphones-tablets', 'TechNova', 'RAM', '12GB', 'Storage', '256GB', 'Colour', 'Graphite', 'PHN-12-256-GRP', 17999, 20999, 4, 'phone-box.jpg|phone-specs.jpg|phone-back.jpg', 'phone-graphite.jpg', 'phone-graphite-256.jpg', 195, 16, 8, 1, '8517', 'true'],
    ['GRP-MIXER-03', 'Stainless Steel Insulated Flask', 'Double-wall vacuum insulated flask keeps drinks hot or cold for 12 hours', 'home-and-living', 'kitchen-dining', 'SteelCraft', 'Capacity', '500 ml', 'Material', 'Stainless Steel', '', '', 'FLK-500-SS', 399, 599, 25, 'flask-1.jpg|flask-2.jpg|flask-3.jpg', '', 'flask-500.jpg', 320, 7, 7, 24, '9617', 'true'],
    ['GRP-MUG-04', 'Handcrafted Ceramic Coffee Mug', 'Glazed stoneware coffee mug with comfortable handle — microwave & dishwasher safe', 'home-and-living', 'kitchen-dining', 'ClayCraft', 'Colour', 'Cream White', 'Capacity', '350 ml', '', '', '', 249, 399, 20, 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?w=600|https://images.unsplash.com/photo-1517256064527-09c73fc73e38?w=600|https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=600', '', '', 290, 9, 9, 11, '6912', 'true'],
  ];

  if (format === 'csv') {
    return matrixToCsvBuffer(PRODUCT_BULK_HEADERS, sampleRows);
  }

  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Products');
  sheet.addRow(PRODUCT_BULK_HEADERS);
  sheet.getRow(1).font = { bold: true };
  for (const row of sampleRows) sheet.addRow(row);
  sheet.columns.forEach((col) => { col.width = 20; });

  const guide = wb.addWorksheet('Instructions');
  guide.addRow(['Field', 'Rule']);
  guide.getRow(1).font = { bold: true };
  guide.addRow(['Product_Group_ID', 'Required. Rows with the same Product_Group_ID are grouped into ONE product with multiple variants. Different IDs always create separate products.']);
  guide.addRow(['Category / Subcategory', `Valid Category IDs: ${categoryMaster.map((c) => `${c.categoryId} (${c.categoryName})`).join(' | ')}`]);
  guide.addRow(['Attr1..Attr3 Name & Value', 'Use ANY custom attribute (Colour, Size, RAM, Storage, Material, Model, Capacity, Weight, Flavour, Fabric, etc.). Only add rows for combinations that actually exist.']);
  guide.addRow(['Common_Images / Group_Images / Variant_Images', 'Separate multiple filenames or HTTPS URLs with "|". Upload matching image files inside a .zip archive.']);
  guide.addRow(['SKU', 'Optional (auto-generated if blank). Must be unique across your entire seller catalogue.']);
  guide.columns = [{ width: 32 }, { width: 100 }];

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

export async function generateInventoryTemplateBuffer(format: 'xlsx' | 'csv'): Promise<Buffer> {
  const sampleRows: unknown[][] = [
    ['TSH-RED-XL', 15, 499, 799],
    ['PHN-8-128-BLU', 8, 14499, 17999],
  ];
  if (format === 'csv') {
    return matrixToCsvBuffer(INVENTORY_BULK_HEADERS, sampleRows);
  }
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Inventory_Update');
  sheet.addRow(INVENTORY_BULK_HEADERS);
  sheet.getRow(1).font = { bold: true };
  for (const row of sampleRows) sheet.addRow(row);
  sheet.columns.forEach((col) => { col.width = 22; });
  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

// Valid minimal 1x1 JPEG buffer so sample ZIP passes magic-byte MIME validation cleanly
const SAMPLE_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=';

export async function generateSampleImagesZipBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  const sampleImg = Buffer.from(SAMPLE_JPEG_BASE64, 'base64');
  const sampleFilenames = [
    'tshirt-front.jpg',
    'tshirt-back.jpg',
    'tshirt-fabric.jpg',
    'tshirt-red.jpg',
    'tshirt-black.jpg',
    'phone-box.jpg',
    'phone-specs.jpg',
    'phone-back.jpg',
    'phone-blue.jpg',
    'phone-blue-128.jpg',
    'phone-graphite.jpg',
    'phone-graphite-256.jpg',
    'flask-1.jpg',
    'flask-2.jpg',
    'flask-3.jpg',
    'flask-500.jpg',
  ];
  for (const filename of sampleFilenames) {
    zip.file(filename, sampleImg);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function generateCatalogueExportBuffer(
  products: Array<{
    _id: unknown;
    productGroupId?: string | null;
    name: string;
    description?: string;
    categoryId?: string;
    subcategoryId?: string;
    brand?: string;
    masterSku?: string;
    pricePaise: number;
    printedUnitMrpPaise?: number;
    stock: number;
    imageUrls?: string[];
    shippingWeightGrams?: number | null;
    shippingDimensionsCm?: { length?: number | null; width?: number | null; height?: number | null } | null;
    hsnCode?: string;
    status?: string;
    approvalStatus?: string;
    variants?: Array<{
      sku?: string | null;
      attributes?: Map<string, string> | Record<string, string>;
      pricePaise?: number | null;
      mrpPaise?: number | null;
      stock: number;
      reservedStock?: number;
      imageUrls?: string[];
      isAvailable?: boolean;
    }>;
  }>,
  format: 'xlsx' | 'csv',
): Promise<Buffer> {
  const headers = [...PRODUCT_BULK_HEADERS, 'Reserved_Stock', 'Product_Status', 'Approval_Status'];
  const rows: unknown[][] = [];

  for (const prod of products) {
    const groupId = prod.productGroupId || `PROD-${String(prod._id).slice(-8).toUpperCase()}`;
    const commonImgs = (prod.imageUrls ?? []).join('|');
    const variants = prod.variants && prod.variants.length > 0
      ? prod.variants
      : [{
          sku: prod.masterSku ?? '',
          attributes: {},
          pricePaise: prod.pricePaise,
          mrpPaise: prod.printedUnitMrpPaise ?? null,
          stock: prod.stock,
          reservedStock: 0,
          imageUrls: [],
          isAvailable: prod.status !== 'inactive',
        }];

    for (const v of variants) {
      const attrs = Object.entries(normalizeVariantAttributes(v.attributes)).filter(
        ([k]) => !['sellingprice', 'mrp'].includes(k.toLowerCase()),
      );
      const unitPrice = (v.pricePaise ?? prod.pricePaise) / 100;
      const mrp = (v.mrpPaise ?? prod.printedUnitMrpPaise) ? ((v.mrpPaise ?? prod.printedUnitMrpPaise)! / 100) : '';
      rows.push([
        groupId,
        prod.name,
        prod.description ?? '',
        prod.categoryId ?? '',
        prod.subcategoryId ?? '',
        prod.brand ?? '',
        attrs[0]?.[0] ?? '',
        attrs[0]?.[1] ?? '',
        attrs[1]?.[0] ?? '',
        attrs[1]?.[1] ?? '',
        attrs[2]?.[0] ?? '',
        attrs[2]?.[1] ?? '',
        v.sku ?? prod.masterSku ?? '',
        unitPrice,
        mrp,
        v.stock ?? 0,
        commonImgs,
        '',
        (v.imageUrls ?? []).join('|'),
        prod.shippingWeightGrams ?? '',
        prod.shippingDimensionsCm?.length ?? '',
        prod.shippingDimensionsCm?.width ?? '',
        prod.shippingDimensionsCm?.height ?? '',
        prod.hsnCode ?? '',
        v.isAvailable === false ? 'false' : 'true',
        v.reservedStock ?? 0,
        prod.status ?? 'active',
        prod.approvalStatus ?? 'pending',
      ]);
    }
  }

  if (format === 'csv') {
    return matrixToCsvBuffer(headers, rows);
  }
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Seller_Catalogue');
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };
  for (const r of rows) sheet.addRow(r);
  sheet.columns.forEach((col) => { col.width = 18; });
  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

export async function generateImportReportBuffer(
  importDoc: {
    importType: string;
    fileName: string;
    issues: IBulkImportIssue[];
    reportRows?: unknown;
  },
  format: 'xlsx' | 'csv',
): Promise<Buffer> {
  const headers = ['Row_Number', 'Severity', 'Product_Group_ID', 'Product_Name', 'SKU', 'Field', 'Reason', 'How_To_Fix'];
  const rows: unknown[][] = [];

  for (const issue of importDoc.issues ?? []) {
    rows.push([
      issue.rowNumber,
      issue.severity.toUpperCase(),
      issue.productGroupId ?? '',
      issue.productName ?? '',
      issue.sku ?? '',
      issue.field ?? '',
      issue.message,
      issue.howToFix ?? '',
    ]);
  }
  if (Array.isArray(importDoc.reportRows)) {
    for (const entry of importDoc.reportRows as Array<Record<string, unknown>>) {
      rows.push([
        entry.rowNumber ?? '',
        String(entry.status ?? 'OK').toUpperCase(),
        entry.productGroupId ?? '',
        entry.productName ?? '',
        entry.sku ?? '',
        entry.action ?? '',
        entry.detail ?? '',
        '',
      ]);
    }
  }

  if (format === 'csv') {
    return matrixToCsvBuffer(headers, rows);
  }
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Import_Report');
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };
  for (const r of rows) sheet.addRow(r);
  sheet.columns = [
    { width: 12 },
    { width: 14 },
    { width: 20 },
    { width: 28 },
    { width: 22 },
    { width: 18 },
    { width: 58 },
    { width: 58 },
  ];
  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
