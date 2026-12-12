import { Schema, model } from 'mongoose';

const deliveryPartnerApplicationSchema = new Schema(
  {
    name: { type: String, trim: true, required: true, maxlength: 120 },
    phoneE164: { type: String, required: true, maxlength: 16 },
    city: { type: String, trim: true, required: true, maxlength: 100, index: true },
    requestedLocalities: {
      type: [String],
      required: true,
      validate: [(localities: string[]) => localities.length > 0 && localities.length <= 20, 'Select between 1 and 20 localities.'],
    },
    applicantNote: { type: String, trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: ['draft', 'pending', 'approved', 'rejected', 'needs_info', 'action_required'],
      default: 'pending',
      required: true,
    },
    reviewNote: { type: String, trim: true, maxlength: 1000 },
    flaggedFields: { type: [String], default: [] },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    createdByAdminId: { type: Schema.Types.ObjectId, ref: 'User' },

    // Personal Information
    dateOfBirth: { type: String, trim: true, maxlength: 20 },
    gender: { type: String, trim: true, maxlength: 30 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    state: { type: String, trim: true, maxlength: 80 },
    selfieUrl: { type: String, trim: true },
    emergencyContactName: { type: String, trim: true, maxlength: 120 },
    emergencyContactRel: { type: String, trim: true, maxlength: 50 },
    emergencyContactPhone: { type: String, trim: true, maxlength: 16 },
    residentialAddress: { type: String, trim: true, maxlength: 300 },
    pincode: { type: String, trim: true, maxlength: 6 },

    // Identity Verification (masked/hashed — never store raw ID numbers in plaintext)
    identityDocType: { type: String, trim: true, maxlength: 40 },
    identityDocNumberMasked: { type: String, trim: true, maxlength: 32 },
    identityDocNumberHash: { type: String, trim: true, maxlength: 64 },
    addressProofType: { type: String, trim: true, maxlength: 40 },
    addressProofUrl: { type: String, trim: true },

    // Vehicle Information
    vehicleType: { type: String, enum: ['BICYCLE', 'SCOOTER', 'MOTORCYCLE', 'E_RICKSHAW', 'OTHER'], default: 'BICYCLE' },
    maxDeliveryRadiusKm: { type: Number, default: 3.0 },
    dlNumber: { type: String, trim: true, maxlength: 30 },
    dlExpiryDate: Date,
    vehicleRcNumber: { type: String, trim: true, maxlength: 30 },

    // Document Uploads / References
    govIdUrl: { type: String, trim: true },
    dlFrontUrl: { type: String, trim: true },
    dlBackUrl: { type: String, trim: true },
    vehicleRcUrl: { type: String, trim: true },
    vehicleInsuranceUrl: { type: String, trim: true },
    pollutionCertUrl: { type: String, trim: true },
    passbookDocUrl: { type: String, trim: true },

    // Internal City Admin Verification
    internalVerification: {
      documentsChecked: { type: Boolean, default: false },
      identityStatus: { type: String, enum: ['pending', 'verified', 'correction_required'], default: 'pending' },
      vehicleStatus: { type: String, enum: ['pending', 'verified', 'correction_required'], default: 'pending' },
      bankStatus: { type: String, enum: ['pending', 'verified', 'correction_required'], default: 'pending' },
      physicalInductionStatus: { type: String, enum: ['pending', 'completed'], default: 'pending' },
      remarks: { type: String, trim: true, maxlength: 1000 },
    },

    statusHistory: {
      type: [
        {
          status: { type: String, required: true },
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorName: { type: String, trim: true },
          note: { type: String, trim: true, maxlength: 1000 },
          changedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },

    // Double-entry Banking & Payout Parameters
    bankDetails: {
      accountHolderName: { type: String, trim: true, maxlength: 120 },
      accountNumberMasked: { type: String, trim: true, maxlength: 34 },
      accountNumberEncrypted: { type: String, select: false },
      accountNumberHash: { type: String, trim: true, maxlength: 64 },
      ifscCode: { type: String, trim: true, maxlength: 11 },
      bankName: { type: String, trim: true, maxlength: 150 },
      branchName: { type: String, trim: true, maxlength: 150 },
      upiVpa: { type: String, trim: true, maxlength: 100 },
      isVerified: { type: Boolean, default: false },
    },
  },
  { timestamps: true },
);

deliveryPartnerApplicationSchema.index({ city: 1, status: 1, createdAt: -1 });
deliveryPartnerApplicationSchema.index({ phoneE164: 1, city: 1, status: 1 });

export const DeliveryPartnerApplication = model('DeliveryPartnerApplication', deliveryPartnerApplicationSchema);
