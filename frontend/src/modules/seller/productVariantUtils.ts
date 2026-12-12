export interface SellerVariantRow {
  id: string;
  label: string;
  sellingPrice: string;
  wrongDefectivePrice: string;
  mrp: string;
  stock: string;
  sku: string;
}

export interface SellerVariantDesign {
  id: string;
  color: string;
  pattern: string;
  imageUrls: string[];
  sizes: SellerVariantRow[];
}

export const MAX_VARIANT_DESIGNS = 20;
export const MAX_PRODUCT_VARIANTS = 50;
export const MAX_VARIANT_IMAGES = 8;
const MAX_VARIANT_CSV_CHARS = 1_000_000;

const CSV_HEADERS = ['color', 'pattern', 'size', 'price', 'mrp', 'stock', 'sku', 'image_urls'];

function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (character === '"' && quoted && csv[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && csv[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

export function parseProductVariantCsv(csv: string): SellerVariantDesign[] {
  if (csv.length > MAX_VARIANT_CSV_CHARS) throw new Error('Variant CSV must be 1 MB or smaller.');
  const [header, ...records] = parseCsvRows(csv);
  if (!header || header.map((cell) => cell.trim().replace(/^\uFEFF/, '').toLowerCase()).join('|') !== CSV_HEADERS.join('|')) {
    throw new Error(`Use the provided CSV template with these columns: ${CSV_HEADERS.join(', ')}.`);
  }

  const designs = new Map<string, SellerVariantDesign>();
  const skus = new Set<string>();
  let variantCount = 0;

  for (const [index, record] of records.entries()) {
    if (record.length !== CSV_HEADERS.length) {
      throw new Error(`CSV row ${index + 2}: expected ${CSV_HEADERS.length} columns.`);
    }
    const [color = '', pattern = '', size = '', price = '', mrp = '', stock = '', sku = '', imageList = ''] = record;
    const normalizedColor = color.trim();
    const normalizedPattern = pattern.trim();
    const label = size.trim();
    if (!normalizedColor && !normalizedPattern) {
      throw new Error(`CSV row ${index + 2}: provide a colour or pattern/design.`);
    }
    if (normalizedColor.length > 80 || normalizedPattern.length > 80 || label.length > 80) {
      throw new Error(`CSV row ${index + 2}: colour, pattern, and size values must be 80 characters or fewer.`);
    }
    if (!label) throw new Error(`CSV row ${index + 2}: size/option is required.`);

    const priceValue = Number(price);
    const mrpValue = mrp.trim() ? Number(mrp) : priceValue;
    const stockValue = Number(stock);
    if (!Number.isFinite(priceValue) || priceValue < 5) {
      throw new Error(`CSV row ${index + 2}: price must be at least ₹5.`);
    }
    if (!Number.isFinite(mrpValue) || mrpValue < priceValue) {
      throw new Error(`CSV row ${index + 2}: MRP must be at least the selling price.`);
    }
    if (!Number.isInteger(stockValue) || stockValue < 0) {
      throw new Error(`CSV row ${index + 2}: stock must be a non-negative whole number.`);
    }
    if (stock.trim() === '') {
      throw new Error(`CSV row ${index + 2}: stock is required.`);
    }
    if (sku.trim().length > 80) {
      throw new Error(`CSV row ${index + 2}: SKU must be 80 characters or fewer.`);
    }

    const designKey = `${normalizedColor.toLowerCase()}\u0000${normalizedPattern.toLowerCase()}`;
    let design = designs.get(designKey);
    if (!design) {
      if (designs.size >= MAX_VARIANT_DESIGNS) {
        throw new Error(`CSV can contain up to ${MAX_VARIANT_DESIGNS} colour/design groups.`);
      }
      design = {
        id: crypto.randomUUID(),
        color: normalizedColor,
        pattern: normalizedPattern,
        imageUrls: [],
        sizes: [],
      };
      designs.set(designKey, design);
    }

    if (design.sizes.some((row) => row.label.toLowerCase() === label.toLowerCase())) {
      throw new Error(`CSV row ${index + 2}: duplicate size/option "${label}" for this design.`);
    }
    const normalizedSku = sku.trim();
    if (normalizedSku && skus.has(normalizedSku.toLowerCase())) {
      throw new Error(`CSV row ${index + 2}: SKU "${normalizedSku}" is duplicated.`);
    }
    if (normalizedSku) skus.add(normalizedSku.toLowerCase());
    variantCount += 1;
    if (variantCount > MAX_PRODUCT_VARIANTS) {
      throw new Error(`A product can contain at most ${MAX_PRODUCT_VARIANTS} variant combinations.`);
    }

    design.sizes.push({
      id: crypto.randomUUID(),
      label,
      sellingPrice: String(priceValue),
      wrongDefectivePrice: String(Math.max(5, Math.round(priceValue * 0.96))),
      mrp: String(mrpValue),
      stock: String(stockValue),
      sku: normalizedSku,
    });
    for (const imageUrl of imageList.split('|').map((url) => url.trim()).filter(Boolean)) {
      if (!imageUrl.startsWith('https://') && !imageUrl.startsWith('/uploads/product-images/')) {
        throw new Error(`CSV row ${index + 2}: images must use HTTPS or a Quicky-uploaded image path.`);
      }
      if (!design.imageUrls.includes(imageUrl)) design.imageUrls.push(imageUrl);
    }
    if (design.imageUrls.length > MAX_VARIANT_IMAGES) {
      throw new Error(`CSV row ${index + 2}: each design supports up to ${MAX_VARIANT_IMAGES} images.`);
    }
  }

  if (variantCount === 0) throw new Error('CSV contains no variant rows.');
  return [...designs.values()];
}

export function productVariantCsvTemplate(): string {
  return `${CSV_HEADERS.join(',')}\r\n`;
}
