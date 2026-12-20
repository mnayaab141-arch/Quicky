import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, ChevronDown, Globe, HelpCircle, MapPin, Menu, Package, Search, ShoppingBag, ShoppingCart, Store, Truck, User as UserIcon, Wrench, X } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { useBazaar } from '../bazaar/BazaarContext';
import { useAppMode } from './AppModeContext';
import { QuickyLogo } from './QuickyLogo';
import { QuickyThemeToggle } from './QuickyPrimitives';
import { hasActiveDeliveryPortalAccess } from './quickyFormat';
import { QUICKY_MORE_CATEGORIES, QUICKY_PRIMARY_CATEGORIES } from './quickyCategories';

interface QuickyHeaderProps {
  theme: string;
  setTheme: (value: string) => void;
  cartCount: number;
}

export function QuickyHeader({ theme, setTheme, cartCount }: QuickyHeaderProps) {
  const { user } = useAuth();
  const { selectedLocality, setSelectedLocality, searchScope, setSearchScope, localities } = useBazaar();
  const { appMode, switchMode } = useAppMode();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const isServicesMode = appMode === 'services';
  const shopPrimaryCategories = QUICKY_PRIMARY_CATEGORIES.filter((cat) => cat.id !== 'services');

  const [query, setQuery] = useState(() => searchParams.get('q') || '');
  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [localityOpen, setLocalityOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const mobileMoreRef = useRef<HTMLDivElement>(null);
  const localityRef = useRef<HTMLDivElement>(null);

  const activeCategory =
    location.pathname === '/services' || location.pathname === '/category/services'
      ? 'services'
      : searchParams.get('quickyCategory') || '';

  useEffect(() => {
    setQuery(searchParams.get('q') || '');
  }, [searchParams]);

  useEffect(() => {
    setMobileMenuOpen(false);
    setMobileMoreOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
      if (mobileMoreRef.current && !mobileMoreRef.current.contains(e.target as Node)) setMobileMoreOpen(false);
      if (localityRef.current && !localityRef.current.contains(e.target as Node)) setLocalityOpen(false);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    const params = new URLSearchParams();
    if (trimmed) params.set('q', trimmed);
    if (activeCategory) params.set('quickyCategory', activeCategory);
    navigate(`/shop${params.toString() ? `?${params.toString()}` : ''}`);
  };

  const handleCategoryClick = (categoryId: string) => {
    setMoreOpen(false);
    setMobileMenuOpen(false);
    if (categoryId === 'services') {
      navigate('/services');
      return;
    }
    const params = new URLSearchParams();
    params.set('quickyCategory', categoryId);
    if (query.trim()) params.set('q', query.trim());
    navigate(`/shop?${params.toString()}`);
  };

  const toggleScope = () => {
    setSearchScope(searchScope === 'entire_damoh' ? 'my_area' : 'entire_damoh');
  };

  const isEntireCity = searchScope === 'entire_damoh';

  return (
    <header className="q-header" role="banner">
      <div className="q-header-inner">
        <div className="q-header-top">
          {/* Mobile Hamburger Menu Button + Official Quicky Logo (§3) */}
          <div className="q-header-brand">
            <button
              type="button"
              className="q-icon-btn q-mobile-menu-btn"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
            <Link to={isServicesMode ? '/services' : '/'} aria-label={isServicesMode ? 'Quicky Services' : 'Quicky Home'} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none', flexShrink: 0 }}>
              <QuickyLogo theme={theme} height={32} />
            </Link>

            {/* Shop <-> Services Mode Toggle */}
            <div className="q-mode-toggle" role="group" aria-label="Switch between Shop and Services">
              <button
                type="button"
                className={`q-mode-toggle-btn ${!isServicesMode ? 'active' : ''}`}
                aria-pressed={!isServicesMode}
                onClick={() => {
                  if (isServicesMode) switchMode('shop');
                }}
              >
                <ShoppingBag size={13} aria-hidden="true" />
                <span>Shop</span>
              </button>
              <button
                type="button"
                className={`q-mode-toggle-btn ${isServicesMode ? 'active' : ''}`}
                aria-pressed={isServicesMode}
                onClick={() => {
                  if (!isServicesMode) switchMode('services');
                }}
              >
                <Wrench size={13} aria-hidden="true" />
                <span>Services</span>
              </button>
            </div>
          </div>

          {/* Desktop Inline Navigation (Mode-Aware: Shop shows only product categories, Services shows only services) */}
          <nav className="q-nav-desktop" aria-label="Primary navigation">
            {!isServicesMode ? (
              <>
                {shopPrimaryCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`q-nav-link ${activeCategory === cat.id ? 'active' : ''}`}
                    onClick={() => handleCategoryClick(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </>
            ) : (
              <Link
                to="/services"
                className={`q-nav-link ${location.pathname === '/services' ? 'active' : ''}`}
              >
                All Local Services
              </Link>
            )}
            {hasActiveDeliveryPortalAccess(user) && (
              <Link
                to="/delivery-partner"
                className={`q-nav-link ${location.pathname.startsWith('/delivery-partner') ? 'active' : ''}`}
              >
                Delivery portal
              </Link>
            )}
            {user?.role === 'seller' && (
              <Link
                to="/seller"
                className={`q-nav-link ${location.pathname.startsWith('/seller') ? 'active' : ''}`}
              >
                Seller dashboard
              </Link>
            )}
            {user?.role === 'city_admin' && (
              <Link
                to="/city-admin"
                className={`q-nav-link ${location.pathname.startsWith('/city-admin') ? 'active' : ''}`}
              >
                City Admin
              </Link>
            )}
            {user?.role === 'super_admin' && (
              <Link
                to="/super-admin"
                className={`q-nav-link ${location.pathname.startsWith('/super-admin') ? 'active' : ''}`}
              >
                Super Admin
              </Link>
            )}
            {!isServicesMode && (
              <div ref={moreRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`q-nav-link ${QUICKY_MORE_CATEGORIES.some((c) => c.id === activeCategory) ? 'active' : ''}`}
                  aria-expanded={moreOpen}
                  aria-haspopup="menu"
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  More <ChevronDown size={15} aria-hidden="true" />
                </button>
                {moreOpen && (
                  <div className="q-dropdown-menu" role="menu">
                    {QUICKY_MORE_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        role="menuitem"
                        className="q-dropdown-item"
                        onClick={() => handleCategoryClick(cat.id)}
                      >
                        <span>{cat.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </nav>

          {/* Location Scope Pill (Shop mode only) */}
          {!isServicesMode && (
          <div ref={localityRef} className="q-scope-group">
            <button
              type="button"
              className={`q-scope-pill ${isEntireCity ? 'entire-city' : ''}`}
              onClick={toggleScope}
              onContextMenu={(e) => {
                e.preventDefault();
                setLocalityOpen((v) => !v);
              }}
              title="Click to switch between My Area (your locality) and Entire City"
              aria-label={isEntireCity ? 'Search in entire city — click to switch to your locality' : `Search in ${selectedLocality.name} — click to switch to entire city`}
            >
              {isEntireCity ? (
                <>
                  <Globe size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span className="q-scope-label-full">Search in entire city</span>
                  <span className="q-scope-label-short">Entire City</span>
                </>
              ) : (
                <>
                  <MapPin size={13} aria-hidden="true" style={{ color: 'var(--q-purple)', flexShrink: 0 }} />
                  <span className="q-scope-label-full">Search in your locality</span>
                  <span className="q-scope-label-short">{selectedLocality.name || 'My Area'}</span>
                </>
              )}
            </button>
            {!isEntireCity && (
              <button
                type="button"
                className="q-scope-chevron-btn"
                onClick={() => setLocalityOpen((v) => !v)}
                aria-label="Choose locality"
                title={`Current locality: ${selectedLocality.name}`}
              >
                <ChevronDown size={14} />
              </button>
            )}
            {localityOpen && (
              <div className="q-dropdown-menu q-locality-dropdown" style={{ minWidth: 230, maxHeight: 280, overflowY: 'auto' }} role="menu">
                <div style={{ padding: '0.4rem 0.65rem', fontSize: '0.72rem', fontWeight: 700, color: 'var(--q-text-muted)', textTransform: 'uppercase' }}>
                  Select Locality
                </div>
                {localities.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    role="menuitem"
                    className="q-dropdown-item"
                    onClick={() => {
                      setSelectedLocality(loc);
                      setSearchScope('my_area');
                      setLocalityOpen(false);
                    }}
                    style={loc.id === selectedLocality.id ? { background: 'var(--q-purple-soft)', color: 'var(--q-purple)' } : undefined}
                  >
                    <span>{loc.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          )}

          {/* Desktop Search Bar (Shop mode only — Services page has its own search) */}
          {!isServicesMode && (
          <form className="q-search-form q-search-desktop" onSubmit={handleSearch} role="search">
            <Search size={16} style={{ color: 'var(--q-text-muted)', flexShrink: 0 }} aria-hidden="true" />
            <input
              type="search"
              className="q-search-input"
              placeholder="Search products, brands, shops..."
              aria-label="Search products, categories, brands, or shops"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </form>
          )}

          {/* Right Action Controls */}
          <div className="q-header-actions">
            <QuickyThemeToggle theme={theme} onChange={(next) => setTheme(next)} />

            {!isServicesMode && (
              <Link
                to="/cart"
                className="q-icon-btn"
                aria-label={`Shopping cart with ${cartCount} items`}
                title="Shopping Cart"
              >
                <ShoppingCart size={18} aria-hidden="true" />
                {cartCount > 0 && <span className="q-cart-badge">{cartCount}</span>}
              </Link>
            )}

            {user ? (
              <Link
                to="/account"
                className="q-icon-btn"
                aria-label="My Profile"
                title={user.name || 'My Profile'}
                style={{
                  background: 'var(--q-purple-soft)',
                  borderColor: 'var(--q-purple)',
                  color: 'var(--q-purple)',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  overflow: 'hidden',
                  padding: 0,
                }}
              >
                {user.profilePhotoUrl ? (
                  <img
                    src={user.profilePhotoUrl}
                    alt={user.name || 'My Profile'}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  (user.name?.trim()?.[0] || 'U').toUpperCase()
                )}
              </Link>
            ) : (
              <Link
                to="/sign-in"
                state={{ from: location.pathname + location.search }}
                className="q-btn q-btn-secondary q-btn-sm q-header-signin-btn"
                aria-label="Sign In"
              >
                <UserIcon size={15} aria-hidden="true" />
                <span>Sign In</span>
              </Link>
            )}
          </div>
        </div>

        {/* Mobile Search Bar (Shop mode only) */}
        {!isServicesMode && (
        <form className="q-search-form q-search-mobile" onSubmit={handleSearch} role="search">
          <Search size={16} style={{ color: 'var(--q-text-muted)', flexShrink: 0 }} aria-hidden="true" />
          <input
            type="search"
            className="q-search-input"
            placeholder="Search products, brands, shops..."
            aria-label="Search products, categories, brands, or shops"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>
        )}

        {/* Mobile Navigation Strip (Shop mode shows product categories; Services mode shows Services + portal pills) */}
        <div ref={mobileMoreRef} style={{ position: 'relative' }}>
          <nav className="q-mobile-cats q-mobile-nav-row" aria-label="Mobile navigation">
            {!isServicesMode ? (
              shopPrimaryCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`q-mobile-nav-link ${activeCategory === cat.id ? 'active' : ''}`}
                  onClick={() => handleCategoryClick(cat.id)}
                >
                  {cat.label}
                </button>
              ))
            ) : (
              <Link
                to="/services"
                className={`q-mobile-nav-link ${location.pathname === '/services' ? 'active' : ''}`}
              >
                All Local Services
              </Link>
            )}
            {hasActiveDeliveryPortalAccess(user) && (
              <Link
                to="/delivery-partner"
                className="q-mobile-nav-link q-mobile-nav-pill"
              >
                Delivery portal
              </Link>
            )}
            {user?.role === 'seller' && (
              <Link
                to="/seller"
                className="q-mobile-nav-link q-mobile-nav-pill"
              >
                Seller dashboard
              </Link>
            )}
            {user?.role === 'city_admin' && (
              <Link
                to="/city-admin"
                className="q-mobile-nav-link q-mobile-nav-pill"
              >
                City Admin
              </Link>
            )}
            {user?.role === 'super_admin' && (
              <Link
                to="/super-admin"
                className="q-mobile-nav-link q-mobile-nav-pill"
              >
                Super Admin
              </Link>
            )}
            {!isServicesMode && (
              <button
                type="button"
                className={`q-mobile-nav-link ${QUICKY_MORE_CATEGORIES.some((c) => c.id === activeCategory) ? 'active' : ''}`}
                aria-expanded={mobileMoreOpen}
                aria-haspopup="menu"
                onClick={() => setMobileMoreOpen((v) => !v)}
              >
                More <ChevronDown size={13} aria-hidden="true" />
              </button>
            )}
          </nav>

          {!isServicesMode && mobileMoreOpen && (
            <div
              className="q-dropdown-menu"
              role="menu"
              style={{ right: 0, left: 'auto', top: 'calc(100% + 4px)' }}
            >
              {QUICKY_MORE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  role="menuitem"
                  className="q-dropdown-item"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    handleCategoryClick(cat.id);
                  }}
                >
                  <span>{cat.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Mobile / Tablet Expandable Navigation Drawer (§3) */}
        {mobileMenuOpen && (
          <nav className="q-mobile-drawer" aria-label="Mobile menu">
            <div style={{ display: 'grid', gap: '0.5rem', paddingBottom: '0.8rem', borderBottom: '1px solid var(--q-border)' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-text-muted)' }}>
                Switch Mode
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`q-btn q-btn-sm ${!isServicesMode ? 'q-btn-primary' : 'q-btn-secondary'}`}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    if (isServicesMode) switchMode('shop');
                  }}
                >
                  <ShoppingBag size={13} /> Shop Products
                </button>
                <button
                  type="button"
                  className={`q-btn q-btn-sm ${isServicesMode ? 'q-btn-primary' : 'q-btn-secondary'}`}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    if (!isServicesMode) switchMode('services');
                  }}
                >
                  <Wrench size={13} /> Local Services
                </button>
              </div>
            </div>

            {!isServicesMode && (
            <div style={{ display: 'grid', gap: '0.6rem', padding: '0.75rem 0', borderBottom: '1px solid var(--q-border)' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-text-muted)' }}>
                Browsing Scope
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`q-btn q-btn-sm ${!isEntireCity ? 'q-btn-primary' : 'q-btn-secondary'}`}
                  onClick={() => setSearchScope('my_area')}
                >
                  <MapPin size={13} /> My Area ({selectedLocality.name})
                </button>
                <button
                  type="button"
                  className={`q-btn q-btn-sm ${isEntireCity ? 'q-btn-primary' : 'q-btn-secondary'}`}
                  onClick={() => setSearchScope('entire_damoh')}
                >
                  <Globe size={13} /> Entire City
                </button>
              </div>
              {!isEntireCity && localities.length > 0 && (
                <select
                  aria-label="Choose locality"
                  className="q-select"
                  style={{ padding: '0.45rem 0.7rem', fontSize: '0.84rem' }}
                  value={selectedLocality.id}
                  onChange={(e) => {
                    const found = localities.find((l) => l.id === e.target.value);
                    if (found) setSelectedLocality(found);
                  }}
                >
                  {localities.map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
              )}
            </div>
            )}

            {!isServicesMode && (
            <div style={{ display: 'grid', gap: '0.35rem', padding: '0.75rem 0', borderBottom: '1px solid var(--q-border)' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--q-text-muted)', marginBottom: '0.2rem' }}>
                Categories
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.35rem' }}>
                {[...shopPrimaryCategories, ...QUICKY_MORE_CATEGORIES].map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className="q-dropdown-item"
                    onClick={() => handleCategoryClick(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
            )}

            <div style={{ display: 'grid', gap: '0.25rem', paddingTop: '0.65rem' }}>
              {!isServicesMode && (
                <Link to="/orders" className="q-dropdown-item" style={{ textDecoration: 'none' }}>
                  <Package size={15} /> My Orders &amp; Tracking
                </Link>
              )}
              {hasActiveDeliveryPortalAccess(user) && (
                <Link
                  to="/delivery-partner"
                  className="q-dropdown-item"
                  style={{ textDecoration: 'none' }}
                >
                  <Truck size={15} /> Delivery Portal
                </Link>
              )}
              {user?.role === 'seller' && (
                <Link
                  to="/seller"
                  className="q-dropdown-item"
                  style={{ textDecoration: 'none', color: 'var(--q-purple)' }}
                >
                  <Store size={15} /> Seller Dashboard
                </Link>
              )}
              {user?.role === 'city_admin' && (
                <Link
                  to="/city-admin"
                  className="q-dropdown-item"
                  style={{ textDecoration: 'none', color: 'var(--q-purple)' }}
                >
                  <Store size={15} /> City Admin Dashboard
                </Link>
              )}
              {user?.role === 'super_admin' && (
                <Link
                  to="/super-admin"
                  className="q-dropdown-item"
                  style={{ textDecoration: 'none', color: 'var(--q-purple)' }}
                >
                  <Store size={15} /> Super Admin Dashboard
                </Link>
              )}
              <Link to="/notifications" className="q-dropdown-item" style={{ textDecoration: 'none' }}>
                <Bell size={15} /> Notifications
              </Link>
              <Link to="/help" className="q-dropdown-item" style={{ textDecoration: 'none' }}>
                <HelpCircle size={15} /> Help, FAQs &amp; Support
              </Link>
            </div>
          </nav>
        )}
      </div>
    </header>
  );
}
