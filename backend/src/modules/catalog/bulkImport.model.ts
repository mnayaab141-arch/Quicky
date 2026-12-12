import { Schema, model } from 'mongoose';
import type { Document, Types } from 'mongoose';

export interface IBulkImportIssue {
  rowNumber: number;
  productGroupId?: string | null | undefined;
  productName?: string | null | undefined;
  sku?: string | null | undefined;
  severity: 'error' | 'warning' | 'duplicate';
  field?: string | null | undefined;
  reasonCode?: string | null | undefined;
  message: string;
  howToFix?: string | null | undefined;
}

export interface IBulkImport extends Document {
  sellerId: Types.ObjectId;
  importType: 'products' | 'inventory';
  stockUpdateMode?: 'replace' | 'add' | null;
  publishMode?: 'draft' | 'submit_for_review' | null;
  fileName: string;
  zipFileName?: string | null;
  status: 'previewed' | 'processing' | 'completed' | 'completed_with_errors' | 'failed';
  totalProducts: number;
  totalVariants: number;
  totalRows: number;
  validRows: number;
  successfulRows: number;
  failedRows: number;
  warningsCount: number;
  duplicateCount: number;
  issues: IBulkImportIssue[];
  stagedPayload?: unknown;
  reportRows?: unknown;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const bulkImportIssueSchema = new Schema(
  {
    rowNumber: { type: Number, required: true },
    productGroupId: { type: String, trim: true, default: null },
    productName: { type: String, trim: true, default: null, maxlength: 220 },
    sku: { type: String, trim: true, default: null },
    severity: { type: String, enum: ['error', 'warning', 'duplicate'], required: true },
    field: { type: String, trim: true, default: null },
    reasonCode: { type: String, trim: true, default: null, maxlength: 80 },
    message: { type: String, trim: true, required: true, maxlength: 1000 },
    howToFix: { type: String, trim: true, default: null, maxlength: 600 },
  },
  { _id: false },
);

const bulkImportSchema = new Schema(
  {
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    importType: { type: String, enum: ['products', 'inventory'], required: true, index: true },
    stockUpdateMode: { type: String, enum: ['replace', 'add'], default: null },
    publishMode: { type: String, enum: ['draft', 'submit_for_review'], default: null },
    fileName: { type: String, trim: true, required: true, maxlength: 260 },
    zipFileName: { type: String, trim: true, default: null, maxlength: 260 },
    status: {
      type: String,
      enum: ['previewed', 'processing', 'completed', 'completed_with_errors', 'failed'],
      default: 'previewed',
      required: true,
      index: true,
    },
    totalProducts: { type: Number, min: 0, default: 0, required: true },
    totalVariants: { type: Number, min: 0, default: 0, required: true },
    totalRows: { type: Number, min: 0, default: 0, required: true },
    validRows: { type: Number, min: 0, default: 0, required: true },
    successfulRows: { type: Number, min: 0, default: 0, required: true },
    failedRows: { type: Number, min: 0, default: 0, required: true },
    warningsCount: { type: Number, min: 0, default: 0, required: true },
    duplicateCount: { type: Number, min: 0, default: 0, required: true },
    issues: { type: [bulkImportIssueSchema], default: [] },
    stagedPayload: { type: Schema.Types.Mixed, default: null },
    reportRows: { type: Schema.Types.Mixed, default: [] },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

bulkImportSchema.index({ sellerId: 1, createdAt: -1 });

export const BulkImport = model<IBulkImport>('BulkImport', bulkImportSchema);
