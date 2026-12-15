import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  FolderArchive,
  History,
  ImagePlus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, resolveProductImageUrl } from '../../api';
import { displayError, Loading } from '../../ui';
import { generateBeautifulProductDescription } from '../../utils/productDescriptionGenerator';
import type {
  BulkConfirmResponse,
  BulkImportRecord,
  BulkInventoryPreviewResponse,
  BulkProductPreviewResponse,
  ProductCategory,
} from '../../types';

interface SellerBulkUploadWorkspaceProps {
  onBack: () => void;
  onImportCompleted: (message?: string) => void;
}

interface QuickProductRow {
  rowId: string;
  name: string;
  brand: string;
  categoryId: string;
  subcategoryId: string;
  priceRupees: string;
  mrpRupees: string;
  stock: string;
  colour: string;
  sizesOrUnits: string;
  description: string;
  fssaiNumber: string;
  imageUrls: string[];
  uploadingPhotos?: boolean;
  uploadState?: 'idle' | 'uploading' | 'done' | 'error';
  uploadMessage?: string;
}

function createEmptyRow(seed?: Partial<QuickProductRow>): QuickProductRow {
  return {
    rowId: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    brand: seed?.brand ?? '',
    categoryId: seed?.categoryId ?? '',
    subcategoryId: seed?.subcategoryId ?? '',
    priceRupees: seed?.priceRupees ?? '',
    mrpRupees: seed?.mrpRupees ?? '',
    stock: seed?.stock ?? '10',
    colour: '',
    sizesOrUnits: seed?.sizesOrUnits ?? '',
    description: '',
    fssaiNumber: seed?.fssaiNumber ?? '',
    imageUrls: [],
    uploadState: 'idle',
  };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function inferOptionLabel(categoryId: string, sampleToken: string): string {
  const lower = sampleToken.toLowerCase();
  if (/\b(g|gm|gram|kg|kilogram)\b/.test(lower)) return 'Weight';
  if (/\b(ml|l|litre|liter)\b/.test(lower)) return 'Volume';
  if (/\b(pack|pc|pcs|piece|combo|set)\b/.test(lower)) return 'Unit';
  if (categoryId === 'food-items') return 'Weight';
  return 'Size';
}

export function SellerBulkUploadWorkspace({
  onBack,
  onImportCompleted,
}: SellerBulkUploadWorkspaceProps): ReactNode {
  const [activeTab, setActiveTab] = useState<'quick' | 'excel' | 'inventory' | 'history'>('quick');

  // Categories for Quick Multi-Product Entry
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [rows, setRows] = useState<QuickProductRow[]>(() => [createEmptyRow(), createEmptyRow()]);
  const [quickUploading, setQuickUploading] = useState(false);
  const [quickSummary, setQuickSummary] = useState('');

  // Excel / CSV bulk upload state
  const [productFile, setProductFile] = useState<File | null>(null);
  const [imagesZipFile, setImagesZipFile] = useState<File | null>(null);
  const [productPreview, setProductPreview] = useState<BulkProductPreviewResponse | null>(null);
  const [expandedPreviewGroupId, setExpandedPreviewGroupId] = useState<string>('');
  const [publishMode, setPublishMode] = useState<'draft' | 'submit_for_review'>('draft');
  const [previewingProducts, setPreviewingProducts] = useState(false);
  const [confirmingProducts, setConfirmingProducts] = useState(false);
  const [dragTarget, setDragTarget] = useState<'sheet' | 'zip' | 'inventory' | null>(null);

  // Inventory bulk update state
  const [inventoryFile, setInventoryFile] = useState<File | null>(null);
  const [stockUpdateMode, setStockUpdateMode] = useState<'replace' | 'add'>('replace');
  const [inventoryPreview, setInventoryPreview] = useState<BulkInventoryPreviewResponse | null>(null);
  const [previewingInventory, setPreviewingInventory] = useState(false);
  const [confirmingInventory, setConfirmingInventory] = useState(false);

  // Shared outcome & history state
  const [confirmResult, setConfirmResult] = useState<BulkConfirmResponse | null>(null);
  const [historyRows, setHistoryRows] = useState<BulkImportRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [downloadingKey, setDownloadingKey] = useState('');

  const productSheetInputRef = useRef<HTMLInputElement | null>(null);
  const imagesZipInputRef = useRef<HTMLInputElement | null>(null);
  const inventorySheetInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    api.categories().then(setCategories).catch(() => undefined);
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await api.listSellerBulkImports(1, 30);
      setHistoryRows(res.data ?? []);
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'history') {
      void loadHistory();
    }
  }, [activeTab, loadHistory]);

  // Quick Multi-Product Entry helpers
  const updateRow = (rowId: string, patch: Partial<QuickProductRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const handleRowPhotoUpload = async (rowId: string, event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    updateRow(rowId, { uploadingPhotos: true, uploadMessage: undefined });
    setErrorMessage('');
    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, 8)) {
        const res = await api.uploadSellerProductImage(file);
        if (res.imageUrl) uploaded.push(res.imageUrl);
      }
      setRows((prev) =>
        prev.map((r) =>
          r.rowId === rowId
            ? { ...r, uploadingPhotos: false, imageUrls: [...r.imageUrls, ...uploaded].slice(0, 8) }
            : r,
        ),
      );
    } catch (err) {
      updateRow(rowId, { uploadingPhotos: false });
      setErrorMessage(displayError(err));
    }
  };

  const removeRowPhoto = (rowId: string, imgIdx: number) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? { ...r, imageUrls: r.imageUrls.filter((_, idx) => idx !== imgIdx) }
          : r,
      ),
    );
  };

  const handleQuickUploadAll = async () => {
    const filledRows = rows.filter((r) => r.name.trim() || r.priceRupees.trim() || r.imageUrls.length > 0);
    if (!filledRows.length) {
      setErrorMessage('Enter at least one product (name, category, price, and stock) to upload.');
      return;
    }

    setErrorMessage('');
    setQuickSummary('');
    setQuickUploading(true);

    let successCount = 0;
    let draftCount = 0;
    let failCount = 0;

    for (const row of filledRows) {
      const trimmedName = row.name.trim();
      const priceNum = Number(row.priceRupees);
      const mrpNum = row.mrpRupees.trim() ? Number(row.mrpRupees) : undefined;
      const stockNum = Number(row.stock || '0');
      const cat = categories.find((c) => c.categoryId === row.categoryId);
      const sub = cat?.subcategories.find((s) => s.subcategoryId === row.subcategoryId);

      if (!trimmedName) {
        failCount += 1;
        updateRow(row.rowId, { uploadState: 'error', uploadMessage: 'Enter a product name.' });
        continue;
      }
      if (!row.categoryId || !row.subcategoryId) {
        failCount += 1;
        updateRow(row.rowId, { uploadState: 'error', uploadMessage: 'Select Category & Subcategory.' });
        continue;
      }
      if (!Number.isFinite(priceNum) || priceNum < 1) {
        failCount += 1;
        updateRow(row.rowId, { uploadState: 'error', uploadMessage: 'Enter a valid selling price (₹1 or more).' });
        continue;
      }
      if (mrpNum !== undefined && (!Number.isFinite(mrpNum) || mrpNum < priceNum)) {
        failCount += 1;
        updateRow(row.rowId, { uploadState: 'error', uploadMessage: 'MRP must be at least the selling price.' });
        continue;
      }
      if (!Number.isInteger(stockNum) || stockNum < 0) {
        failCount += 1;
        updateRow(row.rowId, { uploadState: 'error', uploadMessage: 'Stock must be a whole number (0 or more).' });
        continue;
      }

      const isFood = Boolean(cat?.isFoodCategory);
      const cleanFssai = row.fssaiNumber.replace(/\D/g, '');
      const has3Photos = row.imageUrls.length >= 3;
      const canSubmitForReview = has3Photos && (!isFood || /^\d{14}$/.test(cleanFssai));
      const targetStatus: 'active' | 'draft' = canSubmitForReview ? 'active' : 'draft';

      const finalDescription =
        row.description.trim() ||
        generateBeautifulProductDescription({
          name: trimmedName,
          brand: row.brand.trim() || undefined,
          categoryId: row.categoryId,
          categoryName: cat?.categoryName,
          subcategoryId: row.subcategoryId,
          subcategoryName: sub?.subcategoryName,
          tone: 'concise',
        });

      const pricePaise = Math.round(priceNum * 100);
      const mrpPaise = mrpNum !== undefined ? Math.round(mrpNum * 100) : undefined;
      const colourName = row.colour.trim();
      const sizeTokens = row.sizesOrUnits
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const variantsPayload: Array<{
        colorGroupId?: string;
        colorGroupName?: string;
        optionLabel?: string;
        optionValue?: string;
        attributes: Record<string, string>;
        pricePaise: number;
        mrpPaise?: number;
        imageUrls: string[];
        stock: number;
        isAvailable: boolean;
      }> = [];

      if (colourName || sizeTokens.length > 0) {
        const groupId = colourName ? `grp-${colourName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : 'grp-standard';
        const tokens = sizeTokens.length > 0 ? sizeTokens : [''];
        const optLabel = sizeTokens.length > 0 ? inferOptionLabel(row.categoryId, sizeTokens[0]!) : '';
        for (const token of tokens) {
          const attrs: Record<string, string> = {};
          if (colourName) attrs.Colour = colourName;
          if (token && optLabel) attrs[optLabel] = token;
          variantsPayload.push({
            colorGroupId: groupId,
            ...(colourName ? { colorGroupName: colourName } : {}),
            ...(optLabel ? { optionLabel: optLabel } : {}),
            ...(token ? { optionValue: token } : {}),
            attributes: attrs,
            pricePaise,
            ...(mrpPaise !== undefined ? { mrpPaise } : {}),
            imageUrls: row.imageUrls,
            stock: stockNum,
            isAvailable: true,
          });
        }
      }

      updateRow(row.rowId, { uploadState: 'uploading', uploadMessage: 'Uploading…' });

      try {
        await api.createSellerProduct({
          name: trimmedName,
          ...(row.brand.trim() ? { brand: row.brand.trim() } : {}),
          description: finalDescription,
          categoryId: row.categoryId,
          subcategoryId: row.subcategoryId,
          productType: sub?.subcategoryName || trimmedName,
          pricePaise,
          ...(mrpPaise !== undefined ? { printedUnitMrpPaise: mrpPaise } : {}),
          imageUrls: row.imageUrls,
          stock: variantsPayload.length > 0 ? 0 : stockNum,
          lowStockThreshold: 5,
          variants: variantsPayload,
          useVariantPricing: variantsPayload.length > 0,
          status: targetStatus,
          ...(isFood && /^\d{14}$/.test(cleanFssai) ? { fssaiNumber: cleanFssai } : {}),
        });
        successCount += 1;
        if (targetStatus === 'draft') draftCount += 1;
        updateRow(row.rowId, {
          uploadState: 'done',
          uploadMessage:
            targetStatus === 'active'
              ? 'Submitted for City Admin approval'
              : 'Saved as Draft (add 3+ photos to submit)',
        });
      } catch (err) {
        failCount += 1;
        updateRow(row.rowId, { uploadState: 'error', uploadMessage: displayError(err) });
      }
    }

    setQuickUploading(false);
    if (successCount > 0) {
      const msg = `✓ Uploaded ${successCount} product(s)${draftCount > 0 ? ` (${draftCount} saved as Draft)` : ' for City Admin approval'}${failCount > 0 ? ` · ${failCount} need attention` : ''}.`;
      setQuickSummary(msg);
      onImportCompleted(msg);
    } else if (failCount > 0) {
      setErrorMessage(`${failCount} product row(s) had missing or invalid fields. Fix the highlighted rows below and try again.`);
    }
  };

  const handleDownloadTemplate = async (type: 'products' | 'inventory' | 'images', format: 'xlsx' | 'csv' | 'zip') => {
    const key = `${type}-${format}`;
    setDownloadingKey(key);
    setErrorMessage('');
    try {
      const blob = await api.downloadBulkImportTemplate(type, format);
      const fname = type === 'images' || format === 'zip'
        ? 'quicky-sample-photos.zip'
        : `quicky-${type}-sample.${format}`;
      triggerBlobDownload(blob, fname);
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setDownloadingKey('');
    }
  };

  const handleDownloadCurrentCatalogue = async (format: 'xlsx' | 'csv') => {
    const key = `catalogue-${format}`;
    setDownloadingKey(key);
    setErrorMessage('');
    try {
      const blob = await api.downloadSellerCatalogueExport(format);
      triggerBlobDownload(blob, `quicky-my-products.${format}`);
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setDownloadingKey('');
    }
  };

  const handleDownloadReport = async (importId: string, format: 'csv' | 'xlsx') => {
    const key = `report-${importId}-${format}`;
    setDownloadingKey(key);
    setErrorMessage('');
    try {
      const blob = await api.downloadBulkImportReport(importId, format);
      triggerBlobDownload(blob, `quicky-upload-report-${importId.slice(-6)}.${format}`);
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setDownloadingKey('');
    }
  };

  const acceptDroppedFile = (
    event: DragEvent<HTMLDivElement>,
    target: 'sheet' | 'zip' | 'inventory',
  ) => {
    event.preventDefault();
    setDragTarget(null);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    setErrorMessage('');
    if (target === 'zip') {
      if (!lower.endsWith('.zip')) {
        setErrorMessage('Please drop a .zip file containing your product images.');
        return;
      }
      setImagesZipFile(file);
      setProductPreview(null);
      return;
    }
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
      setErrorMessage('Please drop an Excel (.xlsx) or CSV (.csv) file.');
      return;
    }
    if (target === 'sheet') {
      setProductFile(file);
      setProductPreview(null);
    } else {
      setInventoryFile(file);
      setInventoryPreview(null);
    }
  };

  const handlePreviewProducts = async () => {
    if (!productFile) {
      setErrorMessage('Choose your Excel (.xlsx) or CSV (.csv) file first.');
      return;
    }
    setPreviewingProducts(true);
    setErrorMessage('');
    setConfirmResult(null);
    try {
      const preview = await api.previewBulkProductImport(productFile, imagesZipFile);
      setProductPreview(preview);
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setPreviewingProducts(false);
    }
  };

  const handleConfirmProducts = async () => {
    if (!productPreview) return;
    setConfirmingProducts(true);
    setErrorMessage('');
    try {
      const result = await api.confirmBulkImport(productPreview.importId, { publishMode });
      setConfirmResult(result);
      setProductPreview(null);
      setProductFile(null);
      setImagesZipFile(null);
      onImportCompleted(
        `Uploaded ${result.totalProducts} product(s) & ${result.totalVariants} variant(s).`,
      );
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setConfirmingProducts(false);
    }
  };

  const handlePreviewInventory = async () => {
    if (!inventoryFile) {
      setErrorMessage('Choose your Excel (.xlsx) or CSV (.csv) file first.');
      return;
    }
    setPreviewingInventory(true);
    setErrorMessage('');
    setConfirmResult(null);
    try {
      const preview = await api.previewBulkInventoryUpdate(inventoryFile, stockUpdateMode);
      setInventoryPreview(preview);
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setPreviewingInventory(false);
    }
  };

  const handleConfirmInventory = async () => {
    if (!inventoryPreview) return;
    setConfirmingInventory(true);
    setErrorMessage('');
    try {
      const result = await api.confirmBulkImport(inventoryPreview.importId, {
        stockUpdateMode: inventoryPreview.stockUpdateMode,
      });
      setConfirmResult(result);
      setInventoryPreview(null);
      setInventoryFile(null);
      onImportCompleted(
        `Updated ${result.successfulRows} SKU(s) (${inventoryPreview.stockUpdateMode === 'add' ? 'Added Stock' : 'Replaced Stock'}).`,
      );
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setConfirmingInventory(false);
    }
  };

  const filledQuickCount = rows.filter((r) => r.name.trim()).length;

  return (
    <div className="qs-workspace-container">
      {/* Header & Clean Tabs */}
      <div className="qs-card" style={{ padding: '1.1rem 1.25rem', display: 'grid', gap: '0.85rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="seller-secondary-action"
              onClick={onBack}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.45rem 0.85rem', fontSize: '0.82rem' }}
            >
              <ArrowLeft size={15} /> Back to Products
            </button>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--qs-text)' }}>
                Bulk Upload Products
              </h2>
              <small style={{ color: 'var(--qs-text-muted)' }}>
                Add multiple products right here in seconds — or drop an Excel/CSV file if you already have one.
              </small>
            </div>
          </div>
        </div>

        <div className="qs-bulk-tabs">
          <button
            type="button"
            onClick={() => { setActiveTab('quick'); setErrorMessage(''); }}
            className={activeTab === 'quick' ? 'seller-primary-action' : 'seller-secondary-action'}
            style={{ padding: '0.5rem 0.95rem', fontSize: '0.82rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Sparkles size={15} /> Add Multiple Products Here
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('excel'); setErrorMessage(''); }}
            className={activeTab === 'excel' ? 'seller-primary-action' : 'seller-secondary-action'}
            style={{ padding: '0.5rem 0.95rem', fontSize: '0.82rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <UploadCloud size={15} /> Upload Excel / CSV
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('inventory'); setErrorMessage(''); }}
            className={activeTab === 'inventory' ? 'seller-primary-action' : 'seller-secondary-action'}
            style={{ padding: '0.5rem 0.95rem', fontSize: '0.82rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileSpreadsheet size={15} /> Update Stock &amp; Prices
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('history'); setErrorMessage(''); }}
            className={activeTab === 'history' ? 'seller-primary-action' : 'seller-secondary-action'}
            style={{ padding: '0.5rem 0.95rem', fontSize: '0.82rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <History size={15} /> Past Uploads
          </button>
        </div>
      </div>

      {/* Dismissible Error */}
      {errorMessage && (
        <div
          role="alert"
          style={{
            padding: '0.8rem 1.05rem',
            borderRadius: 12,
            background: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid rgba(248, 113, 113, 0.45)',
            color: '#fca5a5',
            fontSize: '0.84rem',
            fontWeight: 600,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} /> {errorMessage}
          </span>
          <button
            type="button"
            onClick={() => setErrorMessage('')}
            aria-label="Dismiss error"
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 2 }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Quick Upload Summary */}
      {quickSummary && activeTab === 'quick' && (
        <div
          role="status"
          className="qs-card"
          style={{
            padding: '0.9rem 1.15rem',
            border: '1.5px solid rgba(74, 222, 128, 0.5)',
            background: 'rgba(22, 163, 74, 0.12)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#4ade80', fontSize: '0.86rem' }}>
            <CheckCircle2 size={18} /> {quickSummary}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="seller-secondary-action"
              onClick={() => {
                setRows([createEmptyRow(), createEmptyRow()]);
                setQuickSummary('');
              }}
              style={{ fontSize: '0.78rem', padding: '0.38rem 0.78rem' }}
            >
              Add More Products
            </button>
            <button
              type="button"
              className="seller-primary-action"
              onClick={onBack}
              style={{ fontSize: '0.78rem', padding: '0.38rem 0.85rem', fontWeight: 800 }}
            >
              View My Products →
            </button>
          </div>
        </div>
      )}

      {/* Excel Confirm Result */}
      {confirmResult && (
        <div
          role="status"
          className="qs-card"
          style={{
            padding: '0.95rem 1.2rem',
            border: '1.5px solid rgba(74, 222, 128, 0.5)',
            background: 'rgba(22, 163, 74, 0.12)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CheckCircle2 size={20} style={{ color: '#4ade80' }} />
            <div>
              <strong style={{ display: 'block', fontSize: '0.92rem', color: 'var(--qs-text)' }}>
                Upload Completed — {confirmResult.totalProducts} product(s), {confirmResult.totalVariants} variant(s)
              </strong>
              <small style={{ color: 'var(--qs-text-muted)' }}>
                {confirmResult.successfulRows} row(s) applied{confirmResult.failedRows > 0 ? ` · ${confirmResult.failedRows} skipped` : ''}
              </small>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="seller-secondary-action"
              onClick={() => void handleDownloadReport(confirmResult.importId, 'xlsx')}
              style={{ fontSize: '0.78rem', padding: '0.4rem 0.8rem', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Download size={14} /> Report
            </button>
            <button
              type="button"
              className="seller-primary-action"
              onClick={onBack}
              style={{ fontSize: '0.78rem', padding: '0.4rem 0.85rem', fontWeight: 800 }}
            >
              View My Products →
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1 (DEFAULT): ADD MULTIPLE PRODUCTS RIGHT HERE — NO EXCEL NEEDED!  */}
      {/* ===================================================================== */}
      {activeTab === 'quick' && (
        <section className="qs-card" style={{ padding: '1.2rem', display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--qs-text)' }}>
                Add Multiple Products at Once
              </h3>
              <small style={{ color: 'var(--qs-text-muted)' }}>
                Fill in as many products as you want below and click <strong>Upload All Products</strong>. SKUs and descriptions are auto-created for you.
              </small>
            </div>
            <button
              type="button"
              className="seller-secondary-action"
              disabled={quickUploading}
              onClick={() => {
                const last = rows[rows.length - 1];
                setRows((prev) => [
                  ...prev,
                  createEmptyRow({
                    categoryId: last?.categoryId,
                    subcategoryId: last?.subcategoryId,
                    brand: last?.brand,
                  }),
                ]);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.46rem 0.9rem', fontSize: '0.8rem', fontWeight: 700 }}
            >
              <Plus size={15} /> Add Product Row
            </button>
          </div>

          <div style={{ display: 'grid', gap: '0.9rem' }}>
            {rows.map((row, idx) => {
              const selectedCat = categories.find((c) => c.categoryId === row.categoryId);
              const isFood = Boolean(selectedCat?.isFoodCategory);
              const isDone = row.uploadState === 'done';
              const isErr = row.uploadState === 'error';

              return (
                <div
                  key={row.rowId}
                  style={{
                    padding: '1rem',
                    borderRadius: 13,
                    border: isDone
                      ? '1.5px solid rgba(74, 222, 128, 0.5)'
                      : isErr
                        ? '1.5px solid rgba(248, 113, 113, 0.55)'
                        : '1px solid var(--qs-border)',
                    background: isDone
                      ? 'rgba(22, 163, 74, 0.07)'
                      : 'var(--qs-surface-alt, rgba(139, 92, 246, 0.05))',
                    display: 'grid',
                    gap: '0.8rem',
                  }}
                >
                  {/* Row Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.74rem', fontWeight: 800, padding: '2px 9px', borderRadius: 999, background: 'rgba(139,92,246,0.2)', color: '#c4b5fd' }}>
                        Product #{idx + 1}
                      </span>
                      <span style={{ fontSize: '0.73rem', fontWeight: 700, color: row.imageUrls.length >= 3 ? '#4ade80' : 'var(--qs-text-muted)' }}>
                        {row.imageUrls.length >= 3
                          ? `✓ ${row.imageUrls.length} photos (Ready for City Admin)`
                          : `${row.imageUrls.length}/3 photos (adds as Draft if under 3)`}
                      </span>
                      {row.uploadMessage && (
                        <span style={{ fontSize: '0.76rem', fontWeight: 700, color: isDone ? '#4ade80' : isErr ? '#f87171' : '#fbbf24' }}>
                          · {row.uploadMessage}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="seller-secondary-action"
                        disabled={quickUploading}
                        title="Copy category, brand & price into a new row"
                        onClick={() =>
                          setRows((prev) => [
                            ...prev,
                            createEmptyRow({
                              brand: row.brand,
                              categoryId: row.categoryId,
                              subcategoryId: row.subcategoryId,
                              priceRupees: row.priceRupees,
                              mrpRupees: row.mrpRupees,
                              stock: row.stock,
                              sizesOrUnits: row.sizesOrUnits,
                            }),
                          ])
                        }
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0.28rem 0.6rem', fontSize: '0.73rem' }}
                      >
                        <Copy size={12} /> Copy Settings
                      </button>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          className="seller-secondary-action"
                          disabled={quickUploading}
                          onClick={() => setRows((prev) => prev.filter((r) => r.rowId !== row.rowId))}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0.28rem 0.55rem', fontSize: '0.73rem', color: '#fca5a5' }}
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Row Photos Strip */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {row.imageUrls.map((url, imgIdx) => (
                      <div
                        key={`${url}-${imgIdx}`}
                        style={{ position: 'relative', width: 52, height: 52, borderRadius: 9, overflow: 'hidden', border: '1px solid var(--qs-border)', flexShrink: 0 }}
                      >
                        <img src={resolveProductImageUrl(url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        <button
                          type="button"
                          aria-label="Remove photo"
                          onClick={() => removeRowPhoto(row.rowId, imgIdx)}
                          style={{
                            position: 'absolute',
                            top: 2,
                            right: 2,
                            width: 18,
                            height: 18,
                            borderRadius: 999,
                            border: 'none',
                            background: 'rgba(15,23,42,0.8)',
                            color: '#fff',
                            fontSize: '0.68rem',
                            cursor: 'pointer',
                            display: 'grid',
                            placeItems: 'center',
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '0.45rem 0.85rem',
                        borderRadius: 9,
                        border: '1.5px dashed var(--qs-border-strong)',
                        background: 'var(--qs-surface, rgba(15,23,42,0.3))',
                        color: 'var(--qs-text)',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <ImagePlus size={15} style={{ color: '#6FDCE2' }} />
                      <span>{row.uploadingPhotos ? 'Uploading…' : row.imageUrls.length ? '+ More Photos' : '+ Add Photos (3+ recommended)'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        style={{ display: 'none' }}
                        disabled={Boolean(row.uploadingPhotos) || quickUploading}
                        onChange={(e) => void handleRowPhotoUpload(row.rowId, e)}
                      />
                    </label>
                  </div>

                  {/* Row Fields — Clean Responsive Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '0.7rem' }}>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Product Name *</span>
                      <input
                        type="text"
                        placeholder="e.g. Ankle Boots"
                        value={row.name}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { name: e.target.value, uploadState: 'idle', uploadMessage: undefined })}
                      />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Brand</span>
                      <input
                        type="text"
                        placeholder="Optional"
                        value={row.brand}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { brand: e.target.value })}
                      />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Category *</span>
                      <select
                        value={row.categoryId}
                        disabled={isDone || quickUploading}
                        onChange={(e) => {
                          const nextCatId = e.target.value;
                          const nextCat = categories.find((c) => c.categoryId === nextCatId);
                          updateRow(row.rowId, {
                            categoryId: nextCatId,
                            subcategoryId: nextCat?.subcategories[0]?.subcategoryId ?? '',
                            uploadState: 'idle',
                            uploadMessage: undefined,
                          });
                        }}
                      >
                        <option value="">Select Category…</option>
                        {categories.map((cat) => (
                          <option key={cat.categoryId} value={cat.categoryId}>{cat.categoryName}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Subcategory *</span>
                      <select
                        value={row.subcategoryId}
                        disabled={!selectedCat || isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { subcategoryId: e.target.value })}
                      >
                        <option value="">Select Subcategory…</option>
                        {(selectedCat?.subcategories ?? []).map((sub) => (
                          <option key={sub.subcategoryId} value={sub.subcategoryId}>{sub.subcategoryName}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Selling Price (₹) *</span>
                      <input
                        type="number"
                        min="1"
                        placeholder="e.g. 499"
                        value={row.priceRupees}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { priceRupees: e.target.value, uploadState: 'idle', uploadMessage: undefined })}
                      />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>MRP (₹)</span>
                      <input
                        type="number"
                        min="1"
                        placeholder="Optional"
                        value={row.mrpRupees}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { mrpRupees: e.target.value })}
                      />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Stock Qty *</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        placeholder="e.g. 10"
                        value={row.stock}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { stock: e.target.value })}
                      />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Colour (Optional)</span>
                      <input
                        type="text"
                        placeholder="e.g. Black"
                        value={row.colour}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { colour: e.target.value })}
                      />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Sizes / Units (Comma)</span>
                      <input
                        type="text"
                        placeholder="e.g. IND 6, IND 7, IND 8"
                        value={row.sizesOrUnits}
                        disabled={isDone || quickUploading}
                        onChange={(e) => updateRow(row.rowId, { sizesOrUnits: e.target.value })}
                      />
                    </label>
                    {isFood && (
                      <label className="field" style={{ margin: 0 }}>
                        <span>FSSAI (14 digits) *</span>
                        <input
                          type="text"
                          maxLength={14}
                          placeholder="14-digit FSSAI"
                          value={row.fssaiNumber}
                          disabled={isDone || quickUploading}
                          onChange={(e) => updateRow(row.rowId, { fssaiNumber: e.target.value.replace(/\D/g, '') })}
                        />
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: '0.5rem', borderTop: '1px solid var(--qs-border)' }}>
            <button
              type="button"
              className="seller-secondary-action"
              disabled={quickUploading}
              onClick={() => {
                const last = rows[rows.length - 1];
                setRows((prev) => [
                  ...prev,
                  createEmptyRow({
                    categoryId: last?.categoryId,
                    subcategoryId: last?.subcategoryId,
                    brand: last?.brand,
                  }),
                ]);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.55rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
            >
              <Plus size={15} /> Add Another Product
            </button>

            <button
              type="button"
              className="seller-primary-action"
              disabled={quickUploading || filledQuickCount === 0}
              onClick={() => void handleQuickUploadAll()}
              style={{ padding: '0.64rem 1.45rem', fontSize: '0.88rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 7 }}
            >
              <UploadCloud size={16} />
              {quickUploading
                ? 'Uploading Products…'
                : `Upload ${filledQuickCount || rows.length} Product${(filledQuickCount || rows.length) !== 1 ? 's' : ''}`}
            </button>
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: DIRECT EXCEL / CSV UPLOAD (NO FORCED DOWNLOAD WALL!)           */}
      {/* ===================================================================== */}
      {activeTab === 'excel' && (
        <div style={{ display: 'grid', gap: '1rem' }}>
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.04rem', color: 'var(--qs-text)' }}>
                  Upload Your Excel or CSV File
                </h3>
                <small style={{ color: 'var(--qs-text-muted)' }}>
                  Drop your product sheet below to preview and import. Photos ZIP is optional.
                </small>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="seller-secondary-action"
                  disabled={downloadingKey === 'products-csv'}
                  onClick={() => void handleDownloadTemplate('products', 'csv')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.36rem 0.72rem', fontSize: '0.75rem' }}
                >
                  <Download size={13} /> {downloadingKey === 'products-csv' ? 'Downloading…' : 'Sample CSV'}
                </button>
                <button
                  type="button"
                  className="seller-secondary-action"
                  disabled={downloadingKey === 'products-xlsx'}
                  onClick={() => void handleDownloadTemplate('products', 'xlsx')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.36rem 0.72rem', fontSize: '0.75rem' }}
                >
                  <Download size={13} /> {downloadingKey === 'products-xlsx' ? 'Downloading…' : 'Sample Excel'}
                </button>
                <button
                  type="button"
                  className="seller-secondary-action"
                  disabled={downloadingKey === 'images-zip'}
                  onClick={() => void handleDownloadTemplate('images', 'zip')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.36rem 0.72rem', fontSize: '0.75rem' }}
                >
                  <Download size={13} /> {downloadingKey === 'images-zip' ? 'Downloading…' : 'Sample Photos ZIP'}
                </button>
              </div>
            </div>

            <div className="qs-bulk-dropzones">
              {/* Drop Zone 1: Spreadsheet */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => productSheetInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    productSheetInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => { e.preventDefault(); setDragTarget('sheet'); }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => acceptDroppedFile(e, 'sheet')}
                style={{
                  padding: '1.2rem',
                  borderRadius: 14,
                  border: dragTarget === 'sheet'
                    ? '2px dashed #6FDCE2'
                    : productFile
                      ? '1.5px solid rgba(74, 222, 128, 0.55)'
                      : '1.5px dashed var(--qs-border)',
                  background: productFile ? 'rgba(22, 163, 74, 0.08)' : 'var(--qs-surface-alt, rgba(139, 92, 246, 0.05))',
                  display: 'grid',
                  gap: 10,
                  cursor: 'pointer',
                }}
              >
                <input
                  ref={productSheetInputRef}
                  type="file"
                  accept=".xlsx,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    setProductFile(e.target.files?.[0] ?? null);
                    setProductPreview(null);
                    setErrorMessage('');
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <FileSpreadsheet size={22} style={{ color: '#c4b5fd' }} />
                    <div>
                      <strong style={{ display: 'block', fontSize: '0.9rem', color: 'var(--qs-text)' }}>
                        Product Sheet (.xlsx or .csv) *
                      </strong>
                      <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem' }}>Drag &amp; drop or click to choose</small>
                    </div>
                  </div>
                  {productFile && (
                    <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(22,163,74,0.2)', color: '#4ade80' }}>
                      ✓ Ready
                    </span>
                  )}
                </div>

                {productFile ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      padding: '0.45rem 0.7rem',
                      borderRadius: 9,
                      background: 'var(--qs-surface, rgba(15,23,42,0.45))',
                      border: '1px solid var(--qs-border)',
                      fontSize: '0.79rem',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700 }}>
                      {productFile.name} ({formatFileSize(productFile.size)})
                    </span>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => {
                        setProductFile(null);
                        setProductPreview(null);
                        if (productSheetInputRef.current) productSheetInputRef.current.value = '';
                      }}
                      style={{ padding: '0.2rem 0.5rem', fontSize: '0.72rem', color: '#fca5a5' }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <span className="seller-secondary-action" style={{ justifySelf: 'start', padding: '0.35rem 0.8rem', fontSize: '0.76rem', pointerEvents: 'none' }}>
                    Choose Excel / CSV File
                  </span>
                )}
              </div>

              {/* Drop Zone 2: Optional Photos ZIP */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => imagesZipInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    imagesZipInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => { e.preventDefault(); setDragTarget('zip'); }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => acceptDroppedFile(e, 'zip')}
                style={{
                  padding: '1.2rem',
                  borderRadius: 14,
                  border: dragTarget === 'zip'
                    ? '2px dashed #6FDCE2'
                    : imagesZipFile
                      ? '1.5px solid rgba(74, 222, 128, 0.55)'
                      : '1.5px dashed var(--qs-border)',
                  background: imagesZipFile ? 'rgba(22, 163, 74, 0.08)' : 'var(--qs-surface-alt, rgba(139, 92, 246, 0.05))',
                  display: 'grid',
                  gap: 10,
                  cursor: 'pointer',
                }}
              >
                <input
                  ref={imagesZipInputRef}
                  type="file"
                  accept=".zip"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    setImagesZipFile(e.target.files?.[0] ?? null);
                    setProductPreview(null);
                    setErrorMessage('');
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <FolderArchive size={22} style={{ color: '#7dd3fc' }} />
                    <div>
                      <strong style={{ display: 'block', fontSize: '0.9rem', color: 'var(--qs-text)' }}>
                        Photos Folder (.zip — Optional)
                      </strong>
                      <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem' }}>Skip if adding photos later</small>
                    </div>
                  </div>
                  {imagesZipFile && (
                    <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(22,163,74,0.2)', color: '#4ade80' }}>
                      ✓ Attached
                    </span>
                  )}
                </div>

                {imagesZipFile ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      padding: '0.45rem 0.7rem',
                      borderRadius: 9,
                      background: 'var(--qs-surface, rgba(15,23,42,0.45))',
                      border: '1px solid var(--qs-border)',
                      fontSize: '0.79rem',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700 }}>
                      {imagesZipFile.name} ({formatFileSize(imagesZipFile.size)})
                    </span>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => {
                        setImagesZipFile(null);
                        setProductPreview(null);
                        if (imagesZipInputRef.current) imagesZipInputRef.current.value = '';
                      }}
                      style={{ padding: '0.2rem 0.5rem', fontSize: '0.72rem', color: '#fca5a5' }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <span className="seller-secondary-action" style={{ justifySelf: 'start', padding: '0.35rem 0.8rem', fontSize: '0.76rem', pointerEvents: 'none' }}>
                    Choose Photos .zip
                  </span>
                )}
              </div>
            </div>

            <div>
              <button
                type="button"
                className="seller-primary-action"
                disabled={!productFile || previewingProducts}
                onClick={() => void handlePreviewProducts()}
                style={{ padding: '0.6rem 1.3rem', fontWeight: 800, fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: 7 }}
              >
                <UploadCloud size={16} /> {previewingProducts ? 'Checking File…' : 'Check & Preview Products →'}
              </button>
            </div>
          </section>

          {/* Simple Realistic CSV / Excel + ZIP Folder Visual Samples */}
          {!productPreview && (
            <section className="qs-card" style={{ padding: '1.1rem 1.2rem', display: 'grid', gap: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--qs-text)' }}>
                    Example: CSV / Excel Sheet + Photos ZIP
                  </h3>
                  <small style={{ color: 'var(--qs-text-muted)' }}>
                    Same <strong>Product_Group_ID</strong> = same product with variants. Put photo filenames inside a <strong>.zip</strong> folder.
                  </small>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))',
                  gap: '0.9rem',
                  alignItems: 'stretch',
                }}
              >
                {/* 1. Authentic White Excel / CSV Sheet Mockup */}
                <div
                  style={{
                    borderRadius: 10,
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#0f172a',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
                  }}
                >
                  <div
                    style={{
                      background: '#217346',
                      color: '#ffffff',
                      padding: '0.45rem 0.75rem',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.76rem',
                      fontWeight: 700,
                    }}
                  >
                    <span>📊 products.csv / products.xlsx</span>
                    <span style={{ opacity: 0.85, fontWeight: 500, fontSize: '0.7rem' }}>Sheet1</span>
                  </div>
                  <div style={{ overflowX: 'auto', flex: 1 }}>
                    <table
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        fontSize: '0.73rem',
                        color: '#0f172a',
                        background: '#ffffff',
                        fontFamily: 'Calibri, Arial, sans-serif',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <thead>
                        <tr style={{ background: '#f1f5f9', color: '#475569', textAlign: 'center', fontSize: '0.68rem' }}>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px', width: 24 }} />
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>A</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>B</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>C</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>D</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>E</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>F</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>G</th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '2px 6px' }}>H</th>
                        </tr>
                        <tr style={{ background: '#e2e8f0', color: '#0f172a', fontWeight: 700 }}>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 6px', textAlign: 'center', background: '#f1f5f9', color: '#64748b' }}>1</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Product_Group_ID</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Product_Name</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Category</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Subcategory</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Attr1_Value</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Price</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Stock</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Common_Images</td>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 6px', textAlign: 'center', background: '#f1f5f9', color: '#64748b' }}>2</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', background: '#f5f3ff', fontWeight: 700, color: '#5b21b6' }}>BOOT-01</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Ankle Boots</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>footwear</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>womens-footwear</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Black / IND 6</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', textAlign: 'right' }}>499</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', textAlign: 'right' }}>10</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', color: '#1d4ed8' }}>b1.jpg|b2.jpg|b3.jpg</td>
                        </tr>
                        <tr>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 6px', textAlign: 'center', background: '#f1f5f9', color: '#64748b' }}>3</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', background: '#f5f3ff', fontWeight: 700, color: '#5b21b6' }}>BOOT-01</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Ankle Boots</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>footwear</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>womens-footwear</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Brown / IND 7</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', textAlign: 'right' }}>549</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', textAlign: 'right' }}>8</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', color: '#1d4ed8' }}>b1.jpg|b2.jpg|b3.jpg</td>
                        </tr>
                        <tr>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 6px', textAlign: 'center', background: '#f1f5f9', color: '#64748b' }}>4</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', background: '#ecfdf5', fontWeight: 700, color: '#047857' }}>FLASK-02</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>Steel Flask</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>home-and-living</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>kitchen-dining</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px' }}>500 ml</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', textAlign: 'right' }}>399</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', textAlign: 'right' }}>15</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '4px 7px', color: '#0369a1' }}>https://shop.com/f1.jpg|https://shop.com/f2.jpg|https://shop.com/f3.jpg</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div style={{ padding: '0.45rem 0.75rem', background: '#f8fafc', borderTop: '1px solid #e2e8f0', fontSize: '0.72rem', color: '#475569' }}>
                    <strong>Photos Tip:</strong> In <code>Common_Images</code>, paste either <strong>filenames from your .zip</strong> (Row 2–3) OR direct <strong>https:// image URLs</strong> separated by <code>|</code> (Row 4 — no ZIP needed!).
                  </div>
                </div>

                {/* 2. Authentic Photos ZIP Folder Sample */}
                <div
                  style={{
                    borderRadius: 10,
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#0f172a',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
                  }}
                >
                  <div
                    style={{
                      background: '#1e293b',
                      color: '#ffffff',
                      padding: '0.45rem 0.75rem',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.76rem',
                      fontWeight: 700,
                    }}
                  >
                    <span>🗜️ photos.zip (Optional)</span>
                    <span style={{ opacity: 0.8, fontWeight: 500, fontSize: '0.7rem' }}>6 images</span>
                  </div>
                  <div
                    style={{
                      padding: '0.7rem 0.8rem',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: '0.5rem',
                      flex: 1,
                      alignContent: 'start',
                    }}
                  >
                    {[
                      { file: 'b1.jpg', tag: 'BOOT-01', bg: '#f5f3ff', color: '#5b21b6' },
                      { file: 'b2.jpg', tag: 'BOOT-01', bg: '#f5f3ff', color: '#5b21b6' },
                      { file: 'b3.jpg', tag: 'BOOT-01', bg: '#f5f3ff', color: '#5b21b6' },
                      { file: 'f1.jpg', tag: 'FLASK-02', bg: '#ecfdf5', color: '#047857' },
                      { file: 'f2.jpg', tag: 'FLASK-02', bg: '#ecfdf5', color: '#047857' },
                      { file: 'f3.jpg', tag: 'FLASK-02', bg: '#ecfdf5', color: '#047857' },
                    ].map((img) => (
                      <div
                        key={img.file}
                        style={{
                          padding: '0.45rem 0.4rem',
                          borderRadius: 8,
                          border: '1px solid #e2e8f0',
                          background: '#f8fafc',
                          display: 'grid',
                          justifyItems: 'center',
                          gap: 3,
                          textAlign: 'center',
                        }}
                      >
                        <span style={{ fontSize: '1.15rem', lineHeight: 1 }}>🖼️</span>
                        <strong style={{ fontSize: '0.72rem', fontFamily: 'monospace', color: '#0f172a' }}>{img.file}</strong>
                        <span style={{ fontSize: '0.62rem', fontWeight: 700, padding: '1px 5px', borderRadius: 999, background: img.bg, color: img.color }}>
                          {img.tag}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div style={{ padding: '0.45rem 0.75rem', background: '#f8fafc', borderTop: '1px solid #e2e8f0', fontSize: '0.72rem', color: '#475569' }}>
                    <strong>How to make ZIP:</strong> Select your photos → Right-click → <strong>Compress to ZIP</strong>.
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Preview */}
          {productPreview && (() => {
            const blockingIssues = productPreview.issues.filter((i) => i.severity === 'error' || i.severity === 'duplicate');
            const warningIssues = productPreview.issues.filter((i) => i.severity === 'warning');
            const issuesByGroupId = new Map<string, typeof productPreview.issues>();
            for (const iss of productPreview.issues) {
              if (!iss.productGroupId) continue;
              const k = iss.productGroupId.toLowerCase();
              const list = issuesByGroupId.get(k) ?? [];
              list.push(iss);
              issuesByGroupId.set(k, list);
            }

            return (
            <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1rem', border: '1.5px solid rgba(111, 220, 226, 0.45)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.02rem' }}>Preview — {productPreview.fileName}</h3>
                  <small style={{ color: 'var(--qs-text-muted)' }}>
                    Review products, errors, and warnings below before clicking Import.
                  </small>
                </div>
                {productPreview.issues.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => void handleDownloadReport(productPreview.importId, 'xlsx')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}
                    >
                      <Download size={14} /> Download Issues (.xlsx)
                    </button>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => void handleDownloadReport(productPreview.importId, 'csv')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}
                    >
                      <Download size={14} /> CSV
                    </button>
                  </div>
                )}
              </div>

              <div className="qs-bulk-kpis">
                {[
                  { label: 'Products Ready', value: productPreview.totalProducts, color: '#c4b5fd', hint: 'Will be imported' },
                  { label: 'Variants', value: productPreview.totalVariants, color: '#7dd3fc', hint: 'Total colour/size SKUs' },
                  { label: 'Valid Rows', value: productPreview.validRows, color: '#4ade80', hint: 'Passed all checks' },
                  { label: 'Blocking Errors', value: productPreview.failedRows, color: productPreview.failedRows > 0 ? '#f87171' : 'var(--qs-text-muted)', hint: productPreview.failedRows > 0 ? 'Skipped — must fix' : 'No blocking errors' },
                  { label: 'Warnings (Draft)', value: productPreview.warningsCount, color: productPreview.warningsCount > 0 ? '#fbbf24' : 'var(--qs-text-muted)', hint: productPreview.warningsCount > 0 ? 'Saves safely as Draft' : 'All ready for review' },
                ].map((stat) => (
                  <div key={stat.label} style={{ padding: '0.7rem 0.8rem', borderRadius: 10, border: '1px solid var(--qs-border)', background: 'var(--qs-surface-alt, rgba(139,92,246,0.06))' }}>
                    <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.72rem', display: 'block' }}>{stat.label}</small>
                    <strong style={{ fontSize: '1.25rem', color: stat.color, display: 'block', lineHeight: 1.2 }}>{stat.value}</strong>
                    <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.67rem' }}>{stat.hint}</small>
                  </div>
                ))}
              </div>

              {/* 1. BLOCKING ERRORS PANEL (RED) */}
              {blockingIssues.length > 0 && (
                <div
                  role="alert"
                  style={{
                    borderRadius: 12,
                    border: '1.5px solid rgba(248, 113, 113, 0.45)',
                    background: 'rgba(239, 68, 68, 0.08)',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ padding: '0.75rem 0.95rem', borderBottom: '1px solid rgba(248, 113, 113, 0.3)', display: 'grid', gap: 3 }}>
                    <strong style={{ fontSize: '0.88rem', color: '#f87171' }}>
                      ✕ Blocking Errors ({blockingIssues.length}) — Why These Rows Cannot Be Imported Yet
                    </strong>
                    <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>
                      Rows with Errors or Duplicates are <strong>skipped</strong> and will not be saved. Fix the exact column shown below in your Excel/CSV file and re-upload — or import the remaining valid rows now.
                    </small>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem', color: 'var(--qs-text)' }}>
                      <thead>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid rgba(248, 113, 113, 0.25)', color: 'var(--qs-text-muted)', background: 'rgba(239, 68, 68, 0.06)' }}>
                          <th style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>Row</th>
                          <th style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>Product / Group</th>
                          <th style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>Column</th>
                          <th style={{ padding: '0.5rem 0.65rem' }}>Why Error Occurred</th>
                          <th style={{ padding: '0.5rem 0.65rem' }}>How to Fix</th>
                        </tr>
                      </thead>
                      <tbody>
                        {blockingIssues.slice(0, 50).map((issue, idx) => (
                          <tr key={`err-${idx}`} style={{ borderBottom: '1px solid var(--qs-border)', verticalAlign: 'top' }}>
                            <td style={{ padding: '0.5rem 0.65rem', fontWeight: 800, whiteSpace: 'nowrap', color: '#f87171' }}>
                              {issue.rowNumber ? `Row ${issue.rowNumber}` : 'ZIP'}
                            </td>
                            <td style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>
                              <strong style={{ display: 'block', fontSize: '0.78rem' }}>{issue.productName || issue.productGroupId || '—'}</strong>
                              {issue.productGroupId && issue.productName && (
                                <small style={{ color: 'var(--qs-text-muted)', fontFamily: 'monospace', fontSize: '0.7rem' }}>{issue.productGroupId}</small>
                              )}
                            </td>
                            <td style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>
                              <span style={{ fontSize: '0.71rem', fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5' }}>
                                {issue.field || (issue.severity === 'duplicate' ? 'Duplicate' : 'Error')}
                              </span>
                            </td>
                            <td style={{ padding: '0.5rem 0.65rem', lineHeight: 1.45 }}>{issue.message}</td>
                            <td style={{ padding: '0.5rem 0.65rem', lineHeight: 1.45, color: 'var(--qs-text-muted)' }}>
                              {issue.howToFix || 'Correct this value in your spreadsheet and re-upload.'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 2. NON-BLOCKING WARNINGS PANEL (AMBER) */}
              {warningIssues.length > 0 && (
                <div
                  role="status"
                  style={{
                    borderRadius: 12,
                    border: '1.5px solid rgba(251, 191, 36, 0.45)',
                    background: 'rgba(245, 158, 11, 0.08)',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ padding: '0.75rem 0.95rem', borderBottom: '1px solid rgba(251, 191, 36, 0.3)', display: 'grid', gap: 3 }}>
                    <strong style={{ fontSize: '0.88rem', color: '#fbbf24' }}>
                      ⚠️ Warnings ({warningIssues.length}) — Why These Products Will Save as Draft (Not Blocked!)
                    </strong>
                    <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.76rem' }}>
                      <strong>Warnings do NOT stop your import.</strong> These products will be saved safely in your <strong>Drafts</strong> (hidden from customers &amp; City Admin) until you resolve the reason below and submit them for City Admin approval.
                    </small>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem', color: 'var(--qs-text)' }}>
                      <thead>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid rgba(251, 191, 36, 0.25)', color: 'var(--qs-text-muted)', background: 'rgba(245, 158, 11, 0.06)' }}>
                          <th style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>Row</th>
                          <th style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>Product / Group</th>
                          <th style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>Reason Type</th>
                          <th style={{ padding: '0.5rem 0.65rem' }}>Why Warning Appeared</th>
                          <th style={{ padding: '0.5rem 0.65rem' }}>How to Fix &amp; Go Live</th>
                        </tr>
                      </thead>
                      <tbody>
                        {warningIssues.slice(0, 50).map((issue, idx) => (
                          <tr key={`warn-${idx}`} style={{ borderBottom: '1px solid var(--qs-border)', verticalAlign: 'top' }}>
                            <td style={{ padding: '0.5rem 0.65rem', fontWeight: 800, whiteSpace: 'nowrap', color: '#fbbf24' }}>
                              Row {issue.rowNumber}
                            </td>
                            <td style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>
                              <strong style={{ display: 'block', fontSize: '0.78rem' }}>{issue.productName || issue.productGroupId || '—'}</strong>
                              {issue.productGroupId && issue.productName && (
                                <small style={{ color: 'var(--qs-text-muted)', fontFamily: 'monospace', fontSize: '0.7rem' }}>{issue.productGroupId}</small>
                              )}
                            </td>
                            <td style={{ padding: '0.5rem 0.65rem', whiteSpace: 'nowrap' }}>
                              <span style={{ fontSize: '0.71rem', fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: 'rgba(245, 158, 11, 0.16)', color: '#fbbf24' }}>
                                {issue.field || 'Warning'}
                              </span>
                            </td>
                            <td style={{ padding: '0.5rem 0.65rem', lineHeight: 1.45 }}>{issue.message}</td>
                            <td style={{ padding: '0.5rem 0.65rem', lineHeight: 1.45, color: 'var(--qs-text-muted)' }}>
                              {issue.howToFix || 'Import as Draft now, then edit the product in Products & Stock to complete it.'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {productPreview.groups.length > 0 && (
                <div style={{ display: 'grid', gap: 8 }}>
                  {productPreview.groups.map((group) => {
                    const isExpanded = expandedPreviewGroupId === group.productGroupId;
                    const groupWarnings = (issuesByGroupId.get(group.productGroupId.toLowerCase()) ?? []).filter((i) => i.severity === 'warning');
                    const uniquePhotos = group.uniqueImageCount ?? group.commonImageCount;
                    const draftReasons = group.draftReasons?.length
                      ? group.draftReasons
                      : groupWarnings.map((w) => w.message);

                    return (
                    <div key={group.productGroupId} style={{ padding: '0.85rem', borderRadius: 11, border: group.canSubmitForReview ? '1px solid rgba(74, 222, 128, 0.35)' : '1px solid rgba(251, 191, 36, 0.35)', background: 'var(--qs-surface-alt, rgba(139,92,246,0.05))', display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          {group.commonImageUrls[0] ? (
                            <img src={resolveProductImageUrl(group.commonImageUrls[0])} alt="" style={{ width: 42, height: 42, borderRadius: 8, objectFit: 'cover', border: '1px solid var(--qs-border)' }} />
                          ) : (
                            <div style={{ width: 42, height: 42, borderRadius: 8, background: 'rgba(148,163,184,0.12)', border: '1px solid var(--qs-border)', display: 'grid', placeItems: 'center', fontSize: '1.1rem' }}>📦</div>
                          )}
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <strong>{group.name}</strong>
                              <span style={{ fontFamily: 'monospace', fontSize: '0.69rem', padding: '1px 6px', borderRadius: 6, background: 'rgba(139,92,246,0.15)', color: '#c4b5fd' }}>
                                {group.productGroupId}
                              </span>
                            </div>
                            <small style={{ display: 'block', color: 'var(--qs-text-muted)' }}>
                              {group.categoryName} / {group.subcategoryName} · {group.variantCount} variant(s) · Stock: {group.totalStock} ·{' '}
                              <span style={{ color: uniquePhotos >= 3 ? '#4ade80' : '#fbbf24', fontWeight: 700 }}>
                                {uniquePhotos}/3 unique photo{uniquePhotos !== 1 ? 's' : ''}
                              </span>
                            </small>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '0.73rem', fontWeight: 700, padding: '3px 9px', borderRadius: 999, background: group.canSubmitForReview ? 'rgba(34,197,94,0.16)' : 'rgba(245,158,11,0.16)', color: group.canSubmitForReview ? '#4ade80' : '#fbbf24' }}>
                            {group.canSubmitForReview ? '✓ Ready for City Admin' : '📝 Will Save as Draft'}
                          </span>
                          <button
                            type="button"
                            className="seller-secondary-action"
                            onClick={() => setExpandedPreviewGroupId(isExpanded ? '' : group.productGroupId)}
                            style={{ fontSize: '0.72rem', padding: '0.24rem 0.6rem' }}
                          >
                            {isExpanded ? 'Hide Variants ▲' : `Variants (${group.variantCount}) ▼`}
                          </button>
                        </div>
                      </div>

                      {!group.canSubmitForReview && draftReasons.length > 0 && (
                        <div style={{ padding: '0.45rem 0.7rem', borderRadius: 8, background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(251, 191, 36, 0.3)', fontSize: '0.76rem', color: 'var(--qs-text)', display: 'grid', gap: 2 }}>
                          <strong style={{ color: '#fbbf24', fontSize: '0.74rem' }}>Why this saves as Draft (not sent to City Admin yet):</strong>
                          {draftReasons.map((reason, rIdx) => (
                            <span key={rIdx} style={{ color: 'var(--qs-text-muted)' }}>• {reason}</span>
                          ))}
                        </div>
                      )}

                      {isExpanded && (
                        <div style={{ overflowX: 'auto', border: '1px solid var(--qs-border)', borderRadius: 8 }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem', color: 'var(--qs-text)' }}>
                            <thead>
                              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--qs-border)', color: 'var(--qs-text-muted)' }}>
                                <th style={{ padding: '0.4rem 0.55rem' }}>Row</th>
                                <th style={{ padding: '0.4rem 0.55rem' }}>Variant (Colour / Size)</th>
                                <th style={{ padding: '0.4rem 0.55rem' }}>SKU</th>
                                <th style={{ padding: '0.4rem 0.55rem' }}>Price</th>
                                <th style={{ padding: '0.4rem 0.55rem' }}>Stock</th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.variants.map((v) => (
                                <tr key={`${v.rowNumber}-${v.sku}`} style={{ borderBottom: '1px solid var(--qs-border)' }}>
                                  <td style={{ padding: '0.38rem 0.55rem', color: 'var(--qs-text-muted)' }}>{v.rowNumber}</td>
                                  <td style={{ padding: '0.38rem 0.55rem', fontWeight: 600 }}>
                                    {Object.entries(v.attributes).map(([k, val]) => `${k}: ${val}`).join(' · ') || 'Standard'}
                                  </td>
                                  <td style={{ padding: '0.38rem 0.55rem', fontFamily: 'monospace', color: '#c4b5fd' }}>{v.sku}</td>
                                  <td style={{ padding: '0.38rem 0.55rem', fontWeight: 700, color: '#6FDCE2' }}>₹{(v.pricePaise / 100).toFixed(0)}</td>
                                  <td style={{ padding: '0.38rem 0.55rem', color: v.stock > 0 ? '#4ade80' : '#f87171', fontWeight: 700 }}>{v.stock}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}

              <div className="qs-bulk-mode-grid">
                <label
                  style={{
                    padding: '0.8rem 0.95rem',
                    borderRadius: 11,
                    border: publishMode === 'draft' ? '2px solid #8b5cf6' : '1px solid var(--qs-border)',
                    background: publishMode === 'draft' ? 'rgba(139,92,246,0.12)' : 'transparent',
                    cursor: 'pointer',
                    display: 'grid',
                    gap: 3,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: '0.83rem' }}>
                    <input type="radio" name="bulk-publish-mode" checked={publishMode === 'draft'} onChange={() => setPublishMode('draft')} />
                    Save as Draft (Recommended)
                  </span>
                  <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem' }}>Review or add photos before submitting.</small>
                </label>
                <label
                  style={{
                    padding: '0.8rem 0.95rem',
                    borderRadius: 11,
                    border: publishMode === 'submit_for_review' ? '2px solid #8b5cf6' : '1px solid var(--qs-border)',
                    background: publishMode === 'submit_for_review' ? 'rgba(139,92,246,0.12)' : 'transparent',
                    cursor: 'pointer',
                    display: 'grid',
                    gap: 3,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: '0.83rem' }}>
                    <input type="radio" name="bulk-publish-mode" checked={publishMode === 'submit_for_review'} onChange={() => setPublishMode('submit_for_review')} />
                    Send Ready Products for City Admin Approval
                  </span>
                  <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.74rem' }}>Products with 3+ unique photos go straight for review; others stay as Draft.</small>
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="seller-primary-action"
                  disabled={confirmingProducts || productPreview.totalProducts === 0}
                  onClick={() => void handleConfirmProducts()}
                  style={{ padding: '0.62rem 1.35rem', fontWeight: 800 }}
                >
                  {confirmingProducts ? 'Importing…' : `✓ Import ${productPreview.totalProducts} Product(s)`}
                </button>
              </div>
            </section>
            );
          })()}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: BULK STOCK & PRICE UPDATE                                      */}
      {/* ===================================================================== */}
      {activeTab === 'inventory' && (
        <div style={{ display: 'grid', gap: '1rem' }}>
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.04rem', color: 'var(--qs-text)' }}>
                  Upload Stock &amp; Price Sheet
                </h3>
                <small style={{ color: 'var(--qs-text-muted)' }}>
                  Matches your existing products by SKU and updates their stock or price safely.
                </small>
              </div>
              <button
                type="button"
                className="seller-secondary-action"
                disabled={downloadingKey === 'catalogue-xlsx'}
                onClick={() => void handleDownloadCurrentCatalogue('xlsx')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.38rem 0.78rem', fontSize: '0.76rem' }}
              >
                <Download size={13} /> {downloadingKey === 'catalogue-xlsx' ? 'Exporting…' : 'Export My Products (.xlsx)'}
              </button>
            </div>

            <div className="qs-bulk-mode-grid">
              <label
                style={{
                  padding: '0.9rem',
                  borderRadius: 12,
                  border: stockUpdateMode === 'replace' ? '2px solid #8b5cf6' : '1px solid var(--qs-border)',
                  background: stockUpdateMode === 'replace' ? 'rgba(139,92,246,0.12)' : 'transparent',
                  cursor: 'pointer',
                  display: 'grid',
                  gap: 3,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: '0.84rem' }}>
                  <input type="radio" name="stock-update-mode" checked={stockUpdateMode === 'replace'} onChange={() => { setStockUpdateMode('replace'); setInventoryPreview(null); }} />
                  Set Exact Stock (Replace)
                </span>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.75rem' }}>10 in stock + sheet 25 → Final 25</small>
              </label>

              <label
                style={{
                  padding: '0.9rem',
                  borderRadius: 12,
                  border: stockUpdateMode === 'add' ? '2px solid #8b5cf6' : '1px solid var(--qs-border)',
                  background: stockUpdateMode === 'add' ? 'rgba(139,92,246,0.12)' : 'transparent',
                  cursor: 'pointer',
                  display: 'grid',
                  gap: 3,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: '0.84rem' }}>
                  <input type="radio" name="stock-update-mode" checked={stockUpdateMode === 'add'} onChange={() => { setStockUpdateMode('add'); setInventoryPreview(null); }} />
                  Add New Restock Quantity
                </span>
                <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.75rem' }}>10 in stock + sheet 25 → Final 35</small>
              </label>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => inventorySheetInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inventorySheetInputRef.current?.click();
                }
              }}
              onDragOver={(e) => { e.preventDefault(); setDragTarget('inventory'); }}
              onDragLeave={() => setDragTarget(null)}
              onDrop={(e) => acceptDroppedFile(e, 'inventory')}
              style={{
                padding: '1.1rem',
                borderRadius: 14,
                border: inventoryFile ? '1.5px solid rgba(74, 222, 128, 0.55)' : '1.5px dashed var(--qs-border)',
                background: inventoryFile ? 'rgba(22, 163, 74, 0.08)' : 'var(--qs-surface-alt, rgba(139, 92, 246, 0.05))',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                cursor: 'pointer',
              }}
            >
              <input
                ref={inventorySheetInputRef}
                type="file"
                accept=".xlsx,.csv"
                style={{ display: 'none' }}
                onChange={(e) => {
                  setInventoryFile(e.target.files?.[0] ?? null);
                  setInventoryPreview(null);
                  setErrorMessage('');
                }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <FileSpreadsheet size={20} style={{ color: '#c4b5fd' }} />
                <strong style={{ fontSize: '0.88rem', color: 'var(--qs-text)' }}>
                  {inventoryFile ? `${inventoryFile.name} (${formatFileSize(inventoryFile.size)})` : 'Drop your Excel / CSV file here or click to choose'}
                </strong>
              </div>
              {inventoryFile ? (
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={(e) => {
                    e.stopPropagation();
                    setInventoryFile(null);
                    setInventoryPreview(null);
                    if (inventorySheetInputRef.current) inventorySheetInputRef.current.value = '';
                  }}
                  style={{ padding: '0.28rem 0.6rem', fontSize: '0.74rem', color: '#fca5a5' }}
                >
                  Remove
                </button>
              ) : (
                <span className="seller-secondary-action" style={{ padding: '0.32rem 0.75rem', fontSize: '0.76rem', pointerEvents: 'none' }}>
                  Browse File
                </span>
              )}
            </div>

            <div>
              <button
                type="button"
                className="seller-primary-action"
                disabled={!inventoryFile || previewingInventory}
                onClick={() => void handlePreviewInventory()}
                style={{ padding: '0.58rem 1.25rem', fontWeight: 800, fontSize: '0.84rem' }}
              >
                {previewingInventory ? 'Checking SKUs…' : 'Preview Changes →'}
              </button>
            </div>
          </section>

          {inventoryPreview && (
            <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1rem', border: '1.5px solid rgba(111, 220, 226, 0.45)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.02rem' }}>
                    Preview Updates ({inventoryPreview.validRows} SKU matched)
                  </h3>
                  <small style={{ color: 'var(--qs-text-muted)' }}>
                    {inventoryPreview.failedRows > 0 ? `${inventoryPreview.failedRows} row(s) skipped` : 'All rows matched cleanly'}
                  </small>
                </div>
                {inventoryPreview.issues.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => void handleDownloadReport(inventoryPreview.importId, 'xlsx')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', padding: '0.38rem 0.78rem' }}
                    >
                      <Download size={14} /> Download Issues (.xlsx)
                    </button>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() => void handleDownloadReport(inventoryPreview.importId, 'csv')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', padding: '0.38rem 0.78rem' }}
                    >
                      <Download size={14} /> CSV
                    </button>
                  </div>
                )}
              </div>

              {inventoryPreview.issues.length > 0 && (
                <div
                  role="alert"
                  style={{
                    borderRadius: 12,
                    border: '1.5px solid rgba(248, 113, 113, 0.45)',
                    background: 'rgba(239, 68, 68, 0.08)',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ padding: '0.7rem 0.9rem', borderBottom: '1px solid rgba(248, 113, 113, 0.3)', display: 'grid', gap: 2 }}>
                    <strong style={{ fontSize: '0.86rem', color: '#f87171' }}>
                      ✕ Skipped Rows ({inventoryPreview.issues.length}) — Why These SKUs Could Not Be Updated
                    </strong>
                    <small style={{ color: 'var(--qs-text-muted)', fontSize: '0.75rem' }}>
                      Fix these rows in your sheet to include them, or apply the valid SKU updates below now.
                    </small>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem', color: 'var(--qs-text)' }}>
                      <thead>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid rgba(248, 113, 113, 0.25)', color: 'var(--qs-text-muted)' }}>
                          <th style={{ padding: '0.45rem 0.65rem', whiteSpace: 'nowrap' }}>Row</th>
                          <th style={{ padding: '0.45rem 0.65rem', whiteSpace: 'nowrap' }}>SKU</th>
                          <th style={{ padding: '0.45rem 0.65rem', whiteSpace: 'nowrap' }}>Column</th>
                          <th style={{ padding: '0.45rem 0.65rem' }}>Why Error Occurred</th>
                          <th style={{ padding: '0.45rem 0.65rem' }}>How to Fix</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inventoryPreview.issues.slice(0, 50).map((issue, idx) => (
                          <tr key={`inv-err-${idx}`} style={{ borderBottom: '1px solid var(--qs-border)', verticalAlign: 'top' }}>
                            <td style={{ padding: '0.45rem 0.65rem', fontWeight: 800, color: '#f87171', whiteSpace: 'nowrap' }}>Row {issue.rowNumber}</td>
                            <td style={{ padding: '0.45rem 0.65rem', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{issue.sku || '—'}</td>
                            <td style={{ padding: '0.45rem 0.65rem', whiteSpace: 'nowrap' }}>{issue.field || 'Error'}</td>
                            <td style={{ padding: '0.45rem 0.65rem', lineHeight: 1.4 }}>{issue.message}</td>
                            <td style={{ padding: '0.45rem 0.65rem', lineHeight: 1.4, color: 'var(--qs-text-muted)' }}>
                              {issue.howToFix || 'Check the SKU/value and re-upload.'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {inventoryPreview.updates.length > 0 && (
                <div style={{ overflowX: 'auto', border: '1px solid var(--qs-border)', borderRadius: 10 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', color: 'var(--qs-text)' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--qs-border)', color: 'var(--qs-text-muted)' }}>
                        <th style={{ padding: '0.5rem 0.65rem' }}>SKU</th>
                        <th style={{ padding: '0.5rem 0.65rem' }}>Product</th>
                        <th style={{ padding: '0.5rem 0.65rem' }}>Stock</th>
                        <th style={{ padding: '0.5rem 0.65rem' }}>Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventoryPreview.updates.map((u) => (
                        <tr key={u.sku} style={{ borderBottom: '1px solid var(--qs-border)' }}>
                          <td style={{ padding: '0.45rem 0.65rem', fontFamily: 'monospace', fontWeight: 700, color: '#c4b5fd' }}>{u.sku}</td>
                          <td style={{ padding: '0.45rem 0.65rem' }}>{u.productName}{u.variantLabel ? ` (${u.variantLabel})` : ''}</td>
                          <td style={{ padding: '0.45rem 0.65rem' }}>{u.currentStock} → <strong style={{ color: '#4ade80' }}>{u.newStock}</strong></td>
                          <td style={{ padding: '0.45rem 0.65rem' }}>₹{(u.currentPricePaise / 100).toFixed(0)} → <strong style={{ color: '#6FDCE2' }}>₹{(u.newPricePaise / 100).toFixed(0)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="seller-primary-action"
                  disabled={confirmingInventory || inventoryPreview.validRows === 0}
                  onClick={() => void handleConfirmInventory()}
                  style={{ padding: '0.6rem 1.3rem', fontWeight: 800 }}
                >
                  {confirmingInventory ? 'Updating…' : `✓ Apply Update (${inventoryPreview.validRows} SKUs)`}
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: PAST UPLOADS                                                   */}
      {/* ===================================================================== */}
      {activeTab === 'history' && (
        <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: '1.04rem', color: 'var(--qs-text)' }}>Past Uploads</h3>
            <button
              type="button"
              className="seller-secondary-action"
              onClick={() => void loadHistory()}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.38rem 0.78rem', fontSize: '0.78rem' }}
            >
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
          {historyLoading ? (
            <Loading label="Loading past uploads…" />
          ) : historyRows.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem 1rem', borderRadius: 12, border: '1px dashed var(--qs-border)', color: 'var(--qs-text-muted)' }}>
              No spreadsheet uploads recorded yet.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', color: 'var(--qs-text)' }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--qs-border)', color: 'var(--qs-text-muted)' }}>
                    <th style={{ padding: '0.5rem 0.65rem' }}>Date</th>
                    <th style={{ padding: '0.5rem 0.65rem' }}>Type</th>
                    <th style={{ padding: '0.5rem 0.65rem' }}>File</th>
                    <th style={{ padding: '0.5rem 0.65rem' }}>Results</th>
                    <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Report</th>
                  </tr>
                </thead>
                <tbody>
                  {historyRows.map((rec) => (
                    <tr key={rec._id} style={{ borderBottom: '1px solid var(--qs-border)' }}>
                      <td style={{ padding: '0.5rem 0.65rem' }}>{new Date(rec.createdAt).toLocaleString('en-IN')}</td>
                      <td style={{ padding: '0.5rem 0.65rem', fontWeight: 700 }}>{rec.importType === 'inventory' ? 'Stock & Price' : 'Bulk Products'}</td>
                      <td style={{ padding: '0.5rem 0.65rem' }}>{rec.fileName}</td>
                      <td style={{ padding: '0.5rem 0.65rem' }}>{rec.totalProducts} prod · {rec.totalVariants} var · ✓ {rec.successfulRows}</td>
                      <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="seller-secondary-action"
                          onClick={() => void handleDownloadReport(rec._id, 'csv')}
                          style={{ padding: '0.28rem 0.62rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <Download size={13} /> Report
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
