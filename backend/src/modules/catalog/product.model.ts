import { Schema, model } from 'mongoose';
import type { Document, Types } from 'mongoose';

export interface IVariant {
  _id?: Types.ObjectId;
  colorGroupId?: string | null;
  colorGroupName?: string | null;
  optionLabel?: string | null;
  optionValue?: string | null;
  sku?: string | null;
  attributes?: Map<string, string> | Record<string, string>;
  pricePaise?: number | null;
  mrpPaise?: number | null;
  imageUrls?: string[];
  stock: number;
  reservedStock?: number;
  isAvailable?: boolean;
}

export interface IVariationAttribute {
  name: string;
  values: string[];
}

export interface IShippingDimensionsCm {
  length?: number | null;
  width?: number | null;
  height?: number | null;
}

export interface IProduct extends Document {
  productGroupId?: string | null;
  name: string;
  slug: string;
  brand?: string;
  description: string;
  specifications?: Map<string, string> | Record<string, string>;
  variationAttributes?: IVariationAttribute[];
  useVariantPricing?: boolean;
  shippingWeightGrams?: number | null;
  shippingDimensionsCm?: IShippingDimensionsCm | null;
  status: 'draft' | 'active' | 'inactive' | 'archived';
  category: string;
  categoryId?: string;
  categoryName?: string;
  subcategoryId?: string;
  subcategoryName?: string;
  productType?: string;
  isFoodProduct: boolean;
  classificationStatus: 'classified' | 'needs_review';
  classificationNote?: string | null;
  approvalStatus: 'pending' | 'correction_required' | 'approved' | 'rejected';
  correctionReason?: string | null;
  returnAllowed?: boolean | null;
  returnPolicySetBy?: Types.ObjectId | null;
  returnPolicySetAt?: Date | null;
  returnPolicyRuleVersion?: string;
  returnPolicyHistory?: Array<{
    previousValue?: boolean | null;
    newValue: boolean;
    reason: string;
    changedBy: Types.ObjectId;
    changedAt: Date;
  }>;
  batches?: Array<{
    _id?: Types.ObjectId;
    batchNumber: string;
    manufacturingDate?: string;
    expiryDate: string;
    stock: number;
    isExpiredDisabled: boolean;
    disabledAt?: Date | null;
    createdAt: Date;
  }>;
  foodComplianceStatus: 'not_required' | 'pending' | 'verified';
  sellerId?: Types.ObjectId | null;
  pricePaise: number;
  basePricePaise?: number;
  platformFeePaise?: number;
  cityAdminFeePaise?: number;
  masterSku?: string;
  barcode?: string;
  hsnCode?: string;
  printedUnitMrpPaise?: number;
  sellerBasePricePaise?: number;
  customerUnitPricePaise?: number;
  minOrderQuantity?: number;
  productGstRate?: number;
  bestBeforeDate?: string;
  taxLedgerSnapshot?: {
    taxableValuePaise?: number;
    productGstPaise?: number;
    cgstPaise?: number;
    sgstPaise?: number;
    igstPaise?: number;
    commissionRatePercent?: number;
    commissionPaise?: number;
    commissionGstPaise?: number;
    commissionCategoryKey?: string;
    commissionRateVersion?: number;
    commissionEffectiveFrom?: Date | null;
    tcsGstPaise?: number;
    tdsPaise?: number;
    netBankPayoutPaise?: number;
    sellerTaxProfile?: string;
    calculatedAt?: Date;
  };
  imageUrls: string[];
  variants: IVariant[];
  stock: number;
  lowStockThreshold: number;
  isActive: boolean;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const variantSchema = new Schema(
  {
    colorGroupId: { type: String, trim: true, maxlength: 80, default: null },
    colorGroupName: { type: String, trim: true, maxlength: 80, default: null },
    optionLabel: { type: String, trim: true, maxlength: 80, default: null },
    optionValue: { type: String, trim: true, maxlength: 80, default: null },
    sku: { type: String, trim: true, maxlength: 80 },
    attributes: {
      type: Map,
      of: { type: String, trim: true, maxlength: 80 },
      default: {},
    },
    pricePaise: { type: Number, min: 1 },
    mrpPaise: { type: Number, min: 1 },
    imageUrls: { type: [String], default: [] },
    stock: { type: Number, min: 0, required: true, default: 0 },
    reservedStock: { type: Number, min: 0, required: true, default: 0 },
    isAvailable: { type: Boolean, default: true, required: true },
  },
  { _id: true },
);

const variationAttributeSchema = new Schema(
  {
    name: { type: String, trim: true, required: true, maxlength: 80 },
    values: { type: [String], default: [] },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    productGroupId: { type: String, trim: true, maxlength: 120, default: null },
    name: { type: String, trim: true, required: true, maxlength: 160 },
    slug: { type: String, trim: true, lowercase: true, required: true, unique: true },
    brand: { type: String, trim: true, maxlength: 120, index: true },
    description: { type: String, trim: true, default: '', maxlength: 5000 },
    specifications: {
      type: Map,
      of: { type: String, trim: true, maxlength: 240 },
      default: {},
    },
    variationAttributes: { type: [variationAttributeSchema], default: [] },
    useVariantPricing: { type: Boolean, default: false, required: true },
    shippingWeightGrams: { type: Number, min: 0, default: null },
    shippingDimensionsCm: {
      length: { type: Number, min: 0, default: null },
      width: { type: Number, min: 0, default: null },
      height: { type: Number, min: 0, default: null },
    },
    status: {
      type: String,
      enum: ['draft', 'active', 'inactive', 'archived'],
      default: 'active',
      required: true,
      index: true,
    },
    category: { type: String, trim: true, required: true, index: true },
    categoryId: { type: String, trim: true, index: true },
    categoryName: { type: String, trim: true },
    subcategoryId: { type: String, trim: true, index: true },
    subcategoryName: { type: String, trim: true },
    productType: { type: String, trim: true, maxlength: 160 },
    isFoodProduct: { type: Boolean, default: false, required: true, index: true },
    classificationStatus: { type: String, enum: ['classified', 'needs_review'], default: 'needs_review', required: true, index: true },
    classificationNote: { type: String, trim: true, maxlength: 500 },
    approvalStatus: { type: String, enum: ['pending', 'correction_required', 'approved', 'rejected'], default: 'pending', required: true, index: true },
    correctionReason: { type: String, trim: true, maxlength: 1000, default: null },
    returnAllowed: { type: Boolean, default: null },
    returnPolicySetBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    returnPolicySetAt: { type: Date, default: null },
    returnPolicyRuleVersion: { type: String, trim: true, default: 'v1.5' },
    returnPolicyHistory: {
      type: [
        {
          previousValue: { type: Boolean, default: null },
          newValue: { type: Boolean, required: true },
          reason: { type: String, trim: true, required: true, maxlength: 500 },
          changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          changedAt: { type: Date, default: Date.now, required: true },
        },
      ],
      default: [],
    },
    batches: {
      type: [
        {
          batchNumber: { type: String, trim: true, required: true, maxlength: 80 },
          manufacturingDate: { type: String, trim: true, maxlength: 40 },
          expiryDate: { type: String, trim: true, required: true, maxlength: 40 },
          stock: { type: Number, min: 0, required: true, default: 0 },
          isExpiredDisabled: { type: Boolean, default: false, required: true },
          disabledAt: { type: Date, default: null },
          createdAt: { type: Date, default: Date.now, required: true },
        },
      ],
      default: [],
    },
    foodComplianceStatus: { type: String, enum: ['not_required', 'pending', 'verified'], default: 'not_required', required: true, index: true },
    fssaiNumber: { type: String, trim: true, maxlength: 14, default: null },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', index: true, default: null },
    pricePaise: { type: Number, min: 1, required: true },
    basePricePaise: { type: Number, min: 0, default: 0 },
    platformFeePaise: { type: Number, min: 0, default: 0 },
    cityAdminFeePaise: { type: Number, min: 0, default: 0 },
    masterSku: { type: String, trim: true, index: true },
    barcode: { type: String, trim: true, index: true },
    hsnCode: { type: String, trim: true },
    printedUnitMrpPaise: { type: Number, min: 0 },
    sellerBasePricePaise: { type: Number, min: 0 },
    customerUnitPricePaise: { type: Number, min: 0 },
    minOrderQuantity: { type: Number, min: 1 },
    productGstRate: { type: Number, enum: [0, 5, 12, 18, 28] },
    bestBeforeDate: { type: String, trim: true },
    taxLedgerSnapshot: {
      taxableValuePaise: { type: Number, default: 0 },
      productGstPaise: { type: Number, default: 0 },
      cgstPaise: { type: Number, default: 0 },
      sgstPaise: { type: Number, default: 0 },
      igstPaise: { type: Number, default: 0 },
      commissionRatePercent: { type: Number, default: 0 },
      commissionPaise: { type: Number, default: 0 },
      commissionGstPaise: { type: Number, default: 0 },
      commissionCategoryKey: { type: String, trim: true },
      commissionRateVersion: { type: Number, min: 1 },
      commissionEffectiveFrom: { type: Date, default: null },
      tcsGstPaise: { type: Number, default: 0 },
      tdsPaise: { type: Number, default: 0 },
      netBankPayoutPaise: { type: Number, default: 0 },
      sellerTaxProfile: { type: String, enum: ['GST_REGISTERED', 'NON_GST_ENROLMENT'], default: 'GST_REGISTERED' },
      calculatedAt: { type: Date, default: Date.now },
    },
    imageUrls: { type: [String], default: [] },
    variants: { type: [variantSchema], default: [] },
    stock: { type: Number, min: 0, default: 0, required: true },
    lowStockThreshold: { type: Number, min: 0, default: 5, required: true },
    isActive: { type: Boolean, default: false, required: true, index: true },
    isArchived: { type: Boolean, default: false, required: true, index: true },
  },
  { timestamps: true },
);

productSchema.index({ name: 'text', brand: 'text', description: 'text' });
productSchema.index({ isActive: 1, isArchived: 1, approvalStatus: 1, classificationStatus: 1, createdAt: -1, _id: -1 });
productSchema.index({ categoryId: 1, subcategoryId: 1, isActive: 1, isArchived: 1, approvalStatus: 1, createdAt: -1 });
productSchema.index({ masterSku: 1, isActive: 1, isArchived: 1 });
productSchema.index({ sellerId: 1, productGroupId: 1 }, { sparse: true });
productSchema.index({ sellerId: 1, 'variants.sku': 1 });
productSchema.index({ sellerId: 1, masterSku: 1 });

export const Product = model('Product', productSchema);
