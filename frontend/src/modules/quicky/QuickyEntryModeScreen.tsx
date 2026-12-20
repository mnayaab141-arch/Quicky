import { ArrowRight, ShoppingBag, Store, Truck, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../AuthContext';
import { useAppMode } from './AppModeContext';
import { QuickyLogo } from './QuickyLogo';
import { QuickyThemeToggle } from './QuickyPrimitives';
import { hasActiveDeliveryPortalAccess } from './quickyFormat';

interface QuickyEntryModeScreenProps {
  theme: string;
  setTheme: (value: string) => void;
}

export function QuickyEntryModeScreen({ theme, setTheme }: QuickyEntryModeScreenProps) {
  const { chooseMode } = useAppMode();
  const { user } = useAuth();

  return (
    <div className="q-mode-gate" role="dialog" aria-modal="true" aria-labelledby="q-mode-gate-title">
      <div className="q-mode-gate-topbar">
        <QuickyLogo theme={theme} height={34} />
        <QuickyThemeToggle theme={theme} onChange={setTheme} />
      </div>

      <div className="q-mode-gate-body">
        <div className="q-mode-gate-header">
          <span className="q-mode-gate-eyebrow">Welcome to Quicky</span>
          <h1 id="q-mode-gate-title" className="q-mode-gate-title">
            What are you looking for today?
          </h1>
          <p className="q-mode-gate-subtitle">
            Choose <strong>Shop</strong> to buy products from local stores, or <strong>Services</strong> to book trusted city professionals. You can switch anytime using the top toggle.
          </p>
        </div>

        <div className="q-mode-gate-cards">
          <button
            type="button"
            className="q-mode-card q-mode-card-shop"
            onClick={() => chooseMode('shop')}
          >
            <div className="q-mode-card-icon q-mode-card-icon-shop" aria-hidden="true">
              <ShoppingBag size={30} />
            </div>
            <div className="q-mode-card-content">
              <h2 className="q-mode-card-title">Shop Products</h2>
              <p className="q-mode-card-desc">
                Groceries, fashion, electronics, home essentials &amp; more delivered from neighborhood shops.
              </p>
            </div>
            <span className="q-mode-card-cta">
              <span>Enter Shop</span>
              <ArrowRight size={16} aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            className="q-mode-card q-mode-card-services"
            onClick={() => chooseMode('services')}
          >
            <div className="q-mode-card-icon q-mode-card-icon-services" aria-hidden="true">
              <Wrench size={30} />
            </div>
            <div className="q-mode-card-content">
              <h2 className="q-mode-card-title">Local Services</h2>
              <p className="q-mode-card-desc">
                Plumbers, electricians, AC repair, home cleaning &amp; verified local professionals in your city.
              </p>
            </div>
            <span className="q-mode-card-cta">
              <span>Browse Services</span>
              <ArrowRight size={16} aria-hidden="true" />
            </span>
          </button>
        </div>

        {(user?.role === 'seller' || user?.role === 'city_admin' || user?.role === 'super_admin' || hasActiveDeliveryPortalAccess(user)) && (
          <div className="q-mode-gate-portals">
            <span className="q-mode-gate-portals-label">Quick Portal Access:</span>
            {user?.role === 'seller' && (
              <Link to="/seller" className="q-btn q-btn-secondary q-btn-sm">
                <Store size={14} aria-hidden="true" /> Seller Dashboard
              </Link>
            )}
            {hasActiveDeliveryPortalAccess(user) && (
              <Link to="/delivery-partner" className="q-btn q-btn-secondary q-btn-sm">
                <Truck size={14} aria-hidden="true" /> Delivery Portal
              </Link>
            )}
            {user?.role === 'city_admin' && (
              <Link to="/city-admin" className="q-btn q-btn-secondary q-btn-sm">
                <Store size={14} aria-hidden="true" /> City Admin
              </Link>
            )}
            {user?.role === 'super_admin' && (
              <Link to="/super-admin" className="q-btn q-btn-secondary q-btn-sm">
                <Store size={14} aria-hidden="true" /> Super Admin
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
