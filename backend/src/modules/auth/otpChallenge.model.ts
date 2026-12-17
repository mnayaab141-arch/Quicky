import { Schema, model } from 'mongoose';

const otpChallengeSchema = new Schema(
  {
    channel: { type: String, enum: ['phone', 'email'], required: true, default: 'phone' },
    identifier: { type: String, required: true, trim: true },
    phoneE164: { type: String, trim: true },
    purpose: {
      type: String,
      enum: ['auth', 'signup', 'link_email', 'change_phone', 'cod_verification'],
      required: true,
      default: 'auth',
    },
    codeHash: { type: String },
    providerRequestId: { type: String },
    expiresAt: { type: Date, required: true, expires: 0 },
    attempts: { type: Number, default: 0, required: true },
    verificationStartedAt: { type: Date },
    lastRequestedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

otpChallengeSchema.index({ channel: 1, identifier: 1 }, { unique: true });

export const OtpChallenge = model('OtpChallenge', otpChallengeSchema);
