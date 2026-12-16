import { randomInt } from 'node:crypto';
import { Schema, model } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

export const FULFILMENT_STATUS_ENUM = [
  'placed',
  'order_confirmed',
  'partially_confirmed',
  'accepted',
  'preparing',
  'partially_cancelled',
  'ready_for_pickup',
  'delivery_partner_assigned',
  'out_for_pickup',
  'picked_up',
  'out_for_delivery',
  'delivered',
  'completed',
  'cancelled',
  'delivery_failed',
  'hub_pending',
  'return_requested',
  'return_cancelled',
  'return_rejected',
  'return_accepted',
  'return_partner_assigned',
  'return_picked_up',
  'return_delivered_to_seller',
  'return_seller_refused',
  'ready_for_refund',
  'refund_completed',
] as const;

export const ORDER_ITEM_STATUS_ENUM = [
  'pending_confirmation',
  'confirmed',
  'rejected',
  'confirmation_timeout',
  'preparing',
  'ready_for_pickup',
  'picked_up',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const;
export type OrderItemStatus = (typeof ORDER_ITEM_STATUS_ENUM)[number];

export const SELLER_ITEM_REJECTION_REASON_CODES = [
  'out_of_stock',
  'variant_unavailable',
  'quantity_unavailable',
  'damaged_unsellable',
  'expired',
  'listing_or_price_incorrect',
  'discontinued',
  'shop_unable_to_fulfil',
  'other',
] as const;
export type SellerItemRejectionReasonCode = (typeof SELLER_ITEM_REJECTION_REASON_CODES)[number];

export const RETURN_REASON_CODES = [
  'damaged',
  'defective',
  'wrong_item',
  'expired',
  'missing_quantity',
  'materially_different',
  'box_mutilated',
  'changed_mind',
  'size_fit',
  'other',
] as const;
export type ReturnReasonCode = (typeof RETURN_REASON_CODES)[number];

export const RETURN_FAULT_ATTRIBUTIONS = [
  'seller_fault',
  'customer_fault',
  'delivery_partner_fault',
  'no_fault',
] as const;
export type ReturnFaultAttribution = (typeof RETURN_FAULT_ATTRIBUTIONS)[number];

export const DELIVERY_STATUS_ENUM = [
  'UNASSIGNED',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'DELIVERY_FAILED',
  'ESCALATED_TO_ADMIN',
  'DELIVERED',
  'RETURN_TO_ORIGIN',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUS_ENUM)[number];

export const DELIVERY_EXCEPTION_REASON_CODES = [
  'CUSTOMER_UNAVAILABLE',
  'INCORRECT_ADDRESS',
  'CUSTOMER_REFUSED',
  'RIDER_VEHICLE_ISSUE',
  'WEATHER_OR_ROAD_BLOCK',
  'RIDER_EMERGENCY',
  'OTHER',
] as const;
export type DeliveryExceptionReasonCode = (typeof DELIVERY_EXCEPTION_REASON_CODES)[number];

export const RIDER_REQUESTED_ACTIONS = [
  'RETRY_LATER',
  'UNASSIGN_ME',
  'CANCEL_ORDER',
] as const;
export type RiderRequestedAction = (typeof RIDER_REQUESTED_ACTIONS)[number];

export const ADMIN_RESOLUTION_ACTIONS = [
  'REASSIGN_SAME_RIDER',
  'REASSIGN_NEW_RIDER',
  'RESCHEDULE_LATER',
  'TRIGGER_RTO',
] as const;
export type AdminResolutionAction = (typeof ADMIN_RESOLUTION_ACTIONS)[number];

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true, ref: 'Product' },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    variantId: { type: Schema.Types.ObjectId },
    colorGroupId: { type: String, trim: true },
    colorGroupName: { type: String, trim: true },
    optionValue: { type: String, trim: true },
    sku: { type: String, trim: true },
    productName: { type: String, required: true },
    imageUrl: { type: String, trim: true },
    variantAttributes: { type: Map, of: String, default: {} },
    unitPricePaise: { type: Number, required: true, min: 1 },
    quantity: { type: Number, required: true, min: 1 },
    lineTotalPaise: { type: Number, required: true, min: 1 },
    hsnCode: { type: String, trim: true },
    gstRate: { type: Number, default: 0 },
    cgstPaise: { type: Number, default: 0 },
    sgstPaise: { type: Number, default: 0 },
    igstPaise: { type: Number, default: 0 },
    commissionCategoryKey: { type: String, trim: true },
    commissionRatePercent: { type: Number, min: 0, max: 50 },
    commissionPaise: { type: Number, min: 0 },
    commissionRateVersion: { type: Number, min: 1 },
    commissionEffectiveFrom: { type: Date, default: null },
    policySnapshot: {
      productId: { type: Schema.Types.ObjectId },
      categoryId: { type: String, trim: true },
      subcategoryId: { type: String, trim: true },
      returnAllowed: { type: Boolean, default: false },
      appliedRuleLevel: { type: String, default: 'product' },
      ruleVersion: { type: String, default: 'v1.5' },
      returnWindowHours: { type: Number, default: 48 },
      complaintWindowHours: { type: Number, default: 48 },
      orderCreatedAt: { type: Date },
    },
    itemStatus: {
      type: String,
      enum: [...ORDER_ITEM_STATUS_ENUM],
      default: 'pending_confirmation',
    },
    confirmedAt: { type: Date },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    stockRestored: { type: Boolean, default: false },
    rejection: {
      reasonCode: { type: String, enum: [...SELLER_ITEM_REJECTION_REASON_CODES] },
      reasonLabel: { type: String, trim: true, maxlength: 240 },
      explanation: { type: String, trim: true, maxlength: 1000 },
      rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      rejectedAt: { type: Date },
      previousStatus: { type: String, trim: true, maxlength: 40 },
      newStatus: { type: String, trim: true, maxlength: 40 },
      timedOut: { type: Boolean, default: false },
    },
    itemStatusHistory: {
      type: [
        {
          status: { type: String, enum: [...ORDER_ITEM_STATUS_ENUM], required: true },
          changedAt: { type: Date, required: true, default: Date.now },
          actorType: { type: String, enum: ['user', 'system'], required: true, default: 'user' },
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          note: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    refund: {
      refundId: { type: String, trim: true, maxlength: 120 },
      amountPaise: { type: Number, min: 0 },
      status: { type: String, enum: ['pending', 'processing', 'completed', 'failed'] },
      gateway: { type: String, enum: ['payu', 'razorpay', 'bank_transfer', 'upi'] },
      reference: { type: String, trim: true, maxlength: 120 },
      reason: { type: String, trim: true, maxlength: 300 },
      initiatedAt: { type: Date },
      processedAt: { type: Date },
    },
  },
  { _id: true },
);

const addressSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phoneE164: { type: String, required: true },
    addressLine1: { type: String, required: true, trim: true, maxlength: 200 },
    addressLine2: { type: String, trim: true, maxlength: 200 },
    locality: { type: String, required: true, trim: true, maxlength: 100 },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, required: true, trim: true, maxlength: 100 },
    postalCode: { type: String, required: true },
    houseNumber: { type: String, trim: true, maxlength: 100 },
    street: { type: String, trim: true, maxlength: 150 },
    area: { type: String, trim: true, maxlength: 100 },
    landmark: { type: String, trim: true, maxlength: 150 },
    villageOrCity: { type: String, trim: true, maxlength: 100 },
    district: { type: String, trim: true, maxlength: 100 },
    formattedAddress: { type: String, trim: true, maxlength: 700 },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    locationAccuracyMeters: { type: Number, min: 0, max: 100_000 },
  },
  { _id: false },
);

const paymentEventSchema = new Schema(
  {
    status: { type: String, enum: ['pending_verification', 'confirmed', 'rejected', 'refunded'], required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    note: { type: String, trim: true, maxlength: 1000 },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { _id: false },
);

const statusHistorySchema = new Schema(
  {
    status: {
      type: String,
      enum: [...FULFILMENT_STATUS_ENUM],
      required: true,
    },
    changedAt: { type: Date, required: true, default: Date.now },
    actorType: { type: String, enum: ['user', 'system'], required: true, default: 'user' },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false },
);

const sellerPickupSchema = new Schema(
  {
    sellerId: { type: Schema.Types.ObjectId, ref: 'User' },
    sellerName: { type: String, trim: true, maxlength: 160 },
    ownerName: { type: String, trim: true, maxlength: 160 },
    phoneE164: { type: String, trim: true, maxlength: 20 },
    address: { type: String, trim: true, maxlength: 500 },
    locality: { type: String, trim: true, maxlength: 120 },
    city: { type: String, trim: true, maxlength: 100 },
    pincode: { type: String, trim: true, maxlength: 12 },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    hasGst: { type: Boolean },
    taxType: { type: String, enum: ['GSTIN', 'ENROLMENT_ID'] },
    gstin: { type: String, trim: true },
    enrolmentId: { type: String, trim: true },
    panNumber: { type: String, trim: true },
  },
  { _id: false },
);

const subOrderSchema = new Schema(
  {
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sellerName: { type: String, trim: true, maxlength: 160, required: true },
    ownerName: { type: String, trim: true, maxlength: 160 },
    phoneE164: { type: String, trim: true, maxlength: 20 },
    shopAddress: { type: String, trim: true, maxlength: 500 },
    locality: { type: String, trim: true, maxlength: 120 },
    city: { type: String, trim: true, maxlength: 100 },
    pincode: { type: String, trim: true, maxlength: 12 },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    subtotalPaise: { type: Number, required: true, min: 0 },
    itemCount: { type: Number, required: true, min: 0 },
    prepStatus: {
      type: String,
      enum: ['placed', 'partially_confirmed', 'confirmed', 'preparing', 'ready_for_pickup', 'picked_up', 'cancelled'],
      default: 'placed',
      required: true,
    },
    confirmationDeadlineAt: { type: Date },
    confirmedAt: { type: Date },
    preparingAt: { type: Date },
    readyAt: { type: Date },
    pickedUpAt: { type: Date },
    handoverSecret: { type: String, select: false },
    handoverVerifiedAt: { type: Date },
    handoverVerifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    handoverPartnerId: { type: Schema.Types.ObjectId, ref: 'User' },
    handoverFailedAt: { type: Date },
    handoverFailureReason: { type: String, trim: true, maxlength: 500 },
    returnReceivedAt: { type: Date },
    returnReceivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    returnRefusedAt: { type: Date },
    returnRefusalReason: { type: String, trim: true, maxlength: 500 },
  },
  { _id: true },
);

const pickupStopSchema = new Schema(
  {
    stopIndex: { type: Number, required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User' },
    sellerName: { type: String, trim: true, maxlength: 160 },
    ownerName: { type: String, trim: true, maxlength: 160 },
    phoneE164: { type: String, trim: true, maxlength: 20 },
    address: { type: String, trim: true, maxlength: 500 },
    locality: { type: String, trim: true, maxlength: 120 },
    city: { type: String, trim: true, maxlength: 100 },
    pincode: { type: String, trim: true, maxlength: 12 },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    items: {
      type: [
        {
          itemId: { type: Schema.Types.ObjectId },
          productId: { type: Schema.Types.ObjectId, ref: 'Product' },
          variantId: { type: Schema.Types.ObjectId },
          sku: { type: String, trim: true },
          imageUrl: { type: String, trim: true },
          variantAttributes: { type: Map, of: String, default: {} },
          productName: { type: String, required: true },
          quantity: { type: Number, required: true },
        },
      ],
      default: [],
    },
    pickedUp: { type: Boolean, default: false },
    pickedUpAt: { type: Date },
  },
  { _id: false },
);

const itemRefundRecordSchema = new Schema(
  {
    refundKey: { type: String, required: true, trim: true, maxlength: 120 },
    refundId: { type: String, required: true, trim: true, maxlength: 120 },
    itemId: { type: Schema.Types.ObjectId },
    productId: { type: Schema.Types.ObjectId, ref: 'Product' },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User' },
    productName: { type: String, trim: true, maxlength: 200 },
    amountPaise: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['pending', 'processing', 'completed', 'failed'], default: 'pending', required: true },
    gateway: { type: String, enum: ['payu', 'razorpay', 'bank_transfer', 'upi'], default: 'upi' },
    reference: { type: String, trim: true, maxlength: 120 },
    reason: { type: String, trim: true, maxlength: 300 },
    initiatedAt: { type: Date, required: true, default: Date.now },
    processedAt: { type: Date },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true },
);

const deliveryPartnerSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    name: { type: String, trim: true, required: true, maxlength: 120 },
    phoneE164: { type: String, required: true, match: /^\+91[6-9]\d{9}$/ },
    internalNotes: { type: String, trim: true, maxlength: 500 },
    distanceKm: { type: Number, min: 0 },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    assignedAt: { type: Date, required: true },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { _id: false },
);

const deliveryPartnerAssignmentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    name: { type: String, trim: true, required: true, maxlength: 120 },
    phoneE164: { type: String, required: true, match: /^\+91[6-9]\d{9}$/ },
    assignedAt: { type: Date, required: true },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    unassignedAt: { type: Date, required: true },
    unassignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changeReason: { type: String, trim: true, maxlength: 1000 },
  },
  { _id: false },
);

const preDispatchInspectionSchema = new Schema(
  {
    imageUrls: { type: [String], default: [] },
    inspectionNote: { type: String, trim: true, maxlength: 500 },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date },
  },
  { _id: false },
);

const hubCustodySchema = new Schema(
  {
    inHub: { type: Boolean, default: false },
    parcelType: { type: String, enum: ['forward_delivery', 'return_pickup', 'return_to_seller', 'rto'], default: 'forward_delivery' },
    parcelHandshakePin: { type: String, trim: true, maxlength: 6 },
    parcelHandshakePinIssuedAt: { type: Date },
    releaseHandshakePin: { type: String, trim: true, maxlength: 6 },
    releaseHandshakePinIssuedAt: { type: Date },
    hubHandoverAt: { type: Date },
    hubHandoverByPartnerId: { type: Schema.Types.ObjectId, ref: 'User' },
    hubHandoverVerifiedByAdminId: { type: Schema.Types.ObjectId, ref: 'User' },
    hubHandoverReason: { type: String, trim: true, maxlength: 300 },
    parcelCondition: { type: String, trim: true, maxlength: 200 },
    hubReleaseAt: { type: Date },
    hubReleasedToPartnerId: { type: Schema.Types.ObjectId, ref: 'User' },
    hubReleasedByAdminId: { type: Schema.Types.ObjectId, ref: 'User' },
    retryCount: { type: Number, min: 0, default: 0 },
    retryHistory: {
      type: [
        {
          attemptedAt: { type: Date, default: Date.now },
          reason: { type: String, trim: true, maxlength: 400 },
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
        },
      ],
      default: [],
    },
    escalatedAfter4Days: { type: Boolean, default: false },
    escalatedAt: { type: Date },
    finalManualResolution: { type: String, trim: true, maxlength: 600 },
    finalManualResolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    finalManualResolvedAt: { type: Date },
    incident: {
      incidentType: { type: String, enum: ['lost', 'damaged'] },
      description: { type: String, trim: true, maxlength: 600 },
      reportedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reportedAt: { type: Date },
      compensationTarget: { type: String, enum: ['customer', 'seller'] },
      compensationAmountPaise: { type: Number, min: 0 },
      resolutionStatus: { type: String, enum: ['reported', 'resolved'] },
      transactionReference: { type: String, trim: true, maxlength: 120 },
      resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      resolvedAt: { type: Date },
    },
  },
  { _id: false },
);

const returnRequestSchema = new Schema(
  {
    returnRequestId: { type: String, trim: true, maxlength: 40 },
    orderItemId: { type: Schema.Types.ObjectId },
    subOrderId: { type: Schema.Types.ObjectId },
    productId: { type: Schema.Types.ObjectId, ref: 'Product' },
    variantId: { type: Schema.Types.ObjectId },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User' },
    sellerName: { type: String, trim: true, maxlength: 160 },
    productName: { type: String, trim: true },
    imageUrl: { type: String, trim: true },
    variantAttributes: { type: Map, of: String, default: {} },
    quantity: { type: Number, min: 1 },
    unitPricePaise: { type: Number, min: 0 },
    eligibleAmountPaise: { type: Number, min: 0 },
    returnAllowedSnapshot: { type: Boolean, default: false },
    requestType: { type: String, enum: ['return', 'complaint'], default: 'complaint' },
    returnChannel: { type: String, enum: ['app', 'physical_store'], default: 'app' },
    status: {
      type: String,
      enum: [
        'requested',
        'cancelled',
        'rejected',
        'accepted',
        'partner_assigned',
        'picked_up',
        'hub_pending',
        'delivered_to_seller',
        'seller_refused',
        'ready_for_refund',
        'refund_completed',
      ],
      required: true,
    },
    reasonCode: { type: String, enum: RETURN_REASON_CODES, required: true },
    reasonText: { type: String, required: true, trim: true, maxlength: 800 },
    boxConditionImages: { type: [String], default: [] },
    productFaultImages: { type: [String], default: [] },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedAt: { type: Date, required: true, default: Date.now },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: { type: Date },
    cancellationReason: { type: String, trim: true, maxlength: 500 },
    pickupTimingWindow: { type: String, enum: ['same_day', 'evening_conditional_next_day', 'next_day'] },
    pickupTimingMessage: { type: String, trim: true, maxlength: 300 },
    sellerReceiptConfirmed: { type: Boolean, default: false },
    sellerReceiptConfirmedAt: { type: Date },
    sellerRefused: { type: Boolean, default: false },
    sellerRefusalReason: { type: String, trim: true, maxlength: 500 },
    sellerRefusedAt: { type: Date },
    hubCustody: { type: hubCustodySchema },
    auditHistory: {
      type: [
        {
          status: { type: String, trim: true, maxlength: 40, required: true },
          changedAt: { type: Date, required: true, default: Date.now },
          actorType: { type: String, enum: ['user', 'system'], default: 'user' },
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          note: { type: String, trim: true, maxlength: 600 },
        },
      ],
      default: [],
    },
    arbitration: {
      decision: { type: String, enum: ['approved', 'rejected'] },
      faultAttribution: { type: String, enum: RETURN_FAULT_ATTRIBUTIONS },
      penaltyAmountPaise: { type: Number, min: 0, default: 0 },
      penaltyPartyId: { type: Schema.Types.ObjectId, ref: 'User' },
      penaltyLedgerId: { type: Schema.Types.ObjectId, ref: 'PenaltyLedger' },
      reviewNote: { type: String, trim: true, maxlength: 600 },
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reviewedAt: { type: Date },
    },
    reverseDeliveryPartner: {
      userId: { type: Schema.Types.ObjectId, ref: 'User' },
      name: { type: String, trim: true, maxlength: 120 },
      phoneE164: { type: String, trim: true, maxlength: 20 },
      distanceKm: { type: Number, min: 0 },
      latitude: { type: Number, min: -90, max: 90 },
      longitude: { type: Number, min: -180, max: 180 },
      assignedAt: { type: Date },
      assignedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      pickedUpAt: { type: Date },
      deliveredToSellerAt: { type: Date },
    },
    escalatedToSuperAdminBy: { type: Schema.Types.ObjectId, ref: 'User' },
    escalatedToSuperAdminAt: { type: Date },
    exceptionalResolution: {
      approved: { type: Boolean, default: false },
      reason: { type: String, trim: true, maxlength: 600 },
      approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      approvedAt: { type: Date },
    },
    refund: {
      refundAmountPaise: { type: Number, min: 0 },
      deductionAmountPaise: { type: Number, min: 0, default: 0 },
      deductionNote: { type: String, trim: true },
      gateway: { type: String, enum: ['payu', 'razorpay', 'bank_transfer', 'upi'], default: 'payu' },
      gatewayRefundStatus: { type: String, enum: ['pending', 'processing', 'completed', 'failed', 'escalated'], default: 'pending' },
      retryCount: { type: Number, min: 0, default: 0 },
      lastAttemptAt: { type: Date },
      escalatedToSuperAdminAt: { type: Date },
      bankAccountHolderName: { type: String, trim: true },
      bankAccountNumberMasked: { type: String, trim: true },
      bankName: { type: String, trim: true },
      ifscCode: { type: String, trim: true },
      upiId: { type: String, trim: true },
      transactionReference: { type: String, trim: true },
      processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      processedAt: { type: Date },
    },
  },
  { _id: true },
);

const deliveryExceptionSchema = new Schema(
  {
    attemptedAt: { type: Date, default: Date.now },
    riderId: { type: Schema.Types.ObjectId, ref: 'User' },
    reasonCode: {
      type: String,
      enum: [...DELIVERY_EXCEPTION_REASON_CODES],
      required: true,
    },
    reasonNotes: { type: String, default: '' },
    proofImageUrl: { type: String, default: null },
    riderRequestedAction: {
      type: String,
      enum: [...RIDER_REQUESTED_ACTIONS],
      default: 'UNASSIGN_ME',
    },
  },
  { _id: true },
);

const adminResolutionSchema = new Schema(
  {
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
    action: {
      type: String,
      enum: [...ADMIN_RESOLUTION_ACTIONS],
    },
    adminNotes: { type: String },
  },
  { _id: false },
);

const deliveryPricingSnapshotSchema = new Schema(
  {
    farthestShopDistanceKm: { type: Number, min: 0, required: true },
    farthestShopSellerId: { type: Schema.Types.ObjectId, ref: 'User' },
    farthestShopName: { type: String, trim: true, maxlength: 160 },
    shopCount: { type: Number, min: 1, required: true },
    applicableSlabLabel: { type: String, trim: true, maxlength: 120, required: true },
    applicableSlabType: { type: String, enum: ['base', 'additional'], required: true },
    slabMinDistanceKm: { type: Number, min: 0, required: true },
    slabMaxDistanceKm: { type: Number, min: 0, default: null },
    customerDeliveryFeePaise: { type: Number, min: 0, required: true },
    deliveryPartnerPayoutPaise: { type: Number, min: 0, required: true },
    configVersion: { type: Number, min: 1, default: null },
    configEffectiveFrom: { type: Date, default: null },
    calculatedAt: { type: Date, required: true },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    orderReference: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    customerName: { type: String, required: true, trim: true, maxlength: 120 },
    customerPhoneE164: { type: String, required: true },
    address: { type: addressSchema },
    deliveryInstructions: { type: String, trim: true, maxlength: 500 },
    fulfilmentMethod: { type: String, enum: ['delivery', 'pickup'], required: true },
    items: { type: [orderItemSchema], required: true },
    subtotalPaise: { type: Number, required: true, min: 0 },
    originalSubtotalPaise: { type: Number, min: 0 },
    rejectedItemsSubtotalPaise: { type: Number, min: 0, default: 0 },
    deliveryFeePaise: { type: Number, required: true, min: 0 },
    deliveryDistanceKm: { type: Number, min: 0 },
    deliveryPartnerPayoutPaise: { type: Number, min: 0 },
    deliveryPricingSnapshot: { type: deliveryPricingSnapshotSchema },
    totalPaise: { type: Number, required: true, min: 0 },
    originalTotalPaise: { type: Number, min: 0 },
    confirmationDeadlineAt: { type: Date, index: true },
    itemRefunds: { type: [itemRefundRecordSchema], default: [] },
    reservationExpiresAt: { type: Date, index: true },
    cancellationReason: { type: String, trim: true, maxlength: 300 },
    paymentMethod: { type: String, enum: ['upi', 'cash', 'card', 'netbanking', 'doorstep_upi', 'razorpay', 'payu'], required: true },
    paymentStatus: {
      type: String,
      enum: ['pending_verification', 'confirmed', 'rejected', 'refunded'],
      default: 'pending_verification',
      required: true,
      index: true,
    },
    paymentEvents: { type: [paymentEventSchema], default: [] },
    razorpay: {
      orderId: { type: String, trim: true },
      paymentId: { type: String, trim: true },
      signature: { type: String, trim: true },
    },
    payu: {
      txnid: { type: String, trim: true },
      mihpayid: { type: String, trim: true },
      status: { type: String, trim: true },
      mode: { type: String, trim: true },
      bankRefNum: { type: String, trim: true },
    },
    fulfilmentStatus: {
      type: String,
      enum: [...FULFILMENT_STATUS_ENUM],
      default: 'placed',
      required: true,
    },
    statusHistory: { type: [statusHistorySchema], default: [] },
    sellerPickup: { type: sellerPickupSchema },
    subOrders: { type: [subOrderSchema], default: [] },
    pickupStops: { type: [pickupStopSchema], default: [] },
    deliveryPartner: { type: deliveryPartnerSchema },
    deliveryPartnerHistory: { type: [deliveryPartnerAssignmentSchema], default: [] },
    cancellationRequest: {
      requestedAt: Date,
      customerNote: { type: String, trim: true, maxlength: 500 },
      reviewedAt: Date,
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      decision: { type: String, enum: ['approved', 'rejected'] },
      adminNote: { type: String, trim: true, maxlength: 500 },
    },
    preDispatchInspection: { type: preDispatchInspectionSchema },
    returnRequest: { type: returnRequestSchema },
    returnRequests: { type: [returnRequestSchema], default: [] },
    hubCustody: { type: hubCustodySchema },
    rtoSellerReceiptConfirmed: { type: Boolean, default: false },
    rtoSellerReceiptConfirmedAt: { type: Date },
    rtoSellerRefused: { type: Boolean, default: false },
    rtoSellerRefusalReason: { type: String, trim: true, maxlength: 500 },
    assignmentReminderSentAt: { type: Date },
    assignmentTimeoutAlertedAt: { type: Date },
    partnerAcceptedAt: { type: Date },
    internalNotes: { type: [String], default: [] },
    deliveryStatus: {
      type: String,
      enum: [...DELIVERY_STATUS_ENUM],
      default: 'UNASSIGNED',
      index: true,
    },
    deliveryExceptions: { type: [deliveryExceptionSchema], default: [] },
    adminResolution: { type: adminResolutionSchema },
    deliveryOtp: { type: String, trim: true, maxlength: 6 },
    deliveryOtpVerifiedAt: Date,
    doorstepPayment: {
      mode: { type: String, enum: ['cash', 'upi_qr', 'prepaid_online'], default: 'cash' },
      upiUtr: { type: String, trim: true, maxlength: 30 },
      collectedAmountPaise: { type: Number, min: 0 },
      collectedAt: Date,
      remittedToCityAdmin: { type: Boolean, default: false },
      remittedAt: Date,
      remittedReceiptNumber: { type: String, trim: true },
      receivedByAdminId: { type: Schema.Types.ObjectId, ref: 'User' },
      notes: { type: String, trim: true, maxlength: 300 },
    },
  },
  { timestamps: true },
);

orderSchema.pre('validate', function () {
  const self = this as unknown as { deliveryOtp?: string };
  if (!self.deliveryOtp) {
    // shortcut: fixed test OTP while no OTP provider is configured, switch back to randomInt when live SMS OTP is enabled
    const usesLiveOtp = process.env.OTP_PROVIDER === 'msg91' && Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID);
    self.deliveryOtp = usesLiveOtp ? randomInt(1000, 10000).toString() : ((process.env.DEV_OTP_CODE || '246810').trim() || '246810');
  }
});

orderSchema.index({ createdAt: -1 });
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ idempotencyKey: 1, customerId: 1 }, { unique: true });
orderSchema.index({ fulfilmentStatus: 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index({ 'deliveryPartner.userId': 1, createdAt: -1 });
orderSchema.index({ deliveryStatus: 1, createdAt: -1 });
orderSchema.index({ 'items.sellerId': 1, createdAt: -1 });
orderSchema.index({ 'subOrders.sellerId': 1, createdAt: -1 });
orderSchema.index({ 'sellerPickup.sellerId': 1, createdAt: -1 });
orderSchema.index({ 'address.city': 1, createdAt: -1 });
orderSchema.index({ 'address.district': 1, createdAt: -1 });
orderSchema.index({ 'sellerPickup.city': 1, createdAt: -1 });
orderSchema.index({ 'returnRequests.status': 1, createdAt: -1 });

export const Order = model('Order', orderSchema);
export type OrderRecord = InferSchemaType<typeof orderSchema>;
