import { Schema, model } from 'mongoose';

const enrolmentRecordSchema = new Schema(
  {
    enrolmentId: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 30 },
    legalNameOfBusiness: { type: String, trim: true, default: '', maxlength: 200 },
    tradeName: { type: String, trim: true, default: '', maxlength: 200 },
    sellerName: { type: String, trim: true, default: '', maxlength: 150 },
    panNumber: { type: String, uppercase: true, trim: true, default: '', maxlength: 10 },
    stateCode: { type: String, trim: true, default: '23', maxlength: 2 },
    stateName: { type: String, trim: true, default: 'Madhya Pradesh', maxlength: 100 },
    district: { type: String, trim: true, default: 'Damoh', maxlength: 100 },
    source: {
      type: String,
      enum: ['city_admin_onboarding', 'city_admin_verified', 'seller_onboarding', 'gst_portal'],
      default: 'gst_portal',
      required: true,
    },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    addedByRole: { type: String, trim: true, default: 'system' },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    status: { type: String, enum: ['ACTIVE', 'REVOKED'], default: 'ACTIVE', required: true },
  },
  { timestamps: true },
);

export const EnrolmentRecord = model('EnrolmentRecord', enrolmentRecordSchema);
