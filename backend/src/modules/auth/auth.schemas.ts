import { z } from 'zod';
import { isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE } from '../../config/serviceability.js';

const normalizedPhoneSchema = z.string().trim().transform((value) => {
  const compact = value.replace(/[\s()-]/g, '');
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^\+91[6-9]\d{9}$/.test(compact)) return compact;
  return compact;
}).pipe(z.string().regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number.'));

export const requestOtpSchema = z.object({
  phone: normalizedPhoneSchema,
});

export const verifyOtpSchema = z.object({
  phone: normalizedPhoneSchema,
  otp: z.string().optional(),
  code: z.string().optional(),
}).refine((data) => Boolean((data.otp && /^\d{6}$/.test(data.otp)) || (data.code && /^\d{6}$/.test(data.code))), {
  message: 'OTP must contain six digits.',
});

const DATA_IMAGE_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: normalizedPhoneSchema.optional(),
  email: z.string().trim().email('Enter a valid email address.').optional().or(z.literal('')),
  gender: z.enum(['female', 'male', 'non_binary', 'prefer_not_to_say']).optional().or(z.literal('')),
  dateOfBirth: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date (YYYY-MM-DD).').optional().or(z.literal('')),
  profilePhotoUrl: z
    .string()
    .trim()
    .max(350_000, 'Profile image is too large. Please choose a smaller photo.')
    .refine(
      (val) => {
        if (!val) return true;
        if (DATA_IMAGE_URL_REGEX.test(val)) return true;
        try {
          const parsed = new URL(val);
          return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && val.length <= 500;
        } catch {
          return false;
        }
      },
      'Upload a valid image (JPG, PNG, WebP) or enter a valid image URL.',
    )
    .optional(),
}).strict();

export const changePhoneSchema = z.object({
  phone: normalizedPhoneSchema,
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must contain six digits.'),
}).strict();

export const requestEmailLinkSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
}).strict();

export const verifyEmailLinkSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must contain six digits.'),
}).strict();

export const savedAddressSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  label: z.string().trim().min(1).max(40).default('Home'),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().regex(/^\+91[6-9]\d{9}$/),
  addressLine1: z.string().trim().max(200).default(''),
  addressLine2: z.string().trim().max(200).optional(),
  locality: z.string().trim().min(1).max(100),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.').refine(isServiceablePincode, PINCODE_NOT_SERVICEABLE_MESSAGE),
  houseNumber: z.string().trim().max(100).optional(),
  street: z.string().trim().max(150).optional(),
  area: z.string().trim().max(100).optional(),
  landmark: z.string().trim().max(150).optional(),
  villageOrCity: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  locationAccuracyMeters: z.number().min(0).max(100_000).optional(),
  formattedAddress: z.string().trim().max(700).optional(),
  deliveryInstructions: z.string().trim().max(500).optional(),
  isDefault: z.boolean().default(false),
}).strict();

export const addressIdParamsSchema = z.object({
  addressId: z.string().regex(/^[a-f\d]{24}$/i),
}).strict();

export const addressSearchQuerySchema = z.object({
  q: z.string().trim().min(3).max(120),
}).strict();

export const addressReverseQuerySchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
}).strict();

export const replaceSavedAddressesSchema = z.object({
  addresses: z.array(savedAddressSchema).max(10),
}).strict();

export const emailRegisterSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: normalizedPhoneSchema,
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
}).strict();

export const emailLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Password is required.').max(128),
}).strict();

export const notificationPrefsSchema = z.object({
  orderUpdates: z.boolean().optional(),
  paymentUpdates: z.boolean().optional(),
  cancellationRefundUpdates: z.boolean().optional(),
  offersPromotions: z.boolean().optional(),
}).strict();

export const savedProductParamsSchema = z.object({
  productId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid product ID.'),
}).strict();

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
