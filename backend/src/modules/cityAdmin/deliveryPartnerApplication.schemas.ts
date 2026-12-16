import { z } from 'zod';

const phoneSchema = z.string().trim()
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .transform((value) => (value.startsWith('+') ? value : `+91${value}`))
  .refine((value) => /^\+91[6-9]\d{9}$/.test(value), 'Enter a valid 10-digit Indian mobile number.');

const baseRiderApplicationFields = {
  name: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  city: z.string().trim().min(2).max(100),
  requestedLocalities: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
  applicantNote: z.string().trim().max(1000).optional(),

  // Personal Biodata
  selfieUrl: z.string().trim().optional(),
  emergencyContactName: z.string().trim().max(120).optional(),
  emergencyContactRel: z.string().trim().max(50).optional(),
  emergencyContactPhone: z.string().trim().max(16).optional(),
  residentialAddress: z.string().trim().max(300).optional(),
  pincode: z.string().trim().max(6).optional(),

  // Banking (Double-entry validation)
  accountNumber: z.string().trim().optional(),
  confirmAccountNumber: z.string().trim().optional(),
  ifscCode: z.string().trim().max(11).optional(),
  bankName: z.string().trim().max(150).optional(),
  branchName: z.string().trim().max(150).optional(),
  upiVpa: z.string().trim().max(100).optional(),
  passbookDocUrl: z.string().trim().optional(),
};

const bicycleRiderSchema = z.object({
  ...baseRiderApplicationFields,
  vehicleType: z.literal('BICYCLE').default('BICYCLE'),
  // No-DL rule: driving license is waived; a government ID is captured instead.
  govIdUrl: z.string().trim().optional(),
  serviceRadiusKm: z.coerce.number().positive().max(50).default(3.0),
  dlNumber: z.string().trim().optional(),
  dlExpiryDate: z.string().optional(),
  vehicleRcNumber: z.string().trim().optional(),
  dlFrontUrl: z.string().trim().optional(),
  dlBackUrl: z.string().trim().optional(),
});

const motorcycleRiderSchema = z.object({
  ...baseRiderApplicationFields,
  vehicleType: z.literal('MOTORCYCLE'),
  dlNumber: z.string().trim().min(8, 'DL Number is mandatory for two-wheelers'),
  dlExpiryDate: z.string().min(1, 'DL Expiry Date is mandatory'),
  vehicleRcNumber: z.string().trim().min(6, 'Vehicle RC is mandatory for two-wheelers'),
  dlFrontUrl: z.string().trim().min(1, 'DL Front image is mandatory'),
  dlBackUrl: z.string().trim().min(1, 'DL Back image is mandatory'),
  govIdUrl: z.string().trim().optional(),
  serviceRadiusKm: z.coerce.number().positive().max(50).optional(),
});

export const createDeliveryPartnerApplicationSchema = z.discriminatedUnion('vehicleType', [
  bicycleRiderSchema,
  motorcycleRiderSchema,
  z.object({
    ...baseRiderApplicationFields,
    vehicleType: z.literal('E_RICKSHAW'),
    dlNumber: z.string().trim().min(8, 'DL Number is mandatory for E-Rickshaw delivery partners'),
    dlExpiryDate: z.string().min(1, 'DL Expiry Date is mandatory'),
    vehicleRcNumber: z.string().trim().min(6, 'Vehicle RC is mandatory for E-Rickshaw delivery partners'),
    dlFrontUrl: z.string().trim().min(1, 'DL Front image is mandatory'),
    dlBackUrl: z.string().trim().min(1, 'DL Back image is mandatory'),
    govIdUrl: z.string().trim().optional(),
    serviceRadiusKm: z.coerce.number().positive().max(50).optional(),
  }),
]).superRefine((input, context) => {
  if (new Set(input.requestedLocalities.map((locality) => locality.toLocaleLowerCase())).size !== input.requestedLocalities.length) {
    context.addIssue({ code: 'custom', path: ['requestedLocalities'], message: 'A locality can only be selected once.' });
  }
  if (input.accountNumber && input.confirmAccountNumber && input.accountNumber !== input.confirmAccountNumber) {
    context.addIssue({ code: 'custom', path: ['confirmAccountNumber'], message: 'Bank account numbers do not match.' });
  }
});

export const deliveryPartnerApplicationListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['draft', 'pending', 'approved', 'rejected', 'needs_info', 'action_required']).optional(),
}).strict();

export const reviewDeliveryPartnerApplicationSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'needs_info', 'action_required']),
  note: z.string().trim().max(1000).optional(),
  flaggedFields: z.array(z.string().trim()).default([]),
}).strict().superRefine((input, context) => {
  if ((input.decision === 'rejected' || input.decision === 'action_required') && !input.note) {
    context.addIssue({ code: 'custom', path: ['note'], message: 'A review or rejection reason is required.' });
  }
});


export const damohDeliveryPartnerOnboardingSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter full legal name.').max(120),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number starting with 6-9.'),
  emergencyPhone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit emergency phone number starting with 6-9.'),
  dob: z.string().trim().min(1, 'Enter date of birth.'),
  vehicleType: z.enum(['BIKE', 'EV', 'CYCLE', 'E_RICKSHAW']),
  dlNumber: z.string().trim().toUpperCase().optional(),
  rcNumber: z.string().trim().toUpperCase().optional(),
  panNumber: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'Enter a valid 10-character PAN (e.g. ABCDE1234F).'),
  aadharNumber: z.string().trim().regex(/^\d{12}$/, 'Enter a valid 12-digit Aadhaar number.'),
  bankDetails: z.object({
    accountHolderName: z.string().trim().min(2, 'Enter account holder name.'),
    bankName: z.string().trim().min(2, 'Enter bank name.'),
    branchName: z.string().trim().min(2, 'Enter branch name.'),
    accountNumber: z.string().trim().min(8, 'Enter valid bank account number.'),
    confirmAccountNumber: z.string().trim().min(8, 'Confirm bank account number.'),
    ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character RBI IFSC code.'),
  }),
}).superRefine((input, ctx) => {
  if (input.bankDetails.accountNumber !== input.bankDetails.confirmAccountNumber) {
    ctx.addIssue({
      code: 'custom',
      path: ['bankDetails', 'confirmAccountNumber'],
      message: 'Bank account numbers do not match in double-entry verification.',
    });
  }

  if (input.vehicleType === 'BIKE' || input.vehicleType === 'EV' || input.vehicleType === 'E_RICKSHAW') {
    const dl = input.dlNumber || '';
    if (!/^[A-Z]{2}[0-9]{2}[0-9]{11}$/.test(dl)) {
      ctx.addIssue({
        code: 'custom',
        path: ['dlNumber'],
        message: 'Enter a valid Driving License in Parivahan format (e.g. MP1520210001234).',
      });
    }
    const rc = input.rcNumber || '';
    if (!rc || rc.length < 5) {
      ctx.addIssue({
        code: 'custom',
        path: ['rcNumber'],
        message: 'Enter a valid Vehicle Registration (RC) number.',
      });
    }
  }

  const birthDate = new Date(input.dob);
  if (isNaN(birthDate.getTime())) {
    ctx.addIssue({
      code: 'custom',
      path: ['dob'],
      message: 'Enter a valid date of birth.',
    });
  } else {
    const ageDiffMs = Date.now() - birthDate.getTime();
    const ageDate = new Date(ageDiffMs);
    const age = Math.abs(ageDate.getUTCFullYear() - 1970);
    if (age < 18) {
      ctx.addIssue({
        code: 'custom',
        path: ['dob'],
        message: 'Delivery partner must be at least 18 years old.',
      });
    }
  }
});

export type DamohDeliveryPartnerOnboardingInput = z.infer<typeof damohDeliveryPartnerOnboardingSchema>;

export const cityAdminRegisterDeliveryPartnerSchema = z.object({
  saveMode: z.enum(['draft', 'pending', 'activate']).default('pending'),
  name: z.string().trim().min(2, 'Full legal name is required.').max(120),
  dateOfBirth: z.string().trim().max(20).optional(),
  gender: z.string().trim().max(30).optional(),
  phone: phoneSchema,
  email: z.string().trim().email('Enter a valid email address.').optional().or(z.literal('')),
  selfieUrl: z.string().trim().optional(),
  residentialAddress: z.string().trim().max(300).optional(),
  state: z.string().trim().max(80).optional(),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.').optional().or(z.literal('')),
  requestedLocalities: z.array(z.string().trim().min(1).max(100)).min(1).max(20).optional(),
  identityDocType: z.string().trim().max(40).optional(),
  identityDocNumber: z.string().trim().max(40).optional(),
  govIdUrl: z.string().trim().optional(),
  addressProofType: z.string().trim().max(40).optional(),
  addressProofUrl: z.string().trim().optional(),
  vehicleType: z.enum(['BICYCLE', 'SCOOTER', 'MOTORCYCLE', 'E_RICKSHAW', 'OTHER']).default('MOTORCYCLE'),
  vehicleRcNumber: z.string().trim().max(30).optional(),
  dlNumber: z.string().trim().max(30).optional(),
  dlExpiryDate: z.string().trim().max(30).optional(),
  dlFrontUrl: z.string().trim().optional(),
  vehicleRcUrl: z.string().trim().optional(),
  vehicleInsuranceUrl: z.string().trim().optional(),
  pollutionCertUrl: z.string().trim().optional(),
  accountHolderName: z.string().trim().max(120).optional(),
  bankName: z.string().trim().max(150).optional(),
  accountNumber: z.string().trim().max(34).optional(),
  confirmAccountNumber: z.string().trim().max(34).optional(),
  ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC code.').optional().or(z.literal('')),
  passbookDocUrl: z.string().trim().optional(),
  emergencyContactName: z.string().trim().max(120).optional(),
  emergencyContactRel: z.string().trim().max(50).optional(),
  emergencyContactPhone: z.string().trim().max(16).optional(),
  internalVerification: z.object({
    documentsChecked: z.boolean().default(false),
    identityStatus: z.enum(['pending', 'verified', 'correction_required']).default('pending'),
    vehicleStatus: z.enum(['pending', 'verified', 'correction_required']).default('pending'),
    bankStatus: z.enum(['pending', 'verified', 'correction_required']).default('pending'),
    physicalInductionStatus: z.enum(['pending', 'completed']).default('pending'),
    remarks: z.string().trim().max(1000).optional(),
  }).optional(),
}).strict().superRefine((input, ctx) => {
  if (input.accountNumber && input.confirmAccountNumber && input.accountNumber !== input.confirmAccountNumber) {
    ctx.addIssue({ code: 'custom', path: ['confirmAccountNumber'], message: 'Bank account numbers do not match.' });
  }
  if (input.saveMode === 'activate') {
    if (!input.internalVerification?.documentsChecked) {
      ctx.addIssue({ code: 'custom', path: ['internalVerification', 'documentsChecked'], message: 'Confirm documents checked before activating partner.' });
    }
    if (input.internalVerification?.physicalInductionStatus !== 'completed') {
      ctx.addIssue({ code: 'custom', path: ['internalVerification', 'physicalInductionStatus'], message: 'Physical induction must be completed before activating partner.' });
    }
  }
});
