import { z } from 'zod';
import { isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE } from '../../config/serviceability.js';
import { SELLER_ITEM_REJECTION_REASON_CODES } from '../orders/order.model.js';

export const sellerOnboardingSchema = z.object({
  phone: z.string().trim().optional(),
  commissionPolicyAccepted: z.literal(true),
  taxDetails: z.object({
    hasGst: z.boolean().default(false),
    gstin: z.string().trim().toUpperCase().optional().or(z.literal('')),
    hasEnrolmentId: z.boolean().default(false),
    enrolmentId: z.string().trim().toUpperCase().optional().or(z.literal('')),
    panNumber: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'Enter a valid 10-character PAN.'),
    businessName: z.string().trim().min(2).max(200),
    email: z.string().trim().email(),
  }),
  pickupAddress: z.object({
    addressType: z.enum(['shop', 'warehouse', 'home']).optional().default('shop'),
    streetAddress: z.string().trim().min(3).max(300),
    locality: z.string().trim().max(150).optional().default(''),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.').refine(isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE),
    landmark: z.string().trim().max(150).optional().default(''),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
  }),
  bankDetails: z.object({
    accountHolderName: z.string().trim().min(2).max(150),
    bankName: z.string().trim().max(150).optional().default(''),
    accountNumber: z.string().trim().regex(/^\d{9,18}$/, 'Bank account number must be between 9 and 18 digits.'),
    ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC code.'),
    accountType: z.enum(['SAVINGS', 'CURRENT']).default('SAVINGS'),
    upiId: z.string().trim().max(120).optional().or(z.literal('')),
  }),
  supplierDetails: z.object({
    shgCode: z.string().trim().toUpperCase().optional().or(z.literal('')),
    shgName: z.string().trim().min(2).max(200),
    storeDisplayName: z.string().trim().max(200).optional().or(z.literal('')),
    storeDescription: z.string().trim().max(1000).optional().or(z.literal('')),
    shgLeaderName: z.string().trim().min(2).max(150),
    numberOfMembers: z.coerce.number().int().min(1).default(1),
    category: z.enum(['HANDICRAFT', 'TEXTILES', 'FOOD', 'HERBAL']),
    isFoodSeller: z.boolean().default(false),
    fssaiNumber: z.string().trim().optional().or(z.literal('')),
    district: z.string().trim().min(2).max(100),
  }),
  operatingHours: z.object({
    openTime: z.string().trim().default('09:30'),
    closeTime: z.string().trim().default('20:30'),
    weeklyOffDays: z.array(z.string().trim()).optional().default([]),
    isClosedOverride: z.boolean().optional().default(false),
  }).optional(),
}).superRefine((data, ctx) => {
  if (data.supplierDetails.isFoodSeller || data.supplierDetails.category === 'FOOD') {
    if (!data.supplierDetails.fssaiNumber || !/^\d{14}$/.test(data.supplierDetails.fssaiNumber.trim())) {
      ctx.addIssue({
        code: 'custom',
        path: ['supplierDetails', 'fssaiNumber'],
        message: 'Food sellers must provide a valid 14-digit numeric FSSAI registration number.',
      });
    }
  }
});

export type SellerOnboardingInput = z.infer<typeof sellerOnboardingSchema>;

export const sellerProfileUpdateSchema = z.object({
  shgName: z.string().trim().min(2).max(160),
  representative: z.string().trim().min(2).max(120),
  registeredAddress: z.string().trim().min(5).max(500),
  storeDescription: z.string().trim().max(1000).default(''),
  taxDetails: z.object({
    hasGst: z.boolean().optional(),
    gstin: z.string().trim().optional(),
    hasEnrolmentId: z.boolean().optional(),
    enrolmentId: z.string().trim().optional(),
    panNumber: z.string().trim().optional(),
    panCardUrl: z.string().trim().optional(),
    gstCertificateUrl: z.string().trim().optional(),
    businessName: z.string().trim().optional(),
    email: z.string().trim().optional(),
  }).optional(),
  pickupAddress: z.object({
    streetAddress: z.string().trim().optional(),
    locality: z.string().trim().optional(),
    city: z.string().trim().optional(),
    state: z.string().trim().optional(),
    pincode: z.string().trim().refine((val) => !val || isServiceablePincode(val), PINCODE_NOT_SERVICEABLE_MESSAGE).optional(),
    landmark: z.string().trim().optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
    storefrontPhotoUrl: z.string().trim().optional(),
  }).optional(),
  bankDetails: z.object({
    accountHolderName: z.string().trim().optional(),
    bankName: z.string().trim().optional(),
    accountNumber: z.string().trim().optional(),
    ifscCode: z.string().trim().optional(),
    accountType: z.enum(['SAVINGS', 'CURRENT']).optional(),
    upiId: z.string().trim().max(120).optional(),
  }).optional(),
  supplierDetails: z.object({
    category: z.enum(['HANDICRAFT', 'TEXTILES', 'FOOD', 'HERBAL']).optional(),
    fssaiNumber: z.string().trim().optional(),
    numberOfMembers: z.number().int().min(1).max(500).optional(),
  }).optional(),
  operatingHours: z.object({
    openTime: z.string().trim().optional(),
    closeTime: z.string().trim().optional(),
    splitShift: z.object({
      enabled: z.boolean().optional(),
      breakStart: z.string().trim().optional(),
      breakEnd: z.string().trim().optional(),
    }).optional(),
    weeklyOffDays: z.array(z.string().trim()).optional(),
    isClosedOverride: z.boolean().optional(),
  }).optional(),
}).strict().superRefine((data, ctx) => {
  const fssai = data.supplierDetails?.fssaiNumber?.trim() || '';
  if (data.supplierDetails?.category === 'FOOD' && !/^\d{14}$/.test(fssai)) {
    ctx.addIssue({
      code: 'custom',
      path: ['supplierDetails', 'fssaiNumber'],
      message: 'A valid 14-digit FSSAI license number is mandatory for Food & Grocery sellers.',
    });
  } else if (fssai && !/^\d{14}$/.test(fssai)) {
    ctx.addIssue({
      code: 'custom',
      path: ['supplierDetails', 'fssaiNumber'],
      message: 'FSSAI license number must be exactly 14 digits.',
    });
  }
});

export const sellerInventoryHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export const sellerOrderParamsSchema = z.object({
  orderId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid order ID.'),
}).strict();

export const sellerOrderItemParamsSchema = z.object({
  orderId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid order ID.'),
  itemId: z.string().trim().min(1, 'Invalid order item ID.').max(64),
}).strict();

export const sellerRejectOrderItemSchema = z.object({
  reasonCode: z.enum(SELLER_ITEM_REJECTION_REASON_CODES),
  explanation: z
    .string()
    .trim()
    .min(1, 'Please explain why you cannot fulfil this product.')
    .max(1000, 'Explanation must be 1000 characters or fewer.'),
}).strict();

export const sellerOrderStatusUpdateSchema = z.object({
  status: z.enum(['accepted', 'preparing', 'ready_for_pickup', 'completed']),
  note: z.string().trim().max(500).optional(),
  inspectionImageUrls: z.array(z.string().trim().min(1)).length(5).optional(),
  inspectionNote: z.string().trim().max(500).optional(),
}).strict();

export const sellerInspectionImagesUploadSchema = z.object({
  imageUrls: z.array(z.string().trim().min(1)).length(5, 'Exactly 5 pre-dispatch inspection images are required.'),
  inspectionNote: z.string().trim().max(500).optional(),
}).strict();

export const sellerAvailabilitySchema = z.object({
  isOpen: z.boolean(),
}).strict();

export const verifyIfscSchema = z.object({
  ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC code.'),
}).strict();
