export type Role = 'customer' | 'staff' | 'admin' | 'city_admin' | 'seller' | 'delivery_partner' | 'super_admin';

export interface CustomerBankAccount {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  upiId?: string;
  linkedAt?: string;
  verified: boolean;
}

export interface PreDispatchInspection {
  imageUrls: string[];
  inspectionNote?: string;
  uploadedBy?: string;
  uploadedAt?: string;
}

export interface SuperAdminBankAccountDetails {
  accountHolderName: string;
  accountNumber?: string | null;
  accountNumberMasked: string;
  ifscCode: string;
  bankName: string;
  upiId?: string;
  isPending?: boolean;
  verified?: boolean;
}

export interface ReturnRefundCalculation {
  fault: 'customer' | 'seller';
  eligibleAmountPaise: number;
  pickupFeePaise: number;
  quickyCommissionPaise: number;
  deductionAmountPaise: number;
  refundAmountPaise: number;
  sellerBearsFeePaise: number;
  distanceKm: number;
}

export type ReturnReasonCode =
  | 'damaged'
  | 'defective'
  | 'wrong_item'
  | 'expired'
  | 'missing_quantity'
  | 'materially_different'
  | 'box_mutilated'
  | 'changed_mind'
  | 'size_fit'
  | 'other';

export type ReturnFaultAttribution =
  | 'seller_fault'
  | 'customer_fault'
  | 'delivery_partner_fault'
  | 'no_fault';

export interface OrderReturnRequest {
  _id?: string;
  returnRequestId?: string;
  orderItemId?: string;
  subOrderId?: string;
  productId?: string;
  variantId?: string;
  sellerId?: string;
  sellerName?: string;
  productName?: string;
  imageUrl?: string;
  variantAttributes?: Record<string, string>;
  quantity?: number;
  unitPricePaise?: number;
  eligibleAmountPaise?: number;
  returnAllowedSnapshot?: boolean;
  requestType?: 'return' | 'complaint';
  auditHistory?: Array<{
    status: string;
    changedAt: string;
    actorType?: 'user' | 'system';
    note?: string;
  }>;
  status:
    | 'requested'
    | 'cancelled'
    | 'rejected'
    | 'accepted'
    | 'partner_assigned'
    | 'picked_up'
    | 'hub_pending'
    | 'delivered_to_seller'
    | 'seller_refused'
    | 'ready_for_refund'
    | 'refund_completed';
  pickupTimingWindow?: 'same_day' | 'evening_conditional_next_day' | 'next_day';
  pickupTimingMessage?: string;
  sellerReceiptConfirmed?: boolean;
  sellerReceiptConfirmedAt?: string;
  sellerRefused?: boolean;
  sellerRefusalReason?: string;
  sellerRefusedAt?: string;
  reasonCode: ReturnReasonCode;
  reasonText: string;
  boxConditionImages: string[];
  productFaultImages: string[];
  requestedBy?: string;
  requestedAt: string;
  arbitration?: {
    decision?: 'approved' | 'rejected';
    faultAttribution?: ReturnFaultAttribution;
    penaltyAmountPaise?: number;
    penaltyPartyId?: string;
    penaltyLedgerId?: string;
    reviewNote?: string;
    reviewedBy?: string;
    reviewedAt?: string;
  };
  reverseDeliveryPartner?: {
    userId?: string;
    name?: string;
    phoneE164?: string;
    distanceKm?: number;
    latitude?: number;
    longitude?: number;
    assignedAt?: string;
    pickedUpAt?: string;
    deliveredToSellerAt?: string;
  };
  escalatedToSuperAdminBy?: string;
  escalatedToSuperAdminAt?: string;
  refund?: {
    refundAmountPaise?: number;
    deductionAmountPaise?: number;
    deductionNote?: string;
    bankAccountHolderName?: string;
    bankAccountNumberMasked?: string;
    bankName?: string;
    ifscCode?: string;
    upiId?: string;
    transactionReference?: string;
    processedBy?: string;
    processedAt?: string;
  };
}

export type DeliveryStatus =
  | 'UNASSIGNED'
  | 'ASSIGNED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERY_FAILED'
  | 'ESCALATED_TO_ADMIN'
  | 'DELIVERED'
  | 'RETURN_TO_ORIGIN';

export type DeliveryExceptionReasonCode =
  | 'CUSTOMER_UNAVAILABLE'
  | 'INCORRECT_ADDRESS'
  | 'CUSTOMER_REFUSED'
  | 'RIDER_VEHICLE_ISSUE'
  | 'WEATHER_OR_ROAD_BLOCK'
  | 'RIDER_EMERGENCY'
  | 'OTHER';

export type RiderRequestedAction = 'RETRY_LATER' | 'UNASSIGN_ME' | 'CANCEL_ORDER';

export type AdminResolutionAction =
  | 'REASSIGN_SAME_RIDER'
  | 'REASSIGN_NEW_RIDER'
  | 'RESCHEDULE_LATER'
  | 'TRIGGER_RTO';

export interface DeliveryException {
  attemptedAt: string;
  riderId?: string;
  reasonCode: DeliveryExceptionReasonCode;
  reasonNotes?: string;
  proofImageUrl?: string;
  riderRequestedAction: RiderRequestedAction;
}

export interface AdminResolution {
  resolvedBy?: string;
  resolvedAt: string;
  action: AdminResolutionAction;
  adminNotes?: string;
}

export interface PenaltyLedgerEntry {
  _id: string;
  orderId: string;
  orderReference: string;
  city?: string;
  partyType?: 'seller' | 'delivery_partner';
  partyId?: string;
  partyName?: string;
  penaltyAmountPaise: number;
  reason: string;
  faultType?: 'seller_fault' | 'delivery_partner_fault';
  cityAdminId?: string;
  settlementStatus: 'SELLER_PENALTY_PENDING' | 'DELIVERY_PARTNER_PENALTY_PENDING' | 'SETTLED' | 'WAIVED';
  createdAt: string;
  settledAt?: string;
}

export interface SellerStatutoryTaxSummary {
  fyLabel: string;
  taxProfile: 'GST_REGISTERED' | 'NON_GST_ENROLMENT';
  hasGst: boolean;
  gstin?: string;
  enrolmentId?: string;
  panNumber: string;
  stateCode: string;
  fyGrossSalesPaise: number;
  fiveLakhThresholdPaise: number;
  exceeds5LakhThreshold: boolean;
  thresholdProgressPercent: number;
  remainingBeforeTdsPaise: number;
  taxableSalesPaise: number;
  tcsRatePercent: number;
  tcsCgstPaise: number;
  tcsSgstPaise: number;
  tcsTotalPaise: number;
  tdsRatePercent: number;
  tds194OPaise: number;
  govtReportingFormTcs: string;
  govtReportingFormTds: string;
}

export interface SellerSettlementsResponse {
  monthLabel: string;
  grossMonthlyPayoutPaise: number;
  grossSalesBeforeReturnsPaise?: number;
  returnedGrossPaise?: number;
  heldReturnGrossPaise?: number;
  commissionPaise?: number;
  returnAdjustmentsPaise?: number;
  negativeCarryForwardPaise?: number;
  tcsGstPaise?: number;
  tcsCgstPaise?: number;
  tcsSgstPaise?: number;
  tds194OPaise?: number;
  totalPenaltyDeductionsPaise: number;
  alreadyDisbursedPaise?: number;
  netSettlementPaise: number;
  completedOrdersCount: number;
  statutoryTaxLedger?: SellerStatutoryTaxSummary;
  payoutHistory?: Array<{
    _id: string;
    payoutReference: string;
    netPaidPaise: number;
    paymentMethod: string;
    utrReference: string;
    disbursedAt: string;
    status: string;
  }>;
  orderLedger?: Array<{
    orderId: string;
    orderReference: string;
    createdAt: string;
    productSummary: string;
    grossPaise: number;
    commissionPaise: number;
    tcsPaise: number;
    tdsPaise: number;
    netPaise: number;
  }>;
  penalties: PenaltyLedgerEntry[];
}

export interface PartnerSettlementsResponse {
  monthLabel: string;
  completedDeliveriesCount: number;
  grossDeliveryEarningsPaise: number;
  totalPenaltyDeductionsPaise: number;
  alreadyDisbursedPaise?: number;
  netSettlementPaise: number;
  payoutHistory?: Array<{
    _id: string;
    payoutReference: string;
    netPaidPaise: number;
    paymentMethod: string;
    utrReference: string;
    disbursedAt: string;
    status: string;
  }>;
  completedTrips: Array<{
    orderId: string;
    orderReference: string;
    fulfilmentStatus: string;
    payoutPaise: number;
    completedAt: string;
  }>;
  penalties: PenaltyLedgerEntry[];
}

export interface SuperAdminSettlementsLedgerResponse {
  monthLabel: string;
  summary: {
    grossSalesPaise: number;
    returnedSalesPaise?: number;
    platformCommissionsPaise: number;
    productCommissionsPaise?: number;
    deliveryMarginPaise?: number;
    deliveryMarginRawPaise?: number;
    returnCommissionPaise?: number;
    penaltyIncomePaise?: number;
    quickyGrossRevenuePaise?: number;
    activePenaltiesPaise: number;
    settledPenaltiesPaise: number;
    totalPenaltiesPaise: number;
    pendingRefundsCount: number;
    pendingRefundsAmountPaise?: number;
    totalRefundsDisbursedPaise: number;
    finalNetPayoutsPaise: number;
  };
  pendingRefundOrders: Array<{
    _id: string;
    returnId?: string;
    returnRequestId?: string;
    orderReference: string;
    customerId?: string;
    customerName: string;
    customerPhoneE164?: string;
    subtotalPaise?: number;
    deliveryFeePaise?: number;
    totalPaise: number;
    fulfilmentStatus: string;
    paymentMethod: string;
    paymentStatus?: string;
    refundCalculation?: ReturnRefundCalculation;
    bankAccount?: SuperAdminBankAccountDetails;
    returnRequest?: OrderReturnRequest;
    updatedAt?: string;
  }>;
  completedRefundOrders: Array<{
    _id: string;
    returnId?: string;
    returnRequestId?: string;
    orderReference: string;
    customerId?: string;
    customerName: string;
    customerPhoneE164?: string;
    totalPaise: number;
    fulfilmentStatus: string;
    paymentMethod?: string;
    refundCalculation?: ReturnRefundCalculation;
    bankAccount?: SuperAdminBankAccountDetails;
    refund?: OrderReturnRequest['refund'];
    returnRequest?: OrderReturnRequest;
    updatedAt?: string;
  }>;
  penaltyLedger: PenaltyLedgerEntry[];
  sellerSettlements: Array<{
    sellerId: string;
    sellerName: string;
    phoneE164: string;
    city: string;
    grossMonthlyPayoutPaise: number;
    platformCommissionPaise: number;
    returnAdjustmentsPaise?: number;
    penaltyDeductionsPaise: number;
    alreadyDisbursedPaise?: number;
    netSettlementPaise: number;
    bankAccount?: SuperAdminBankAccountDetails;
    penalties: PenaltyLedgerEntry[];
  }>;
  deliveryPartnerSettlements: Array<{
    partnerId: string;
    partnerName: string;
    phoneE164: string;
    city: string;
    tripsCount: number;
    grossDeliveryEarningsPaise: number;
    penaltyDeductionsPaise: number;
    alreadyDisbursedPaise?: number;
    netSettlementPaise: number;
    bankAccount?: SuperAdminBankAccountDetails;
    penalties: PenaltyLedgerEntry[];
  }>;
  cityAdminSettlements?: Array<{
    cityAdminId: string;
    cityAdminName: string;
    phoneE164: string;
    city: string;
    eligibleDays: number;
    baseRemunerationPaise: number;
    ratingStars: number | null;
    ratingLocked: boolean;
    incentivePercent: number;
    incentivePaise: number;
    totalRemunerationPaise: number;
    alreadyDisbursedPaise: number;
    netSettlementPaise: number;
    bankAccount: SuperAdminBankAccountDetails;
  }>;
}

export interface User {
  id: string;
  _id?: string;
  createdAt?: string;
  phone?: string;
  phoneE164?: string;
  phoneVerified?: boolean;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  gender?: 'female' | 'male' | 'non_binary' | 'prefer_not_to_say';
  dateOfBirth?: string;
  profilePhotoUrl?: string;
  role: Role;
  assignedCity?: string;
  serviceableLocalities?: string[];
  status?: 'active' | 'disabled';
  deliveryPartnerSuspended?: boolean;
  adminStatusLock?: {
    state?: 'unavailable' | 'suspended' | 'deactivated';
    reason?: string;
    lockedAt?: string;
  };
  isOnline?: boolean;
  availabilityStatus?: 'available' | 'busy' | 'offline';
  currentLocation?: {
    latitude: number;
    longitude: number;
    updatedAt?: string;
  };
  savedAddresses?: Address[];
  bankAccount?: CustomerBankAccount;
  profileCompleted?: boolean;
  notificationPrefs?: {
    orderUpdates: boolean;
    promotions: boolean;
  };
  savedProductIds?: string[];
  residentialAddress?: string;
  aadhaarNumber?: string;
  compensationRate?: string;
  payerText?: string;
  shgName?: string;
  shgLeaderName?: string;
  shgCode?: string;
  category?: string;
  grossSalesPaise?: number;
  commissionDeductionsPaise?: number;
  returnAdjustmentsPaise?: number;
  penaltyDeductionsPaise?: number;
  alreadyDisbursedPaise?: number;
  netLockedPayablePaise?: number;
  resolvedBankAccount?: SuperAdminBankAccountDetails;
  remunerationSummary?: {
    dailyRatePaise: number;
    eligibleDays: number;
    baseRemunerationPaise: number;
    ratingStars: number | null;
    ratingLocked: boolean;
    incentivePercent: number;
    incentivePaise: number;
    totalRemunerationPaise: number;
    alreadyDisbursedPaise: number;
    netLockedPayablePaise: number;
    cycleStart?: string;
    cycleEnd?: string;
  };
  refundSummary?: {
    pendingRefundCount: number;
    pendingRefundPaise: number;
    completedRefundPaise: number;
  };
  earningsSummary?: {
    tripsCompleted: number;
    grossEarningsPaise: number;
    penaltyDeductionsPaise?: number;
    alreadyDisbursedPaise: number;
    netLockedPayablePaise: number;
  };
  sellerProfile?: SellerRecord;
  statutoryTax?: SellerStatutoryTaxSummary;
}

export interface PartnerProfile {
  _id: string;
  name: string;
  phoneE164: string;
  email?: string;
  assignedCity: string;
  serviceableLocalities: string[];
  isOnline: boolean;
  availabilityStatus: 'available' | 'busy' | 'offline';
  activeOrderCount: number;
  unremittedCashPaise?: number;
  grossEarningsPaise?: number;
  alreadyDisbursedPaise?: number;
  pendingPayoutPaise?: number;
  remittancePin?: string;
  remittancePinExpiresAt?: string;
  expiresInSeconds?: number;
  exceedsCodThreshold?: boolean;
  currentLocation: {
    latitude: number;
    longitude: number;
    updatedAt?: string;
  };
  onboardingDetails?: {
    verificationStatus: string;
    dateOfBirth: string;
    gender: string;
    selfieUrl: string;
    residentialAddress: string;
    state: string;
    pincode: string;
    identityDocType: string;
    identityDocNumberMasked: string;
    addressProofType: string;
    vehicleType: string;
    vehicleRcNumber: string;
    dlNumber: string;
    dlExpiryDate: string;
    bankDetails: {
      accountHolderName: string;
      bankName: string;
      accountNumberMasked: string;
      ifscCode: string;
      isVerified: boolean;
    };
    emergencyContactName: string;
    emergencyContactRel: string;
    emergencyContactPhone: string;
  } | null;
}

export interface SellerPickupSnapshot {
  sellerId?: string;
  sellerName: string;
  ownerName?: string;
  phoneE164?: string;
  address: string;
  locality?: string;
  city?: string;
  pincode?: string;
  latitude: number;
  longitude: number;
  hasGst?: boolean;
  taxType?: 'GSTIN' | 'ENROLMENT_ID' | 'UIN';
  gstin?: string;
  enrolmentId?: string;
  panNumber?: string;
}

export interface PickupStop {
  stopIndex: number;
  sellerId?: string;
  sellerName: string;
  ownerName?: string;
  phoneE164?: string;
  address: string;
  locality?: string;
  city?: string;
  pincode?: string;
  latitude: number;
  longitude: number;
  items?: Array<{
    itemId?: string;
    productId?: string;
    variantId?: string;
    sku?: string;
    imageUrl?: string;
    variantAttributes?: Record<string, string>;
    productName: string;
    quantity: number;
  }>;
  pickedUp?: boolean;
  pickedUpAt?: string;
}

export interface Address {
  id?: string;
  _id?: string;
  label?: string;
  isDefault?: boolean;
  name: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  houseNumber?: string;
  street?: string;
  area?: string;
  landmark?: string;
  villageOrCity?: string;
  district?: string;
  formattedAddress?: string;
  latitude?: number;
  longitude?: number;
  locationAccuracyMeters?: number;
  deliveryInstructions?: string;
}

export interface AddressSuggestion {
  formattedAddress: string;
  houseNumber?: string;
  street?: string;
  area?: string;
  villageOrCity?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  latitude: number;
  longitude: number;
}

export interface Variant {
  _id: string;
  colorGroupId?: string | null;
  colorGroupName?: string | null;
  optionLabel?: string | null;
  optionValue?: string | null;
  sku?: string;
  attributes: Record<string, string>;
  stock: number;
  reservedStock?: number;
  pricePaise?: number;
  mrpPaise?: number;
  imageUrls?: string[];
  isAvailable?: boolean;
}

export interface VariationAttribute {
  name: string;
  values: string[];
}

export interface ShippingDimensionsCm {
  length?: number | null;
  width?: number | null;
  height?: number | null;
}

export interface BulkImportIssue {
  rowNumber: number;
  productGroupId?: string | null;
  productName?: string | null;
  sku?: string | null;
  severity: 'error' | 'warning' | 'duplicate';
  field?: string | null;
  reasonCode?: string | null;
  message: string;
  howToFix?: string | null;
}

export interface BulkProductPreviewResponse {
  importId: string;
  importType: 'products';
  fileName: string;
  zipFileName?: string | null;
  totalRows: number;
  totalProducts: number;
  totalVariants: number;
  validRows: number;
  failedRows: number;
  warningsCount: number;
  duplicateCount: number;
  issues: BulkImportIssue[];
  groups: Array<{
    productGroupId: string;
    name: string;
    categoryName: string;
    subcategoryName: string;
    brand: string;
    masterSku: string;
    pricePaise: number;
    useVariantPricing: boolean;
    variationAttributes: VariationAttribute[];
    commonImageCount: number;
    uniqueImageCount?: number;
    commonImageUrls: string[];
    variantCount: number;
    totalStock: number;
    canSubmitForReview: boolean;
    draftReasons?: string[];
    variants: Array<{
      rowNumber: number;
      sku: string;
      attributes: Record<string, string>;
      pricePaise: number;
      mrpPaise?: number;
      stock: number;
      isAvailable: boolean;
      imageCount: number;
      previewImageUrl: string | null;
    }>;
  }>;
}

export interface BulkInventoryPreviewResponse {
  importId: string;
  importType: 'inventory';
  stockUpdateMode: 'replace' | 'add';
  fileName: string;
  totalRows: number;
  validRows: number;
  failedRows: number;
  warningsCount: number;
  duplicateCount: number;
  issues: BulkImportIssue[];
  updates: Array<{
    rowNumber: number;
    productId: string;
    productName: string;
    variantId?: string;
    variantLabel?: string;
    sku: string;
    currentStock: number;
    newStock: number;
    stockDelta: number;
    currentPricePaise: number;
    newPricePaise: number;
    currentMrpPaise?: number;
    newMrpPaise?: number;
    priceChanged: boolean;
    stockChanged: boolean;
  }>;
}

export interface BulkImportRecord {
  _id: string;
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
  issues: BulkImportIssue[];
  createdAt: string;
  completedAt?: string | null;
}

export interface BulkConfirmResponse {
  importId: string;
  importType: 'products' | 'inventory';
  status: string;
  stockUpdateMode?: 'replace' | 'add' | null;
  publishMode?: 'draft' | 'submit_for_review' | null;
  totalProducts: number;
  totalVariants: number;
  successfulRows: number;
  failedRows: number;
  warningsCount: number;
  reportRows: Array<Record<string, unknown>>;
}

export interface HydratedCartLine {
  productId: string;
  variantId: string | null;
  colorGroupId?: string | null;
  colorGroupName?: string | null;
  optionValue?: string | null;
  variantSku: string | null;
  variantAttributes: Record<string, string>;
  sellerId: string | null;
  shopName: string;
  productName: string;
  slug: string;
  imageUrl: string | null;
  quantity: number;
  addedUnitPricePaise: number;
  currentUnitPricePaise: number;
  lineTotalPaise: number;
  priceChanged: boolean;
  priceIncreased: boolean;
  priceDeltaPaise: number;
  availableStock: number;
  isOutOfStock: boolean;
  isUnavailable: boolean;
  isShopOpen: boolean;
  nextOpenTime: string | null;
  effectiveMinQuantity: number;
  meetsMinSubtotal: boolean;
  shopLatitude: number | null;
  shopLongitude: number | null;
  blockerReason: string | null;
}

export interface HydratedCart {
  items: HydratedCartLine[];
  itemsSubtotalPaise: number;
  distinctSellerCount: number;
  hasPriceIncrease: boolean;
  priceIncreasedItems: HydratedCartLine[];
  blockers: Array<{ productId: string; productName: string; code: string; message: string }>;
  canCheckout: boolean;
  minLineSubtotalPaise: number;
}

export interface DeliveryCalculationSuccess {
  status: 'calculated';
  farthestShopDistanceKm: number;
  farthestShopName: string | null;
  shopCount: number;
  applicableSlabLabel: string;
  applicableSlabType: 'base' | 'additional';
  customerDeliveryFeePaise: number;
  configVersion: number | null;
  calculatedAt: string;
}

export interface DeliveryCalculationError {
  status: 'error';
  code: string;
  message: string;
}

export type DeliveryCalculationQuote = DeliveryCalculationSuccess | DeliveryCalculationError;

export interface HydratedCartQuote extends HydratedCart {
  farthestShopDistanceKm: number | null;
  deliveryFeePaise: number | null;
  totalPaise: number | null;
  deliveryCalculation: DeliveryCalculationQuote;
}

export interface CustomerNotificationItem {
  id: string;
  category: 'order' | 'delivery' | 'return' | 'refund' | 'shop' | 'system';
  title: string;
  body: string;
  orderId: string | null;
  orderReference: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface CustomerNotificationsResponse {
  items: CustomerNotificationItem[];
  unreadCount: number;
  windowDays: number;
}

export interface PublicShop {
  sellerId: string;
  shopName: string;
  category: string;
  locality: string;
  city: string;
  distanceKm: number | null;
  isShopOpen: boolean;
  nextOpenTime: string | null;
  operatingHoursLabel: string;
  closedReason?: string | null;
  productCount: number;
  imageUrl: string | null;
}

export interface Product {
  _id: string;
  productId?: string;
  id?: string;
  productGroupId?: string | null;
  status?: 'draft' | 'active' | 'inactive' | 'archived';
  variationAttributes?: VariationAttribute[];
  useVariantPricing?: boolean;
  shippingWeightGrams?: number | null;
  shippingDimensionsCm?: ShippingDimensionsCm | null;
  sellerId?: string | null;
  sellerName?: string | null;
  shopName?: string | null;
  shopLocality?: string | null;
  shopCity?: string | null;
  distanceKm?: number | null;
  isShopOpen?: boolean;
  nextOpenTime?: string | null;
  operatingHoursLabel?: string;
  shopClosedReason?: string;
  totalStock?: number;
  isOutOfStock?: boolean;
  effectiveMinQuantity?: number;
  brand?: string;
  specifications?: Record<string, string>;
  name: string;
  slug: string;
  description: string;
  category: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  productType: string;
  isFoodProduct: boolean;
  classificationStatus: 'classified' | 'needs_review';
  classificationNote?: string;
  approvalStatus: 'pending' | 'correction_required' | 'approved' | 'rejected';
  correctionReason?: string | null;
  cityAdminFlags?: Array<{
    _id: string;
    reason: string;
    status: 'open' | 'resolved';
    createdAt: string;
  }>;
  foodComplianceStatus: 'not_required' | 'pending' | 'verified';
  fssaiNumber?: string | null;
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
    taxableValuePaise: number;
    productGstPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    commissionRatePercent: number;
    commissionPaise: number;
    commissionGstPaise: number;
    tcsGstPaise: number;
    tdsPaise: number;
    netBankPayoutPaise: number;
    sellerTaxProfile: string;
    calculatedAt: string;
  };
  imageUrls: string[];
  stock: number;
  lowStockThreshold: number;
  variants: Variant[];
  isActive: boolean;
  isArchived: boolean;
  returnAllowed?: boolean | null;
  updatedAt?: string;
}

export interface ProductTypeOption {
  productTypeId: string;
  productType: string;
  isFoodProduct: boolean;
  classificationStatus: 'classified' | 'needs_review';
  reviewNote: string;
}

export interface ProductSubcategory {
  subcategoryId: string;
  subcategoryName: string;
  productTypes: ProductTypeOption[];
}

export interface ProductCategory {
  categoryId: string;
  categoryName: string;
  icon: string;
  isFoodCategory?: boolean;
  subcategories: ProductSubcategory[];
}

export interface PageResult<T> {
  data: T[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface SellerApplication {
  _id: string;
  shgName: string;
  representative: string;
  phoneE164: string;
  city: string;
  registeredAddress: string;
  primaryCategoryId?: string;
  primaryCategoryName?: string;
  primarySubcategoryId?: string;
  primarySubcategoryName?: string;
  primaryProductType: string;
  primaryClassificationStatus?: 'classified' | 'needs_review';
  fssaiRegistrationNumber?: string;
  fssaiStatus: 'not_required' | 'pending' | 'verified' | 'needs_info';
  status: 'pending' | 'approved' | 'rejected' | 'needs_info';
  reviewNote?: string;
  createdAt: string;
  reviewedAt?: string;
}

export type OrderItemStatus =
  | 'pending_confirmation'
  | 'confirmed'
  | 'rejected'
  | 'confirmation_timeout'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type SellerItemRejectionReasonCode =
  | 'out_of_stock'
  | 'variant_unavailable'
  | 'quantity_unavailable'
  | 'damaged_unsellable'
  | 'expired'
  | 'listing_or_price_incorrect'
  | 'discontinued'
  | 'shop_unable_to_fulfil'
  | 'other';

export interface OrderItemRejection {
  reasonCode?: SellerItemRejectionReasonCode;
  reasonLabel?: string;
  explanation?: string;
  rejectedAt?: string;
  previousStatus?: string;
  newStatus?: string;
  timedOut?: boolean;
}

export interface OrderItemRefund {
  refundId?: string;
  amountPaise?: number;
  status?: 'pending' | 'processing' | 'completed' | 'failed';
  gateway?: string;
  reference?: string;
  reason?: string;
  initiatedAt?: string;
  processedAt?: string;
}

export interface OrderItemRefundRecord {
  _id?: string;
  refundKey: string;
  refundId: string;
  itemId?: string;
  productId?: string;
  sellerId?: string;
  productName?: string;
  amountPaise: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  gateway?: string;
  reference?: string;
  reason?: string;
  initiatedAt: string;
  processedAt?: string;
}

export interface OrderItem {
  _id?: string;
  productId: string;
  sellerId?: string | null;
  sellerName?: string;
  variantId?: string;
  sku?: string;
  productName: string;
  imageUrl?: string | null;
  slug?: string | null;
  variantAttributes?: Record<string, string>;
  unitPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
  commissionRatePercent?: number;
  commissionPaise?: number;
  itemStatus?: OrderItemStatus;
  confirmedAt?: string;
  rejection?: OrderItemRejection;
  refund?: OrderItemRefund;
  policySnapshot?: {
    productId?: string;
    categoryId?: string;
    subcategoryId?: string;
    returnAllowed?: boolean;
    appliedRuleLevel?: string;
    ruleVersion?: string;
    returnWindowHours?: number;
    complaintWindowHours?: number;
    orderCreatedAt?: string;
  };
}

export interface OrderAddressSnapshot {
  name: string;
  phoneE164: string;
  addressLine1: string;
  addressLine2?: string;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  houseNumber?: string;
  street?: string;
  area?: string;
  landmark?: string;
  villageOrCity?: string;
  district?: string;
  formattedAddress?: string;
  latitude?: number;
  longitude?: number;
  locationAccuracyMeters?: number;
  deliveryInstructions?: string;
}

export interface Order {
  _id: string;
  orderReference: string;
  customerId?: string;
  customerName: string;
  customerPhoneE164?: string;
  customerPhone?: string;
  items: OrderItem[];
  subtotalPaise: number;
  originalSubtotalPaise?: number;
  rejectedItemsSubtotalPaise?: number;
  deliveryFeePaise: number;
  deliveryDistanceKm?: number;
  deliveryPartnerPayoutPaise?: number;
  deliveryPricingSnapshot?: {
    farthestShopDistanceKm: number;
    farthestShopName?: string;
    shopCount: number;
    applicableSlabLabel: string;
    applicableSlabType: 'base' | 'additional';
    customerDeliveryFeePaise: number;
    deliveryPartnerPayoutPaise?: number;
    configVersion?: number | null;
  };
  riderPickupRoute?: {
    orderedStops: Array<{
      stopIndex: number;
      sellerId: string;
      sellerName?: string;
      distanceFromPreviousKm: number;
    }>;
    finalDeliveryLegKm: number;
    totalRouteDistanceKm: number;
  };
  totalPaise: number;
  originalTotalPaise?: number;
  confirmationDeadlineAt?: string;
  itemRefunds?: OrderItemRefundRecord[];
  paymentMethod: 'upi' | 'cash' | 'card' | 'netbanking' | 'doorstep_upi' | string;
  paymentStatus: 'pending_verification' | 'confirmed' | 'rejected' | 'refunded';
  fulfilmentMethod: 'delivery' | 'pickup';
  fulfilmentStatus: string;
  deliveryStatus?: DeliveryStatus;
  deliveryExceptions?: DeliveryException[];
  adminResolution?: AdminResolution;
  address?: OrderAddressSnapshot;
  sellerPickup?: SellerPickupSnapshot;
  pickupStops?: PickupStop[];
  subOrders?: Array<{
    _id?: string;
    sellerId?: string;
    sellerName: string;
    ownerName?: string;
    phoneE164?: string;
    shopAddress?: string;
    locality?: string;
    city?: string;
    pincode?: string;
    latitude?: number;
    longitude?: number;
    subtotalPaise?: number;
    itemCount?: number;
    prepStatus: 'placed' | 'partially_confirmed' | 'confirmed' | 'preparing' | 'ready_for_pickup' | 'picked_up' | 'cancelled' | string;
    confirmationDeadlineAt?: string;
    confirmedAt?: string;
    readyAt?: string;
    pickedUpAt?: string;
  }>;
  cityAdminDetails?: {
    id?: string;
    _id?: string;
    name: string;
    phoneE164?: string;
    email?: string;
    assignedCity?: string;
  };
  deliveryOtp?: string;
  requiresDeliveryOtp?: boolean;
  isPrepaid?: boolean;
  amountToCollectPaise?: number;
  doorstepPayment?: {
    mode?: 'cash' | 'upi_qr' | 'prepaid_online';
    upiUtr?: string;
    collectedAmountPaise?: number;
    collectedAt?: string;
    remittedToCityAdmin?: boolean;
    remittedAt?: string;
    remittedReceiptNumber?: string;
    notes?: string;
  };
  pickupInstructions?: string;
  statusHistory?: Array<{
    status: string;
    changedAt: string;
    actorType?: 'user' | 'system';
    note?: string;
  }>;
  deliveryPartner?: {
    userId?: string;
    name: string;
    phoneE164: string;
    distanceKm?: number;
    latitude?: number;
    longitude?: number;
    assignedAt: string;
    internalNotes?: string;
  };
  deliveryPartnerHistory?: Array<{
    userId?: string;
    name: string;
    phoneE164: string;
    assignedAt: string;
    unassignedAt: string;
    changeReason?: string;
  }>;
  cancellationReason?: string;
  cancellationRequest?: {
    requestedAt?: string;
    customerNote?: string;
    decision?: 'approved' | 'rejected';
    adminNote?: string;
  };
  preDispatchInspection?: PreDispatchInspection;
  returnRequest?: OrderReturnRequest;
  returnRequests?: OrderReturnRequest[];
  activeReturnRequest?: OrderReturnRequest;
  taskKey?: string;
  paymentEvents?: Array<{
    status: 'confirmed' | 'rejected' | 'pending_verification' | 'refunded';
    note: string;
    createdAt: string;
  }>;
  internalNotes?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface DeliveryPartner extends Omit<User, 'id'> {
  id?: string;
  _id: string;
  role: 'delivery_partner';
  assignedCount: number;
}

export interface SellerOrder {
  _id: string;
  orderReference: string;
  fulfilmentMethod: 'delivery' | 'pickup';
  fulfilmentStatus: string;
  parentFulfilmentStatus?: string;
  paymentMethod?: string;
  paymentStatus: 'pending_verification' | 'confirmed' | 'rejected' | 'refunded';
  totalPaise?: number;
  originalSubtotalPaise?: number;
  rejectedItemsSubtotalPaise?: number;
  deliveryFeePaise?: number;
  confirmationDeadlineAt?: string;
  itemSummary?: {
    totalCount: number;
    activeCount: number;
    pendingConfirmationCount: number;
    confirmedCount: number;
    rejectedCount: number;
  };
  customerName?: string;
  customerPhoneE164?: string;
  address?: OrderAddressSnapshot;
  sellerPickup?: { sellerName?: string; ownerName?: string; phoneE164?: string; address?: string; city?: string; latitude?: number; longitude?: number; enrolmentId?: string; panNumber?: string };
  deliveryOtp?: string;
  items: Array<{
    _id?: string;
    productId?: string;
    variantId?: string;
    sku?: string;
    imageUrl?: string | null;
    productName: string;
    quantity: number;
    unitPricePaise?: number;
    lineTotalPaise: number;
    commissionCategoryKey?: string;
    commissionRatePercent?: number;
    commissionPaise?: number;
    variantAttributes?: Record<string, string>;
    itemStatus?: OrderItemStatus;
    confirmedAt?: string;
    rejection?: OrderItemRejection;
    refund?: OrderItemRefund;
  }>;
  deliveryPartner?: { name: string; phoneE164?: string; distanceKm?: number; estimatedPickupEtaMinutes?: number; assignedAt?: string };
  preDispatchInspection?: PreDispatchInspection;
  returnRequest?: OrderReturnRequest;
  returnRequests?: OrderReturnRequest[];
  rtoSellerReceiptConfirmed?: boolean;
  rtoSellerRefused?: boolean;
  readyForPickupAt?: string;
  partnerAssignedAt?: string;
  outForPickupAt?: string;
  pickedUpAt?: string;
  outForDeliveryAt?: string;
  deliveredAt?: string;
  statusHistory?: Array<{ status: string; changedAt: string; note?: string }>;
  subtotalPaise: number;
  createdAt: string;
}

export interface PartnerLiveTrackingResponse {
  orderId: string;
  orderReference: string;
  fulfilmentStatus: string;
  streamStatus: 'GPS_STREAM_ACTIVE' | 'GPS_STREAM_INACTIVE';
  active: boolean;
  terminatedReason?: 'ORDER_DELIVERED' | 'RETURN_DELIVERED_TO_SELLER' | 'NOT_IN_ACTIVE_TRANSIT';
  terminatedAt?: string;
  sellerNode: {
    sellerName: string;
    phoneE164?: string;
    address: string;
    city: string;
    latitude: number;
    longitude: number;
  };
  customerNode: {
    name: string;
    phoneE164?: string;
    address: string;
    locality: string;
    city: string;
    latitude: number;
    longitude: number;
  };
  partnerLocation: {
    partnerId?: string;
    name: string;
    phoneE164: string;
    latitude: number;
    longitude: number;
    frozen: boolean;
    updatedAt: string;
  } | null;
  distanceToSellerKm: number;
  distanceToCustomerKm: number;
  estimatedEtaMinutes: number;
  signalQuality: 'live' | 'fallback_checkpoint' | 'terminated';
}

export interface SellerDashboard {
  storeProfile: {
    shgName: string;
    representative: string;
    registeredAddress: string;
    latitude?: number;
    longitude?: number;
    storeDescription: string;
    primaryCategoryId: string | null;
    primaryCategoryName: string | null;
    primarySubcategoryId: string | null;
    primarySubcategoryName: string | null;
    primaryProductType: string;
    fssaiStatus: 'not_required' | 'pending' | 'verified' | 'needs_info';
    verificationStatus: 'approved';
    city: string;
    phoneE164: string;
    email: string | null;
    assignedCity: string | null;
    serviceableLocalities: string[];
  } | null;
  metrics: {
    activeProducts: number;
    pendingProducts: number;
    outOfStockProducts: number;
    lowStockProducts: number;
    totalProducts: number;
    newOrders: number;
    ordersToPrepare: number;
    readyOrders: number;
    completedOrders: number;
    grossPaidProductSalesThisMonthPaise: number;
  };
  recentOrders: SellerOrder[];
  salesTrend: Array<{ month: string; totalPaise: number }>;
  topSellingProducts: Array<{ _id: string; productName: string; unitsSold: number; grossSalesPaise: number }>;
  lowStockProducts: Array<{ _id: string; name: string; categoryName: string; subcategoryName: string; availableStock: number; stock: number; variants: Variant[] }>;
  unavailableMetrics: string[];
}

export interface SellerInventoryAdjustment {
  _id: string;
  productId: string;
  variantId?: string;
  quantityChange: number;
  reason: string;
  createdAt: string;
}

export interface Locality {
  name: string;
  postalCodes: string[];
  deliveryFeePaise?: number;
  coveredLocalities?: string[];
}

export interface DeliveryPricingSlab {
  label?: string;
  minDistanceKm: number;
  maxDistanceKm: number | null;
  customerFeePaise: number;
  partnerPayoutPaise: number;
}

export interface DeliveryPricingConfig {
  baseDistanceKm: number;
  baseCustomerFeePaise: number | null;
  basePartnerPayoutPaise: number | null;
  perAdditionalKmCustomerFeePaise?: number | null;
  perAdditionalKmPartnerPayoutPaise?: number | null;
  additionalSlabs: DeliveryPricingSlab[];
  isActive: boolean;
  effectiveFrom: string | null;
  version?: number;
  updatedAt?: string | null;
}

export interface DeliveryPricingSummary {
  configured: boolean;
  isActive: boolean;
  baseDistanceKm: number;
  effectiveFrom: string | null;
  slabCount: number;
  version: number;
}

export interface Settings {
  businessName: string;
  phone?: string;
  whatsapp?: string;
  address?: string;
  city: string;
  state: string;
  deliveryPricing?: DeliveryPricingConfig;
  serviceableLocalities: Locality[];
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  staffEnabled: boolean;
  upiEnabled: boolean;
  upiId?: string;
  upiQrUrl?: string;
  upiInstructions?: string;
  cashEnabled: boolean;
  cashInstructions?: string;
  pickupInstructions?: string;
  stockReservationHours: number | null;
  policies: Record<string, string>;
  lowStockThreshold: number;
}

export interface CommissionCategoryRate {
  key: string;
  label: string;
  aliases: string[];
  ratePercent: number;
}

export interface CommissionRatesResponse {
  version: number;
  effectiveFrom: string | null;
  rates: Record<string, number>;
  ratesByCategory: Record<string, number>;
  categories: CommissionCategoryRate[];
}

export interface AdminCommissionRatesResponse extends CommissionRatesResponse {
  draftRates: Record<string, number>;
  nextVersion: number;
  versions: Array<{
    version: number;
    rates: Record<string, number>;
    effectiveFrom: string;
    updatedBy: string | null;
    createdAt: string | null;
  }>;
}

export interface ServiceArea extends Partial<Settings> {
  configured: boolean;
  deliveryUnavailableReason?: string;
  deliveryPricingSummary?: DeliveryPricingSummary;
  paymentMethods?: {
    upi?: { upiId?: string; qrImageUrl?: string; instructions?: string };
    cash?: { instructions?: string };
  };
}

export interface Dashboard {
  ordersNeedingAction: number;
  pendingPayments: number;
  lowStockItems: number;
  recentOrders: Order[];
}

export interface SuperAdminOverview {
  generatedAt: string;
  days: number;
  metrics: {
    activeCustomers: number;
    activeDeliveryPartners: number;
    activeProducts: number;
    totalOrders: number;
    orderValuePaise: number;
    pendingPayments: number;
    ordersNeedingAction: number;
    unassignedDeliveryOrders: number;
    lowStockItems: number;
  };
  ordersByFulfilmentStatus: Array<{ status: string; count: number }>;
  ordersOverTime: Array<{ day: string; count: number }>;
  recentOrders: SuperAdminOrder[];
  unavailableModules: string[];
}

export interface SuperAdminOrder {
  _id: string;
  customerId?: string;
  orderReference: string;
  customerName: string;
  address?: { city: string };
  sellerPickup?: SellerPickupSnapshot;
  pickupStops?: PickupStop[];
  subOrders?: Array<{
    _id?: string;
    sellerId?: string;
    sellerName: string;
    shopAddress?: string;
    subtotalPaise?: number;
    itemCount?: number;
    prepStatus: 'placed' | 'confirmed' | 'preparing' | 'ready_for_pickup' | 'picked_up' | 'cancelled' | string;
    confirmedAt?: string;
    readyAt?: string;
    pickedUpAt?: string;
  }>;
  sellerDetails?: {
    sellerId?: string;
    sellerName: string;
    phoneE164?: string;
    address?: string;
    city?: string;
  };
  cityAdminDetails?: {
    id?: string;
    _id?: string;
    name: string;
    phoneE164?: string;
    email?: string;
    assignedCity?: string;
  };
  items: Array<{ productName: string; sellerId?: string }>;
  fulfilmentStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  totalPaise: number;
  createdAt: string;
  updatedAt?: string;
  statusHistory?: Array<{ status: string; changedAt: string; note?: string }>;
  deliveryPartner?: { userId?: string; name: string; phoneE164?: string; distanceKm?: number | null; assignedAt?: string };
  preDispatchInspection?: PreDispatchInspection;
  returnRequest?: OrderReturnRequest;
  doorstepPayment?: {
    mode?: 'cash' | 'upi_qr' | 'prepaid_online' | string;
    upiUtr?: string;
    collectedAmountPaise?: number;
    collectedAt?: string;
    remittedToCityAdmin?: boolean;
    remittedAt?: string;
    remittedReceiptNumber?: string;
  };
}

export interface SuperAdminCitySummary {
  city: string;
  state?: string;
  configured: boolean;
  cityAdminName: string | null;
  cityAdminCount: number;
  sellerCount: number;
  deliveryPartnerCount: number;
  orderCount: number;
  serviceZoneCount: number;
}

export interface SuperAdminCity extends Omit<SuperAdminCitySummary, 'cityAdminName' | 'cityAdminCount' | 'sellerCount' | 'deliveryPartnerCount' | 'orderCount' | 'serviceZoneCount'> {
  serviceableLocalities: Locality[];
  cityAdmins: User[];
  sellers: User[];
  deliveryPartners: User[];
  metrics: {
    cityAdmins: number;
    sellers: number;
    deliveryPartners: number;
    orders: number;
    serviceZones: number;
  };
  recentOrders: SuperAdminOrder[];
}

export interface AuditLogEntry {
  _id: string;
  actorId?: Pick<User, 'id' | '_id' | 'name' | 'role' | 'phoneE164'> | null;
  actorType: 'user' | 'system';
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface CityAdminDashboard {
  city: string;
  generatedAt: string;
  metrics: {
    todayOrders: number;
    awaitingAssignment: number;
    sellerApplicationsToReview: number;
    outForDelivery: number;
    deliveredToday: number;
    ordersNeedingAction: number;
    paymentsToReview: number;
    activeDeliveryPartners?: number;
    partnerApplications?: number;
    openSupportTickets?: number;
  };
  ordersByStatus: Array<{ status: string; count: number }>;
  ordersOverTime: Array<{ day: string; count: number }>;
  recentOrders: CityAdminOrder[];
  assignmentExceptions: Array<{
    _id: string;
    orderReference: string;
    address?: { locality: string };
    fulfilmentStatus: string;
    createdAt: string;
  }>;
  unavailableMetrics: string[];
}

export interface CityAdminServiceZones {
  city: string;
  state?: string;
  configured: boolean;
  assignedAdministrator?: {
    name: string;
    phoneE164: string;
    status: string;
    role: string;
    assignedCity: string;
  };
  activeRidersCount?: number;
  standardDeliveryFeePaise?: number;
  eligiblePartnersTracked?: boolean;
  zones: Array<{
    name: string;
    coveredLocalities: string[];
    postalCodes: string[];
    deliveryFeePaise?: number;
    activeDeliveryCount: number;
    eligiblePartnerCount: number | null;
    status: 'active' | 'disabled';
  }>;
}

export interface CityAdminProfileData {
  profile: {
    id: string;
    name: string;
    phoneE164: string;
    email: string | null;
    assignedCity: string;
    residentialAddress: string;
    aadhaarNumber: string;
    status: 'active' | 'disabled';
    role: 'city_admin';
    createdAt: string;
  };
  bankAccount: {
    accountHolderName: string;
    accountNumber: string;
    bankName: string;
    ifscCode: string;
    upiId: string | null;
    verified: boolean;
  };
  compensation: {
    payer: string;
    rateText: string;
    grossSalesPaise: number;
    totalCommissionEarnedPaise: number;
    totalDisbursedPaise: number;
    currentPayableBalancePaise: number;
    completedOrdersCount: number;
    payoutHistory: Array<{
      id: string;
      payoutReference: string;
      amountPaise: number;
      paidAt: string;
      paymentMethod: string;
      transactionReference: string | null;
      status: string;
    }>;
  };
  lockNotice: string;
}

export interface CityAdminSeller {
  _id: string;
  name?: string;
  phoneE164: string;
  email?: string;
  status: 'active' | 'disabled';
  assignedCity: string;
  createdAt: string;
  productCount: number;
  productCategories: string[];
  orderCount: number;
  verificationStatus: 'not_tracked';
}

export interface CityAdminProduct extends Product {
  sellerName: string;
  availableStock: number;
  reservedStock: number;
  openFlagCount: number;
}

export interface CityAdminDeliveryPartner extends User {
  role: 'delivery_partner';
  serviceableLocalities: string[];
  activeDeliveries: number;
  completedDeliveries: number;
  failedDeliveries: number;
  isOnline?: boolean;
  availabilityStatus?: 'available' | 'busy' | 'offline';
  availability: string;
  distanceKm?: number;
  vehicleType?: 'BIKE' | 'EV' | 'CYCLE' | 'E_RICKSHAW' | 'BICYCLE' | 'MOTORCYCLE' | 'SCOOTER' | 'OTHER';
  currentLocation?: {
    latitude: number;
    longitude: number;
    updatedAt?: string;
  };
  verificationStatus: string;
}

export interface DeliveryPartnerApplication {
  _id: string;
  name: string;
  phoneE164: string;
  city: string;
  requestedLocalities: string[];
  applicantNote?: string;
  status: 'pending' | 'approved' | 'rejected' | 'needs_info' | 'action_required';
  reviewNote?: string;
  flaggedFields?: string[];
  createdAt: string;
  reviewedAt?: string;

  // Rich Biodata & "No-DL" Dynamic Attributes
  selfieUrl?: string;
  emergencyContactName?: string;
  emergencyContactRel?: string;
  emergencyContactPhone?: string;
  residentialAddress?: string;
  pincode?: string;
  vehicleType?: 'BICYCLE' | 'SCOOTER' | 'MOTORCYCLE' | 'E_RICKSHAW' | 'OTHER';
  maxDeliveryRadiusKm?: number;
  dlNumber?: string;
  dlExpiryDate?: string;
  vehicleRcNumber?: string;

  // Document URLs
  govIdUrl?: string;
  dlFrontUrl?: string;
  dlBackUrl?: string;
  passbookDocUrl?: string;

  // Bank Details
  bankDetails?: {
    accountHolderName?: string;
    accountNumberMasked?: string;
    ifscCode?: string;
    bankName?: string;
    branchName?: string;
    upiVpa?: string;
    isVerified?: boolean;
  };
}

export interface CityAdminOrder {
  _id: string;
  orderReference: string;
  customerId?: string;
  customerName: string;
  customerPhoneE164?: string;
  items: Array<{ productName: string; sellerName?: string | null; quantity?: number; sellerId?: string | null }>;
  subtotalPaise: number;
  deliveryFeePaise: number;
  deliveryDistanceKm?: number;
  deliveryPartnerPayoutPaise?: number;
  deliveryPricingSnapshot?: {
    farthestShopDistanceKm: number;
    farthestShopName?: string;
    shopCount: number;
    applicableSlabLabel: string;
    applicableSlabType: 'base' | 'additional';
    customerDeliveryFeePaise: number;
    deliveryPartnerPayoutPaise?: number;
    configVersion?: number | null;
  };
  riderPickupRoute?: {
    orderedStops: Array<{
      stopIndex: number;
      sellerId: string;
      sellerName?: string;
      distanceFromPreviousKm: number;
    }>;
    finalDeliveryLegKm: number;
    totalRouteDistanceKm: number;
  };
  totalPaise: number;
  paymentMethod: 'upi' | 'cash' | 'card' | 'netbanking' | 'doorstep_upi' | string;
  paymentStatus: 'pending_verification' | 'confirmed' | 'rejected' | 'refunded';
  fulfilmentMethod: 'delivery' | 'pickup';
  fulfilmentStatus: string;
  deliveryStatus?: DeliveryStatus;
  deliveryExceptions?: DeliveryException[];
  adminResolution?: AdminResolution;
  address?: OrderAddressSnapshot;
  sellerPickup?: SellerPickupSnapshot;
  pickupStops?: PickupStop[];
  subOrders?: Array<{
    _id?: string;
    sellerId?: string;
    sellerName: string;
    shopAddress?: string;
    subtotalPaise?: number;
    itemCount?: number;
    prepStatus: 'placed' | 'confirmed' | 'preparing' | 'ready_for_pickup' | 'picked_up' | 'cancelled' | string;
    confirmedAt?: string;
    readyAt?: string;
    pickedUpAt?: string;
  }>;
  deliveryPartner?: {
    userId?: string;
    name: string;
    phoneE164: string;
    distanceKm?: number;
    latitude?: number;
    longitude?: number;
    assignedAt?: string;
  };
  deliveryPartnerHistory?: Array<{ userId?: string; name: string; phoneE164: string; assignedAt: string; unassignedAt: string; changeReason?: string }>;
  preDispatchInspection?: PreDispatchInspection;
  returnRequest?: OrderReturnRequest;
  returnRequests?: OrderReturnRequest[];
  statusHistory?: Array<{ status: string; changedAt: string; note?: string }>;
  paymentEvents?: Array<{ status: string; createdAt: string; note?: string }>;
  doorstepPayment?: {
    mode?: 'cash' | 'upi_qr' | 'prepaid_online' | string;
    upiUtr?: string;
    collectedAmountPaise?: number;
    collectedAt?: string;
    remittedToCityAdmin?: boolean;
    remittedAt?: string;
    remittedReceiptNumber?: string;
  };
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  ticketId: string;
  userType: 'customer' | 'seller' | 'delivery_partner';
  userName: string;
  userPhone: string;
  orderReference?: string;
  issueType: 'delivery_delay' | 'damaged_item' | 'payment_issue' | 'cancellation' | 'general';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'escalated' | 'resolved';
  city: string;
  subject: string;
  description: string;
  assignedStaff?: string;
  createdAt: string;
  lastUpdated: string;
  notes?: Array<{ author: string; note: string; timestamp: string }>;
}

export interface RefundRequest {
  id: string;
  refundId: string;
  orderReference: string;
  customerName: string;
  customerPhone: string;
  requestedAmountPaise: number;
  reason: 'item_damaged' | 'wrong_item' | 'undelivered' | 'cancelled_by_buyer' | 'quality_issue';
  status: 'pending_review' | 'approved' | 'rejected' | 'processed';
  requestedAt: string;
  reviewNote?: string;
  reviewedBy?: string;
  city: string;
}

export interface SellerSettlement {
  id: string;
  settlementId: string;
  sellerId: string;
  sellerName: string;
  period: string;
  orderCount: number;
  grossSalesPaise: number;
  platformCommissionPaise: number;
  adjustmentsPaise: number;
  netPayablePaise: number;
  status: 'pending_approval' | 'eligible' | 'paid' | 'on_hold';
  dueDate: string;
  paidAt?: string;
  payoutReference?: string;
}

export interface DeliveryPartnerPayout {
  id: string;
  payoutId: string;
  partnerId: string;
  partnerName: string;
  partnerPhone: string;
  period: string;
  completedDeliveries: number;
  baseEarningsPaise: number;
  incentivesPaise: number;
  adjustmentsPaise: number;
  netPayoutPaise: number;
  status: 'pending_approval' | 'approved' | 'paid';
  dueDate: string;
  paidAt?: string;
}

export interface ExternalDeliveryProvider {
  id: string;
  name: string;
  code: string;
  type: 'hyperlocal' | 'national_courier';
  status: 'active' | 'inactive' | 'testing';
  supportedCities: string[];
  serviceablePinCodes: string[];
  apiEndpoint?: string;
  accountNumber?: string;
  averageEtaHours: number;
}

export interface RoadHazardReport {
  id: string;
  hazardType: 'pothole' | 'waterlogging' | 'road_closure' | 'construction' | 'unsafe_route' | 'breakdown';
  severity: 'low' | 'moderate' | 'severe' | 'impassable';
  locality: string;
  coordinates?: { latitude: number; longitude: number };
  reportedBy: string;
  reporterRole: 'delivery_partner' | 'city_admin';
  description: string;
  reportedAt: string;
  status: 'active' | 'verified' | 'resolved';
}

export interface WeatherCondition {
  city: string;
  temperatureCelsius: number;
  condition: 'Sunny' | 'Partly Cloudy' | 'Rain' | 'Thunderstorm' | 'Fog' | 'Extreme Heat';
  rainProbability: number;
  windSpeedKmh: number;
  warning?: string;
  lastUpdated: string;
}

export interface DeliveryTrackingInfo {
  orderReference: string;
  step: 'assigned' | 'accepted' | 'arriving_at_pickup' | 'picked_up' | 'in_transit' | 'arriving_at_customer' | 'delivered';
  partnerName: string;
  partnerPhone: string;
  currentLocation?: { latitude: number; longitude: number; label: string };
  sellerPickupAddress: string;
  customerDeliveryAddress: string;
  estimatedArrivalMinutes: number;
  weatherWarning?: string;
  roadHazardWarning?: string;
  timeline: Array<{ title: string; time: string; done: boolean; current?: boolean }>;
}


export interface SellerRecord {
  _id?: string;
  id?: string;
  userId: string;
  status: 'ACTIVE' | 'SUSPENDED';
  stepCompleted: number;
  isOnboardingComplete: boolean;
  taxDetails: {
    hasGst: boolean;
    gstin?: string;
    hasEnrolmentId: boolean;
    enrolmentId?: string;
    panNumber: string;
    businessName: string;
    email: string;
  };
  pickupAddress: {
    streetAddress: string;
    locality: string;
    city: string;
    state: string;
    pincode: string;
    landmark?: string;
  };
  bankDetails: {
    accountHolderName: string;
    bankName: string;
    accountNumber: string;
    ifscCode: string;
    accountType: 'SAVINGS' | 'CURRENT';
  };
  supplierDetails: {
    shgCode?: string;
    shgName: string;
    shgLeaderName: string;
    numberOfMembers: number;
    category: 'HANDICRAFT' | 'TEXTILES' | 'FOOD' | 'HERBAL';
    isFoodSeller: boolean;
    fssaiNumber?: string;
    district: string;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface SellerOnboardingPayload {
  commissionPolicyAccepted: true;
  phone?: string;
  taxDetails: {
    hasGst: boolean;
    gstin?: string;
    hasEnrolmentId: boolean;
    enrolmentId?: string;
    panNumber: string;
    businessName: string;
    email: string;
  };
  pickupAddress: {
    addressType?: 'shop' | 'warehouse' | 'home';
    streetAddress: string;
    locality?: string;
    city: string;
    state: string;
    pincode: string;
    landmark?: string;
    latitude?: number;
    longitude?: number;
  };
  bankDetails: {
    accountHolderName: string;
    bankName?: string;
    accountNumber: string;
    ifscCode: string;
    accountType: 'SAVINGS' | 'CURRENT';
    upiId?: string;
  };
  supplierDetails: {
    shgCode?: string;
    shgName: string;
    storeDisplayName?: string;
    storeDescription?: string;
    shgLeaderName: string;
    numberOfMembers: number;
    category: 'HANDICRAFT' | 'TEXTILES' | 'FOOD' | 'HERBAL';
    isFoodSeller: boolean;
    fssaiNumber?: string;
    district: string;
  };
  operatingHours?: {
    openTime: string;
    closeTime: string;
    weeklyOffDays?: string[];
    isClosedOverride?: boolean;
  };
}

export interface ShgLookupResult {
  code: string;
  shgName: string;
  leaderName: string;
  memberCount: number;
  category: 'HANDICRAFT' | 'TEXTILES' | 'FOOD' | 'HERBAL';
  isVerified: boolean;
}

export interface DeliveryPartnerRecord {
  _id?: string;
  userId: string;
  partnerId: string;
  operatingCity: string;
  status: 'ACTIVE' | 'SUSPENDED';
  isAvailable: boolean;
  personalDetails: {
    fullName: string;
    phone: string;
    emergencyPhone: string;
    dob: string;
  };
  vehicleDetails: {
    vehicleType: 'BIKE' | 'EV' | 'CYCLE' | 'E_RICKSHAW';
    dlNumber?: string;
    rcNumber?: string;
    isVerified: boolean;
  };
  kycDetails: {
    panNumber: string;
    aadharNumber: string;
    isPanVerified: boolean;
    isAadharVerified: boolean;
  };
  bankDetails: {
    accountHolderName: string;
    bankName: string;
    branchName: string;
    accountNumber: string;
    ifscCode: string;
    isVerified: boolean;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface DamohDeliveryPartnerOnboardingPayload {
  fullName: string;
  phone: string;
  emergencyPhone: string;
  dob: string;
  vehicleType: 'BIKE' | 'EV' | 'CYCLE' | 'E_RICKSHAW';
  dlNumber?: string;
  rcNumber?: string;
  panNumber: string;
  aadharNumber: string;
  bankDetails: {
    accountHolderName: string;
    bankName: string;
    branchName: string;
    accountNumber: string;
    confirmAccountNumber: string;
    ifscCode: string;
  };
}

export interface CityAdminRemittancePartner {
  partnerId: string;
  name: string;
  phoneE164: string;
  isOnline: boolean;
  availabilityStatus: 'available' | 'busy' | 'offline';
  unremittedCashPaise: number;
  unremittedCashRupees: string;
  orderCount: number;
  orders: Array<{
    orderId: string;
    orderReference: string;
    customerName: string;
    totalPaise: number;
    totalRupees: string;
  }>;
  exceedsThreshold: boolean;
}

export interface CityAdminRemittanceSummary {
  city: string;
  totalOutstandingPaise: number;
  totalOutstandingRupees: string;
  thresholdLimitRupees: string;
  partners: CityAdminRemittancePartner[];
  recentVouchers: Array<{
    _id: string;
    receiptNumber: string;
    riderName: string;
    riderPhone: string;
    amountRupees: string;
    orderCount: number;
    orderReferences: string[];
    handshakePinUsed: string;
    settledByAdminName: string;
    settledAt: string;
  }>;
}

export interface SettleRemittanceResponse {
  success: boolean;
  receiptNumber: string;
  settledAmountPaise: number;
  settledAmountRupees: string;
  settledOrdersCount: number;
  voucherId: string;
  settledAt: string;
}

export type SellerProductDraft = {
  categoryId: string;
  subcategoryId: string;
  productType: string;
  name: string;
  slug: string;
  slugEdited: boolean;
  description: string;
  price: string;
  basePrice?: string;
  stock: string;
  lowStockThreshold: string;
  imageUrl: string;
};

export interface SupportTicketItem {
  _id: string;
  ticketReference: string;
  city: string;
  cityAdminId: string;
  cityAdminName: string;
  cityAdminPhone: string;
  category: 'seller_dispute' | 'delivery_dispute' | 'customer_claim' | 'payout_query' | 'policy_help' | 'other';
  priority: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'under_review' | 'action_taken' | 'resolved' | 'closed';
  relatedOrderReference?: string;
  relatedParty?: {
    partyType: 'seller' | 'delivery_partner' | 'customer';
    name?: string;
    phoneE164?: string;
  };
  subject: string;
  description: string;
  superAdminResolution?: {
    resolvedBy?: string;
    resolvedByName?: string;
    resolvedAt?: string;
    decisionNote?: string;
    actionTaken?: string;
  };
  timeline: Array<{
    senderRole: 'city_admin' | 'super_admin';
    senderName: string;
    message: string;
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface CityAdminSettlementItem {
  cityAdminId: string;
  cityAdminName: string;
  phoneE164: string;
  email?: string | null;
  city: string;
  ordersHandledCount: number;
  grossCitySalesPaise: number;
  dailyRatePaise?: number;
  eligibleDays?: number;
  baseRemunerationPaise?: number;
  ratingStars?: number | null;
  ratingLocked?: boolean;
  incentivePercent?: number;
  incentivePaise?: number;
  totalRemunerationPaise?: number;
  cycleStart?: string;
  cycleEnd?: string;
  commissionPaise: number;
  penaltyDeductionsPaise: number;
  alreadyDisbursedPaise: number;
  netLockedPayablePaise: number;
  bankAccount: SuperAdminBankAccountDetails;
  recentDisbursements: Array<{
    payoutReference: string;
    netPaidPaise: number;
    utrReference: string;
    disbursedAt: string;
  }>;
  recentOrders: Array<{
    orderReference: string;
    subtotalPaise: number;
    cityAdminCommissionPaise: number;
    createdAt: string;
  }>;
}

export interface SellerPayoutSettlementItem {
  sellerId: string;
  sellerName: string;
  representative: string;
  shgCode?: string;
  fssaiNumber?: string | null;
  phoneE164: string;
  city: string;
  unitsSold: number;
  grossSalesPaise: number;
  returnedGrossPaise?: number;
  heldReturnGrossPaise?: number;
  netSalesPaise?: number;
  commissionDeductionsPaise: number;
  returnAdjustmentsPaise?: number;
  negativeCarryForwardPaise?: number;
  tcsDeductionPaise?: number;
  tdsDeductionPaise?: number;
  statutoryTax?: SellerStatutoryTaxSummary;
  grossArtisanSharePaise: number;
  penaltyDeductionsPaise: number;
  alreadyDisbursedPaise: number;
  netLockedPayablePaise: number;
  bankAccount: SuperAdminBankAccountDetails;
  recentDisbursements: Array<{
    payoutReference: string;
    netPaidPaise: number;
    utrReference: string;
    disbursedAt: string;
  }>;
  recentOrders: Array<{
    orderReference: string;
    itemTotalPaise: number;
    productName: string;
  }>;
}

export interface PartnerPayoutSettlementItem {
  partnerId: string;
  partnerName: string;
  phoneE164: string;
  city: string;
  tripsCompleted: number;
  grossEarningsPaise: number;
  penaltyDeductionsPaise: number;
  alreadyDisbursedPaise: number;
  netLockedPayablePaise: number;
  bankAccount: SuperAdminBankAccountDetails;
  recentDisbursements: Array<{
    payoutReference: string;
    netPaidPaise: number;
    utrReference: string;
    disbursedAt: string;
  }>;
  recentDeliveries: Array<{
    orderReference: string;
    deliveryFeePaise: number;
    createdAt: string;
  }>;
}

export interface PayoutRecordItem {
  _id: string;
  payoutReference: string;
  beneficiaryType: 'city_admin' | 'seller' | 'delivery_partner';
  beneficiaryId: string;
  beneficiaryName: string;
  beneficiaryPhone: string;
  city: string;
  grossAmountPaise: number;
  commissionPaise: number;
  penaltyDeductionsPaise: number;
  netPaidPaise: number;
  bankAccountSnapshot: {
    accountHolderName?: string;
    accountNumberMasked?: string;
    ifscCode?: string;
    bankName?: string;
    upiId?: string;
  };
  paymentMethod: 'upi_intent' | 'bank_transfer' | 'razorpay_manual';
  utrReference: string;
  status: 'disbursed' | 'settled';
  disbursedBy: string;
  disbursedByName: string;
  disbursedAt: string;
  notes?: string;
}
