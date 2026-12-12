import { Schema, model } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

const cartItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, default: null },
    colorGroupId: { type: String, trim: true, default: null },
    colorGroupName: { type: String, trim: true, default: null },
    optionValue: { type: String, trim: true, default: null },
    variantSku: { type: String, trim: true, default: null },
    variantAttributes: { type: Map, of: String, default: {} },
    variantImageUrl: { type: String, trim: true, default: null },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    quantity: { type: Number, required: true, min: 1, max: 99 },
    addedUnitPricePaise: { type: Number, required: true, min: 1 },
    addedAt: { type: Date, default: Date.now, required: true },
  },
  { _id: true },
);

const cartSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    items: { type: [cartItemSchema], default: [] },
  },
  { timestamps: true },
);

export const Cart = model('Cart', cartSchema);
export type CartRecord = InferSchemaType<typeof cartSchema>;
