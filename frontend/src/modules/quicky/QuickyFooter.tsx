import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle, Mail, MessageCircle, Phone } from 'lucide-react';
import { api } from '../../api';
import { QuickyLogo } from './QuickyLogo';
import { QUICKY_PRIMARY_CATEGORIES } from './quickyCategories';
import { useAppMode } from './AppModeContext';

interface SupportInfo {
  cityAdminPhone?: string | null;
  whatsapp?: string | null;
  inAppEnabled?: boolean;
  city?: string;
}

export function QuickyFooter({ theme = 'light' }: { theme?: string }) {
  const { appMode, switchMode } = useAppMode();
  const isServicesMode = appMode === 'services';
  const shopPrimaryCategories = QUICKY_PRIMARY_CATEGORIES.filter((cat) => cat.id !== 'services');
  const [support, setSupport] = useState<SupportInfo>({});

  useEffect(() => {
    let active = true;
    api.serviceArea()
      .then((area) => {
        if (!active) return;
        const raw = area as unknown as {
          phone?: string;
          whatsapp?: string;
          city?: string;
          support?: { cityAdminPhone?: string | null; whatsapp?: string | null; inAppEnabled?: boolean };
        };
        setSupport({
          cityAdminPhone: raw.support?.cityAdminPhone ?? raw.phone ?? null,
          whatsapp: raw.support?.whatsapp ?? raw.whatsapp ?? null,
          inAppEnabled: raw.support?.inAppEnabled ?? true,
          city: raw.city,
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const whatsappDigits = support.whatsapp ? support.whatsapp.replace(/\D/g, '') : '';

  return (
    <footer className="q-footer" role="contentinfo">
      <div className="q-footer-inner">
        <div>
          <QuickyLogo theme={theme} height={30} style={{ marginBottom: '0.75rem' }} />
          <p style={{ margin: '0 0 0.85rem', fontSize: '0.88rem', lineHeight: 1.6, maxWidth: 280 }}>
            Your hyperlocal marketplace connecting you with trusted neighborhood shops—combined multi-shop orders with one doorstep delivery.
          </p>
        </div>

        <div>
          {isServicesMode ? (
            <>
              <h4 className="q-footer-heading">Local Services</h4>
              <ul className="q-footer-links">
                <li><Link to="/services">Browse All Services</Link></li>
                <li>
                  <button
                    type="button"
                    onClick={() => switchMode('shop')}
                    style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                  >
                    Switch to Shop Products
                  </button>
                </li>
              </ul>
            </>
          ) : (
            <>
              <h4 className="q-footer-heading">Shop Categories</h4>
              <ul className="q-footer-links">
                {shopPrimaryCategories.map((cat) => (
                  <li key={cat.id}>
                    <Link to={`/shop?quickyCategory=${cat.id}`}>{cat.label}</Link>
                  </li>
                ))}
                <li><Link to="/shop?quickyCategory=home-and-living">Home &amp; Living</Link></li>
                <li><Link to="/shop">Browse All Products</Link></li>
              </ul>
            </>
          )}
        </div>

        <div>
          <h4 className="q-footer-heading">Customer</h4>
          <ul className="q-footer-links">
            {!isServicesMode && <li><Link to="/orders">My Orders &amp; Tracking</Link></li>}
            {!isServicesMode && <li><Link to="/cart">Shopping Cart</Link></li>}
            <li><Link to="/account">Account &amp; Addresses</Link></li>
            <li><Link to="/notifications">Notifications</Link></li>
            <li><Link to="/service-area">Service Coverage</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="q-footer-heading">Company &amp; Policies</h4>
          <ul className="q-footer-links">
            <li><Link to="/about">About Quicky</Link></li>
            <li><Link to="/contact">Contact Us</Link></li>
            <li><Link to="/help">Help &amp; Support</Link></li>
            <li><Link to="/faqs">FAQs</Link></li>
            <li><Link to="/returns-policy">Return &amp; Refund Policy</Link></li>
            <li><Link to="/seller-policies">Seller Policies</Link></li>
            <li><Link to="/terms">Terms &amp; Conditions</Link></li>
            <li><Link to="/privacy">Privacy Policy</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="q-footer-heading">City Support Desk</h4>
          <ul className="q-footer-links">
            <li>
              <Link to="/help" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <HelpCircle size={14} aria-hidden="true" />
                <span>In-App Help &amp; FAQs</span>
              </Link>
            </li>
            <li>
              <a href="mailto:support@quickyhub.in" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <Mail size={14} aria-hidden="true" />
                <span>support@quickyhub.in</span>
              </a>
            </li>
            {support.cityAdminPhone ? (
              <li>
                <a href={`tel:${support.cityAdminPhone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Phone size={14} aria-hidden="true" />
                  <span>City Support: {support.cityAdminPhone}</span>
                </a>
              </li>
            ) : (
              <li style={{ color: 'var(--q-text-muted)', fontSize: '0.82rem' }}>City Admin phone: Not configured</li>
            )}
            {whatsappDigits ? (
              <li>
                <a
                  href={`https://wa.me/${whatsappDigits}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <MessageCircle size={14} aria-hidden="true" />
                  <span>WhatsApp Support</span>
                </a>
              </li>
            ) : null}
          </ul>
        </div>
      </div>

      <div className="q-footer-bottom">
        <span>© {new Date().getFullYear()} Quicky Marketplace.</span>
        <span>All orders, returns, and policies are governed by published Quicky Marketplace Terms.</span>
      </div>
    </footer>
  );
}
