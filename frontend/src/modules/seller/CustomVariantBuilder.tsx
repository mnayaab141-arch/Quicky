import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ImagePlus,
  Palette,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api, resolveProductImageUrl } from '../../api';
import { displayError } from '../../ui';
import type { VariationAttribute } from '../../types';

export interface CustomVariantItem {
  id: string;
  _id?: string;
  colorGroupId?: string;
  colorGroupName?: string;
  optionLabel?: string;
  optionValue?: string;
  attributes: Record<string, string>;
  sku: string;
  priceRupees: string;
  mrpRupees: string;
  stock: string;
  reservedStock?: number;
  isAvailable: boolean;
  imageUrls: string[];
}

export const MAX_CUSTOM_VARIANTS = 200;
export const MAX_VARIANT_IMAGES = 8;
const NO_COLOR_GROUP_ID = 'grp-standard';

type UnitModeId = 'clothing' | 'footwear' | 'weight' | 'volume' | 'unit' | 'color_only';

interface UnitModePreset {
  id: UnitModeId;
  label: string;
  shortLabel: string;
  attrName: string;
  presets: string[];
  placeholder: string;
}

const UNIT_MODE_PRESETS: readonly UnitModePreset[] = [
  {
    id: 'clothing',
    label: 'Clothing Sizes',
    shortLabel: 'Size',
    attrName: 'Size',
    presets: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Free Size'],
    placeholder: 'e.g. 4XL, 28, 32, Free Size',
  },
  {
    id: 'footwear',
    label: 'Footwear Sizes (IND)',
    shortLabel: 'Size',
    attrName: 'Size',
    presets: ['IND 3', 'IND 4', 'IND 5', 'IND 6', 'IND 7', 'IND 8', 'IND 9', 'IND 10', 'IND 11', 'IND 12'],
    placeholder: 'e.g. IND 5.5, IND 7, Kids 10',
  },
  {
    id: 'weight',
    label: 'Weight / Grocery',
    shortLabel: 'Weight',
    attrName: 'Weight',
    presets: ['100 g', '250 g', '500 g', '1 kg', '2 kg', '5 kg'],
    placeholder: 'e.g. 750 g, 1.5 kg, 10 kg',
  },
  {
    id: 'volume',
    label: 'Liquid / Volume',
    shortLabel: 'Volume',
    attrName: 'Volume',
    presets: ['100 ml', '250 ml', '500 ml', '1 Litre', '2 Litre'],
    placeholder: 'e.g. 750 ml, 5 Litre',
  },
  {
    id: 'unit',
    label: 'Pack / Custom Unit',
    shortLabel: 'Unit',
    attrName: 'Unit',
    presets: ['Pack of 1', 'Pack of 2', 'Pack of 4', 'Single', 'Combo'],
    placeholder: 'e.g. 8GB / 128GB, 12 inch, Pack of 6',
  },
  {
    id: 'color_only',
    label: 'Colour / Design Only',
    shortLabel: 'None',
    attrName: '',
    presets: [],
    placeholder: '',
  },
];

const COLOR_PRESETS: Array<{ name: string; swatch: string }> = [
  { name: 'Black', swatch: '#111827' },
  { name: 'White', swatch: '#f8fafc' },
  { name: 'Brown', swatch: '#78350f' },
  { name: 'Blue', swatch: '#2563eb' },
  { name: 'Navy', swatch: '#1e3a8a' },
  { name: 'Red', swatch: '#dc2626' },
  { name: 'Maroon', swatch: '#7f1d1d' },
  { name: 'Green', swatch: '#15803d' },
  { name: 'Pink', swatch: '#ec4899' },
  { name: 'Beige', swatch: '#d6c3a5' },
  { name: 'Yellow', swatch: '#eab308' },
  { name: 'Grey', swatch: '#64748b' },
  { name: 'Gold', swatch: '#d97706' },
  { name: 'Blue Striped', swatch: 'linear-gradient(135deg, #1d4ed8 0%, #93c5fd 50%, #1d4ed8 100%)' },
];

export function resolveColorSwatch(name: string): string {
  const lower = name.trim().toLowerCase();
  const preset = COLOR_PRESETS.find((c) => c.name.toLowerCase() === lower);
  if (preset) return preset.swatch;
  if (lower.includes('black')) return '#111827';
  if (lower.includes('white') || lower.includes('ivory') || lower.includes('cream')) return '#f8fafc';
  if (lower.includes('brown') || lower.includes('tan') || lower.includes('coffee') || lower.includes('camel')) return '#78350f';
  if (lower.includes('red') || lower.includes('crimson')) return '#dc2626';
  if (lower.includes('maroon') || lower.includes('wine') || lower.includes('burgundy')) return '#7f1d1d';
  if (lower.includes('navy')) return '#1e3a8a';
  if (lower.includes('blue') || lower.includes('teal') || lower.includes('cyan')) return '#2563eb';
  if (lower.includes('green') || lower.includes('olive') || lower.includes('mint')) return '#15803d';
  if (lower.includes('pink') || lower.includes('rose') || lower.includes('peach')) return '#ec4899';
  if (lower.includes('purple') || lower.includes('violet') || lower.includes('lavender')) return '#7c3aed';
  if (lower.includes('yellow') || lower.includes('mustard')) return '#eab308';
  if (lower.includes('orange') || lower.includes('coral')) return '#ea580c';
  if (lower.includes('gold')) return '#d97706';
  if (lower.includes('silver') || lower.includes('grey') || lower.includes('gray')) return '#94a3b8';
  if (lower.includes('beige') || lower.includes('khaki')) return '#d6c3a5';
  return 'linear-gradient(135deg, #7c3aed 0%, #06b6d4 100%)';
}

function slugGroupId(name: string): string {
  const clean = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return clean ? `grp-${clean}` : `grp-${Date.now()}`;
}

function makeUid(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `var-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildCombinationKey(attributes: Record<string, string>): string {
  return JSON.stringify(
    Object.entries(attributes)
      .map(([k, v]) => [k.trim().toLowerCase(), v.trim().toLowerCase()] as const)
      .filter(([k, v]) => Boolean(k && v))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

export function generateAutoVariantSku(
  masterSku: string,
  attributes: Record<string, string>,
  existingSkusLower: Set<string>,
  fallbackIndex: number,
): string {
  const base = (masterSku || 'QKY-PROD').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'QKY-PROD';
  const parts = Object.entries(attributes)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 4)
    .map(([, val]) => val.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))
    .filter(Boolean);
  const raw = `${base}-${parts.length ? parts.join('-') : `V${fallbackIndex + 1}`}`.slice(0, 80);
  if (!existingSkusLower.has(raw.toLowerCase())) return raw;
  let suffix = 2;
  while (true) {
    const tag = `-${suffix}`;
    const candidate = `${raw.slice(0, Math.max(1, 80 - tag.length))}${tag}`;
    if (!existingSkusLower.has(candidate.toLowerCase())) return candidate;
    suffix += 1;
  }
}

function suggestModeFromCategory(categoryId?: string, subcategoryId?: string): UnitModeId {
  const hay = `${categoryId || ''} ${subcategoryId || ''}`.toLowerCase();
  if (/footwear|shoe|boot|sandal/.test(hay)) return 'footwear';
  if (/beverage|oil|dairy|liquid|juice|milk|shampoo|perfume/.test(hay)) return 'volume';
  if (/food|grocer|grain|pulse|spice|snack|papad|pickle|honey|sweet|biscuit|chocolate/.test(hay)) return 'weight';
  if (/fashion|cloth|apparel|saree|dupatta|kurti|dress|shirt/.test(hay)) return 'clothing';
  return 'unit';
}

function detectInitialMode(
  variants: CustomVariantItem[],
  attributes: VariationAttribute[],
  categoryId?: string,
  subcategoryId?: string,
): { mode: UnitModeId; customLabel: string } {
  const allKeys = new Set<string>();
  const allVals: string[] = [];
  for (const v of variants) {
    if (v.optionLabel) allKeys.add(v.optionLabel);
    if (v.optionValue) allVals.push(v.optionValue);
    for (const [k, val] of Object.entries(v.attributes || {})) {
      if (!['colour', 'color', 'design', 'pattern', 'sellingprice', 'mrp'].includes(k.toLowerCase())) {
        allKeys.add(k);
        if (val) allVals.push(val);
      }
    }
  }
  for (const a of attributes) {
    if (!['colour', 'color', 'design', 'pattern'].includes(a.name.toLowerCase())) {
      allKeys.add(a.name);
      allVals.push(...a.values);
    }
  }
  const firstOptionKey = Array.from(allKeys)[0] || '';
  const lowerKey = firstOptionKey.toLowerCase();
  const valsJoined = allVals.join(' ').toLowerCase();

  if (variants.length > 0 && !firstOptionKey) {
    return { mode: 'color_only', customLabel: '' };
  }
  if (lowerKey.includes('weight') || /\b\d+\s*(g|gm|kg)\b/.test(valsJoined)) {
    return { mode: 'weight', customLabel: firstOptionKey || 'Weight' };
  }
  if (lowerKey.includes('volume') || /\b\d+\s*(ml|l|litre|liter)\b/.test(valsJoined)) {
    return { mode: 'volume', customLabel: firstOptionKey || 'Volume' };
  }
  if (lowerKey.includes('size')) {
    if (/\b(ind|uk|eu|us)\s*\d|\b[3-9]\b|\b1[0-2]\b/.test(valsJoined) || /footwear/.test(`${categoryId} ${subcategoryId}`.toLowerCase())) {
      return { mode: 'footwear', customLabel: 'Size' };
    }
    return { mode: 'clothing', customLabel: 'Size' };
  }
  if (firstOptionKey) {
    return { mode: 'unit', customLabel: firstOptionKey };
  }
  const suggested = suggestModeFromCategory(categoryId, subcategoryId);
  const preset = UNIT_MODE_PRESETS.find((p) => p.id === suggested) ?? UNIT_MODE_PRESETS[0]!;
  return { mode: suggested, customLabel: preset.attrName };
}

function getColorInfoFromVariant(v: CustomVariantItem): { groupId: string; groupName: string; isStandard: boolean } {
  const explicitName =
    v.colorGroupName?.trim() ||
    v.attributes?.Colour?.trim() ||
    v.attributes?.Color?.trim() ||
    v.attributes?.Design?.trim() ||
    v.attributes?.Pattern?.trim() ||
    '';
  if (!explicitName || v.colorGroupId === NO_COLOR_GROUP_ID) {
    return { groupId: NO_COLOR_GROUP_ID, groupName: 'Standard (No Colour)', isStandard: true };
  }
  return {
    groupId: v.colorGroupId?.trim() || slugGroupId(explicitName),
    groupName: explicitName,
    isStandard: false,
  };
}

function getOptionFromVariant(v: CustomVariantItem, fallbackLabel: string): { label: string; value: string } {
  if (v.optionValue?.trim()) {
    return { label: v.optionLabel?.trim() || fallbackLabel || 'Size', value: v.optionValue.trim() };
  }
  for (const [k, val] of Object.entries(v.attributes || {})) {
    if (!['colour', 'color', 'design', 'pattern', 'sellingprice', 'mrp'].includes(k.toLowerCase()) && val?.trim()) {
      return { label: k.trim(), value: val.trim() };
    }
  }
  return { label: fallbackLabel || '', value: '' };
}

interface ColorGroupBucket {
  groupId: string;
  groupName: string;
  isStandard: boolean;
  imageUrls: string[];
  items: CustomVariantItem[];
}

interface CustomVariantBuilderProps {
  masterSku: string;
  lockExistingSkus?: boolean;
  commonPriceRupees: string;
  commonMrpRupees: string;
  commonImageUrls: string[];
  categoryId?: string;
  subcategoryId?: string;
  stageMode?: 'primary' | 'additional' | 'all';
  attributes: VariationAttribute[];
  onAttributesChange: (next: VariationAttribute[]) => void;
  variants: CustomVariantItem[];
  onVariantsChange: (next: CustomVariantItem[]) => void;
  useVariantPricing: boolean;
  onUseVariantPricingChange: (next: boolean) => void;
  onActivePreviewVariantId?: (id: string) => void;
}

export function CustomVariantBuilder({
  masterSku,
  lockExistingSkus = false,
  commonImageUrls,
  categoryId,
  subcategoryId,
  stageMode = 'all',
  attributes,
  onAttributesChange,
  variants,
  onVariantsChange,
  useVariantPricing,
  onUseVariantPricingChange,
  onActivePreviewVariantId,
}: CustomVariantBuilderProps): ReactNode {
  const initial = useMemo(
    () => detectInitialMode(variants, attributes, categoryId, subcategoryId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [unitMode, setUnitMode] = useState<UnitModeId>(initial.mode);
  const [customOptionLabel, setCustomOptionLabel] = useState<string>(initial.customLabel || 'Unit');
  const [emptyGroups, setEmptyGroups] = useState<Array<{ groupId: string; groupName: string; isStandard: boolean; imageUrls: string[] }>>([]);
  const [newColorDraft, setNewColorDraft] = useState('');
  const [customSizeDrafts, setCustomSizeDrafts] = useState<Record<string, string>>({});
  const [bulkOptionDrafts, setBulkOptionDrafts] = useState<Record<string, string>>({});
  const [uploadingGroupId, setUploadingGroupId] = useState('');
  const [builderError, setBuilderError] = useState('');
  const [builderNotice, setBuilderNotice] = useState('');
  const warningRef = useRef<HTMLDivElement | null>(null);
  const [showAddGroupPanel, setShowAddGroupPanel] = useState(stageMode === 'additional');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [quickFillByGroup, setQuickFillByGroup] = useState<Record<string, { price: string; mrp: string; stock: string }>>({});

  useEffect(() => {
    if (builderError) {
      warningRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [builderError]);

  // Keep the 1st (primary) variant's photos synced with Step 1 product images when in primary stage
  useEffect(() => {
    if (stageMode !== 'primary' || commonImageUrls.length === 0 || variants.length === 0) return;
    const firstGroupId = getColorInfoFromVariant(variants[0]!).groupId;
    const needsSync = variants.some(
      (v) => getColorInfoFromVariant(v).groupId === firstGroupId && v.imageUrls.length === 0,
    );
    if (needsSync) {
      const synced = commonImageUrls.slice(0, MAX_VARIANT_IMAGES);
      onVariantsChange(
        variants.map((v) =>
          getColorInfoFromVariant(v).groupId === firstGroupId && v.imageUrls.length === 0
            ? { ...v, imageUrls: synced }
            : v,
        ),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageMode, commonImageUrls]);

  // Auto-enable independent variant pricing so each colour/size keeps its own price cleanly
  useEffect(() => {
    if (!useVariantPricing) {
      onUseVariantPricingChange(true);
    }
  }, [useVariantPricing, onUseVariantPricingChange]);

  // Adjust suggested mode when seller changes category before adding variants
  useEffect(() => {
    if (variants.length === 0 && emptyGroups.length === 0 && categoryId) {
      const suggested = suggestModeFromCategory(categoryId, subcategoryId);
      setUnitMode(suggested);
      const preset = UNIT_MODE_PRESETS.find((p) => p.id === suggested);
      if (preset?.attrName) setCustomOptionLabel(preset.attrName);
    }
  }, [categoryId, subcategoryId, variants.length, emptyGroups.length]);

  const activeModePreset = useMemo(
    () => UNIT_MODE_PRESETS.find((p) => p.id === unitMode) ?? UNIT_MODE_PRESETS[0]!,
    [unitMode],
  );

  const effectiveOptionLabel = unitMode === 'color_only'
    ? ''
    : unitMode === 'unit'
      ? (customOptionLabel.trim() || 'Unit')
      : activeModePreset.attrName;

  const flashNotice = (msg: string) => {
    setBuilderNotice(msg);
    window.setTimeout(() => setBuilderNotice(''), 3000);
  };

  // Sync derived variationAttributes automatically whenever variants change
  const commitVariants = (nextVariants: CustomVariantItem[]) => {
    onVariantsChange(nextVariants);

    const colorSet: string[] = [];
    const optMap = new Map<string, string[]>();
    for (const v of nextVariants) {
      for (const [rawK, rawVal] of Object.entries(v.attributes || {})) {
        const k = rawK.trim();
        const val = rawVal.trim();
        if (!k || !val || ['sellingprice', 'mrp'].includes(k.toLowerCase())) continue;
        if (k.toLowerCase() === 'colour' || k.toLowerCase() === 'color') {
          if (!colorSet.includes(val)) colorSet.push(val);
        } else {
          const list = optMap.get(k) ?? [];
          if (!list.includes(val)) list.push(val);
          optMap.set(k, list);
        }
      }
    }
    const derivedAttrs: VariationAttribute[] = [];
    if (colorSet.length > 0) derivedAttrs.push({ name: 'Colour', values: colorSet });
    for (const [k, vals] of optMap.entries()) {
      if (vals.length > 0) derivedAttrs.push({ name: k, values: vals });
    }
    onAttributesChange(derivedAttrs);
  };

  // Group current variants + newly created empty colour groups into independent cards
  const groups = useMemo<ColorGroupBucket[]>(() => {
    const map = new Map<string, ColorGroupBucket>();
    for (const v of variants) {
      const info = getColorInfoFromVariant(v);
      let bucket = map.get(info.groupId);
      if (!bucket) {
        bucket = {
          groupId: info.groupId,
          groupName: info.groupName,
          isStandard: info.isStandard,
          imageUrls: [...(v.imageUrls ?? [])],
          items: [],
        };
        map.set(info.groupId, bucket);
      } else if (bucket.imageUrls.length === 0 && v.imageUrls.length > 0) {
        bucket.imageUrls = [...v.imageUrls];
      }
      bucket.items.push(v);
    }
    for (const eg of emptyGroups) {
      if (!map.has(eg.groupId)) {
        map.set(eg.groupId, {
          groupId: eg.groupId,
          groupName: eg.groupName,
          isStandard: eg.isStandard,
          imageUrls: [...eg.imageUrls],
          items: [],
        });
      }
    }
    return Array.from(map.values());
  }, [variants, emptyGroups]);

  // Duplicate SKU detection across all combinations
  const duplicateSkuSet = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of variants) {
      const key = v.sku.trim().toLowerCase();
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return new Set(Array.from(counts.entries()).filter(([, c]) => c > 1).map(([k]) => k));
  }, [variants]);

  const totalVariantStock = variants.reduce(
    (sum, v) => sum + (v.isAvailable ? Math.max(0, Number(v.stock) || 0) : 0),
    0,
  );

  // Real-time validation for each Colour/Design variant group — checkmark ONLY shown when 100% complete & valid
  const getGroupValidation = (group: ColorGroupBucket): { complete: boolean; missing: string[] } => {
    const missing: string[] = [];
    if (!group.isStandard && !group.groupName.trim()) {
      missing.push('Colour / design name');
    }
    if (group.items.length === 0) {
      missing.push(unitMode === 'color_only' ? 'variant entry' : `at least 1 ${(effectiveOptionLabel || 'size').toLowerCase()}`);
      return { complete: false, missing };
    }
    let missingPrice = false;
    let invalidMrp = false;
    let invalidStock = false;
    let dupSku = false;
    for (const item of group.items) {
      const p = Number(item.priceRupees);
      if (!item.priceRupees.trim() || !Number.isFinite(p) || p < 1) missingPrice = true;
      if (item.mrpRupees.trim()) {
        const m = Number(item.mrpRupees);
        if (!Number.isFinite(m) || (Number.isFinite(p) && m < p)) invalidMrp = true;
      }
      const st = Number(item.stock);
      if (item.stock.trim() === '' || !Number.isInteger(st) || st < 0) invalidStock = true;
      if (item.sku.trim() && duplicateSkuSet.has(item.sku.trim().toLowerCase())) dupSku = true;
    }
    if (missingPrice) missing.push('valid selling price (≥ ₹1)');
    if (invalidMrp) missing.push('MRP ≥ selling price');
    if (invalidStock) missing.push('valid stock quantity');
    if (dupSku) missing.push('unique SKU');
    return { complete: missing.length === 0, missing };
  };

  // Add a new Colour / Design group card (or Standard / No Colour group)
  const addColorGroup = (rawName: string, isStandard = false) => {
    setBuilderError('');
    const groupName = isStandard ? 'Standard / No Colour' : rawName.trim();
    if (!groupName) return;
    const groupId = isStandard ? NO_COLOR_GROUP_ID : slugGroupId(groupName);
    if (groups.some((g) => g.groupId === groupId || (!isStandard && g.groupName.toLowerCase() === groupName.toLowerCase()))) {
      setBuilderError(`"${groupName}" group already exists below.`);
      return;
    }

    // First variant inherits the Step 1 product photos automatically so Seller doesn't re-upload them;
    // subsequent variants (2nd, 3rd colour) start fresh for their own colour-specific photos.
    const isFirstGroup = groups.length === 0;
    const initialGroupImages = isFirstGroup ? [...commonImageUrls].slice(0, MAX_VARIANT_IMAGES) : [];

    // Collapse already-completed previous groups so Seller stays focused on completing the newly added variant
    const nextCollapsed: Record<string, boolean> = { ...collapsedGroups };
    for (const existing of groups) {
      if (getGroupValidation(existing).complete) {
        nextCollapsed[existing.groupId] = true;
      }
    }
    nextCollapsed[groupId] = false;
    setCollapsedGroups(nextCollapsed);

    if (unitMode === 'color_only') {
      if (isStandard) {
        setBuilderError('In Colour / Design Only mode, add a colour or design name (e.g. Black, Red, Blue Striped).');
        return;
      }
      const attrs: Record<string, string> = { Colour: groupName };
      const usedSkus = new Set(variants.map((v) => v.sku.trim().toLowerCase()).filter(Boolean));
      const created: CustomVariantItem = {
        id: makeUid(),
        colorGroupId: groupId,
        colorGroupName: groupName,
        attributes: attrs,
        sku: generateAutoVariantSku(masterSku, attrs, usedSkus, variants.length),
        priceRupees: '',
        mrpRupees: '',
        stock: '',
        reservedStock: 0,
        isAvailable: true,
        imageUrls: initialGroupImages,
      };
      commitVariants([...variants, created]);
      onActivePreviewVariantId?.(created.id);
    } else {
      setEmptyGroups((prev) => [...prev, { groupId, groupName, isStandard, imageUrls: initialGroupImages }]);
    }
    setShowAddGroupPanel(false);
    setNewColorDraft('');
  };

  // Auto-apply Quick-Fill Price / MRP / Stock live as Seller types into all rows INSIDE THIS colour only (no button needed!)
  const updateQuickFillField = (groupId: string, field: 'price' | 'mrp' | 'stock', value: string) => {
    setQuickFillByGroup((prev) => ({
      ...prev,
      [groupId]: {
        price: field === 'price' ? value : (prev[groupId]?.price ?? ''),
        mrp: field === 'mrp' ? value : (prev[groupId]?.mrp ?? ''),
        stock: field === 'stock' ? value : (prev[groupId]?.stock ?? ''),
      },
    }));
    const variantKey = field === 'price' ? 'priceRupees' : field === 'mrp' ? 'mrpRupees' : 'stock';
    const next = variants.map((v) =>
      getColorInfoFromVariant(v).groupId === groupId ? { ...v, [variantKey]: value } : v,
    );
    commitVariants(next);
  };

  // Rename an existing Colour / Design group cleanly without touching any other group
  const renameColorGroup = (groupId: string, nextNameRaw: string) => {
    const trimmed = nextNameRaw.trim();
    setEmptyGroups((prev) =>
      prev.map((g) => (g.groupId === groupId ? { ...g, groupName: nextNameRaw } : g)),
    );
    if (!trimmed) return;
    const next = variants.map((v) => {
      const info = getColorInfoFromVariant(v);
      if (info.groupId !== groupId || info.isStandard) return v;
      const nextAttrs = { ...v.attributes };
      delete nextAttrs.Color;
      nextAttrs.Colour = trimmed;
      return {
        ...v,
        colorGroupName: trimmed,
        attributes: nextAttrs,
      };
    });
    commitVariants(next);
  };

  // Delete an entire Colour / Design group and ONLY its combinations
  const removeColorGroup = (groupId: string) => {
    setEmptyGroups((prev) => prev.filter((g) => g.groupId !== groupId));
    const remaining = variants.filter((v) => getColorInfoFromVariant(v).groupId !== groupId);
    commitVariants(remaining);
  };

  // Add a single Size or Unit ONLY inside the specified Colour / Design group
  const addOptionToGroup = (group: ColorGroupBucket, rawOptionValue: string) => {
    setBuilderError('');
    const optionVal = rawOptionValue.trim();
    if (!optionVal) return;
    const optLabel = effectiveOptionLabel || 'Size';

    // Prevent duplicate within THIS colour group
    const existsInGroup = group.items.some((it) => {
      const existingOpt = getOptionFromVariant(it, optLabel).value;
      return existingOpt.toLowerCase() === optionVal.toLowerCase();
    });
    if (existsInGroup) {
      setBuilderError(`"${optionVal}" is already added under ${group.groupName}.`);
      return;
    }
    if (variants.length >= MAX_CUSTOM_VARIANTS) {
      setBuilderError(`Maximum ${MAX_CUSTOM_VARIANTS} variant combinations reached.`);
      return;
    }

    const attrs: Record<string, string> = {};
    if (!group.isStandard) {
      attrs.Colour = group.groupName;
    }
    attrs[optLabel] = optionVal;

    const usedSkus = new Set(variants.map((v) => v.sku.trim().toLowerCase()).filter(Boolean));
    const groupDraft = quickFillByGroup[group.groupId];
    // Never copy from another colour; only inherit if Seller explicitly typed into THIS colour's own quick-fill bar
    const created: CustomVariantItem = {
      id: makeUid(),
      colorGroupId: group.groupId,
      colorGroupName: group.isStandard ? undefined : group.groupName,
      optionLabel: optLabel,
      optionValue: optionVal,
      attributes: attrs,
      sku: generateAutoVariantSku(masterSku, attrs, usedSkus, variants.length),
      priceRupees: groupDraft?.price ?? '',
      mrpRupees: groupDraft?.mrp ?? '',
      stock: groupDraft?.stock ?? '',
      reservedStock: 0,
      isAvailable: true,
      imageUrls: [...group.imageUrls],
    };

    // Once a group has a real variant, drop it from emptyGroups
    setEmptyGroups((prev) => prev.filter((g) => g.groupId !== group.groupId));
    commitVariants([...variants, created]);
    onActivePreviewVariantId?.(created.id);
    setCustomSizeDrafts((prev) => ({ ...prev, [group.groupId]: '' }));
  };

  const addMultipleOptionsToGroup = (group: ColorGroupBucket) => {
    setBuilderError('');
    const requestedOptions = (bulkOptionDrafts[group.groupId] ?? '')
      .split(/[,\n;]/)
      .map((option) => option.trim())
      .filter(Boolean);
    if (requestedOptions.length === 0) {
      setBuilderError('Enter one or more options separated by commas or new lines.');
      return;
    }

    const seen = new Set(
      group.items.map((item) => getOptionFromVariant(item, effectiveOptionLabel || 'Size').value.toLowerCase()),
    );
    const optionsToAdd: string[] = [];
    let duplicateCount = 0;
    for (const option of requestedOptions) {
      const key = option.toLowerCase();
      if (seen.has(key)) {
        duplicateCount += 1;
        continue;
      }
      seen.add(key);
      optionsToAdd.push(option);
    }

    if (optionsToAdd.length === 0) {
      setBuilderError('Those options are already added for this variant.');
      return;
    }
    if (variants.length + optionsToAdd.length > MAX_CUSTOM_VARIANTS) {
      setBuilderError(`A product can contain at most ${MAX_CUSTOM_VARIANTS} variant combinations.`);
      return;
    }

    const optionLabel = effectiveOptionLabel || 'Size';
    const usedSkus = new Set(variants.map((variant) => variant.sku.trim().toLowerCase()).filter(Boolean));
    const groupDraft = quickFillByGroup[group.groupId];
    const created = optionsToAdd.map((option, index) => {
      const attrs: Record<string, string> = {};
      if (!group.isStandard) attrs.Colour = group.groupName;
      attrs[optionLabel] = option;
      const sku = generateAutoVariantSku(masterSku, attrs, usedSkus, variants.length + index);
      usedSkus.add(sku.toLowerCase());
      return {
        id: makeUid(),
        colorGroupId: group.groupId,
        colorGroupName: group.isStandard ? undefined : group.groupName,
        optionLabel,
        optionValue: option,
        attributes: attrs,
        sku,
        priceRupees: groupDraft?.price ?? '',
        mrpRupees: groupDraft?.mrp ?? '',
        stock: groupDraft?.stock ?? '',
        reservedStock: 0,
        isAvailable: true,
        imageUrls: [...group.imageUrls],
      } satisfies CustomVariantItem;
    });

    setEmptyGroups((prev) => prev.filter((emptyGroup) => emptyGroup.groupId !== group.groupId));
    commitVariants([...variants, ...created]);
    onActivePreviewVariantId?.(created[0]!.id);
    setBulkOptionDrafts((prev) => ({ ...prev, [group.groupId]: '' }));
    flashNotice(
      `Added ${created.length} option${created.length === 1 ? '' : 's'}${duplicateCount ? `; skipped ${duplicateCount} duplicate${duplicateCount === 1 ? '' : 's'}` : ''}.`,
    );
  };

  // Toggle a quick size/unit pill inside THIS colour group ONLY
  const togglePresetForGroup = (group: ColorGroupBucket, presetVal: string) => {
    const optLabel = effectiveOptionLabel || 'Size';
    const existing = group.items.find(
      (it) => getOptionFromVariant(it, optLabel).value.toLowerCase() === presetVal.toLowerCase(),
    );
    if (existing) {
      const remaining = variants.filter((v) => v.id !== existing.id);
      // Keep the colour card visible even if seller removes its last size so they can add another size immediately
      const stillHasItems = remaining.some((v) => getColorInfoFromVariant(v).groupId === group.groupId);
      if (!stillHasItems) {
        setEmptyGroups((prev) =>
          prev.some((g) => g.groupId === group.groupId)
            ? prev
            : [...prev, { groupId: group.groupId, groupName: group.groupName, isStandard: group.isStandard, imageUrls: group.imageUrls }],
        );
      }
      commitVariants(remaining);
    } else {
      addOptionToGroup(group, presetVal);
    }
  };

  const updateVariant = (id: string, patch: Partial<CustomVariantItem>) => {
    commitVariants(variants.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  };

  const removeVariant = (group: ColorGroupBucket, id: string) => {
    const remaining = variants.filter((v) => v.id !== id);
    const stillHasItems = remaining.some((v) => getColorInfoFromVariant(v).groupId === group.groupId);
    if (!stillHasItems && unitMode !== 'color_only') {
      setEmptyGroups((prev) =>
        prev.some((g) => g.groupId === group.groupId)
          ? prev
          : [...prev, { groupId: group.groupId, groupName: group.groupName, isStandard: group.isStandard, imageUrls: group.imageUrls }],
      );
    }
    commitVariants(remaining);
  };

  // Update images for an ENTIRE Colour / Design group (shared across all sizes/units of THIS colour)
  const updateGroupImages = (groupId: string, nextImages: string[]) => {
    const sliced = nextImages.slice(0, MAX_VARIANT_IMAGES);
    setEmptyGroups((prev) =>
      prev.map((g) => (g.groupId === groupId ? { ...g, imageUrls: sliced } : g)),
    );
    const next = variants.map((v) =>
      getColorInfoFromVariant(v).groupId === groupId ? { ...v, imageUrls: sliced } : v,
    );
    commitVariants(next);
    const firstInGroup = next.find((v) => getColorInfoFromVariant(v).groupId === groupId);
    if (firstInGroup) onActivePreviewVariantId?.(firstInGroup.id);
  };

  const handleUploadGroupImages = async (group: ColorGroupBucket, event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    setUploadingGroupId(group.groupId);
    setBuilderError('');
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        if (group.imageUrls.length + uploaded.length >= MAX_VARIANT_IMAGES) break;
        const res = await api.uploadSellerProductImage(file);
        if (res.imageUrl) uploaded.push(res.imageUrl);
      }
      if (uploaded.length) {
        updateGroupImages(group.groupId, [...group.imageUrls, ...uploaded]);
        flashNotice(`Added ${uploaded.length} photo(s) to ${group.groupName}.`);
      }
    } catch (err) {
      setBuilderError(displayError(err));
    } finally {
      setUploadingGroupId('');
    }
  };

  const regenerateMissingSkus = () => {
    const used = new Set(variants.map((v) => v.sku.trim().toLowerCase()).filter(Boolean));
    const next = variants.map((v, idx) => {
      if (v.sku.trim()) return v;
      const generated = generateAutoVariantSku(masterSku, v.attributes, used, idx);
      used.add(generated.toLowerCase());
      return { ...v, sku: generated };
    });
    commitVariants(next);
    flashNotice('Generated unique SKUs for all blank combinations.');
  };

  const switchUnitMode = (nextMode: UnitModeId) => {
    setUnitMode(nextMode);
    const preset = UNIT_MODE_PRESETS.find((p) => p.id === nextMode);
    if (preset?.attrName) {
      setCustomOptionLabel(preset.attrName);
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1rem', marginTop: '0.75rem' }}>
      {builderError && (
        <div ref={warningRef} role="alert" style={{ padding: '0.7rem 0.95rem', borderRadius: 10, background: 'rgba(220,38,38,0.12)', border: '1px solid rgba(248,113,113,0.45)', color: '#f87171', fontSize: '0.82rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertTriangle size={16} />
          <span>{builderError}</span>
        </div>
      )}
      {builderNotice && (
        <div role="status" style={{ padding: '0.65rem 0.95rem', borderRadius: 10, background: 'rgba(22,163,74,0.12)', border: '1px solid rgba(74,222,128,0.4)', color: '#4ade80', fontSize: '0.82rem', fontWeight: 600 }}>
          {builderNotice}
        </div>
      )}

      {/* PART A: WHAT SIZES OR UNITS DOES THIS PRODUCT USE? (Shown in Primary / All mode) */}
      {stageMode !== 'additional' && (
      <div style={{ padding: '0.95rem 1rem', borderRadius: 12, border: '1px solid var(--qs-border, rgba(148,163,184,0.28))', background: 'var(--qs-surface-subtle, rgba(15,23,42,0.22))', display: 'grid', gap: '0.7rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <strong style={{ fontSize: '0.9rem' }}>What sizes or units does this product use?</strong>
            <small style={{ display: 'block', color: 'var(--qs-text-muted, #94a3b8)', marginTop: 2 }}>
              Choose the size or unit format first, then complete your primary colour&apos;s sizes, prices, and stock below.
            </small>
          </div>
          {variants.length > 0 && (
            <button
              type="button"
              className="seller-secondary-action"
              onClick={regenerateMissingSkus}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.74rem', padding: '0.32rem 0.68rem' }}
            >
              <RefreshCw size={12} /> Auto-Fill Blank SKUs
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {UNIT_MODE_PRESETS.map((preset) => {
            const active = unitMode === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => switchUnitMode(preset.id)}
                style={{
                  padding: '0.38rem 0.78rem',
                  borderRadius: 999,
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: active ? '1.5px solid #a78bfa' : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                  background: active ? 'rgba(124,58,237,0.28)' : 'transparent',
                  color: active ? '#ffffff' : 'inherit',
                }}
              >
                {active ? '✓ ' : ''}{preset.label}
              </button>
            );
          })}
        </div>

        {unitMode === 'unit' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--qs-text-muted, #94a3b8)' }}>
              Unit / Option Label:
            </label>
            <input
              type="text"
              maxLength={40}
              value={customOptionLabel}
              onChange={(e) => setCustomOptionLabel(e.target.value)}
              placeholder="e.g. Pack Size, Storage, Dimensions, Wattage"
              style={{ width: 220, padding: '0.36rem 0.65rem', borderRadius: 8, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.82rem', fontWeight: 700 }}
            />
          </div>
        )}
      </div>
      )}

      {/* PART B: FIRST-VARIANT COLOUR PICKER (ONLY SHOWN WHEN NO VARIANTS EXIST YET — FURTHER VARIANTS ADDED BELOW AFTER COMPLETING CURRENT ONE) */}
      {groups.length === 0 && (
        <div
          id="seller-add-variant-picker"
          style={{ padding: '0.95rem 1rem', borderRadius: 12, border: '1.5px solid rgba(167,139,250,0.45)', background: 'var(--qs-surface-subtle, rgba(15,23,42,0.26))', display: 'grid', gap: '0.75rem' }}
        >
          <div>
            <strong style={{ fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Palette size={15} />
              Select Colour / Design for the photos you uploaded in Step 1
            </strong>
            <small style={{ display: 'block', color: 'var(--qs-text-muted, #94a3b8)', marginTop: 2 }}>
              First complete all details (sizes/units, price &amp; stock) for this colour — then you can add more colours below! Choose <strong>Standard / No Colour</strong> if this product has no colour variants.
            </small>
          </div>

          {/* 1-Click Colour / Design Swatches */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {COLOR_PRESETS.map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => addColorGroup(c.name)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '0.32rem 0.72rem',
                  borderRadius: 999,
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                  background: 'transparent',
                  color: 'inherit',
                }}
              >
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: 999,
                    background: c.swatch,
                    border: '1px solid rgba(148,163,184,0.55)',
                    flexShrink: 0,
                  }}
                />
                <span>+ {c.name}</span>
              </button>
            ))}

            {unitMode !== 'color_only' && (
              <button
                type="button"
                onClick={() => addColorGroup('', true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '0.32rem 0.75rem',
                  borderRadius: 999,
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: '1px dashed var(--qs-border, rgba(148,163,184,0.55))',
                  background: 'transparent',
                  color: 'inherit',
                }}
              >
                + Standard / No Colour
              </button>
            )}
          </div>

          {/* Custom Colour / Pattern Input */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="Or type any custom colour / pattern / design (e.g. Blue Striped, Floral Pink, Matte Gold)…"
              value={newColorDraft}
              onChange={(e) => setNewColorDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addColorGroup(newColorDraft);
                }
              }}
              style={{ flex: '1 1 240px', padding: '0.52rem 0.78rem', borderRadius: 9, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.84rem' }}
            />
            <button
              type="button"
              disabled={!newColorDraft.trim()}
              onClick={() => addColorGroup(newColorDraft)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '0.5rem 1rem',
                borderRadius: 9,
                border: 'none',
                background: newColorDraft.trim()
                  ? 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)'
                  : 'rgba(148,163,184,0.2)',
                color: newColorDraft.trim() ? '#0f172a' : 'inherit',
                fontWeight: 800,
                fontSize: '0.82rem',
                cursor: newColorDraft.trim() ? 'pointer' : 'not-allowed',
              }}
            >
              <Plus size={15} /> Start This Variant
            </button>
          </div>
        </div>
      )}

      {/* PART C: ADDED VARIANT CARDS WITH COMPLETION CHECKMARKS */}
      {groups.length > 0 && (
        <div style={{ display: 'grid', gap: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 800 }}>
              Configured Variants ({groups.length}) · {variants.length} Combination{variants.length !== 1 ? 's' : ''} · {totalVariantStock} Total Stock
            </span>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: groups.every((g) => getGroupValidation(g).complete) ? '#4ade80' : '#fbbf24' }}>
              {groups.filter((g) => getGroupValidation(g).complete).length} / {groups.length} Complete
            </span>
          </div>

          {groups.map((group, groupIdx) => {
            // In 'primary' stage, show ONLY the 1st (primary) variant card so Seller focuses 100% on finishing it first
            if (stageMode === 'primary' && groupIdx > 0) return null;
            const groupStock = group.items.reduce((s, it) => s + (it.isAvailable ? Math.max(0, Number(it.stock) || 0) : 0), 0);
            const activeOptLabel = effectiveOptionLabel || 'Size';
            const groupPresetList = activeModePreset.presets;
            const validation = getGroupValidation(group);
            const isPrimaryInAdditional = stageMode === 'additional' && groupIdx === 0;
            const isCollapsed = collapsedGroups[group.groupId] ?? isPrimaryInAdditional;

            return (
              <div
                key={group.groupId}
                style={{
                  borderRadius: 14,
                  border: validation.complete
                    ? '1.5px solid rgba(74,222,128,0.55)'
                    : '1.5px solid rgba(251,191,36,0.45)',
                  background: 'var(--qs-surface, rgba(24,16,42,0.55))',
                  overflow: 'hidden',
                }}
              >
                {/* Colour Group Header with Completion Checkmark */}
                <div
                  style={{
                    padding: '0.8rem 1rem',
                    background: validation.complete ? 'rgba(22,163,74,0.12)' : 'rgba(139,92,246,0.12)',
                    borderBottom: isCollapsed ? 'none' : '1px solid var(--qs-border, rgba(148,163,184,0.22))',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {validation.complete ? (
                      <span
                        title="Variant is complete and valid"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '0.2rem 0.6rem',
                          borderRadius: 999,
                          background: 'rgba(22,163,74,0.24)',
                          border: '1px solid rgba(74,222,128,0.55)',
                          color: '#4ade80',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                        }}
                      >
                        <CheckCircle2 size={14} /> Complete
                      </span>
                    ) : (
                      <span
                        title={`Missing: ${validation.missing.join(', ')}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '0.2rem 0.6rem',
                          borderRadius: 999,
                          background: 'rgba(245,158,11,0.18)',
                          border: '1px solid rgba(251,191,36,0.45)',
                          color: '#fbbf24',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                        }}
                      >
                        Incomplete
                      </span>
                    )}

                    {!group.isStandard && (
                      <span
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 999,
                          background: resolveColorSwatch(group.groupName),
                          border: '2px solid rgba(255,255,255,0.75)',
                          boxShadow: '0 0 0 1px rgba(15,23,42,0.35)',
                          flexShrink: 0,
                        }}
                      />
                    )}
                    {group.isStandard ? (
                      <strong style={{ fontSize: '0.96rem' }}>Standard / No Colour</strong>
                    ) : (
                      <input
                        type="text"
                        aria-label="Colour or design name"
                        value={group.groupName}
                        onChange={(e) => renameColorGroup(group.groupId, e.target.value)}
                        style={{
                          width: 175,
                          padding: '0.28rem 0.55rem',
                          borderRadius: 7,
                          border: '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                          background: 'rgba(15,23,42,0.22)',
                          color: 'inherit',
                          fontWeight: 800,
                          fontSize: '0.92rem',
                        }}
                      />
                    )}
                    <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--qs-text-muted, #cbd5e1)' }}>
                      {group.items.length} {unitMode === 'color_only' ? 'option' : `${activeOptLabel.toLowerCase()}(s)`} ·{' '}
                      <strong style={{ color: groupStock > 0 ? '#4ade80' : '#f87171' }}>{groupStock} in stock</strong>
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="seller-secondary-action"
                      onClick={() =>
                        setCollapsedGroups((prev) => ({ ...prev, [group.groupId]: !prev[group.groupId] }))
                      }
                      style={{ fontSize: '0.73rem', padding: '0.28rem 0.65rem' }}
                    >
                      {isCollapsed ? '✎ Edit' : 'Collapse'}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeColorGroup(group.groupId)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '0.3rem 0.65rem',
                        borderRadius: 8,
                        border: '1px solid rgba(248,113,113,0.4)',
                        background: 'rgba(220,38,38,0.1)',
                        color: '#f87171',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <Trash2 size={13} /> Remove
                    </button>
                  </div>
                </div>

                {!validation.complete && (
                  <div style={{ padding: '0.45rem 1rem', background: 'rgba(245,158,11,0.08)', borderBottom: isCollapsed ? 'none' : '1px solid rgba(251,191,36,0.2)', fontSize: '0.74rem', color: '#fbbf24' }}>
                    Complete to verify this variant: <strong>{validation.missing.join(', ')}</strong>
                  </div>
                )}

                {!isCollapsed && (
                  <div style={{ padding: '0.9rem 1rem', display: 'grid', gap: '0.9rem' }}>
                  {/* Colour / Design Specific Photos (Hidden for primary variant in Step 1 since it already uses Step 1's photos right above!) */}
                  {!(stageMode === 'primary' && groupIdx === 0) && (
                  <div style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--qs-text-muted, #cbd5e1)' }}>
                        Photos for <strong>{group.groupName}</strong>{' '}
                        <span style={{ opacity: 0.75 }}>
                          ({group.imageUrls.length > 0 ? `${group.imageUrls.length} uploaded` : `inherits ${commonImageUrls.length} common photo(s)`})
                        </span>
                      </span>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '0.28rem 0.68rem',
                            borderRadius: 8,
                            border: '1px solid var(--qs-border, rgba(148,163,184,0.38))',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          <ImagePlus size={13} />
                          <span>{uploadingGroupId === group.groupId ? 'Uploading…' : '+ Upload Colour Photos'}</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            multiple
                            disabled={uploadingGroupId === group.groupId}
                            onChange={(e) => void handleUploadGroupImages(group, e)}
                            style={{ display: 'none' }}
                          />
                        </label>
                      </div>
                    </div>

                    {group.imageUrls.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {group.imageUrls.map((url, idx) => (
                          <div
                            key={`${url}-${idx}`}
                            style={{ position: 'relative', width: 58, height: 58, borderRadius: 8, overflow: 'hidden', border: idx === 0 ? '2px solid #a78bfa' : '1px solid rgba(148,163,184,0.35)' }}
                          >
                            <img src={resolveProductImageUrl(url)} alt={`${group.groupName} ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            <button
                              type="button"
                              aria-label="Remove colour photo"
                              onClick={() => updateGroupImages(group.groupId, group.imageUrls.filter((_, i) => i !== idx))}
                              style={{ position: 'absolute', top: 2, right: 2, width: 18, height: 18, borderRadius: 999, border: 'none', background: 'rgba(15,23,42,0.85)', color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
                            >
                              <X size={10} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                  </div>
                  )}

                  {/* Independent Size / Unit Picker INSIDE THIS Colour Group */}
                  {unitMode !== 'color_only' && (
                    <div style={{ display: 'grid', gap: 8, padding: '0.75rem', borderRadius: 10, background: 'rgba(15,23,42,0.18)', border: '1px solid var(--qs-border, rgba(148,163,184,0.22))' }}>
                      <div style={{ fontSize: '0.76rem', fontWeight: 700 }}>
                        Tap {activeOptLabel}s available for <span style={{ color: '#c4b5fd' }}>{group.groupName}</span>{' '}
                        <span style={{ fontWeight: 500, opacity: 0.75 }}>(independent of other colours)</span>
                      </div>

                      {groupPresetList.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {groupPresetList.map((presetVal) => {
                            const selected = group.items.some(
                              (it) => getOptionFromVariant(it, activeOptLabel).value.toLowerCase() === presetVal.toLowerCase(),
                            );
                            return (
                              <button
                                key={presetVal}
                                type="button"
                                onClick={() => togglePresetForGroup(group, presetVal)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  padding: '0.3rem 0.7rem',
                                  borderRadius: 8,
                                  fontSize: '0.76rem',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  border: selected ? '1.5px solid #4ade80' : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                                  background: selected ? 'rgba(22,163,74,0.2)' : 'transparent',
                                  color: selected ? '#86efac' : 'inherit',
                                }}
                              >
                                {selected && <Check size={12} />}
                                <span>{presetVal}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          placeholder={`Add custom ${activeOptLabel.toLowerCase()} for ${group.groupName} (${activeModePreset.placeholder})…`}
                          value={customSizeDrafts[group.groupId] ?? ''}
                          onChange={(e) => setCustomSizeDrafts((prev) => ({ ...prev, [group.groupId]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addOptionToGroup(group, customSizeDrafts[group.groupId] ?? '');
                            }
                          }}
                          style={{ flex: '1 1 200px', padding: '0.38rem 0.65rem', borderRadius: 8, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.8rem' }}
                        />
                        <button
                          type="button"
                          className="seller-secondary-action"
                          disabled={!(customSizeDrafts[group.groupId] ?? '').trim()}
                          onClick={() => addOptionToGroup(group, customSizeDrafts[group.groupId] ?? '')}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.76rem', padding: '0.36rem 0.75rem', fontWeight: 700 }}
                        >
                          <Plus size={13} /> Add {activeOptLabel}
                        </button>
                      </div>

                      <div style={{ display: 'grid', gap: 6 }}>
                        <label htmlFor={`bulk-options-${group.groupId}`} style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--qs-text-muted, #cbd5e1)' }}>
                          Add several {activeOptLabel.toLowerCase()}s at once
                        </label>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <textarea
                            id={`bulk-options-${group.groupId}`}
                            aria-label={`Add several ${activeOptLabel.toLowerCase()}s for ${group.groupName}`}
                            rows={2}
                            value={bulkOptionDrafts[group.groupId] ?? ''}
                            onChange={(e) => setBulkOptionDrafts((prev) => ({ ...prev, [group.groupId]: e.target.value }))}
                            placeholder={`For example: ${activeModePreset.presets.slice(0, 3).join(', ') || 'Option 1, Option 2, Option 3'}`}
                            style={{ flex: '1 1 240px', minWidth: 0, padding: '0.38rem 0.65rem', borderRadius: 8, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.8rem', resize: 'vertical' }}
                          />
                          <button
                            type="button"
                            className="seller-secondary-action"
                            disabled={!(bulkOptionDrafts[group.groupId] ?? '').trim()}
                            onClick={() => addMultipleOptionsToGroup(group)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, alignSelf: 'flex-start', fontSize: '0.76rem', padding: '0.36rem 0.75rem', fontWeight: 700 }}
                          >
                            <Plus size={13} /> Add options
                          </button>
                        </div>
                        <small style={{ color: 'var(--qs-text-muted, #94a3b8)', fontSize: '0.7rem' }}>
                          Separate options with commas, semicolons, or new lines. Duplicates are skipped.
                        </small>
                      </div>
                    </div>
                  )}

                  {/* Independent Price, MRP, Stock & SKU Rows for THIS Colour */}
                  {group.items.length === 0 ? (
                    <div style={{ fontSize: '0.79rem', color: '#fbbf24', padding: '0.45rem 0.65rem', borderRadius: 8, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(251,191,36,0.3)' }}>
                      Select at least one {activeOptLabel.toLowerCase()} above for <strong>{group.groupName}</strong> to set its price &amp; stock.
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {/* Live Auto-Apply Quick-Fill for THIS Colour Only (updates rows immediately as you type; never affects other colours) */}
                      {group.items.length > 1 && (
                        <div className="qs-variant-quickfill" style={{ padding: '0.55rem 0.7rem', borderRadius: 9, background: 'rgba(139,92,246,0.09)', border: '1px solid rgba(167,139,250,0.25)', fontSize: '0.74rem' }}>
                          <span className="qs-variant-quickfill-title" style={{ fontWeight: 700, color: '#c4b5fd' }}>Set all {group.groupName} rows:</span>
                          <div className="qs-variant-quickfill-inputs">
                            <input
                              type="number"
                              min="1"
                              placeholder="Price ₹"
                              value={quickFillByGroup[group.groupId]?.price ?? ''}
                              onChange={(e) => updateQuickFillField(group.groupId, 'price', e.target.value)}
                              style={{ padding: '0.26rem 0.45rem', borderRadius: 6, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.76rem' }}
                            />
                            <input
                              type="number"
                              min="1"
                              placeholder="MRP ₹"
                              value={quickFillByGroup[group.groupId]?.mrp ?? ''}
                              onChange={(e) => updateQuickFillField(group.groupId, 'mrp', e.target.value)}
                              style={{ padding: '0.26rem 0.45rem', borderRadius: 6, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.76rem' }}
                            />
                            <input
                              type="number"
                              min="0"
                              step="1"
                              placeholder="Stock"
                              value={quickFillByGroup[group.groupId]?.stock ?? ''}
                              onChange={(e) => updateQuickFillField(group.groupId, 'stock', e.target.value)}
                              style={{ padding: '0.26rem 0.45rem', borderRadius: 6, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.76rem' }}
                            />
                          </div>
                          <span style={{ fontSize: '0.7rem', color: 'var(--qs-text-muted, #94a3b8)' }}>
                            Auto-applies live (edit any row below individually)
                          </span>
                        </div>
                      )}
                    <div className="qs-variant-table-wrap" style={{ overflowX: 'auto' }}>
                      <table className="qs-variant-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                        <thead>
                          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--qs-border, rgba(148,163,184,0.28))', color: 'var(--qs-text-muted, #94a3b8)', fontSize: '0.72rem', textTransform: 'uppercase' }}>
                            <th style={{ padding: '0.45rem 0.4rem' }}>{unitMode === 'color_only' ? 'Colour / Design' : activeOptLabel}</th>
                            <th style={{ padding: '0.45rem 0.4rem', width: 105 }}>Price (₹) *</th>
                            <th style={{ padding: '0.45rem 0.4rem', width: 95 }}>MRP (₹)</th>
                            <th style={{ padding: '0.45rem 0.4rem', width: 105 }}>Stock Qty *</th>
                            <th style={{ padding: '0.45rem 0.4rem', minWidth: 135 }}>SKU</th>
                            <th style={{ padding: '0.45rem 0.4rem', width: 115, textAlign: 'right' }}>Status / Remove</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.items.map((item) => {
                            const opt = getOptionFromVariant(item, activeOptLabel);
                            const skuDup = Boolean(item.sku.trim() && duplicateSkuSet.has(item.sku.trim().toLowerCase()));
                            const stockNum = Number(item.stock) || 0;
                            return (
                              <tr
                                key={item.id}
                                onClick={() => onActivePreviewVariantId?.(item.id)}
                                style={{
                                  borderBottom: '1px solid var(--qs-border, rgba(148,163,184,0.16))',
                                  opacity: item.isAvailable ? 1 : 0.55,
                                }}
                              >
                                <td data-label={unitMode === 'color_only' ? 'Colour / Design' : activeOptLabel} style={{ padding: '0.5rem 0.4rem', fontWeight: 800 }}>
                                  <span style={{ display: 'inline-block', padding: '0.2rem 0.55rem', borderRadius: 6, background: 'rgba(139,92,246,0.18)', border: '1px solid rgba(167,139,250,0.35)' }}>
                                    {unitMode === 'color_only' ? group.groupName : (opt.value || 'Standard')}
                                  </span>
                                  {stockNum === 0 && (
                                    <span style={{ display: 'block', fontSize: '0.67rem', color: '#f87171', marginTop: 2 }}>
                                      Out of Stock
                                    </span>
                                  )}
                                </td>
                                <td data-label="Price (₹) *" style={{ padding: '0.5rem 0.4rem' }}>
                                  <input
                                    type="number"
                                    min="1"
                                    step="0.01"
                                    aria-label="Selling price in rupees"
                                    value={item.priceRupees}
                                    onChange={(e) => updateVariant(item.id, { priceRupees: e.target.value })}
                                    placeholder="e.g. 800"
                                    className="qs-variant-num-input"
                                    style={{
                                      width: 92,
                                      padding: '0.34rem 0.5rem',
                                      borderRadius: 7,
                                      border: !item.priceRupees.trim() || Number(item.priceRupees) < 1
                                        ? '1.5px solid rgba(251,191,36,0.75)'
                                        : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                                      background: 'transparent',
                                      color: 'inherit',
                                      fontWeight: 700,
                                    }}
                                  />
                                </td>
                                <td data-label="MRP (₹)" style={{ padding: '0.5rem 0.4rem' }}>
                                  <input
                                    type="number"
                                    min="1"
                                    step="0.01"
                                    aria-label="MRP in rupees"
                                    value={item.mrpRupees}
                                    onChange={(e) => updateVariant(item.id, { mrpRupees: e.target.value })}
                                    placeholder="Opt."
                                    className="qs-variant-num-input"
                                    style={{ width: 84, padding: '0.34rem 0.5rem', borderRadius: 7, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit' }}
                                  />
                                </td>
                                <td data-label="Stock Qty *" style={{ padding: '0.5rem 0.4rem' }}>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    aria-label="Stock quantity"
                                    value={item.stock}
                                    onChange={(e) => updateVariant(item.id, { stock: e.target.value })}
                                    placeholder="e.g. 10"
                                    className="qs-variant-num-input"
                                    style={{
                                      width: 82,
                                      padding: '0.34rem 0.5rem',
                                      borderRadius: 7,
                                      border: item.stock.trim() === ''
                                        ? '1.5px solid rgba(251,191,36,0.75)'
                                        : stockNum === 0
                                          ? '1px solid rgba(248,113,113,0.55)'
                                          : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                                      background: 'transparent',
                                      color: 'inherit',
                                      fontWeight: 700,
                                    }}
                                  />
                                </td>
                                <td data-label="SKU" style={{ padding: '0.5rem 0.4rem' }}>
                                  {(() => {
                                    const isRowSkuLocked = Boolean(lockExistingSkus && item._id && item.sku.trim());
                                    return (
                                      <>
                                        <input
                                          type="text"
                                          maxLength={80}
                                          aria-label="Variant SKU"
                                          value={item.sku}
                                          readOnly={isRowSkuLocked}
                                          title={isRowSkuLocked ? 'Permanent SKU — locked after submission so orders, search & returns stay accurate' : undefined}
                                          onChange={(e) => {
                                            if (!isRowSkuLocked) updateVariant(item.id, { sku: e.target.value });
                                          }}
                                          style={{
                                            width: '100%',
                                            minWidth: 120,
                                            padding: '0.34rem 0.5rem',
                                            borderRadius: 7,
                                            border: skuDup ? '1.5px solid #ef4444' : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                                            background: isRowSkuLocked ? 'rgba(139,92,246,0.08)' : 'transparent',
                                            color: 'inherit',
                                            opacity: isRowSkuLocked ? 0.78 : 1,
                                            cursor: isRowSkuLocked ? 'not-allowed' : 'text',
                                            fontFamily: 'monospace',
                                            fontSize: '0.75rem',
                                          }}
                                        />
                                        {isRowSkuLocked && (
                                          <small style={{ display: 'block', color: 'var(--qs-text-muted, #94a3b8)', fontSize: '0.65rem', marginTop: 2 }}>
                                            🔒 Permanent SKU
                                          </small>
                                        )}
                                        {skuDup && <small style={{ color: '#f87171', fontSize: '0.67rem' }}>Duplicate SKU</small>}
                                      </>
                                    );
                                  })()}
                                </td>
                                <td data-label="Status / Action" style={{ padding: '0.5rem 0.4rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                    <button
                                      type="button"
                                      onClick={() => updateVariant(item.id, { isAvailable: !item.isAvailable })}
                                      style={{
                                        padding: '0.24rem 0.55rem',
                                        borderRadius: 999,
                                        fontSize: '0.7rem',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        border: item.isAvailable ? '1px solid rgba(74,222,128,0.5)' : '1px solid rgba(148,163,184,0.4)',
                                        background: item.isAvailable ? 'rgba(22,163,74,0.2)' : 'rgba(148,163,184,0.15)',
                                        color: item.isAvailable ? '#86efac' : '#94a3b8',
                                      }}
                                    >
                                      {item.isAvailable ? 'Active' : 'Off'}
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Remove combination"
                                      onClick={() => removeVariant(group, item.id)}
                                      style={{
                                        padding: '0.26rem 0.42rem',
                                        borderRadius: 7,
                                        border: '1px solid rgba(248,113,113,0.4)',
                                        background: 'transparent',
                                        color: '#f87171',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                      }}
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </div>
                  )}
                </div>
                )}
              </div>
            );
          })}

          {/* PART D: FINISH CURRENT VARIANT FIRST -> THEN + ADD ANOTHER VARIANT (Only in Additional / All mode) */}
          {stageMode !== 'primary' && (() => {
            const incompleteGroup = groups.find((g) => !getGroupValidation(g).complete);
            if (incompleteGroup) {
              return (
                <div style={{ padding: '0.75rem 1rem', borderRadius: 12, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(251,191,36,0.38)', color: '#fbbf24', fontSize: '0.82rem', fontWeight: 600 }}>
                  First complete all details (sizes/units, Price &amp; Stock) for <strong>{incompleteGroup.groupName}</strong> until it shows <strong>✓ Complete</strong> — then you can add more colours/variants.
                </div>
              );
            }
            if (!showAddGroupPanel) {
              return (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddGroupPanel(true);
                    window.setTimeout(() => {
                      document.getElementById('seller-add-another-variant-picker')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 40);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    padding: '0.82rem 1.2rem',
                    borderRadius: 12,
                    border: '1.5px dashed rgba(111,220,226,0.75)',
                    background: 'rgba(111,220,226,0.1)',
                    color: '#a7f3d0',
                    fontSize: '0.88rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  <Plus size={17} /> + Add Another Variant (Next Colour / Design)
                </button>
              );
            }
            return (
              <div
                id="seller-add-another-variant-picker"
                style={{ padding: '0.95rem 1rem', borderRadius: 12, border: '1.5px solid rgba(111,220,226,0.55)', background: 'var(--qs-surface-subtle, rgba(15,23,42,0.28))', display: 'grid', gap: '0.75rem' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong style={{ fontSize: '0.88rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Palette size={15} />
                      Add Another Variant (Colour / Pattern / Design)
                    </strong>
                    <small style={{ display: 'block', color: 'var(--qs-text-muted, #94a3b8)', marginTop: 2 }}>
                      Choose the next colour/design. It will have its own separate photos, sizes/units, prices, and stock.
                    </small>
                  </div>
                  <button
                    type="button"
                    className="seller-secondary-action"
                    onClick={() => setShowAddGroupPanel(false)}
                    style={{ fontSize: '0.74rem', padding: '0.28rem 0.65rem' }}
                  >
                    Cancel
                  </button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {COLOR_PRESETS.map((c) => {
                    const added = groups.some((g) => g.groupName.toLowerCase() === c.name.toLowerCase());
                    return (
                      <button
                        key={c.name}
                        type="button"
                        disabled={added}
                        onClick={() => addColorGroup(c.name)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '0.3rem 0.68rem',
                          borderRadius: 999,
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          cursor: added ? 'default' : 'pointer',
                          border: added ? '1px solid rgba(167,139,250,0.5)' : '1px solid var(--qs-border, rgba(148,163,184,0.35))',
                          background: added ? 'rgba(139,92,246,0.18)' : 'transparent',
                          color: 'inherit',
                          opacity: added ? 0.5 : 1,
                        }}
                      >
                        <span style={{ width: 12, height: 12, borderRadius: 999, background: c.swatch, border: '1px solid rgba(148,163,184,0.55)', flexShrink: 0 }} />
                        <span>{added ? `✓ ${c.name}` : `+ ${c.name}`}</span>
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    placeholder="Or type any custom colour / pattern / design (e.g. Blue Striped, Floral Pink)…"
                    value={newColorDraft}
                    onChange={(e) => setNewColorDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addColorGroup(newColorDraft);
                      }
                    }}
                    style={{ flex: '1 1 240px', padding: '0.52rem 0.78rem', borderRadius: 9, border: '1px solid var(--qs-border, rgba(148,163,184,0.35))', background: 'transparent', color: 'inherit', fontSize: '0.84rem' }}
                  />
                  <button
                    type="button"
                    disabled={!newColorDraft.trim()}
                    onClick={() => addColorGroup(newColorDraft)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '0.5rem 1rem',
                      borderRadius: 9,
                      border: 'none',
                      background: newColorDraft.trim()
                        ? 'linear-gradient(135deg, #6FDCE2 0%, #8EE3B6 55%, #E9E27B 100%)'
                        : 'rgba(148,163,184,0.2)',
                      color: newColorDraft.trim() ? '#0f172a' : 'inherit',
                      fontWeight: 800,
                      fontSize: '0.82rem',
                      cursor: newColorDraft.trim() ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <Plus size={15} /> Add Variant
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
