import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert, Store, Truck } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import type { User } from '../../types';
import { QuickyStatePanel } from './QuickyPrimitives';

interface QuickyRoleGateProps {
  allowedRoles: Array<User['role']>;
  children: ReactNode;
}

/**
 * Reusable role guard enforcing Spec §4 access boundaries on the client
 * (paired with mandatory server-side requireRole enforcement on every API).
 */
export function QuickyRoleGate({ allowedRoles, children }: QuickyRoleGateProps) {
  const { user, ready } = useAuth();
  const location = useLocation();

  if (!ready) {
    return (
      <div style={{ maxWidth: 640, margin: '3rem auto', padding: '0 1rem' }}>
        <QuickyStatePanel kind="loading" title="Checking your session..." description="Verifying account permissions." />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/sign-in" state={{ from: location.pathname + location.search }} replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return (
      <div style={{ maxWidth: 560, margin: '3rem auto', padding: '0 1rem' }}>
        <QuickyStatePanel
          kind="error"
          title="Access Restricted"
          description="Your current account role does not have permission to open this workspace."
          action={
            <Link to="/" className="q-btn q-btn-primary">
              <ShieldAlert size={16} aria-hidden="true" />
              <span>Return to Quicky Home</span>
            </Link>
          }
        />
      </div>
    );
  }

  return <>{children}</>;
}

/**
 * Spec §8: Delivery Partners are onboarded and activated strictly by City Admin
 * after document verification and physical Hub induction (no public self-registration).
 */
export function DeliveryPartnerCityAdminOnlyPage() {
  return (
    <div style={{ maxWidth: 620, margin: '3.5rem auto', padding: '0 1.25rem' }}>
      <div className="q-card" style={{ padding: '2.25rem', textAlign: 'center' }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 999,
            background: 'var(--q-purple-soft)',
            color: 'var(--q-purple)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '1rem',
          }}
        >
          <Truck size={26} aria-hidden="true" />
        </div>
        <h1 className="q-display-title" style={{ fontSize: '1.65rem', margin: '0 0 0.75rem' }}>
          Delivery Partner Onboarding via City Hub
        </h1>
        <p style={{ color: 'var(--q-text-body)', fontSize: '0.95rem', lineHeight: 1.65, margin: '0 0 1.5rem' }}>
          Public self-registration for Delivery Partners is disabled on Quicky. Delivery Partners are onboarded and activated directly by the local City Admin after identity/vehicle verification and physical induction at the Quicky Hub.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'center' }}>
          <Link to="/help" className="q-btn q-btn-primary">
            Contact City Admin Hub
          </Link>
          <Link to="/" className="q-btn q-btn-secondary">
            Back to Quicky Home
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * Sellers are onboarded and added strictly by the assigned City Admin
 * after physical shop & document verification (no public self-registration).
 */
export function SellerCityAdminOnlyPage() {
  return (
    <div style={{ maxWidth: 620, margin: '3.5rem auto', padding: '0 1.25rem' }}>
      <div className="q-card" style={{ padding: '2.25rem', textAlign: 'center' }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 999,
            background: 'var(--q-purple-soft)',
            color: 'var(--q-purple)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '1rem',
          }}
        >
          <Store size={26} aria-hidden="true" />
        </div>
        <h1 className="q-display-title" style={{ fontSize: '1.65rem', margin: '0 0 0.75rem' }}>
          Seller Onboarding via City Admin Only
        </h1>
        <p style={{ color: 'var(--q-text-body)', fontSize: '0.95rem', lineHeight: 1.65, margin: '0 0 1.5rem' }}>
          Public self-registration for Sellers is disabled on Quicky. New shops and sellers are added and activated exclusively by the local City Admin after store verification.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'center' }}>
          <Link to="/help" className="q-btn q-btn-primary">
            Contact City Admin Hub
          </Link>
          <Link to="/" className="q-btn q-btn-secondary">
            Back to Quicky Home
          </Link>
        </div>
      </div>
    </div>
  );
}
