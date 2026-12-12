import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Clock,
  Filter,
  Globe,
  MapPin,
  Search,
  SlidersHorizontal,
  Store,
  X,
} from 'lucide-react';
import { api } from '../../api';
import type { PageResult, Product, PublicShop } from '../../types';
import { useBazaar } from '../bazaar/BazaarContext';
import { ALL_QUICKY_CATEGORIES } from './quickyCategories';
import { QuickyProductCard } from './QuickyProductCard';
import { QuickyStatePanel, QuickyStatusBadge } from './QuickyPrimitives';
import { displayQuickyError } from './quickyFormat';

interface QuickyShopPageProps {
  onAddToCart: (product: Product, quantity: number, variantId?: string) => void;
}

export function QuickyShopPage({ onAddToCart }: QuickyShopPageProps) {
  const { slug: routeCategorySlug, sellerId: routeSellerId } = useParams<{
    slug?: string;
    sellerId?: string;
  }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedLocality, setSelectedLocality, searchScope, setSearchScope, localities } = useBazaar();

  const activeCategorySlug = routeCategorySlug || searchParams.get('quickyCategory') || searchParams.get('category') || '';
  const activeSellerId = routeSellerId || searchParams.get('sellerId') || '';
  const activeQuery = searchParams.get('q') || '';
  const activeSort = (searchParams.get('sort') as 'nearby' | 'price_asc' | 'price_desc' | 'newest') || 'nearby';
  const activePage = Math.max(1, Number(searchParams.get('page') || '1') || 1);

  const isEntireCity = searchScope === 'entire_damoh';
  const browseMode = isEntireCity ? 'entire_city' : 'my_area';

  const [pageResult, setPageResult] = useState<PageResult<Product> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeShop, setActiveShop] = useState<PublicShop | null>(null);
  const [searchInput, setSearchInput] = useState(activeQuery);
  const [priceRange, setPriceRange] = useState<'all' | 'under_100' | '100_500' | '500_1000' | 'over_1000'>('all');
  const [selectedBrand, setSelectedBrand] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [openShopsOnly, setOpenShopsOnly] = useState(false);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  useEffect(() => {
    setSearchInput(activeQuery);
  }, [activeQuery]);

  // Load shop header card when browsing a specific storefront
  useEffect(() => {
    let active = true;
    if (!activeSellerId) {
      setActiveShop(null);
      return;
    }
    const shopParams = new URLSearchParams({
      browseMode: 'entire_city',
      locality: selectedLocality.name,
      lat: String(selectedLocality.lat),
      lng: String(selectedLocality.lng),
    });
    api.publicShops(shopParams)
      .then((shops) => {
        if (!active) return;
        setActiveShop(shops.find((s) => s.sellerId === activeSellerId) ?? null);
      })
      .catch(() => {
        if (active) setActiveShop(null);
      });
    return () => { active = false; };
  }, [activeSellerId, selectedLocality]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    const params = new URLSearchParams({
      page: String(activePage),
      limit: '24',
      sort: activeSort,
      browseMode,
      locality: selectedLocality.name,
      lat: String(selectedLocality.lat),
      lng: String(selectedLocality.lng),
    });
    if (activeCategorySlug) params.set('quickyCategory', activeCategorySlug);
    if (activeSellerId) params.set('sellerId', activeSellerId);
    if (activeQuery.trim()) params.set('q', activeQuery.trim());

    api.products(params)
      .then((res) => {
        if (active) setPageResult(res);
      })
      .catch((err) => {
        if (active) setError(displayQuickyError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [activePage, activeSort, browseMode, selectedLocality, activeCategorySlug, activeSellerId, activeQuery]);

  const updateParam = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (!v) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in updates)) next.set('page', '1');
    setSearchParams(next);
  };

  const categoryMeta = activeCategorySlug
    ? ALL_QUICKY_CATEGORIES.find((c) => c.id === activeCategorySlug)
    : undefined;
  const rawProducts = pageResult?.data ?? [];
  const availableBrands = useMemo(() => {
    const set = new Set<string>();
    for (const p of rawProducts) {
      if (p.brand?.trim()) set.add(p.brand.trim());
    }
    return [...set].sort();
  }, [rawProducts]);

  const products = useMemo(() => {
    return rawProducts.filter((p) => {
      const priceRupees = (p.pricePaise ?? 0) / 100;
      if (priceRange === 'under_100' && priceRupees >= 100) return false;
      if (priceRange === '100_500' && (priceRupees < 100 || priceRupees > 500)) return false;
      if (priceRange === '500_1000' && (priceRupees < 500 || priceRupees > 1000)) return false;
      if (priceRange === 'over_1000' && priceRupees <= 1000) return false;
      if (selectedBrand && (p.brand?.trim() || '') !== selectedBrand) return false;
      if (inStockOnly && (p.isOutOfStock ?? (p.totalStock ?? p.stock ?? 0) <= 0)) return false;
      if (openShopsOnly && p.isShopOpen === false) return false;
      return true;
    });
  }, [rawProducts, priceRange, selectedBrand, inStockOnly, openShopsOnly]);

  const activeFilterCount =
    (priceRange !== 'all' ? 1 : 0) +
    (selectedBrand ? 1 : 0) +
    (inStockOnly ? 1 : 0) +
    (openShopsOnly ? 1 : 0);

  const clearFilters = () => {
    setPriceRange('all');
    setSelectedBrand('');
    setInStockOnly(false);
    setOpenShopsOnly(false);
  };

  const pagination = pageResult?.pagination;

  const headingTitle = activeShop
    ? activeShop.shopName
    : categoryMeta
      ? categoryMeta.label
      : activeQuery
        ? `Results for "${activeQuery}"`
        : isEntireCity
          ? 'All Local Products Across the City'
          : `Local Products Near ${selectedLocality.name}`;

  return (
    <div className="q-page">
      {/* Breadcrumb */}
      <nav className="q-breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span>/</span>
        <Link to="/shop">Shop</Link>
        {categoryMeta && (
          <>
            <span>/</span>
            <span style={{ color: 'var(--q-text-heading)', fontWeight: 700 }}>{categoryMeta.label}</span>
          </>
        )}
        {activeShop && (
          <>
            <span>/</span>
            <span style={{ color: 'var(--q-text-heading)', fontWeight: 700 }}>{activeShop.shopName}</span>
          </>
        )}
      </nav>

      {/* Storefront Header Banner when viewing a specific Shop */}
      {activeShop && (
        <section
          className="q-card"
          style={{
            padding: '1.35rem 1.5rem',
            marginBottom: '1.5rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', minWidth: 0 }}>
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: 16,
                background: 'var(--q-purple-soft)',
                color: 'var(--q-purple)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '1.35rem',
                flexShrink: 0,
              }}
            >
              {activeShop.shopName.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <h1 className="q-display-title" style={{ margin: 0, fontSize: '1.65rem' }}>
                  {activeShop.shopName}
                </h1>
                <QuickyStatusBadge
                  variant={activeShop.isShopOpen ? 'success' : 'closed'}
                  label={
                    activeShop.isShopOpen
                      ? 'Open Now'
                      : activeShop.nextOpenTime
                        ? `Closed • Opens ${activeShop.nextOpenTime}`
                        : 'Currently Closed'
                  }
                />
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.9rem', marginTop: '0.4rem', fontSize: '0.84rem', color: 'var(--q-text-body)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <Store size={14} /> {activeShop.category}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <MapPin size={14} /> {activeShop.locality}{activeShop.distanceKm !== null ? ` • ${activeShop.distanceKm.toFixed(1)} km` : ''}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <Clock size={14} /> {activeShop.operatingHoursLabel}
                </span>
              </div>
            </div>
          </div>

          <Link to="/shop" className="q-btn q-btn-secondary q-btn-sm">
            <ArrowLeft size={14} />
            <span>All Shops</span>
          </Link>
        </section>
      )}

      {/* Closed shop banner */}
      {activeShop && !activeShop.isShopOpen && (
        <div className="q-alert q-alert-warning" style={{ marginBottom: '1.25rem' }}>
          <Clock size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            <strong>{activeShop.shopName} is currently closed.</strong> You can browse all products and specs, or click any item to set a restock/reopen reminder. Purchasing resumes at {activeShop.nextOpenTime || 'opening hours'}.
          </span>
        </div>
      )}

      {/* Page Title & Controls */}
      {!activeShop && (
        <div style={{ marginBottom: '1.25rem' }}>
          <span className="q-eyebrow">Quicky Local Marketplace</span>
          <h1 className="q-display-title" style={{ margin: 0, fontSize: 'clamp(1.6rem, 3vw, 2.25rem)' }}>
            {headingTitle}
          </h1>
          <p style={{ margin: '0.35rem 0 0', color: 'var(--q-text-body)', fontSize: '0.92rem' }}>
            {pagination ? `${pagination.total} ${pagination.total === 1 ? 'item' : 'items'} found` : 'Checking local shops…'}
            {' • '}
            {isEntireCity ? 'Showing Entire City' : `Showing ${selectedLocality.name} & nearby`}
          </p>
        </div>
      )}

      {/* Filter & Browse Mode Toolbar (Preserves Browse Mode across Sort changes per Spec §5) */}
      <div
        className="q-card"
        style={{
          padding: '0.95rem 1.1rem',
          marginBottom: '1.25rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.85rem',
        }}
      >
        {/* Browse Mode Toggle + Locality */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem' }}>
          <div style={{ display: 'inline-flex', background: 'var(--q-surface-muted)', padding: '3px', borderRadius: '999px', border: '1px solid var(--q-border)' }}>
            <button
              type="button"
              className={`q-btn q-btn-sm ${!isEntireCity ? 'q-btn-primary' : 'q-btn-ghost'}`}
              onClick={() => setSearchScope('my_area')}
            >
              <MapPin size={13} />
              <span>My Area</span>
            </button>
            <button
              type="button"
              className={`q-btn q-btn-sm ${isEntireCity ? 'q-btn-primary' : 'q-btn-ghost'}`}
              onClick={() => setSearchScope('entire_damoh')}
            >
              <Globe size={13} />
              <span>Entire City</span>
            </button>
          </div>

          {!isEntireCity && localities.length > 0 && (
            <select
              aria-label="Choose locality"
              className="q-select"
              style={{ width: 'auto', padding: '0.45rem 0.75rem', fontSize: '0.82rem' }}
              value={selectedLocality.name}
              onChange={(e) => {
                const found = localities.find((loc) => loc.name === e.target.value);
                if (found) setSelectedLocality(found);
              }}
            >
              {localities.map((loc) => (
                <option key={loc.name} value={loc.name}>{loc.name}</option>
              ))}
            </select>
          )}
        </div>

        {/* Inline search + Sort dropdown */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.65rem', flex: '1 1 280px', justifyContent: 'flex-end' }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateParam({ q: searchInput.trim() || null });
            }}
            className="q-search-form"
            style={{ maxWidth: 280 }}
          >
            <Search size={15} style={{ color: 'var(--q-text-muted)', flexShrink: 0 }} />
            <input
              type="search"
              className="q-search-input"
              placeholder="Search products, brands, shops…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => { setSearchInput(''); updateParam({ q: null }); }}
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--q-text-muted)', padding: 0 }}
              >
                <X size={14} />
              </button>
            )}
          </form>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.82rem', fontWeight: 700, color: 'var(--q-text-body)' }}>
            <SlidersHorizontal size={14} />
            <select
              aria-label="Sort products"
              className="q-select"
              style={{ width: 'auto', padding: '0.45rem 0.75rem', fontSize: '0.82rem' }}
              value={activeSort}
              onChange={(e) => updateParam({ sort: e.target.value })}
            >
              <option value="nearby">Nearby First</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="newest">Newest Arrivals</option>
            </select>
          </label>

          <button
            type="button"
            className={`q-btn q-btn-sm ${activeFilterCount > 0 ? 'q-btn-primary' : 'q-btn-secondary'}`}
            onClick={() => setFilterDrawerOpen((v) => !v)}
            aria-expanded={filterDrawerOpen}
          >
            <Filter size={14} />
            <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Price, Brand & Availability Filters (§5 — works cleanly on Desktop & Mobile Drawer) */}
      {filterDrawerOpen && (
        <section
          className="q-card"
          aria-label="Product filters"
          style={{
            padding: '1rem 1.15rem',
            marginBottom: '1.15rem',
            display: 'grid',
            gap: '0.9rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <strong style={{ fontSize: '0.92rem' }}>Filter Products</strong>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              {activeFilterCount > 0 && (
                <button type="button" className="q-btn q-btn-ghost q-btn-sm" onClick={clearFilters}>
                  Reset Filters
                </button>
              )}
              <button type="button" className="q-btn q-btn-secondary q-btn-sm" onClick={() => setFilterDrawerOpen(false)}>
                Done
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.9rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-text-muted)', marginBottom: '0.45rem' }}>
                Price Range
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {([
                  ['all', 'Any Price'],
                  ['under_100', 'Under ₹100'],
                  ['100_500', '₹100–₹500'],
                  ['500_1000', '₹500–₹1,000'],
                  ['over_1000', 'Above ₹1,000'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`q-btn q-btn-sm ${priceRange === val ? 'q-btn-primary' : 'q-btn-secondary'}`}
                    onClick={() => setPriceRange(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-text-muted)', marginBottom: '0.45rem' }}>
                Availability
              </div>
              <div style={{ display: 'grid', gap: '0.45rem', fontSize: '0.86rem' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer' }}>
                  <input type="checkbox" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
                  <span>In Stock Only</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer' }}>
                  <input type="checkbox" checked={openShopsOnly} onChange={(e) => setOpenShopsOnly(e.target.checked)} />
                  <span>Open Shops Only</span>
                </label>
              </div>
            </div>

            {availableBrands.length > 0 && (
              <div>
                <div style={{ fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-text-muted)', marginBottom: '0.45rem' }}>
                  Brand
                </div>
                <select
                  aria-label="Filter by brand"
                  className="q-select"
                  style={{ padding: '0.45rem 0.7rem', fontSize: '0.84rem' }}
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                >
                  <option value="">All Brands ({availableBrands.length})</option>
                  {availableBrands.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Desktop Category Filter Pills (Mobile already has category pills in header) */}
      <div className="q-shop-cat-strip">
        <Link
          to="/shop"
          className={`q-btn q-btn-sm ${!activeCategorySlug ? 'q-btn-primary' : 'q-btn-secondary'}`}
        >
          All Categories
        </Link>
        {ALL_QUICKY_CATEGORIES.map((cat) => {
          const isActive = activeCategorySlug === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              className={`q-btn q-btn-sm ${isActive ? 'q-btn-primary' : 'q-btn-secondary'}`}
              onClick={() => updateParam({ quickyCategory: isActive ? null : cat.id, category: null })}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Product Grid */}
      {loading ? (
        <div className="q-product-grid">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="q-card" style={{ padding: '1rem', display: 'grid', gap: '0.75rem' }}>
              <div className="q-skeleton" style={{ height: 180 }} />
              <div className="q-skeleton" style={{ height: 18, width: '75%' }} />
              <div className="q-skeleton" style={{ height: 14, width: '50%' }} />
              <div className="q-skeleton" style={{ height: 36 }} />
            </div>
          ))}
        </div>
      ) : error ? (
        <QuickyStatePanel
          variant="error"
          title="Could not load products"
          description={error}
          actionLabel="Try Again"
          onAction={() => updateParam({ page: String(activePage) })}
        />
      ) : products.length === 0 ? (
        <QuickyStatePanel
          variant="empty"
          title="No matching products found"
          description={
            !isEntireCity
              ? `No matching items in ${selectedLocality.name} right now. Switch to Entire City to see shops across the city.`
              : 'Try clearing your search or choosing another category.'
          }
          actionLabel={!isEntireCity ? 'Browse Entire City' : 'View All Products'}
          onAction={() => {
            if (!isEntireCity) {
              setSearchScope('entire_damoh');
            } else {
              setSearchParams(new URLSearchParams());
            }
          }}
        />
      ) : (
        <>
          <div className="q-product-grid">
            {products.map((product) => (
              <QuickyProductCard
                key={product._id || product.slug}
                product={product}
                onAddToCart={(p, qty, variantId) => onAddToCart(p, qty, variantId)}
              />
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', marginTop: '2rem' }}>
              <button
                type="button"
                className="q-btn q-btn-secondary q-btn-sm"
                disabled={activePage <= 1}
                onClick={() => updateParam({ page: String(activePage - 1) })}
              >
                Previous
              </button>
              <span style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--q-text-body)' }}>
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <button
                type="button"
                className="q-btn q-btn-secondary q-btn-sm"
                disabled={activePage >= pagination.totalPages}
                onClick={() => updateParam({ page: String(activePage + 1) })}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
