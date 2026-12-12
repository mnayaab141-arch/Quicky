import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Package,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api, resolveProductImageUrl } from '../../api';
import { displayError, Loading } from '../../ui';
import type { Product, ProductCategory, SellerRecord, VariationAttribute } from '../../types';
import { findMasterProductByName } from '../../data/masterProductCatalog';
import { calculateProductFinancials, type SellerTaxProfile } from '../../utils/pricingTaxEngine';
import {
  generateBeautifulProductDescription,
  type DescriptionTone,
} from '../../utils/productDescriptionGenerator';
import {
  CustomVariantBuilder,
  resolveColorSwatch,
  type CustomVariantItem,
} from './CustomVariantBuilder';

interface SellerCatalogueListingPageProps {
  sellerRecord?: SellerRecord | null;
  editingProductId?: string | null;
  onCancel: () => void;
  onSubmitted: (message?: string) => void;
  onOpenBulkUpload?: () => void;
  onDraftSaved?: (draft: any) => void;
}

const MAX_COMMON_IMAGES = 12;

const CATEGORY_SEARCH_SYNONYMS: Record<string, string> = {
  footwear: 'shoe shoes boot boots sandal sandals heel heels sneaker sneakers loafer loafers slipper slippers chappal jutti mojri jooti flip flop clog',
  'womens-apparel-accessories': 'kurti kurta saree sari dupatta lehenga dress top gown bangles bangle earring earrings necklace jhumka jewellery jewelry purse handbag clutch scarf suit salwar ladies women',
  'mens-apparel-accessories': 'shirt tshirt t-shirt jeans trouser pant kurta jacket hoodie belt wallet watch cap mens men',
  'food-items': 'grocery groceries kirana snack snacks chips namkeen biscuit biscuits chocolate chocolates sweet sweets mithai rice atta dal pulse oil ghee spice masala tea coffee honey pickle achar papad dairy milk oats drink juice',
  'personal-care': 'soap shampoo cream lotion beauty cosmetic cosmetics skincare haircare oil perfume attar facewash makeup lipstick kajal hygiene',
  'home-and-living': 'kitchen utensil bottle flask bedsheet curtain towel cushion decor diya lamp basket tokri storage container gift handicraft craft tiffin cookware mug cup',
  'electronics-mobile-accessories': 'phone mobile smartphone charger cable cover case earbud earbuds headphone headphones speaker smartwatch powerbank laptop mouse keyboard mixer iron fan led appliance',
  'kids-toys-accessories': 'toy toys doll baby child children kids game puzzle',
  'books-stationery': 'book books notebook pen pencil diary register art craft school office stationery',
  'sports-fitness': 'gym dumbbell yoga cricket bat ball badminton football fitness sports workout',
  'hardware-tools': 'tool tools hammer screwdriver drill bulb wire switch pipe plumbing electrical hardware',
};

export function SellerCatalogueListingPage({
  sellerRecord,
  editingProductId,
  onCancel,
  onSubmitted,
  onOpenBulkUpload,
}: SellerCatalogueListingPageProps): ReactNode {
  const isEditMode = Boolean(editingProductId);

  // Tax profile derived from seller record
  const isGstMerchant = Boolean(sellerRecord?.taxDetails?.hasGst && sellerRecord?.taxDetails?.gstin);
  const [taxProfile, setTaxProfile] = useState<SellerTaxProfile>(
    isGstMerchant ? 'GST_REGISTERED' : 'NON_GST_ENROLMENT',
  );
  const [annualSalesExceeds5Lakh, setAnnualSalesExceeds5Lakh] = useState(false);

  // Catalog metadata
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categorySearch, setCategorySearch] = useState('');
  const [commissionRates, setCommissionRates] = useState<Record<string, number>>({});
  const [loadingProduct, setLoadingProduct] = useState(Boolean(editingProductId));

  // Section 1: Basic Info (starts clean — zero dummy prefilled values)
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [brand, setBrand] = useState('');
  const [productGroupId, setProductGroupId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [productType, setProductType] = useState('');
  const [productStatus, setProductStatus] = useState<'draft' | 'active' | 'inactive'>('active');

  // Section 2: Product Images (Step 1)
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [replacingImageIdx, setReplacingImageIdx] = useState<number | null>(null);

  // Step-by-step creation flow: Basic Info -> Step 1 (Images) -> Step 2 (Variants) -> Final Review
  type WizardStep = 'basic' | 'images' | 'variants' | 'review';
  const [activeStep, setActiveStep] = useState<WizardStep>('basic');

  // Section 3: Pricing, Stock & Custom Variants (default true for new products — Standard / No Colour built right in)
  const [hasVariants, setHasVariants] = useState(true);
  const [priceRupees, setPriceRupees] = useState('');
  const [mrpRupees, setMrpRupees] = useState('');
  const [stock, setStock] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [variationAttributes, setVariationAttributes] = useState<VariationAttribute[]>([]);
  const [variants, setVariants] = useState<CustomVariantItem[]>([]);
  const [useVariantPricing, setUseVariantPricing] = useState(true);
  const [activePreviewVariantId, setActivePreviewVariantId] = useState('');

  // Section 4: Shipping, SKU & Compliance
  const [masterSku, setMasterSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [shippingWeightGrams, setShippingWeightGrams] = useState('');
  const [lengthCm, setLengthCm] = useState('');
  const [widthCm, setWidthCm] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [hsnCode, setHsnCode] = useState('');
  const [gstRate, setGstRate] = useState<number>(isGstMerchant ? 5 : 0);
  const [bestBeforeDate, setBestBeforeDate] = useState('');
  const [fssaiNumber, setFssaiNumber] = useState(() => sellerRecord?.supplierDetails?.fssaiNumber || '');

  const [savingMode, setSavingMode] = useState<'draft' | 'publish' | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [descriptionTone, setDescriptionTone] = useState<DescriptionTone>('premium');
  const [previousDescription, setPreviousDescription] = useState<string | null>(null);
  const [loadedApprovalStatus, setLoadedApprovalStatus] = useState<Product['approvalStatus'] | null>(null);
  const [loadedInitialStatus, setLoadedInitialStatus] = useState<Product['status'] | null>(null);
  const [loadedCorrectionReason, setLoadedCorrectionReason] = useState<string | null>(null);
  const [loadedClassificationNote, setLoadedClassificationNote] = useState<string | null>(null);
  const [loadedCityAdminFlags, setLoadedCityAdminFlags] = useState<NonNullable<Product['cityAdminFlags']>>([]);

  // Load categories, commission rates, and seller tax profile
  useEffect(() => {
    let active = true;
    Promise.allSettled([
      api.categories(),
      api.commissionRates(),
      api.getSellerProfile(),
      api.sellerSettlements(),
    ]).then(([catRes, commRes, profRes, settRes]) => {
      if (!active) return;
      if (catRes.status === 'fulfilled') setCategories(catRes.value);
      if (commRes.status === 'fulfilled') setCommissionRates(commRes.value.ratesByCategory);
      if (profRes.status === 'fulfilled' && profRes.value?.seller) {
        const td = profRes.value.seller.taxDetails;
        if (td?.hasGst && td.gstin) {
          setTaxProfile('GST_REGISTERED');
          setGstRate((prev) => (prev === 0 ? 5 : prev));
        } else {
          setTaxProfile('NON_GST_ENROLMENT');
          setGstRate(0);
        }
        const profileFssai = profRes.value.seller.supplierDetails?.fssaiNumber?.trim();
        if (profileFssai) {
          setFssaiNumber((prev) => prev || profileFssai);
        }
      }
      if (settRes.status === 'fulfilled' && settRes.value) {
        const fyGross = settRes.value.statutoryTaxLedger?.fyGrossSalesPaise ?? settRes.value.grossMonthlyPayoutPaise ?? 0;
        setAnnualSalesExceeds5Lakh(Boolean(settRes.value.statutoryTaxLedger?.exceeds5LakhThreshold || fyGross > 50_000_000));
      }
      setCategoriesLoading(false);
    });
    return () => { active = false; };
  }, []);

  // Load existing product when editing
  useEffect(() => {
    if (!editingProductId) {
      setLoadingProduct(false);
      return;
    }
    let active = true;
    setLoadingProduct(true);
    setErrorMessage('');
    api.sellerProduct(editingProductId)
      .then((prod: Product) => {
        if (!active) return;
        setName(prod.name || '');
        setDescription(prod.description || '');
        setLoadedApprovalStatus(prod.approvalStatus ?? null);
        setLoadedInitialStatus(prod.status ?? 'active');
        setLoadedCorrectionReason(prod.correctionReason ?? null);
        setLoadedClassificationNote(prod.classificationNote ?? null);
        setLoadedCityAdminFlags(prod.cityAdminFlags ?? []);
        setBrand(prod.brand || '');
        setProductGroupId(prod.productGroupId || '');
        setCategoryId(prod.categoryId || '');
        setSubcategoryId(prod.subcategoryId || '');
        setProductType(prod.productType || '');
        setProductStatus(
          prod.status === 'draft' || prod.status === 'inactive' ? prod.status : 'active',
        );
        setImageUrls(prod.imageUrls || []);
        setPriceRupees(prod.pricePaise ? String(prod.pricePaise / 100) : '');
        setMrpRupees(prod.printedUnitMrpPaise ? String(prod.printedUnitMrpPaise / 100) : '');
        setStock(String(prod.stock ?? 0));
        setLowStockThreshold(String(prod.lowStockThreshold ?? 5));
        setMasterSku(prod.masterSku || '');
        setBarcode(prod.barcode || '');
        setShippingWeightGrams(prod.shippingWeightGrams != null ? String(prod.shippingWeightGrams) : '');
        setLengthCm(prod.shippingDimensionsCm?.length != null ? String(prod.shippingDimensionsCm.length) : '');
        setWidthCm(prod.shippingDimensionsCm?.width != null ? String(prod.shippingDimensionsCm.width) : '');
        setHeightCm(prod.shippingDimensionsCm?.height != null ? String(prod.shippingDimensionsCm.height) : '');
        setHsnCode(prod.hsnCode || '');
        setGstRate(prod.productGstRate ?? (isGstMerchant ? 5 : 0));
        setBestBeforeDate(prod.bestBeforeDate || '');
        if (prod.fssaiNumber) setFssaiNumber(prod.fssaiNumber);
        setUseVariantPricing(Boolean(prod.useVariantPricing));

        const existingVariants = prod.variants ?? [];
        if (existingVariants.length > 0) {
          setHasVariants(true);
          const mappedVariants: CustomVariantItem[] = existingVariants.map((v, idx) => {
            const cleanAttrs: Record<string, string> = {};
            for (const [k, val] of Object.entries(v.attributes ?? {})) {
              if (!['sellingprice', 'mrp'].includes(k.toLowerCase()) && val) {
                cleanAttrs[k] = String(val);
              }
            }
            return {
              id: v._id || `existing-${idx}`,
              _id: v._id,
              ...(v.colorGroupId ? { colorGroupId: v.colorGroupId } : {}),
              ...(v.colorGroupName ? { colorGroupName: v.colorGroupName } : {}),
              ...(v.optionLabel ? { optionLabel: v.optionLabel } : {}),
              ...(v.optionValue ? { optionValue: v.optionValue } : {}),
              attributes: cleanAttrs,
              sku: v.sku || '',
              priceRupees: v.pricePaise ? String(v.pricePaise / 100) : (prod.pricePaise ? String(prod.pricePaise / 100) : ''),
              mrpRupees: v.mrpPaise ? String(v.mrpPaise / 100) : (prod.printedUnitMrpPaise ? String(prod.printedUnitMrpPaise / 100) : ''),
              stock: String(v.stock ?? 0),
              reservedStock: v.reservedStock ?? 0,
              isAvailable: v.isAvailable !== false,
              imageUrls: [...(v.imageUrls ?? [])],
            };
          });
          setVariants(mappedVariants);

          // Restore saved variationAttributes or infer them from variant attributes
          if (prod.variationAttributes?.length) {
            setVariationAttributes(prod.variationAttributes);
          } else {
            const inferred = new Map<string, Set<string>>();
            for (const v of mappedVariants) {
              for (const [k, val] of Object.entries(v.attributes)) {
                const s = inferred.get(k) ?? new Set<string>();
                s.add(val);
                inferred.set(k, s);
              }
            }
            setVariationAttributes(
              Array.from(inferred.entries()).map(([attrName, vals]) => ({
                name: attrName,
                values: Array.from(vals),
              })),
            );
          }
        } else {
          setHasVariants(false);
          setVariants([]);
          setVariationAttributes(prod.variationAttributes ?? []);
        }
      })
      .catch((err) => {
        if (active) setErrorMessage(displayError(err));
      })
      .finally(() => {
        if (active) setLoadingProduct(false);
      });
    return () => { active = false; };
  }, [editingProductId, isGstMerchant]);

  // Auto-suggest HSN for GST merchants when title matches catalog
  useEffect(() => {
    if (taxProfile !== 'GST_REGISTERED' || hsnCode.trim() || !name.trim()) return;
    const match = findMasterProductByName(name);
    if (match?.hsnCode) setHsnCode(match.hsnCode);
  }, [taxProfile, name, hsnCode]);

  const categoryFilterResult = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    if (!q) return { items: categories, fellBackToAll: false };
    const matched = categories.filter((cat) => {
      const synonyms = CATEGORY_SEARCH_SYNONYMS[cat.categoryId] ?? '';
      return (
        cat.categoryName.toLowerCase().includes(q) ||
        cat.categoryId.toLowerCase().includes(q) ||
        synonyms.includes(q) ||
        cat.subcategories.some(
          (s) =>
            s.subcategoryName.toLowerCase().includes(q) ||
            s.subcategoryId.toLowerCase().includes(q) ||
            (s.productTypes ?? []).some((pt) => pt.productType.toLowerCase().includes(q)),
        )
      );
    });
    if (matched.length === 0 && categories.length > 0) {
      return { items: categories, fellBackToAll: true };
    }
    return { items: matched, fellBackToAll: false };
  }, [categories, categorySearch]);
  const filteredCategories = categoryFilterResult.items;

  const activeCategory = useMemo(
    () => categories.find((c) => c.categoryId === categoryId),
    [categories, categoryId],
  );
  const isFoodCategory = categoryId === 'food-items';

  const activePreviewVariant = useMemo(
    () => variants.find((v) => v.id === activePreviewVariantId) ?? variants.find((v) => v.isAvailable && Number(v.stock) > 0) ?? variants[0],
    [variants, activePreviewVariantId],
  );

  // Interactive preview colour groups & independent sizes/units for Live Customer Card Preview
  const previewColorGroups = useMemo(() => {
    const enabled = variants.filter((v) => v.isAvailable !== false);
    const map = new Map<string, { key: string; label: string; isStandard: boolean; thumb?: string; items: CustomVariantItem[] }>();
    for (const v of enabled) {
      const colName =
        v.colorGroupName?.trim() ||
        v.attributes?.Colour?.trim() ||
        v.attributes?.Color?.trim() ||
        v.attributes?.Design?.trim() ||
        v.attributes?.Pattern?.trim() ||
        '';
      const isStandard = !colName;
      const key = isStandard ? '__standard__' : colName.toLowerCase();
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          key,
          label: isStandard ? 'Standard' : colName,
          isStandard,
          thumb: v.imageUrls?.[0],
          items: [],
        };
        map.set(key, bucket);
      } else if (!bucket.thumb && v.imageUrls?.[0]) {
        bucket.thumb = v.imageUrls[0];
      }
      bucket.items.push(v);
    }
    return Array.from(map.values());
  }, [variants]);

  const activePreviewColorGroup = useMemo(() => {
    if (!previewColorGroups.length) return undefined;
    if (activePreviewVariant) {
      const match = previewColorGroups.find((g) => g.items.some((it) => it.id === activePreviewVariant.id));
      if (match) return match;
    }
    return previewColorGroups[0];
  }, [previewColorGroups, activePreviewVariant]);

  const getPreviewOptionLabel = (v: CustomVariantItem): { label: string; value: string } | null => {
    if (v.optionValue?.trim()) {
      return { label: v.optionLabel?.trim() || 'Size', value: v.optionValue.trim() };
    }
    for (const [k, val] of Object.entries(v.attributes || {})) {
      if (!['colour', 'color', 'design', 'pattern', 'sellingprice', 'mrp'].includes(k.toLowerCase()) && val?.trim()) {
        return { label: k.trim(), value: val.trim() };
      }
    }
    return null;
  };

  const previewImages = useMemo(() => {
    if (hasVariants && activePreviewVariant?.imageUrls.length) {
      return activePreviewVariant.imageUrls;
    }
    return imageUrls;
  }, [hasVariants, activePreviewVariant, imageUrls]);

  const effectiveDisplayPrice = useMemo(() => {
    if (hasVariants && useVariantPricing && activePreviewVariant?.priceRupees) {
      return Number(activePreviewVariant.priceRupees) || 0;
    }
    return Number(priceRupees) || 0;
  }, [hasVariants, useVariantPricing, activePreviewVariant, priceRupees]);

  const effectiveDisplayMrp = useMemo(() => {
    if (hasVariants && useVariantPricing && activePreviewVariant?.mrpRupees) {
      return Number(activePreviewVariant.mrpRupees) || 0;
    }
    return Number(mrpRupees) || 0;
  }, [hasVariants, useVariantPricing, activePreviewVariant, mrpRupees]);

  const totalUniquePhotoCount = useMemo(
    () => new Set([...imageUrls, ...variants.flatMap((v) => v.imageUrls)]).size,
    [imageUrls, variants],
  );

  // Step completion checks (real validation — checkmarks appear ONLY when valid)
  const basicInfoComplete = Boolean(
    name.trim() && categoryId && subcategoryId && (productStatus === 'draft' || description.trim()),
  );
  const imagesStepComplete = totalUniquePhotoCount >= 3;
  const primaryGroupComplete = useMemo(() => {
    if (!hasVariants) {
      const p = Number(priceRupees);
      const st = Number(stock);
      return Boolean(priceRupees.trim() && Number.isFinite(p) && p >= 1 && stock.trim() !== '' && Number.isInteger(st) && st >= 0);
    }
    if (variants.length === 0) return false;
    const firstGrpKey =
      variants[0]?.colorGroupId ||
      variants[0]?.colorGroupName?.toLowerCase() ||
      variants[0]?.attributes?.Colour?.toLowerCase() ||
      '__std__';
    const firstItems = variants.filter((v) => {
      const k = v.colorGroupId || v.colorGroupName?.toLowerCase() || v.attributes?.Colour?.toLowerCase() || '__std__';
      return k === firstGrpKey;
    });
    if (firstItems.length === 0) return false;
    return firstItems.every((v) => {
      const p = Number(v.priceRupees);
      const st = Number(v.stock);
      const mrpOk = !v.mrpRupees.trim() || (Number.isFinite(Number(v.mrpRupees)) && Number(v.mrpRupees) >= p);
      return Boolean(v.priceRupees.trim() && Number.isFinite(p) && p >= 1 && mrpOk && v.stock.trim() !== '' && Number.isInteger(st) && st >= 0);
    });
  }, [hasVariants, variants, priceRupees, stock]);
  const step1PrimaryComplete = imagesStepComplete && primaryGroupComplete;

  const variantsValidationResult = useMemo(() => {
    if (!hasVariants) {
      const p = Number(priceRupees);
      const st = Number(stock);
      if (!priceRupees.trim() || !Number.isFinite(p) || p < 1) {
        return { complete: false, message: 'Enter a valid selling price (≥ ₹1).' };
      }
      if (mrpRupees.trim() && (!Number.isFinite(Number(mrpRupees)) || Number(mrpRupees) < p)) {
        return { complete: false, message: 'Printed MRP must be ≥ selling price.' };
      }
      if (stock.trim() === '' || !Number.isInteger(st) || st < 0) {
        return { complete: false, message: 'Enter a valid non-negative stock quantity.' };
      }
      return { complete: true, message: '' };
    }
    if (variants.length === 0) {
      return { complete: false, message: 'Add at least one variant (Colour/Design or Standard / No Colour) with a size or unit.' };
    }
    const seenSkus = new Set<string>();
    for (const v of variants) {
      const p = Number(v.priceRupees);
      if (!v.priceRupees.trim() || !Number.isFinite(p) || p < 1) {
        return { complete: false, message: 'Enter a valid selling price (≥ ₹1) for every variant combination.' };
      }
      if (v.mrpRupees.trim()) {
        const m = Number(v.mrpRupees);
        if (!Number.isFinite(m) || m < p) {
          return { complete: false, message: 'Variant MRP must be ≥ its selling price.' };
        }
      }
      const st = Number(v.stock);
      if (v.stock.trim() === '' || !Number.isInteger(st) || st < 0) {
        return { complete: false, message: 'Enter a valid stock quantity (0 or more) for every variant combination.' };
      }
      const s = v.sku.trim().toLowerCase();
      if (s) {
        if (seenSkus.has(s)) {
          return { complete: false, message: `Duplicate SKU "${v.sku.trim()}" found. Every combination must have a unique SKU.` };
        }
        seenSkus.add(s);
      }
    }
    return { complete: true, message: '' };
  }, [hasVariants, variants, priceRupees, mrpRupees, stock]);

  const variantsStepComplete = variantsValidationResult.complete;

  const validateAndAdvanceFromBasic = () => {
    setErrorMessage('');
    if (!name.trim()) {
      setErrorMessage('Enter a Product Name before proceeding to Step 1: Add Product Images.');
      return;
    }
    if (!categoryId || !subcategoryId) {
      setErrorMessage('Select both Category and Subcategory before proceeding to Step 1: Add Product Images.');
      return;
    }
    if (productStatus !== 'draft' && !description.trim()) {
      setErrorMessage('Enter (or Auto-Generate) a Product Description before proceeding to Step 1.');
      return;
    }
    setActiveStep('images');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const validateAndAdvanceFromImages = () => {
    setErrorMessage('');
    if (totalUniquePhotoCount < 3) {
      setErrorMessage(`Upload at least 3 actual product photos in Step 1 first (currently ${totalUniquePhotoCount}/3).`);
      return;
    }
    if (!primaryGroupComplete) {
      setErrorMessage('Complete your primary product colour/design, sizes/units, selling price, and stock in Step 1 before adding additional variants.');
      return;
    }
    setActiveStep('variants');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const validateAndAdvanceFromVariants = () => {
    setErrorMessage('');
    if (!variantsValidationResult.complete) {
      setErrorMessage(variantsValidationResult.message);
      return;
    }
    const cleanFssai = fssaiNumber.replace(/\D/g, '');
    if (isFoodCategory && !/^\d{14}$/.test(cleanFssai)) {
      setErrorMessage('Enter a valid 14-digit FSSAI License Number for food products before proceeding to Final Review.');
      return;
    }
    setActiveStep('review');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleReplaceCommonImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const idx = replacingImageIdx;
    setReplacingImageIdx(null);
    if (!file || idx === null) return;
    setUploadingImage(true);
    setErrorMessage('');
    try {
      const res = await api.uploadSellerProductImage(file);
      if (res.imageUrl) {
        setImageUrls((prev) => prev.map((url, i) => (i === idx ? res.imageUrl : url)));
      }
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setUploadingImage(false);
    }
  };

  const commissionRatePct = useMemo(() => {
    const rate = commissionRates[subcategoryId] ?? commissionRates[categoryId];
    return typeof rate === 'number' ? rate : 10;
  }, [commissionRates, categoryId, subcategoryId]);

  const payoutPreview = useMemo(() => {
    if (effectiveDisplayPrice <= 0) return null;
    const basePrice = effectiveDisplayPrice / 1.1;
    const financials = calculateProductFinancials({
      sellerBasePrice: basePrice,
      printedUnitMrp: effectiveDisplayMrp > effectiveDisplayPrice ? effectiveDisplayMrp : effectiveDisplayPrice,
      category: categoryId || 'home-and-living',
      categoryCommissionRate: commissionRatePct,
      productGstRate: taxProfile === 'GST_REGISTERED' ? gstRate : 0,
      sellerTaxProfile: taxProfile,
      minOrderQuantity: 1,
      sellerAnnualSalesExceeds5Lakh: annualSalesExceeds5Lakh,
    });
    const commissionAmount = (effectiveDisplayPrice * commissionRatePct) / 100;
    return {
      sellingPrice: effectiveDisplayPrice,
      commissionRatePct,
      commissionAmount,
      netPayout: Math.max(0, effectiveDisplayPrice - commissionAmount),
      taxableValue: financials.taxableValue,
    };
  }, [effectiveDisplayPrice, effectiveDisplayMrp, categoryId, commissionRatePct, taxProfile, gstRate, annualSalesExceeds5Lakh]);

  const handleUploadCommonImages = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    setUploadingImage(true);
    setErrorMessage('');
    try {
      const added: string[] = [];
      for (const file of files) {
        if (imageUrls.length + added.length >= MAX_COMMON_IMAGES) break;
        const res = await api.uploadSellerProductImage(file);
        if (res.imageUrl) added.push(res.imageUrl);
      }
      if (added.length) {
        setImageUrls((prev) => [...prev, ...added].slice(0, MAX_COMMON_IMAGES));
      }
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setUploadingImage(false);
    }
  };

  const handleAddCommonImageUrl = () => {
    const url = imageUrlInput.trim();
    if (!url) return;
    if (!url.startsWith('https://') && !url.startsWith('/uploads/product-images/')) {
      setErrorMessage('Image URL must start with https:// or be an uploaded Quicky image.');
      return;
    }
    if (imageUrls.length >= MAX_COMMON_IMAGES) {
      setErrorMessage(`Up to ${MAX_COMMON_IMAGES} common images are allowed.`);
      return;
    }
    if (!imageUrls.includes(url)) {
      setImageUrls((prev) => [...prev, url]);
    }
    setImageUrlInput('');
    setErrorMessage('');
  };

  const handleAutoGenerateDescription = (overrideTone?: DescriptionTone) => {
    const activeTone = overrideTone ?? descriptionTone;
    if (!name.trim() && !description.trim() && !productType.trim()) {
      setErrorMessage('Enter a Product Name (or a short hint in Description) first to auto-generate a description.');
      return;
    }
    setErrorMessage('');
    const activeSub = activeCategory?.subcategories.find((s) => s.subcategoryId === subcategoryId);
    const generated = generateBeautifulProductDescription({
      name: name.trim(),
      brand: brand.trim(),
      productType: productType.trim(),
      categoryId,
      categoryName: activeCategory?.categoryName,
      subcategoryId,
      subcategoryName: activeSub?.subcategoryName,
      existingNote: description,
      variationAttributes: hasVariants ? variationAttributes : undefined,
      shippingWeightGrams,
      fssaiNumber,
      bestBeforeDate,
      shopName: sellerRecord?.supplierDetails?.shgName,
      tone: activeTone,
    });
    if (description.trim() && description !== generated) {
      setPreviousDescription(description);
    }
    setDescription(generated);
    setStatusMessage('✨ Beautiful product description generated! Feel free to customize any line.');
    window.setTimeout(() => setStatusMessage(''), 3200);
  };

  // Permanent SKU lock: once submitted (non-draft), Master SKU, Barcode, and existing Variant SKUs cannot be edited
  const isSkuLocked = isEditMode && loadedInitialStatus !== null && loadedInitialStatus !== 'draft';
  const isMasterSkuLocked = isSkuLocked && Boolean(masterSku.trim());
  const isBarcodeLocked = isSkuLocked && Boolean(barcode.trim());

  const handleAutoGenerateSku = async () => {
    if (isMasterSkuLocked) {
      setErrorMessage('Master SKU is permanently locked after submission so SKU search, bills, and returns stay accurate.');
      return;
    }
    if (!name.trim()) {
      setErrorMessage('Enter a Product Name first to generate a Master SKU.');
      return;
    }
    setErrorMessage('');
    try {
      const res = await api.generateProductSkusPreview({
        categoryId: categoryId || undefined,
        brandOrShg: brand.trim() || sellerRecord?.supplierDetails?.shgName || undefined,
        productName: name.trim(),
        variantLabels: variants.map((v) => Object.values(v.attributes).join('-')),
      });
      if (res.masterSku && !isMasterSkuLocked) setMasterSku(res.masterSku);
      if (res.barcode && !isBarcodeLocked) setBarcode(res.barcode);
      setStatusMessage(`Generated Master SKU: ${res.masterSku}`);
      window.setTimeout(() => setStatusMessage(''), 3000);
    } catch (err) {
      setErrorMessage(displayError(err));
    }
  };

  const handleSubmit = async (mode: 'draft' | 'publish') => {
    setErrorMessage('');
    setStatusMessage('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Product Name is required.');
      return;
    }
    if (!categoryId || !subcategoryId) {
      setErrorMessage('Select both a Product Category and Subcategory.');
      return;
    }
    const cleanFssai = fssaiNumber.replace(/\D/g, '');
    if (isFoodCategory && !/^\d{14}$/.test(cleanFssai)) {
      setErrorMessage('A valid 14-digit FSSAI License Number is mandatory for all food products.');
      return;
    }
    const rawBasePriceNum = priceRupees.trim() ? Number(priceRupees) : NaN;
    const rawBaseMrpNum = mrpRupees.trim() ? Number(mrpRupees) : undefined;
    if (!hasVariants) {
      if (!Number.isFinite(rawBasePriceNum) || rawBasePriceNum < 1) {
        setErrorMessage('Enter a valid selling price in ₹ (at least ₹1).');
        return;
      }
      if (rawBaseMrpNum !== undefined && (!Number.isFinite(rawBaseMrpNum) || rawBaseMrpNum < rawBasePriceNum)) {
        setErrorMessage('Printed MRP must be greater than or equal to the selling price.');
        return;
      }
    }

    if (mode === 'publish') {
      if (!description.trim()) {
        setActiveStep('basic');
        setErrorMessage('Product description is required before publishing (or click Save Draft).');
        return;
      }
      const uniquePhotoCount = new Set([
        ...imageUrls,
        ...variants.flatMap((v) => v.imageUrls ?? []),
      ]).size;
      if (uniquePhotoCount < 3) {
        setActiveStep('images');
        setErrorMessage(`Upload at least 3 actual product photos before publishing (currently ${uniquePhotoCount}/3), or click Save Draft.`);
        return;
      }
    }

    // Validate variants if multi-variant mode is enabled
    let variantsPayload: Array<{
      _id?: string;
      colorGroupId?: string | null;
      colorGroupName?: string | null;
      optionLabel?: string | null;
      optionValue?: string | null;
      sku?: string;
      attributes: Record<string, string>;
      pricePaise: number;
      mrpPaise?: number;
      imageUrls: string[];
      stock: number;
      isAvailable: boolean;
    }> = [];

    if (hasVariants) {
      if (variants.length === 0 && mode === 'publish') {
        setActiveStep('variants');
        setErrorMessage('Add at least one colour/design (or Standard / No Colour) variant combination in Step 2 before publishing.');
        return;
      }
      const seenSkus = new Set<string>();
      for (const v of variants) {
        const vSku = v.sku.trim();
        if (vSku) {
          if (seenSkus.has(vSku.toLowerCase())) {
            setActiveStep('variants');
            setErrorMessage(`Duplicate variant SKU "${vSku}". Every variant must have a unique SKU.`);
            return;
          }
          seenSkus.add(vSku.toLowerCase());
        }
        const vPrice = v.priceRupees.trim() ? Number(v.priceRupees) : rawBasePriceNum;
        if (!Number.isFinite(vPrice) || vPrice < 1) {
          if (mode === 'draft') continue;
          setActiveStep('variants');
          setErrorMessage(`Variant "${vSku || Object.values(v.attributes).join(' / ')}" requires a valid selling price ≥ ₹1.`);
          return;
        }
        const vMrp = v.mrpRupees.trim() ? Number(v.mrpRupees) : rawBaseMrpNum;
        if (vMrp !== undefined && (!Number.isFinite(vMrp) || vMrp < vPrice)) {
          setActiveStep('variants');
          setErrorMessage(`Variant "${vSku || Object.values(v.attributes).join(' / ')}" MRP must be ≥ its selling price.`);
          return;
        }
        const vStock = v.stock.trim() === '' ? (mode === 'draft' ? 0 : NaN) : Number(v.stock);
        if (!Number.isInteger(vStock) || vStock < 0) {
          setActiveStep('variants');
          setErrorMessage(`Variant "${vSku || Object.values(v.attributes).join(' / ')}" stock must be a non-negative whole number.`);
          return;
        }
        variantsPayload.push({
          ...(v._id ? { _id: v._id } : {}),
          ...(v.colorGroupId ? { colorGroupId: v.colorGroupId } : {}),
          ...(v.colorGroupName ? { colorGroupName: v.colorGroupName } : {}),
          ...(v.optionLabel ? { optionLabel: v.optionLabel } : {}),
          ...(v.optionValue ? { optionValue: v.optionValue } : {}),
          ...(vSku ? { sku: vSku } : {}),
          attributes: v.attributes,
          pricePaise: Math.round(vPrice * 100),
          ...(vMrp !== undefined ? { mrpPaise: Math.round(vMrp * 100) } : {}),
          imageUrls: v.imageUrls,
          stock: vStock,
          isAvailable: v.isAvailable,
        });
      }
    } else {
      const singleStockNum = Number(stock);
      if (!Number.isInteger(singleStockNum) || singleStockNum < 0) {
        setErrorMessage('Available stock must be a non-negative whole number.');
        return;
      }
    }

    // Derive parent display price, MRP, and cover photos automatically
    const lowestVariant = hasVariants && variantsPayload.length > 0
      ? [...variantsPayload].sort((a, b) => a.pricePaise - b.pricePaise)[0]
      : undefined;
    const effectivePricePaise = hasVariants && lowestVariant
      ? lowestVariant.pricePaise
      : Number.isFinite(rawBasePriceNum) && rawBasePriceNum >= 1
        ? Math.round(rawBasePriceNum * 100)
        : 100;
    const effectiveMrpPaise = hasVariants && lowestVariant
      ? lowestVariant.mrpPaise
      : (rawBaseMrpNum !== undefined ? Math.round(rawBaseMrpNum * 100) : undefined);
    const derivedVariantGallery = Array.from(
      new Set(variantsPayload.flatMap((v) => v.imageUrls)),
    ).slice(0, MAX_COMMON_IMAGES);
    const effectiveImageUrls = imageUrls.length > 0 ? imageUrls : derivedVariantGallery;

    const weightNum = shippingWeightGrams.trim() ? Number(shippingWeightGrams) : null;
    const lenNum = lengthCm.trim() ? Number(lengthCm) : null;
    const widNum = widthCm.trim() ? Number(widthCm) : null;
    const heiNum = heightCm.trim() ? Number(heightCm) : null;
    const hasDims = lenNum !== null || widNum !== null || heiNum !== null;

    const cleanAttributes = variationAttributes
      .map((a) => ({ name: a.name.trim(), values: a.values.map((v) => v.trim()).filter(Boolean) }))
      .filter((a) => a.name && a.values.length > 0);

    const targetStatus: 'draft' | 'active' | 'inactive' =
      mode === 'draft' ? 'draft' : (productStatus === 'inactive' ? 'inactive' : 'active');

    const commonPayload = {
      ...(productGroupId.trim() ? { productGroupId: productGroupId.trim() } : {}),
      name: trimmedName,
      ...(brand.trim() ? { brand: brand.trim() } : {}),
      description: description.trim(),
      categoryId,
      subcategoryId,
      productType: productType.trim() || activeCategory?.subcategories.find((s) => s.subcategoryId === subcategoryId)?.subcategoryName || trimmedName,
      pricePaise: effectivePricePaise,
      ...(effectiveMrpPaise !== undefined ? { printedUnitMrpPaise: effectiveMrpPaise } : {}),
      imageUrls: effectiveImageUrls,
      stock: hasVariants ? 0 : Math.max(0, Number(stock) || 0),
      lowStockThreshold: Math.max(0, Number(lowStockThreshold) || 5),
      variants: hasVariants ? variantsPayload : [],
      variationAttributes: hasVariants ? cleanAttributes : [],
      useVariantPricing: hasVariants ? true : false,
      shippingWeightGrams: weightNum !== null && Number.isFinite(weightNum) && weightNum >= 0 ? weightNum : null,
      shippingDimensionsCm: hasDims
        ? {
            length: lenNum !== null && Number.isFinite(lenNum) && lenNum >= 0 ? lenNum : null,
            width: widNum !== null && Number.isFinite(widNum) && widNum >= 0 ? widNum : null,
            height: heiNum !== null && Number.isFinite(heiNum) && heiNum >= 0 ? heiNum : null,
          }
        : null,
      status: targetStatus,
      ...(masterSku.trim() ? { masterSku: masterSku.trim() } : {}),
      ...(barcode.trim() ? { barcode: barcode.trim() } : {}),
      ...(hsnCode.trim() ? { hsnCode: hsnCode.trim() } : {}),
      productGstRate: taxProfile === 'GST_REGISTERED' ? gstRate : 0,
      ...(bestBeforeDate.trim() ? { bestBeforeDate: bestBeforeDate.trim() } : {}),
      ...(isFoodCategory && cleanFssai ? { fssaiNumber: cleanFssai } : {}),
    };

    setSavingMode(mode);
    try {
      if (isEditMode && editingProductId) {
        await api.updateSellerProduct(editingProductId, commonPayload);
        onSubmitted(
          targetStatus === 'draft'
            ? `"${trimmedName}" draft updated.`
            : `"${trimmedName}" updated cleanly.`,
        );
      } else {
        await api.createSellerProduct(commonPayload);
        onSubmitted(
          targetStatus === 'draft'
            ? `"${trimmedName}" saved as Draft. Complete photos & publish anytime.`
            : `"${trimmedName}" submitted for City Admin review & publication.`,
        );
      }
    } catch (err) {
      setErrorMessage(displayError(err));
    } finally {
      setSavingMode(null);
    }
  };

  if (loadingProduct) {
    return (
      <div className="qs-card" style={{ padding: '2rem' }}>
        <Loading label="Loading product details…" />
      </div>
    );
  }

  return (
    <div className="qs-workspace-container">
      {/* Clean Header Bar — ZERO dummy "1-Tap Sample Product" button */}
      <div className="qs-card" style={{ padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
          <button type="button" className="seller-secondary-action" onClick={onCancel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.45rem 0.85rem', fontSize: '0.82rem' }}>
            <ArrowLeft size={15} /> Back to Products
          </button>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.2rem' }}>
              {isEditMode ? 'Edit Product & Variants' : 'Add Single Product'}
            </h2>
            <small style={{ color: 'var(--qs-text-muted, #94a3b8)' }}>
              Create listings for any category with custom attributes, explicit variant combinations, and SKU-level inventory.
            </small>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          {!isEditMode && onOpenBulkUpload && (
            <button type="button" className="seller-secondary-action" onClick={onOpenBulkUpload} style={{ padding: '0.48rem 0.9rem', fontSize: '0.82rem' }}>
              ⬆ Switch to Bulk Upload
            </button>
          )}
          <button
            type="button"
            className="seller-secondary-action"
            disabled={savingMode !== null}
            onClick={() => void handleSubmit('draft')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.95rem', fontSize: '0.84rem', fontWeight: 700 }}
          >
            <Save size={15} /> {savingMode === 'draft' ? 'Saving Draft…' : 'Save Draft'}
          </button>
          <button
            type="button"
            className="seller-primary-action"
            disabled={savingMode !== null}
            onClick={() => {
              if (activeStep !== 'review') {
                if (!basicInfoComplete) {
                  setActiveStep('basic');
                  validateAndAdvanceFromBasic();
                } else if (!imagesStepComplete) {
                  setActiveStep('images');
                  validateAndAdvanceFromImages();
                } else if (!variantsStepComplete) {
                  setActiveStep('variants');
                  validateAndAdvanceFromVariants();
                } else {
                  setActiveStep('review');
                }
                return;
              }
              void handleSubmit('publish');
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.52rem 1.15rem', fontSize: '0.84rem', fontWeight: 800 }}
          >
            <Send size={15} />{' '}
            {savingMode === 'publish'
              ? 'Saving…'
              : activeStep !== 'review'
                ? 'Review & Submit'
                : isEditMode
                  ? 'Save & Submit Changes'
                  : 'Submit for Approval'}
          </button>
        </div>
      </div>

      {errorMessage && (
        <div role="alert" style={{ padding: '0.85rem 1.1rem', borderRadius: 12, background: 'rgba(220,38,38,0.12)', border: '1px solid rgba(248,113,113,0.45)', color: '#f87171', fontSize: '0.86rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertTriangle size={17} />
          <span>{errorMessage}</span>
        </div>
      )}
      {isEditMode &&
        (loadedApprovalStatus === 'correction_required' ||
          loadedApprovalStatus === 'rejected' ||
          Boolean(loadedCorrectionReason?.trim()) ||
          loadedCityAdminFlags.length > 0 ||
          Boolean(loadedClassificationNote?.trim())) && (
        <div
          role="alert"
          style={{
            padding: '0.95rem 1.15rem',
            borderRadius: 12,
            background: 'rgba(239,68,68,0.12)',
            border: '1.5px solid rgba(248,113,113,0.5)',
            display: 'grid',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.88rem', fontWeight: 800, color: '#fca5a5' }}>
            <AlertTriangle size={17} />
            <span>
              {loadedApprovalStatus === 'rejected'
                ? 'City Admin Rejected This Product — Necessary Changes Required Before Going Live'
                : loadedApprovalStatus === 'correction_required'
                  ? 'City Admin Requested Changes — Product Will Not Go Live Until Updated & Re-Approved'
                  : 'Issue Reported by City Admin — Please Review & Fix'}
            </span>
          </div>
          {(loadedApprovalStatus === 'correction_required' ||
            loadedApprovalStatus === 'rejected' ||
            Boolean(loadedCorrectionReason?.trim())) && (
            <div style={{ fontSize: '0.86rem', color: 'var(--qs-text, #f8fafc)', lineHeight: 1.5 }}>
              <strong>City Admin Issue / Requested Changes:</strong>{' '}
              {loadedCorrectionReason?.trim()
                ? loadedCorrectionReason
                : 'Please review and update the product details, photos, pricing, or variants as requested by City Admin.'}
            </div>
          )}
          {loadedCityAdminFlags.length > 0 && (
            <div style={{ display: 'grid', gap: 4 }}>
              <strong style={{ fontSize: '0.82rem', color: '#fca5a5' }}>
                Flagged Issue{loadedCityAdminFlags.length > 1 ? 's' : ''} by City Admin:
              </strong>
              {loadedCityAdminFlags.map((flag) => (
                <div
                  key={flag._id}
                  style={{
                    fontSize: '0.84rem',
                    color: 'var(--qs-text, #f8fafc)',
                    padding: '0.4rem 0.65rem',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.35)',
                    border: '1px solid rgba(248, 113, 113, 0.3)',
                  }}
                >
                  • {flag.reason}
                </div>
              ))}
            </div>
          )}
          {loadedClassificationNote?.trim() && (
            <div style={{ fontSize: '0.84rem', color: 'var(--qs-text, #f8fafc)' }}>
              <strong>Category Review Note:</strong> {loadedClassificationNote}
            </div>
          )}
          <small style={{ fontSize: '0.76rem', color: '#fbbf24', fontWeight: 600 }}>
            Make the required updates below and submit for City Admin review. Submitting without making changes will be blocked and the product will stay hidden from customers.
          </small>
        </div>
      )}
      {statusMessage && (
        <div role="status" style={{ padding: '0.8rem 1.1rem', borderRadius: 12, background: 'rgba(22,163,74,0.12)', border: '1px solid rgba(74,222,128,0.4)', color: '#4ade80', fontSize: '0.85rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
          <CheckCircle2 size={17} />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* STEP-BY-STEP PROGRESS BAR WITH LIVE COMPLETION CHECKMARKS */}
      <nav
        aria-label="Product creation steps"
        className="qs-card qs-editor-steps"
        style={{
          padding: '0.75rem 1rem',
        }}
      >
        {([
          {
            id: 'basic' as const,
            badge: 'Basic',
            title: 'Basic Product Info',
            subtitle: basicInfoComplete ? 'Completed' : 'Title, category & details',
            complete: basicInfoComplete,
            unlocked: true,
          },
          {
            id: 'images' as const,
            badge: 'Step 1',
            title: 'Primary Product Setup',
            subtitle: step1PrimaryComplete
              ? `${imageUrls.length} photos · ${previewColorGroups[0]?.label || 'Primary'} ✓`
              : !imagesStepComplete
                ? `${imageUrls.length} / 3 photos required`
                : 'Set colour, size, price & stock',
            complete: step1PrimaryComplete,
            unlocked: isEditMode || basicInfoComplete,
          },
          {
            id: 'variants' as const,
            badge: 'Step 2',
            title: 'More Colour Variants',
            subtitle: previewColorGroups.length > 1
              ? `${previewColorGroups.length - 1} extra colour(s) added`
              : 'Optional: add more colours',
            complete: step1PrimaryComplete && variantsStepComplete,
            unlocked: isEditMode || (basicInfoComplete && step1PrimaryComplete),
          },
          {
            id: 'review' as const,
            badge: 'Final',
            title: 'Review & Submit',
            subtitle: 'Verify & send for approval',
            complete: basicInfoComplete && step1PrimaryComplete && variantsStepComplete,
            unlocked: isEditMode || (basicInfoComplete && step1PrimaryComplete && variantsStepComplete),
          },
        ]).map((step) => {
          const isCurrent = activeStep === step.id;
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => {
                setErrorMessage('');
                if (step.id === 'basic') {
                  setActiveStep('basic');
                } else if (step.id === 'images') {
                  if (isEditMode || basicInfoComplete) setActiveStep('images');
                  else validateAndAdvanceFromBasic();
                } else if (step.id === 'variants') {
                  if (!isEditMode && !basicInfoComplete) {
                    validateAndAdvanceFromBasic();
                  } else if (!isEditMode && !imagesStepComplete) {
                    setActiveStep('images');
                    setErrorMessage(`Upload at least 3 product photos in Step 1 before configuring variants (currently ${imageUrls.length}/3).`);
                  } else {
                    setActiveStep('variants');
                  }
                } else if (step.id === 'review') {
                  if (!isEditMode && !basicInfoComplete) validateAndAdvanceFromBasic();
                  else if (!isEditMode && !imagesStepComplete) {
                    setActiveStep('images');
                    setErrorMessage(`Upload at least 3 product photos in Step 1 first (currently ${imageUrls.length}/3).`);
                  } else if (!variantsStepComplete) {
                    setActiveStep('variants');
                    setErrorMessage(variantsValidationResult.message);
                  } else {
                    setActiveStep('review');
                  }
                }
              }}
              style={{
                textAlign: 'left',
                padding: '0.62rem 0.8rem',
                borderRadius: 11,
                border: isCurrent
                  ? '1.5px solid #a78bfa'
                  : step.complete
                    ? '1px solid rgba(74,222,128,0.45)'
                    : '1px solid var(--qs-border, rgba(148,163,184,0.25))',
                background: isCurrent
                  ? 'rgba(139,92,246,0.22)'
                  : step.complete
                    ? 'rgba(22,163,74,0.1)'
                    : 'transparent',
                color: 'inherit',
                cursor: step.unlocked ? 'pointer' : 'not-allowed',
                opacity: step.unlocked || isCurrent ? 1 : 0.55,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 999,
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  background: step.complete
                    ? 'rgba(22,163,74,0.28)'
                    : isCurrent
                      ? '#7c3aed'
                      : 'rgba(148,163,184,0.18)',
                  color: step.complete ? '#4ade80' : '#ffffff',
                }}
              >
                {step.complete ? <CheckCircle2 size={15} /> : step.badge.replace('Step ', '')}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.79rem', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {step.title}
                </div>
                <div style={{ fontSize: '0.69rem', color: step.complete ? '#4ade80' : 'var(--qs-text-muted, #94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {step.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Main 2-Column Layout: Step Form (Left) + Live Customer Preview & Payout (Right) */}
      <div className="qs-editor-layout">
        <div style={{ display: 'grid', gap: '1.15rem' }}>
          {/* SECTION 1: BASIC PRODUCT INFORMATION */}
          {activeStep === 'basic' && (
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.08rem' }}>Basic Product Information</h3>
                <small style={{ color: 'var(--qs-text-muted, #94a3b8)' }}>Complete basic details first before uploading product photos and adding variants.</small>
              </div>
              {basicInfoComplete ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.74rem', fontWeight: 800, padding: '0.22rem 0.65rem', borderRadius: 999, background: 'rgba(22,163,74,0.2)', color: '#4ade80' }}>
                  <CheckCircle2 size={14} /> Complete
                </span>
              ) : (
                <span style={{ fontSize: '0.72rem', fontWeight: 700, opacity: 0.7 }}>Section 1 of 4</span>
              )}
            </div>

            <div style={{ display: 'grid', gap: '0.85rem' }}>
              <label className="field" style={{ margin: 0 }}>
                <span>Product Name *</span>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Premium Cotton T-Shirt, Wireless Earbuds Pro, Basmati Rice 5kg, Insulated Steel Flask"
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem' }}>
                <label className="field" style={{ margin: 0 }}>
                  <span>Brand (Optional)</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="e.g. TechNova, Local Craft, Own Brand"
                  />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>Product Type</span>
                  <input
                    type="text"
                    maxLength={160}
                    value={productType}
                    onChange={(e) => setProductType(e.target.value)}
                    placeholder="e.g. Smartphone, T-Shirt, Mixer Grinder, Snack Pack"
                  />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span>Product Status</span>
                  <select
                    value={productStatus}
                    onChange={(e) => setProductStatus(e.target.value as 'draft' | 'active' | 'inactive')}
                  >
                    <option value="active">Ready to Publish (Submit for Approval)</option>
                    <option value="draft">Draft (Private to You)</option>
                    {isEditMode && <option value="inactive">Inactive (Hidden from Customers)</option>}
                  </select>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem' }}>
                <label className="field" style={{ margin: 0 }}>
                  <span>Category * {categoriesLoading ? '(Loading…)' : ''}</span>
                  <input
                    type="search"
                    value={categorySearch}
                    onChange={(e) => setCategorySearch(e.target.value)}
                    placeholder="Filter categories…"
                    style={{ marginBottom: 6 }}
                  />
                  <select
                    required
                    value={categoryId}
                    onChange={(e) => {
                      const nextCatId = e.target.value;
                      setCategoryId(nextCatId);
                      const matched = categories.find((c) => c.categoryId === nextCatId);
                      setSubcategoryId(matched?.subcategories[0]?.subcategoryId ?? '');
                    }}
                  >
                    <option value="">Select Category…</option>
                    {filteredCategories.map((cat) => (
                      <option key={cat.categoryId} value={cat.categoryId}>
                        {cat.categoryName}
                      </option>
                    ))}
                  </select>
                  {categoryFilterResult.fellBackToAll && (
                    <small style={{ fontSize: '0.72rem', color: 'var(--qs-text-muted, #94a3b8)', marginTop: 4 }}>
                      No exact match for &ldquo;{categorySearch.trim()}&rdquo; — showing all {categories.length} categories.
                    </small>
                  )}
                </label>

                <label className="field" style={{ margin: 0 }}>
                  <span>Subcategory *</span>
                  <select
                    required
                    disabled={!activeCategory}
                    value={subcategoryId}
                    onChange={(e) => setSubcategoryId(e.target.value)}
                  >
                    <option value="">{activeCategory ? 'Select Subcategory…' : 'Select Category first'}</option>
                    {(activeCategory?.subcategories ?? []).map((sub) => (
                      <option key={sub.subcategoryId} value={sub.subcategoryId}>
                        {sub.subcategoryName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="field" style={{ margin: 0, display: 'grid', gap: '0.45rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <label htmlFor="seller-product-description" style={{ fontWeight: 700, fontSize: '0.84rem' }}>
                    Product Description {productStatus === 'draft' ? '(Optional for Draft)' : '*'}
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <div
                      role="group"
                      aria-label="Description style"
                      style={{
                        display: 'inline-flex',
                        padding: 2,
                        borderRadius: 999,
                        border: '1px solid var(--qs-border, rgba(167,139,250,0.32))',
                        background: 'var(--qs-surface-muted, rgba(139,92,246,0.08))',
                      }}
                    >
                      {([
                        { id: 'premium', label: 'Premium' },
                        { id: 'concise', label: 'Concise' },
                        { id: 'boutique', label: 'Boutique' },
                      ] as const).map((t) => {
                        const active = descriptionTone === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setDescriptionTone(t.id);
                              if (name.trim() || description.trim()) {
                                handleAutoGenerateDescription(t.id);
                              }
                            }}
                            style={{
                              border: 'none',
                              borderRadius: 999,
                              padding: '0.2rem 0.6rem',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              background: active ? '#6d28d9' : 'transparent',
                              color: active ? '#ffffff' : 'var(--qs-text-muted, #94a3b8)',
                            }}
                          >
                            {t.label}
                          </button>
                        );
                      })}
                    </div>

                    {previousDescription !== null && (
                      <button
                        type="button"
                        className="seller-secondary-action"
                        onClick={() => {
                          setDescription(previousDescription);
                          setPreviousDescription(null);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '0.32rem 0.65rem',
                          fontSize: '0.73rem',
                          fontWeight: 700,
                        }}
                        title="Restore your previous text"
                      >
                        <RotateCcw size={12} /> Undo
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleAutoGenerateDescription()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '0.34rem 0.8rem',
                        borderRadius: 999,
                        border: 'none',
                        background: 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)',
                        color: '#0f172a',
                        fontSize: '0.75rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                        boxShadow: '0 2px 10px rgba(111,220,226,0.28)',
                      }}
                    >
                      <Sparkles size={13} />
                      {description.trim().length > 0 && description.trim().length <= 120 && !description.includes('•')
                        ? 'Enhance & Beautify'
                        : 'Auto-Generate Description'}
                    </button>
                  </div>
                </div>
                <textarea
                  id="seller-product-description"
                  rows={6}
                  maxLength={5000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Type a quick hint (e.g. 'women boots', 'pure cotton festive kurti') and click Auto-Generate Description — or write your own details…"
                />
                <small style={{ fontSize: '0.72rem', color: 'var(--qs-text-muted, #94a3b8)' }}>
                  Tip: Type a short phrase like <em>&ldquo;women boots&rdquo;</em> and click <strong>Enhance &amp; Beautify</strong> (or pick <strong>Premium / Concise / Boutique</strong>) to build a customer-ready description.
                </small>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '0.75rem', borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.2))' }}>
              <button
                type="button"
                className="seller-primary-action"
                onClick={validateAndAdvanceFromBasic}
                style={{
                  padding: '0.62rem 1.3rem',
                  fontWeight: 800,
                  fontSize: '0.88rem',
                  background: 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)',
                  color: '#0f172a',
                  border: 'none',
                  borderRadius: 10,
                  cursor: 'pointer',
                }}
              >
                Continue to Step 1: Photos, Colour, Size &amp; Stock →
              </button>
            </div>
          </section>
          )}

          {/* SECTION 2 — STEP 1: COMPLETE PRIMARY PRODUCT (PHOTOS + COLOUR + SIZES/UNITS + PRICE + STOCK FIRST!) */}
          {activeStep === 'images' && (
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1.1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.08rem' }}>Step 1. Complete Primary Product (Photos, Colour, Sizes, Price &amp; Stock)</h3>
                <small style={{ color: 'var(--qs-text-muted, #94a3b8)' }}>
                  First upload at least 3 photos of your main product, then complete its colour, sizes/units, price, and stock right here before adding any other colours.
                </small>
              </div>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  padding: '0.25rem 0.72rem',
                  borderRadius: 999,
                  background: step1PrimaryComplete ? 'rgba(22,163,74,0.2)' : 'rgba(245,158,11,0.16)',
                  border: step1PrimaryComplete ? '1px solid rgba(74,222,128,0.5)' : '1px solid rgba(251,191,36,0.4)',
                  color: step1PrimaryComplete ? '#4ade80' : '#fbbf24',
                }}
              >
                {step1PrimaryComplete ? <CheckCircle2 size={14} /> : null}
                {step1PrimaryComplete
                  ? 'Step 1 ✓ Complete'
                  : !imagesStepComplete
                    ? `${imageUrls.length} / 3 Photos Required`
                    : 'Photos ✓ · Now set Colour, Size, Price & Stock'}
              </span>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', alignItems: 'flex-start' }}>
              {imageUrls.map((url, idx) => (
                <div
                  key={`${url}-${idx}`}
                  style={{ display: 'grid', gap: 5, width: 108 }}
                >
                  <div
                    style={{ position: 'relative', width: 108, height: 108, borderRadius: 10, overflow: 'hidden', border: idx === 0 ? '2px solid #8b5cf6' : '1px solid var(--qs-border, rgba(148,163,184,0.35))' }}
                  >
                    <img src={resolveProductImageUrl(url)} alt={`Product photo ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    {idx === 0 && (
                      <span style={{ position: 'absolute', bottom: 4, left: 4, fontSize: '0.62rem', fontWeight: 800, background: 'rgba(74,14,78,0.9)', color: '#fff', padding: '1px 6px', borderRadius: 4 }}>
                        Cover
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove image ${idx + 1}`}
                      onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                      style={{ position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 999, border: 'none', background: 'rgba(15,23,42,0.85)', color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
                      title="Remove image"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="seller-secondary-action"
                    disabled={uploadingImage}
                    onClick={() => {
                      setReplacingImageIdx(idx);
                      replaceFileInputRef.current?.click();
                    }}
                    style={{ fontSize: '0.7rem', padding: '0.24rem 0.4rem', textAlign: 'center' }}
                  >
                    ↻ Replace
                  </button>
                </div>
              ))}

              {imageUrls.length < MAX_COMMON_IMAGES && (
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    width: 118,
                    height: 108,
                    borderRadius: 10,
                    border: '1.5px dashed var(--qs-border, rgba(148,163,184,0.45))',
                    background: 'rgba(139,92,246,0.06)',
                    color: 'inherit',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    fontSize: '0.75rem',
                    fontWeight: 700,
                  }}
                >
                  <UploadCloud size={22} />
                  <span>{uploadingImage ? 'Uploading…' : '+ Upload Photos'}</span>
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={(e) => void handleUploadCommonImages(e)}
                style={{ display: 'none' }}
              />
              <input
                ref={replaceFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handleReplaceCommonImage(e)}
                style={{ display: 'none' }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="url"
                value={imageUrlInput}
                onChange={(e) => setImageUrlInput(e.target.value)}
                placeholder="Or paste an HTTPS product image URL…"
                style={{ flex: '1 1 240px', padding: '0.5rem 0.75rem', borderRadius: 8, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.83rem' }}
              />
              <button type="button" className="seller-secondary-action" onClick={handleAddCommonImageUrl} style={{ padding: '0.48rem 0.9rem', fontSize: '0.82rem' }}>
                Add Photo URL
              </button>
            </div>

            {imagesStepComplete ? (
              <div style={{ display: 'grid', gap: '0.85rem', paddingTop: '0.85rem', borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.22))' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0.62rem 0.85rem', borderRadius: 10, background: 'rgba(22,163,74,0.12)', border: '1px solid rgba(74,222,128,0.4)', color: '#4ade80', fontSize: '0.81rem', fontWeight: 700 }}>
                  <CheckCircle2 size={16} />
                  <span>{imageUrls.length} photos uploaded! Now complete the colour, sizes/units, price, and stock for these photos below.</span>
                </div>

                {hasVariants ? (
                  <CustomVariantBuilder
                    stageMode="primary"
                    masterSku={masterSku || 'QKY-PROD'}
                    lockExistingSkus={isSkuLocked}
                    commonPriceRupees={priceRupees}
                    commonMrpRupees={mrpRupees}
                    commonImageUrls={imageUrls}
                    categoryId={categoryId}
                    subcategoryId={subcategoryId}
                    attributes={variationAttributes}
                    onAttributesChange={setVariationAttributes}
                    variants={variants}
                    onVariantsChange={setVariants}
                    useVariantPricing={useVariantPricing}
                    onUseVariantPricingChange={setUseVariantPricing}
                    onActivePreviewVariantId={setActivePreviewVariantId}
                  />
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.85rem' }}>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Selling Price (₹) *</span>
                      <input type="number" min="1" step="0.01" required value={priceRupees} onChange={(e) => setPriceRupees(e.target.value)} />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Printed MRP (₹, Optional)</span>
                      <input type="number" min="1" step="0.01" value={mrpRupees} onChange={(e) => setMrpRupees(e.target.value)} />
                    </label>
                    <label className="field" style={{ margin: 0 }}>
                      <span>Available Stock (Units) *</span>
                      <input type="number" min="0" step="1" value={stock} onChange={(e) => setStock(e.target.value)} />
                    </label>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ padding: '0.65rem 0.9rem', borderRadius: 10, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(251,191,36,0.35)', color: '#fbbf24', fontSize: '0.8rem', fontWeight: 600 }}>
                Upload at least <strong>{Math.max(0, 3 - imageUrls.length)} more</strong> product photo(s) first — then Colour, Size/Unit, Price &amp; Stock fields will appear right here.
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: '0.75rem', borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.2))' }}>
              <button
                type="button"
                className="seller-secondary-action"
                onClick={() => setActiveStep('basic')}
                style={{ padding: '0.52rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
              >
                ← Back to Basic Info
              </button>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {step1PrimaryComplete && (
                  <button
                    type="button"
                    className="seller-secondary-action"
                    onClick={() => {
                      if (isFoodCategory && !/^\d{14}$/.test(fssaiNumber.replace(/\D/g, ''))) {
                        setActiveStep('variants');
                        setErrorMessage('Enter the mandatory 14-digit FSSAI License Number in Step 2 before Final Review.');
                        return;
                      }
                      setActiveStep('review');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    style={{ padding: '0.58rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
                  >
                    Only This Variant → Final Review
                  </button>
                )}
                <button
                  type="button"
                  disabled={!step1PrimaryComplete}
                  onClick={validateAndAdvanceFromImages}
                  style={{
                    padding: '0.62rem 1.3rem',
                    fontWeight: 800,
                    fontSize: '0.88rem',
                    background: step1PrimaryComplete
                      ? 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)'
                      : 'rgba(148,163,184,0.2)',
                    color: step1PrimaryComplete ? '#0f172a' : 'var(--qs-text-muted, #94a3b8)',
                    border: 'none',
                    borderRadius: 10,
                    cursor: step1PrimaryComplete ? 'pointer' : 'not-allowed',
                  }}
                >
                  + Add More Colour Variants (Step 2) →
                </button>
              </div>
            </div>
          </section>
          )}

          {/* SECTION 3 — STEP 2: ADD MORE LINKED COLOUR / DESIGN VARIANTS + COMPLIANCE */}
          {activeStep === 'variants' && (
          <>
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.95rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.08rem' }}>Step 2. Add More Colour / Design Variants (Optional)</h3>
                <small style={{ color: 'var(--qs-text-muted, #94a3b8)' }}>
                  Your primary variant is complete! Add any additional colours/designs (e.g. Brown, White, Blue Striped) with their own photos, independent sizes/units, prices, and stock.
                </small>
              </div>
              {variantsStepComplete ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', fontWeight: 800, padding: '0.24rem 0.7rem', borderRadius: 999, background: 'rgba(22,163,74,0.2)', border: '1px solid rgba(74,222,128,0.5)', color: '#4ade80' }}>
                  <CheckCircle2 size={14} /> All Variants Complete
                </span>
              ) : (
                <span style={{ fontSize: '0.73rem', fontWeight: 700, padding: '0.22rem 0.65rem', borderRadius: 999, background: 'rgba(245,158,11,0.16)', color: '#fbbf24' }}>
                  Complete active variant
                </span>
              )}
            </div>

            {hasVariants && (
              <CustomVariantBuilder
                stageMode="additional"
                masterSku={masterSku || 'QKY-PROD'}
                lockExistingSkus={isSkuLocked}
                commonPriceRupees={priceRupees}
                commonMrpRupees={mrpRupees}
                commonImageUrls={imageUrls}
                categoryId={categoryId}
                subcategoryId={subcategoryId}
                attributes={variationAttributes}
                onAttributesChange={setVariationAttributes}
                variants={variants}
                onVariantsChange={setVariants}
                useVariantPricing={useVariantPricing}
                onUseVariantPricingChange={setUseVariantPricing}
                onActivePreviewVariantId={setActivePreviewVariantId}
              />
            )}
          </section>

          {/* SHIPPING, SKU & COMPLIANCE DETAILS (KEPT CLEANLY IN STEP 2 SO FOOD FSSAI & GST HSN REMAIN ENFORCED) */}
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.9rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.02rem' }}>Shipping Dimensions, Master SKU &amp; Compliance</h3>
                <small style={{ color: 'var(--qs-text-muted, #94a3b8)' }}>
                  Optional package weight/dimensions, Master SKU, barcode, and GST/FSSAI compliance details.
                </small>
              </div>
              {isMasterSkuLocked ? (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: '0.74rem',
                    fontWeight: 800,
                    padding: '0.32rem 0.75rem',
                    borderRadius: 999,
                    background: 'rgba(139, 92, 246, 0.16)',
                    border: '1px solid rgba(167, 139, 250, 0.4)',
                    color: '#c4b5fd',
                  }}
                >
                  🔒 Permanent SKU Locked
                </span>
              ) : (
                <button
                  type="button"
                  className="seller-secondary-action"
                  onClick={() => void handleAutoGenerateSku()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}
                >
                  <RefreshCw size={14} /> Auto-Generate Master SKU
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.85rem' }}>
              <label className="field" style={{ margin: 0 }}>
                <span>Master SKU {isMasterSkuLocked ? '🔒 (Locked)' : '(Auto if blank)'}</span>
                <input
                  type="text"
                  maxLength={80}
                  value={masterSku}
                  readOnly={isMasterSkuLocked}
                  onChange={(e) => {
                    if (!isMasterSkuLocked) setMasterSku(e.target.value);
                  }}
                  placeholder="Auto-generated unique SKU"
                  style={isMasterSkuLocked ? { opacity: 0.72, cursor: 'not-allowed', fontFamily: 'monospace' } : undefined}
                />
                {isMasterSkuLocked && (
                  <small style={{ fontSize: '0.7rem', color: 'var(--qs-text-muted, #94a3b8)' }}>
                    Permanently locked after submission so SKU search, bills &amp; returns always match.
                  </small>
                )}
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>Barcode / EAN {isBarcodeLocked ? '🔒 (Locked)' : '(Optional)'}</span>
                <input
                  type="text"
                  maxLength={30}
                  value={barcode}
                  readOnly={isBarcodeLocked}
                  onChange={(e) => {
                    if (!isBarcodeLocked) setBarcode(e.target.value);
                  }}
                  placeholder="Auto-generated if blank"
                  style={isBarcodeLocked ? { opacity: 0.72, cursor: 'not-allowed', fontFamily: 'monospace' } : undefined}
                />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>Low-Stock Alert Threshold</span>
                <input type="number" min="0" step="1" value={lowStockThreshold} onChange={(e) => setLowStockThreshold(e.target.value)} />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.85rem' }}>
              <label className="field" style={{ margin: 0 }}>
                <span>Shipping Weight (g)</span>
                <input type="number" min="0" step="1" value={shippingWeightGrams} onChange={(e) => setShippingWeightGrams(e.target.value)} placeholder="e.g. 350" />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>Length (cm)</span>
                <input type="number" min="0" step="0.1" value={lengthCm} onChange={(e) => setLengthCm(e.target.value)} placeholder="Optional" />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>Width (cm)</span>
                <input type="number" min="0" step="0.1" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} placeholder="Optional" />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>Height (cm)</span>
                <input type="number" min="0" step="0.1" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} placeholder="Optional" />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.85rem' }}>
              <label className="field" style={{ margin: 0 }}>
                <span>HSN Code {taxProfile === 'GST_REGISTERED' ? '(4/6/8 digits)' : '(Optional)'}</span>
                <input type="text" maxLength={20} value={hsnCode} onChange={(e) => setHsnCode(e.target.value)} placeholder="e.g. 6109 or 8517" />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span>GST Rate</span>
                <select
                  disabled={taxProfile !== 'GST_REGISTERED'}
                  value={taxProfile === 'GST_REGISTERED' ? gstRate : 0}
                  onChange={(e) => setGstRate(Number(e.target.value))}
                >
                  <option value={0}>0% (Exempt / Non-GST)</option>
                  <option value={5}>5% GST</option>
                  <option value={12}>12% GST</option>
                  <option value={18}>18% GST</option>
                  <option value={28}>28% GST</option>
                </select>
              </label>
              {isFoodCategory && (
                <>
                  <label className="field" style={{ margin: 0 }}>
                    <span>
                      FSSAI License Number (14 digits) <strong style={{ color: '#ef4444' }}>*</strong>
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={14}
                      required
                      value={fssaiNumber}
                      onChange={(e) => setFssaiNumber(e.target.value.replace(/\D/g, ''))}
                      placeholder="Mandatory 14-digit FSSAI number"
                    />
                    <small style={{ fontSize: '0.72rem', color: /^\d{14}$/.test(fssaiNumber) ? '#22c55e' : '#f59e0b', fontWeight: 600 }}>
                      {/^\d{14}$/.test(fssaiNumber)
                        ? '✓ Valid 14-digit FSSAI license number'
                        : 'Mandatory by FSSAI food safety rules for all food & grocery products'}
                    </small>
                  </label>
                  <label className="field" style={{ margin: 0 }}>
                    <span>Best Before / Expiry Date</span>
                    <input type="date" value={bestBeforeDate} onChange={(e) => setBestBeforeDate(e.target.value)} />
                  </label>
                </>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: '0.75rem', borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.2))' }}>
              <button
                type="button"
                className="seller-secondary-action"
                onClick={() => setActiveStep('images')}
                style={{ padding: '0.52rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
              >
                ← Back to Step 1: Product Images
              </button>
              <button
                type="button"
                onClick={validateAndAdvanceFromVariants}
                style={{
                  padding: '0.62rem 1.3rem',
                  fontWeight: 800,
                  fontSize: '0.88rem',
                  background: variantsStepComplete
                    ? 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)'
                    : 'rgba(148,163,184,0.22)',
                  color: variantsStepComplete ? '#0f172a' : 'inherit',
                  border: 'none',
                  borderRadius: 10,
                  cursor: 'pointer',
                }}
              >
                Continue to Final Review &amp; Submission →
              </button>
            </div>
          </section>
          </>
          )}

          {/* SECTION 4 — FINAL REVIEW AND SUBMISSION */}
          {activeStep === 'review' && (
          <section className="qs-card" style={{ padding: '1.25rem', display: 'grid', gap: '1.1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem' }}>Final Review &amp; Submission</h3>
                <small style={{ color: 'var(--qs-text-muted, #94a3b8)' }}>
                  Verify your basic info, uploaded photos, colour/design variants, sizes/units, prices, stock, and SKUs before submitting for City Admin approval.
                </small>
              </div>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', fontWeight: 800, padding: '0.24rem 0.72rem', borderRadius: 999, background: 'rgba(22,163,74,0.2)', color: '#4ade80' }}>
                <CheckCircle2 size={14} /> Ready to Submit
              </span>
            </div>

            {/* 1. Basic Information Summary */}
            <div style={{ padding: '0.95rem 1rem', borderRadius: 12, border: '1px solid var(--qs-border, rgba(148,163,184,0.28))', background: 'rgba(15,23,42,0.2)', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.88rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={15} color="#4ade80" /> Basic Product Information
                </strong>
                <button type="button" className="seller-secondary-action" onClick={() => setActiveStep('basic')} style={{ fontSize: '0.73rem', padding: '0.24rem 0.6rem' }}>
                  ✎ Edit
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 6, fontSize: '0.8rem' }}>
                <div><span style={{ opacity: 0.7 }}>Product Name:</span> <strong>{name}</strong></div>
                {brand && <div><span style={{ opacity: 0.7 }}>Brand:</span> <strong>{brand}</strong></div>}
                <div><span style={{ opacity: 0.7 }}>Category:</span> <strong>{activeCategory?.categoryName || categoryId}</strong></div>
                <div><span style={{ opacity: 0.7 }}>Subcategory:</span> <strong>{activeCategory?.subcategories.find((s) => s.subcategoryId === subcategoryId)?.subcategoryName || subcategoryId}</strong></div>
                {productType && <div><span style={{ opacity: 0.7 }}>Product Type:</span> <strong>{productType}</strong></div>}
                <div><span style={{ opacity: 0.7 }}>Status:</span> <strong>{productStatus}</strong></div>
              </div>
              {description && (
                <div style={{ fontSize: '0.78rem', color: 'var(--qs-text-muted, #cbd5e1)', whiteSpace: 'pre-line', marginTop: 4, paddingTop: 6, borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.16))' }}>
                  {description}
                </div>
              )}
            </div>

            {/* 2. Product Images Summary */}
            <div style={{ padding: '0.95rem 1rem', borderRadius: 12, border: '1px solid var(--qs-border, rgba(148,163,184,0.28))', background: 'rgba(15,23,42,0.2)', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.88rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={15} color="#4ade80" /> Step 1 · Uploaded Product Images ({imageUrls.length})
                </strong>
                <button type="button" className="seller-secondary-action" onClick={() => setActiveStep('images')} style={{ fontSize: '0.73rem', padding: '0.24rem 0.6rem' }}>
                  ✎ Edit Photos
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {imageUrls.map((url, idx) => (
                  <img
                    key={`${url}-${idx}`}
                    src={resolveProductImageUrl(url)}
                    alt={`Product ${idx + 1}`}
                    style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8, border: idx === 0 ? '2px solid #a78bfa' : '1px solid rgba(148,163,184,0.35)' }}
                  />
                ))}
              </div>
            </div>

            {/* 3. Colour / Design Variants Summary */}
            <div style={{ padding: '0.95rem 1rem', borderRadius: 12, border: '1px solid var(--qs-border, rgba(148,163,184,0.28))', background: 'rgba(15,23,42,0.2)', display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.88rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={15} color="#4ade80" /> Step 2 · Variants, Sizes/Units, Prices, Stock &amp; SKUs
                </strong>
                <button type="button" className="seller-secondary-action" onClick={() => setActiveStep('variants')} style={{ fontSize: '0.73rem', padding: '0.24rem 0.6rem' }}>
                  ✎ Edit Variants
                </button>
              </div>

              {hasVariants && previewColorGroups.length > 0 ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  {previewColorGroups.map((grp) => (
                    <div key={grp.key} style={{ borderRadius: 10, border: '1px solid rgba(167,139,250,0.3)', overflow: 'hidden' }}>
                      <div style={{ padding: '0.5rem 0.75rem', background: 'rgba(139,92,246,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {grp.thumb ? (
                            <img src={resolveProductImageUrl(grp.thumb)} alt="" style={{ width: 24, height: 24, borderRadius: 6, objectFit: 'cover' }} />
                          ) : !grp.isStandard ? (
                            <span style={{ width: 14, height: 14, borderRadius: 999, background: resolveColorSwatch(grp.label), border: '1px solid rgba(255,255,255,0.7)' }} />
                          ) : null}
                          <strong style={{ fontSize: '0.85rem' }}>{grp.isStandard ? 'Standard / No Colour' : grp.label}</strong>
                        </div>
                        <span style={{ fontSize: '0.73rem', color: '#4ade80', fontWeight: 700 }}>
                          ✓ {grp.items.length} option(s) · {grp.items.reduce((s, it) => s + (Number(it.stock) || 0), 0)} units
                        </span>
                      </div>
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                          <thead>
                            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--qs-border, rgba(148,163,184,0.2))', opacity: 0.75 }}>
                              <th style={{ padding: '0.4rem 0.65rem' }}>Size / Unit</th>
                              <th style={{ padding: '0.4rem 0.65rem' }}>Price</th>
                              <th style={{ padding: '0.4rem 0.65rem' }}>MRP</th>
                              <th style={{ padding: '0.4rem 0.65rem' }}>Stock</th>
                              <th style={{ padding: '0.4rem 0.65rem' }}>SKU</th>
                            </tr>
                          </thead>
                          <tbody>
                            {grp.items.map((it) => {
                              const opt = getPreviewOptionLabel(it);
                              return (
                                <tr key={it.id} style={{ borderBottom: '1px solid var(--qs-border, rgba(148,163,184,0.12))' }}>
                                  <td style={{ padding: '0.4rem 0.65rem', fontWeight: 700 }}>{opt?.value || grp.label}</td>
                                  <td style={{ padding: '0.4rem 0.65rem', fontWeight: 700 }}>₹{Number(it.priceRupees || 0).toLocaleString('en-IN')}</td>
                                  <td style={{ padding: '0.4rem 0.65rem', opacity: 0.75 }}>{it.mrpRupees ? `₹${Number(it.mrpRupees).toLocaleString('en-IN')}` : '—'}</td>
                                  <td style={{ padding: '0.4rem 0.65rem', color: Number(it.stock) > 0 ? '#4ade80' : '#f87171', fontWeight: 700 }}>{it.stock}</td>
                                  <td style={{ padding: '0.4rem 0.65rem', fontFamily: 'monospace', fontSize: '0.73rem' }}>{it.sku || 'Auto'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: '0.82rem' }}>
                  Single Item · Selling Price: <strong>₹{priceRupees}</strong> · Stock: <strong>{stock}</strong> · SKU: <code>{masterSku || 'Auto-generated'}</code>
                </div>
              )}
            </div>

            {/* 4. Compliance & Shipping Summary */}
            <div style={{ padding: '0.85rem 1rem', borderRadius: 12, border: '1px solid var(--qs-border, rgba(148,163,184,0.28))', background: 'rgba(15,23,42,0.2)', display: 'flex', flexWrap: 'wrap', gap: '0.6rem 1.25rem', fontSize: '0.78rem' }}>
              <span><span style={{ opacity: 0.7 }}>Master SKU:</span> <code>{masterSku || 'Auto-generated'}</code></span>
              <span><span style={{ opacity: 0.7 }}>Barcode:</span> <code>{barcode || 'Auto-generated'}</code></span>
              <span><span style={{ opacity: 0.7 }}>GST:</span> <strong>{taxProfile === 'GST_REGISTERED' ? `${gstRate}% (HSN: ${hsnCode || 'Auto'})` : '0% Non-GST'}</strong></span>
              {isFoodCategory && <span><span style={{ opacity: 0.7 }}>FSSAI:</span> <strong>{fssaiNumber}</strong></span>}
              {shippingWeightGrams && <span><span style={{ opacity: 0.7 }}>Weight:</span> <strong>{shippingWeightGrams} g</strong></span>}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: '0.75rem', borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.2))' }}>
              <button
                type="button"
                className="seller-secondary-action"
                onClick={() => setActiveStep('variants')}
                style={{ padding: '0.52rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
              >
                ← Back to Step 2: Variants
              </button>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="seller-secondary-action"
                  disabled={savingMode !== null}
                  onClick={() => void handleSubmit('draft')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.55rem 1rem', fontSize: '0.84rem', fontWeight: 700 }}
                >
                  <Save size={15} /> {savingMode === 'draft' ? 'Saving Draft…' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={() => void handleSubmit('publish')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '0.62rem 1.35rem',
                    fontWeight: 800,
                    fontSize: '0.88rem',
                    background: 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)',
                    color: '#0f172a',
                    border: 'none',
                    borderRadius: 10,
                    cursor: savingMode !== null ? 'wait' : 'pointer',
                  }}
                >
                  <Send size={15} /> {savingMode === 'publish' ? 'Submitting…' : isEditMode ? 'Save & Submit Changes' : 'Submit for City Admin Approval'}
                </button>
              </div>
            </div>
          </section>
          )}
        </div>

        {/* RIGHT STICKY COLUMN: LIVE CUSTOMER PREVIEW & PAYOUT BREAKDOWN */}
        <aside style={{ display: 'grid', gap: '1rem', position: 'sticky', top: 84 }}>
          <section className="qs-card" style={{ padding: '1rem', display: 'grid', gap: '0.75rem' }}>
            <strong style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.75 }}>
              Live Customer Card Preview
            </strong>
            <div style={{ aspectRatio: '4 / 3', borderRadius: 10, overflow: 'hidden', border: '1px solid var(--qs-border, rgba(148,163,184,0.28))', display: 'grid', placeItems: 'center', background: 'rgba(148,163,184,0.08)' }}>
              {previewImages[0] ? (
                <img src={resolveProductImageUrl(previewImages[0])} alt={name || 'Preview'} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <div style={{ textAlign: 'center', opacity: 0.55, padding: '1rem' }}>
                  <Package size={32} style={{ margin: '0 auto 6px' }} />
                  <div style={{ fontSize: '0.78rem' }}>Upload product photos to preview</div>
                </div>
              )}
            </div>
            <div>
              <small style={{ opacity: 0.7 }}>{brand || activeCategory?.categoryName || 'Category'}</small>
              <strong style={{ display: 'block', fontSize: '1rem', marginTop: 2 }}>
                {name.trim() || 'Untitled Product'}
              </strong>
              {hasVariants && activePreviewVariant && (
                <small style={{ color: '#a78bfa', fontWeight: 700 }}>
                  {Object.entries(activePreviewVariant.attributes).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                </small>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <strong style={{ fontSize: '1.25rem' }}>
                {effectiveDisplayPrice > 0 ? `₹${effectiveDisplayPrice.toLocaleString('en-IN')}` : '₹—'}
              </strong>
              {effectiveDisplayMrp > effectiveDisplayPrice && (
                <span style={{ textDecoration: 'line-through', opacity: 0.6, fontSize: '0.88rem' }}>
                  ₹{effectiveDisplayMrp.toLocaleString('en-IN')}
                </span>
              )}
              {effectiveDisplayMrp > effectiveDisplayPrice && effectiveDisplayPrice > 0 && (
                <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#4ade80' }}>
                  {Math.round(((effectiveDisplayMrp - effectiveDisplayPrice) / effectiveDisplayMrp) * 100)}% OFF
                </span>
              )}
            </div>

            {/* Interactive Colour / Design & Independent Size / Unit Picker inside Live Customer Preview */}
            {hasVariants && previewColorGroups.length > 0 && (
              <div style={{ display: 'grid', gap: '0.6rem', paddingTop: '0.5rem', borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.2))' }}>
                {previewColorGroups.some((g) => !g.isStandard) && (
                  <div style={{ display: 'grid', gap: 5 }}>
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--qs-text-muted, #94a3b8)' }}>
                      Colour / Design:{' '}
                      <strong style={{ color: 'inherit' }}>{activePreviewColorGroup?.label}</strong>
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {previewColorGroups.map((grp) => {
                        const selected = activePreviewColorGroup?.key === grp.key;
                        const grpStock = grp.items.reduce((s, it) => s + (Number(it.stock) || 0), 0);
                        return (
                          <button
                            key={grp.key}
                            type="button"
                            onClick={() => {
                              const firstInStock = grp.items.find((it) => Number(it.stock) > 0) ?? grp.items[0];
                              if (firstInStock) setActivePreviewVariantId(firstInStock.id);
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              padding: '0.24rem 0.55rem',
                              borderRadius: 999,
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: selected ? '1.5px solid #a78bfa' : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                              background: selected ? 'rgba(139,92,246,0.24)' : 'transparent',
                              color: 'inherit',
                              opacity: grpStock > 0 ? 1 : 0.55,
                            }}
                          >
                            {grp.thumb ? (
                              <img src={resolveProductImageUrl(grp.thumb)} alt="" style={{ width: 16, height: 16, borderRadius: 4, objectFit: 'cover' }} />
                            ) : !grp.isStandard ? (
                              <span style={{ width: 11, height: 11, borderRadius: 999, background: resolveColorSwatch(grp.label), border: '1px solid rgba(148,163,184,0.6)' }} />
                            ) : null}
                            <span>{grp.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activePreviewColorGroup && activePreviewColorGroup.items.some((it) => Boolean(getPreviewOptionLabel(it))) && (
                  <div style={{ display: 'grid', gap: 5 }}>
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--qs-text-muted, #94a3b8)' }}>
                      {getPreviewOptionLabel(activePreviewColorGroup.items[0]!)?.label || 'Size / Unit'}:{' '}
                      <strong style={{ color: 'inherit' }}>
                        {activePreviewVariant ? (getPreviewOptionLabel(activePreviewVariant)?.value || 'Select') : 'Select'}
                      </strong>
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {activePreviewColorGroup.items.map((it) => {
                        const opt = getPreviewOptionLabel(it);
                        if (!opt) return null;
                        const selected = activePreviewVariant?.id === it.id;
                        const stockBlank = it.stock.trim() === '';
                        const qty = Number(it.stock) || 0;
                        const explicitlyZero = !stockBlank && qty === 0;
                        return (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => setActivePreviewVariantId(it.id)}
                            style={{
                              padding: '0.24rem 0.58rem',
                              borderRadius: 7,
                              fontSize: '0.73rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                              border: selected ? '1.5px solid #6FDCE2' : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                              background: selected ? 'rgba(111,220,226,0.18)' : 'transparent',
                              color: explicitlyZero ? '#f87171' : 'inherit',
                              opacity: explicitlyZero ? 0.55 : 1,
                              textDecoration: explicitlyZero ? 'line-through' : 'none',
                            }}
                            title={stockBlank ? 'Enter price & stock' : qty > 0 ? `${qty} in stock` : 'Out of stock'}
                          >
                            {opt.value}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div style={{ fontSize: '0.75rem', opacity: 0.85, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
              {hasVariants && activePreviewVariant ? (
                <>
                  {activePreviewVariant.stock.trim() === '' || !activePreviewVariant.priceRupees.trim() ? (
                    <span style={{ color: '#fbbf24', fontWeight: 700 }}>
                      Enter price &amp; stock for this size
                    </span>
                  ) : (Number(activePreviewVariant.stock) || 0) > 0 ? (
                    <span style={{ color: '#4ade80', fontWeight: 700 }}>
                      {Number(activePreviewVariant.stock)} in stock (selected)
                    </span>
                  ) : (
                    <span style={{ color: '#f87171', fontWeight: 700 }}>
                      Selected option Out of Stock
                    </span>
                  )}
                  <span style={{ opacity: 0.7 }}>
                    {variants.filter((v) => v.isAvailable).length} combos · {variants.reduce((s, v) => s + (v.isAvailable ? Number(v.stock) || 0 : 0), 0)} total
                  </span>
                </>
              ) : (
                <span>{Number(stock) || 0} units in stock</span>
              )}
            </div>
            {description.trim() && (
              <p
                style={{
                  margin: 0,
                  fontSize: '0.75rem',
                  lineHeight: 1.45,
                  color: 'var(--qs-text-muted, #94a3b8)',
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.2))',
                  paddingTop: '0.55rem',
                }}
              >
                {description.trim()}
              </p>
            )}
          </section>

          <section className="qs-card" style={{ padding: '1rem', display: 'grid', gap: '0.6rem' }}>
            <strong style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.75 }}>
              Estimated Net Payout
            </strong>
            {payoutPreview ? (
              <div style={{ display: 'grid', gap: 6, fontSize: '0.82rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Selling Price</span>
                  <strong>₹{payoutPreview.sellingPrice.toFixed(2)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Category Commission ({payoutPreview.commissionRatePct}%)</span>
                  <span style={{ color: '#f87171' }}>−₹{payoutPreview.commissionAmount.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px solid var(--qs-border, rgba(148,163,184,0.28))', fontSize: '0.95rem' }}>
                  <strong>Est. Seller Payout</strong>
                  <strong style={{ color: '#4ade80' }}>₹{payoutPreview.netPayout.toFixed(2)}</strong>
                </div>
              </div>
            ) : (
              <small style={{ opacity: 0.7 }}>Enter a selling price and category to see estimated net payout.</small>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
