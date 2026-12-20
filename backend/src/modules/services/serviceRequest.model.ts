import { Schema, model } from 'mongoose';

export const SERVICE_REQUEST_STATUS_ENUM = [
  'pending',
  'contacted',
  'provider_shared',
  'completed',
  'cancelled',
] as const;

export type ServiceRequestStatus = (typeof SERVICE_REQUEST_STATUS_ENUM)[number];

const serviceRequestSchema = new Schema(
  {
    requestReference: { type: String, required: true, unique: true, trim: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    customerName: { type: String, required: true, trim: true, maxlength: 120 },
    customerPhoneE164: { type: String, required: true, trim: true, maxlength: 20 },
    customerEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
    city: { type: String, required: true, trim: true, maxlength: 100, default: 'Damoh' },
    pincode: { type: String, required: true, trim: true, maxlength: 6, default: '470661' },
    locality: { type: String, trim: true, maxlength: 120 },
    address: { type: String, required: true, trim: true, maxlength: 500 },

    serviceSno: { type: Number, required: true, min: 1, max: 100 },
    serviceSlug: { type: String, required: true, trim: true, index: true },
    serviceCategory: { type: String, required: true, trim: true },
    serviceName: { type: String, required: true, trim: true },
    serviceMode: { type: String, required: true, trim: true },

    preferredDate: { type: String, trim: true, maxlength: 40 },
    preferredTimeSlot: { type: String, trim: true, maxlength: 60 },
    notes: { type: String, trim: true, maxlength: 1000 },

    status: {
      type: String,
      enum: [...SERVICE_REQUEST_STATUS_ENUM],
      required: true,
      default: 'pending',
      index: true,
    },

    assignedProvider: {
      name: { type: String, trim: true, maxlength: 120 },
      phone: { type: String, trim: true, maxlength: 30 },
      address: { type: String, trim: true, maxlength: 300 },
      notes: { type: String, trim: true, maxlength: 1000 },
      sharedAt: { type: Date },
      sharedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },

    cityAdminNotes: { type: String, trim: true, maxlength: 1000 },
    contactedAt: { type: Date },
    completedAt: { type: Date },
    handledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

serviceRequestSchema.index({ city: 1, status: 1, createdAt: -1 });

export const ServiceRequest = model('ServiceRequest', serviceRequestSchema);
