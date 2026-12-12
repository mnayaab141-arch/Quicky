import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cart } from '../src/modules/cart/cart.model.js';
import { Settings } from '../src/modules/settings/settings.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Seller } from '../src/models/Seller.js';
import { User } from '../src/modules/auth/user.model.js';
import { SellerApplication } from '../src/modules/seller/sellerApplication.model.js';
import { hydrateCartForUser } from '../src/modules/cart/cart.controller.js';

describe('Per-user cart isolation & safe variantAttributes hydration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns distinct carts per userId and always provides variantAttributes as a plain object', async () => {
    const userA = new mongoose.Types.ObjectId().toString();
    const userB = new mongoose.Types.ObjectId().toString();
    const productId = new mongoose.Types.ObjectId();
    const variantId = new mongoose.Types.ObjectId();
    const sellerId = new mongoose.Types.ObjectId();

    vi.spyOn(Settings, 'findOne').mockReturnValue({
      lean: vi.fn().mockResolvedValue({ minLineSubtotalPaise: 3000 }),
    } as any);

    vi.spyOn(Cart, 'findOne').mockImplementation(((query: any) => ({
      lean: vi.fn().mockResolvedValue(
        query.userId === userA
          ? {
              userId: userA,
              items: [
                {
                  productId,
                  variantId,
                  sellerId,
                  quantity: 2,
                  addedUnitPricePaise: 5000,
                },
              ],
            }
          : null,
      ),
    })) as any);

    vi.spyOn(Product, 'find').mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: productId,
          name: 'Cotton Kurta',
          slug: 'cotton-kurta',
          pricePaise: 5000,
          stock: 10,
          isActive: true,
          isArchived: false,
          approvalStatus: 'approved',
          sellerId,
          imageUrls: ['/img/base.jpg'],
          variants: [
            {
              _id: variantId,
              sku: 'KURTA-M-BLUE',
              pricePaise: 5000,
              stock: 8,
              isAvailable: true,
              attributes: { Color: 'Blue', Size: 'M' },
              imageUrls: ['/img/blue.jpg'],
            },
          ],
        },
      ]),
    } as any);
    vi.spyOn(Seller, 'find').mockReturnValue({ lean: vi.fn().mockResolvedValue([]) } as any);
    vi.spyOn(User, 'find').mockReturnValue({
      select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
    } as any);
    vi.spyOn(SellerApplication, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
    } as any);

    const cartA = await hydrateCartForUser(userA);
    const cartB = await hydrateCartForUser(userB);

    expect(cartA.items).toHaveLength(1);
    expect(cartA.items[0]?.variantSku).toBe('KURTA-M-BLUE');
    expect(cartA.items[0]?.variantAttributes).toEqual({ Color: 'Blue', Size: 'M' });
    expect(cartA.items[0]?.imageUrl).toBe('/img/blue.jpg');
    expect(() => Object.entries(cartA.items[0]!.variantAttributes)).not.toThrow();

    // User B has a separate, empty cart — never sees User A's items
    expect(cartB.items).toHaveLength(0);
    expect(cartB.itemsSubtotalPaise).toBe(0);
  });
});
