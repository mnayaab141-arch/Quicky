import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  HelpCircle,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../../api';
import type { ServiceArea } from '../../types';
import { QuickyStatusBadge } from './QuickyPrimitives';

const FAQS = [
  {
    q: 'How can I sign in to my Quicky account?',
    a: 'Quicky uses OTP-only sign-in (no passwords). New customers sign in with their mobile number via OTP and complete their mandatory profile (full name, verified mobile number, and verified email address). Once your email is verified in your profile, you can log in using either your registered mobile number or your verified email via OTP—both access the exact same account, cart, and order history.',
  },
  {
    q: 'How does combined multi-shop delivery work on Quicky?',
    a: 'Add products from different open neighborhood shops into one Quicky cart. A single verified local delivery partner collects from each shop and brings everything to your doorstep in one combined delivery.',
  },
  {
    q: 'Why is a minimum quantity required on some lower-priced items?',
    a: 'Each product line has a ₹30 minimum subtotal so local shops can pack and dispatch items reliably. The required minimum quantity is always shown clearly before you add to cart.',
  },
  {
    q: 'When can I cancel an order directly?',
    a: 'You can cancel an order directly from your Order Details page before the shop marks it ready for pickup or dispatches it. Once dispatched, contact City Support for assistance.',
  },
  {
    q: 'How do returns and refunds work?',
    a: 'Eligible delivered items can be requested for return within 2 days of delivery (separate per seller, full quantity per product line). Returns go through two-stage authentication: (1) City Admin compares your uploaded photos & details against the seller’s original pre-packing photos, and (2) the Delivery Partner physically verifies the product at your doorstep before collection. Each product allows up to 5 online return attempts; after 5 unsuccessful attempts, returns must be made manually at the original shop. Once the seller confirms Received and City Admin completes final verification, Super Admin processes your refund (target: T+2 days). Seller-fault app returns get a 100% full refund; customer-fault app returns deduct the pickup fee (₹10 up to 3 km + ₹5/started km) and ₹5 Quicky commission. Note: If you physically visit the store to return a product outside the app, you will only receive the amount after deducting Quicky commission — Quicky commission is reversed only when returned via the Quicky app.',
  },
  {
    q: 'How does delivery OTP work on prepaid orders?',
    a: 'For prepaid online orders, Quicky sends a Delivery OTP to your registered mobile number via SMS or message. Share that OTP with your delivery partner at your doorstep. Cash on Delivery and Doorstep UPI orders settle payment upon arrival.',
  },
];

export function QuickyHelpPage() {
  const [serviceArea, setServiceArea] = useState<ServiceArea | null>(null);

  useEffect(() => {
    let active = true;
    api.serviceArea()
      .then((area) => { if (active) setServiceArea(area); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const supportPhone = serviceArea?.phone?.trim();
  const supportWhatsapp = serviceArea?.whatsapp?.trim();
  const cityLabel = serviceArea?.city || 'Damoh';

  return (
    <div className="q-page-narrow">
      <div style={{ marginBottom: '1.5rem' }}>
        <span className="q-eyebrow">Quicky Customer Support</span>
        <h1 className="q-display-title" style={{ margin: '0 0 0.4rem', fontSize: 'clamp(1.75rem, 3vw, 2.35rem)' }}>
          Help, Returns & Policies
        </h1>
        <p style={{ margin: 0, color: 'var(--q-text-body)', fontSize: '0.94rem' }}>
          Need help with an order, return, refund, or local shop in {cityLabel}? Reach our city support team or browse answers below.
        </p>
      </div>

      {/* City Support Contact Cards (Strictly configurable from /api/v1/service-area, Spec §19) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem', marginBottom: '1.75rem' }}>
        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Phone size={18} style={{ color: 'var(--q-purple)' }} />
            <QuickyStatusBadge variant={supportPhone ? 'success' : 'not_configured'} label={supportPhone ? 'Active Helpline' : 'Not configured'} />
          </div>
          <strong style={{ fontSize: '1rem' }}>City Support Helpline</strong>
          {supportPhone ? (
            <a href={`tel:${supportPhone}`} style={{ color: 'var(--q-purple)', fontWeight: 800, fontSize: '1.05rem', textDecoration: 'none' }}>
              {supportPhone}
            </a>
          ) : (
            <span style={{ fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>
              City Admin helpline number is not configured yet.
            </span>
          )}
        </section>

        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <MessageCircle size={18} style={{ color: 'var(--q-success)' }} />
            <QuickyStatusBadge variant={supportWhatsapp ? 'success' : 'not_configured'} label={supportWhatsapp ? 'WhatsApp Desk' : 'Not configured'} />
          </div>
          <strong style={{ fontSize: '1rem' }}>WhatsApp Assistance</strong>
          {supportWhatsapp ? (
            <a
              href={`https://wa.me/${supportWhatsapp.replace(/\D/g, '')}`}
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--q-success)', fontWeight: 800, fontSize: '1.05rem', textDecoration: 'none' }}
            >
              {supportWhatsapp}
            </a>
          ) : (
            <span style={{ fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>
              WhatsApp support number is not configured yet.
            </span>
          )}
        </section>

        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Mail size={18} style={{ color: 'var(--q-purple)' }} />
            <QuickyStatusBadge variant="success" label="Email Desk" />
          </div>
          <strong style={{ fontSize: '1rem' }}>Email Support</strong>
          <a href="mailto:support@quickyhub.in" style={{ color: 'var(--q-purple)', fontWeight: 800, fontSize: '0.96rem', textDecoration: 'none' }}>
            support@quickyhub.in
          </a>
        </section>

        <section className="q-card" style={{ padding: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <MapPin size={18} style={{ color: 'var(--q-purple)' }} />
            <QuickyStatusBadge variant="brand" label={cityLabel} />
          </div>
          <strong style={{ fontSize: '1rem' }}>Local City Hub</strong>
          <span style={{ fontSize: '0.84rem', color: 'var(--q-text-body)' }}>
            {serviceArea?.address || `${cityLabel}, ${serviceArea?.state || 'Madhya Pradesh'}`}
          </span>
        </section>
      </div>

      {/* Quick Action Links */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', marginBottom: '1.75rem' }}>
        <Link to="/orders" className="q-btn q-btn-primary q-btn-sm">
          <Package size={15} />
          <span>Track or Cancel an Order</span>
        </Link>
        <Link to="/account" className="q-btn q-btn-secondary q-btn-sm">
          <RotateCcw size={15} />
          <span>Update Refund Bank / UPI</span>
        </Link>
      </div>

      {/* Policies from Settings if configured */}
      {(() => {
        const policyEntries = Object.entries(serviceArea?.policies ?? {}).filter(([, val]) => Boolean(val?.trim()));
        if (policyEntries.length === 0) return null;
        return (
          <section className="q-card" style={{ padding: '1.35rem', marginBottom: '1.5rem' }}>
            <h2 style={{ margin: '0 0 0.75rem', fontSize: '1.08rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
              <ShieldCheck size={17} style={{ color: 'var(--q-purple)' }} />
              <span>Quicky City Policies</span>
            </h2>
            <div style={{ display: 'grid', gap: '0.85rem' }}>
              {policyEntries.map(([key, content]) => (
                <div key={key}>
                  <strong style={{ display: 'block', fontSize: '0.9rem', textTransform: 'capitalize', marginBottom: '0.2rem' }}>
                    {key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ')}
                  </strong>
                  <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--q-text-body)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {content}
                  </p>
                </div>
              ))}
            </div>
          </section>
        );
      })()}

      {/* FAQ Accordion Cards */}
      <section className="q-card" style={{ padding: '1.35rem' }}>
        <h2 style={{ margin: '0 0 1rem', fontSize: '1.08rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
          <HelpCircle size={17} style={{ color: 'var(--q-purple)' }} />
          <span>Frequently Asked Questions</span>
        </h2>
        <div style={{ display: 'grid', gap: '1rem' }}>
          {FAQS.map((item) => (
            <div key={item.q} style={{ paddingBottom: '0.9rem', borderBottom: '1px solid var(--q-border)' }}>
              <strong style={{ display: 'block', fontSize: '0.95rem', marginBottom: '0.35rem', color: 'var(--q-text-heading)' }}>
                {item.q}
              </strong>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--q-text-body)', lineHeight: 1.6 }}>
                {item.a}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
