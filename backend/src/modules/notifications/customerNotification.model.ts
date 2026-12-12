import { Schema, model } from 'mongoose';

export const CUSTOMER_NOTIFICATION_CATEGORIES = [
  'order',
  'payment',
  'cancellation_refund',
  'offers',
  'seller_order',
  'seller_product',
  'seller_inventory',
  'seller_registration',
  'seller_return',
  'seller_settlement',
  'security',
] as const;

export type CustomerNotificationCategory = (typeof CUSTOMER_NOTIFICATION_CATEGORIES)[number];

const customerNotificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: { type: String, enum: [...CUSTOMER_NOTIFICATION_CATEGORIES], required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 600 },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    orderReference: { type: String, trim: true, maxlength: 64 },
    readAt: { type: Date, default: null },
  },
  { timestamps: true },
);

customerNotificationSchema.index({ userId: 1, createdAt: -1 });

export const CustomerNotification = model('CustomerNotification', customerNotificationSchema);
