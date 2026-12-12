import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Check, Clock, MapPin, Package, ShoppingCart, Store } from 'lucide-react';
import type { Product } from '../../types';
import { resolveProductImageUrl } from '../../api';
import { useAuth } from '../../AuthContext';
import { QuickyButton } from './QuickyPrimitives';

function formatInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  }).format(rupees);
}

export interface QuickyProductCardProps {
  product: Product;
  onAddToCart: (product: Product, quantity: number, variantId?: string) => void;
}

export function QuickyProductCard({ product, onAddToCart }: QuickyProductCardProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [justAdded, setJustAdded] = useState(false);
  const [imgIdx, setImgIdx] = useState(0);

  const candidateImages = [
    ...(product.imageUrls || []),
    ...(product.variants || []).flatMap((v) => v.imageUrls || []),
  ].filter((u): u is string => Boolean(u && u.trim()));
  const imageUrl = candidateImages[imgIdx] ? resolveProductImageUrl(candidateImages[imgIdx]) : '';
  const shopName = product.shopName || product.sellerName || 'Local Shop';
  const isShopOpen = product.isShopOpen !== false;
  const availableVariants = (product.variants || []).filter((v) => v.isAvailable !== false && (v.stock ?? 0) > 0);
  const needsVariantChoice = availableVariants.length > 1;
  const singleVariant = availableVariants.length === 1 ? availableVariants[0] : product.variants?.length === 1 ? product.variants[0] : undefined;
  const totalStock = product.totalStock ?? (product.variants?.length
    ? product.variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0)
    : Math.max(0, product.stock));
  const isOutOfStock = product.isOutOfStock ?? totalStock <= 0;
  const displayPricePaise = singleVariant?.pricePaise ?? product.pricePaise;
  const minQty = displayPricePaise > 0 && displayPricePaise < 3000 ? Math.ceil(3000 / displayPricePaise) : 1;

  const mrpPaise = product.printedUnitMrpPaise && product.printedUnitMrpPaise > product.pricePaise
    ? product.printedUnitMrpPaise
    : null;
  const discountPct = mrpPaise ? Math.round(((mrpPaise - product.pricePaise) / mrpPaise) * 100) : 0;

  const canPurchase = isShopOpen && !isOutOfStock;

  const handleAdd = () => {
    if (!canPurchase || justAdded) return;
    // Spec §5: Add to Cart when signed out navigates to full Sign In page (not popup), then returns to intended action
    if (!user) {
      navigate('/sign-in', {
        state: {
          from: needsVariantChoice ? `/products/${encodeURIComponent(product.slug)}` : location.pathname + location.search,
          intent: 'add_to_cart',
          productName: product.name,
          ...(!needsVariantChoice
            ? { pendingCartItem: { product, quantity: minQty, ...(singleVariant?._id ? { variantId: singleVariant._id } : {}) } }
            : {}),
        },
      });
      return;
    }
    if (needsVariantChoice) {
      navigate(`/products/${encodeURIComponent(product.slug)}`);
      return;
    }
    onAddToCart(product, minQty, singleVariant?._id);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1600);
  };

  return (
    <article className="q-product-card">
      <Link to={`/products/${encodeURIComponent(product.slug)}`} className="q-product-media" aria-label={product.name}>
        {imageUrl ? (
          <img src={imageUrl} alt={product.name} loading="lazy" onError={() => setImgIdx((i) => i + 1)} />
        ) : (
          <div className="q-media-fallback" aria-hidden="true">
            <Package size={32} />
          </div>
        )}

        {/* Status / Discount overlay pills */}
        <div className="q-media-badges">
          {!isShopOpen ? (
            <span className="q-badge q-badge-closed">
              <Clock size={12} aria-hidden="true" />
              <span>{product.nextOpenTime ? `Closed • Opens ${product.nextOpenTime}` : 'Shop Closed'}</span>
            </span>
          ) : isOutOfStock ? (
            <span className="q-badge q-badge-out_of_stock">Out of Stock</span>
          ) : discountPct >= 5 ? (
            <span className="q-badge q-badge-success">{discountPct}% OFF</span>
          ) : null}
        </div>
      </Link>

      <div className="q-product-body">
        <div className="q-product-shop">
          <Store size={12} aria-hidden="true" style={{ flexShrink: 0, color: 'var(--q-purple)' }} />
          <span className="q-truncate">{shopName}</span>
          {product.distanceKm != null && (
            <span className="q-product-dist">
              <MapPin size={11} aria-hidden="true" />
              {product.distanceKm.toFixed(1)} km
            </span>
          )}
        </div>

        <Link to={`/products/${encodeURIComponent(product.slug)}`} className="q-product-title">
          {product.name}
        </Link>

        <div className="q-product-price-row">
          <span className="q-price">{formatInr(product.pricePaise)}</span>
          {mrpPaise && <span className="q-mrp">{formatInr(mrpPaise)}</span>}
        </div>

        <div className="q-product-meta-row">
          {!isShopOpen ? (
            <span style={{ color: 'var(--q-closed)', fontWeight: 600 }}>Shop closed</span>
          ) : isOutOfStock ? (
            <span style={{ color: 'var(--q-error)', fontWeight: 600 }}>Out of stock</span>
          ) : totalStock <= 5 ? (
            <span style={{ color: 'var(--q-pending)', fontWeight: 600 }}>Only {totalStock} left</span>
          ) : (
            <span style={{ color: 'var(--q-success)', fontWeight: 600 }}>In stock</span>
          )}
          {minQty > 1 && canPurchase ? (
            <span style={{ color: 'var(--q-text-muted)' }}>Min qty: {minQty}</span>
          ) : needsVariantChoice && canPurchase ? (
            <span style={{ color: 'var(--q-text-muted)' }}>{availableVariants.length} options</span>
          ) : null}
        </div>

        <div style={{ marginTop: 'auto', paddingTop: '0.6rem' }}>
          <QuickyButton
            variant={canPurchase ? 'primary' : 'secondary'}
            size="sm"
            fullWidth
            disabled={!canPurchase}
            onClick={handleAdd}
          >
            {!isShopOpen ? (
              <>
                <Clock size={14} aria-hidden="true" />
                <span>Shop Closed</span>
              </>
            ) : isOutOfStock ? (
              <span>Out of Stock</span>
            ) : justAdded ? (
              <>
                <Check size={14} aria-hidden="true" />
                <span>Added</span>
              </>
            ) : (
              <>
                <ShoppingCart size={14} aria-hidden="true" />
                <span>Add to Cart</span>
              </>
            )}
          </QuickyButton>
        </div>
      </div>
    </article>
  );
}
