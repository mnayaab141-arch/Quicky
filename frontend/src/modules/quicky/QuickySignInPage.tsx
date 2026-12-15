import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Mail, Phone, RefreshCw } from 'lucide-react';
import { api, setAccessToken } from '../../api';
import { useAuth } from '../../AuthContext';
import type { Product, User } from '../../types';
import { QuickyLogo } from './QuickyLogo';
import {
  displayQuickyError,
  getProductId,
  hasActiveDeliveryPortalAccess,
  isCustomerProfileComplete,
  normalizePhoneE164,
  workspacePathForRole,
  type QuickyCartLine,
} from './quickyFormat';

interface PendingCartItem {
  product: Product;
  quantity: number;
  variantId?: string;
}

interface SignInLocationState {
  from?: string;
  checkoutState?: unknown;
  intent?: 'buy_now' | 'add_to_cart' | 'notify';
  productName?: string;
  pendingCartItem?: PendingCartItem;
}

interface QuickySignInPageProps {
  theme: string;
  cartLines: QuickyCartLine[];
  onAddToCart?: (product: Product, quantity: number, variantId?: string) => void;
}

export function QuickySignInPage({ theme }: QuickySignInPageProps) {
  const { user, setSession, reloadUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as SignInLocationState | null) ?? null;

  const [authMethod, setAuthMethod] = useState<'phone' | 'email'>('phone');

  // Primary Mobile OTP fields
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const switchAuthMethod = (next: 'phone' | 'email') => {
    setAuthMethod(next);
    setOtp('');
    setOtpRequested(false);
    setResendCooldown(0);
    setError('');
    setInfo('');
  };

  const finishSignIn = async (signedInUser: User, token: string, isNewUser = false) => {
    setAccessToken(token);

    // Persist any pending Add-to-Cart item once before setSession triggers App's server-cart sync
    const signedInAsCustomer =
      signedInUser.role === 'customer' ||
      (signedInUser.role === 'delivery_partner' && !hasActiveDeliveryPortalAccess(signedInUser));
    if (signedInAsCustomer && state?.pendingCartItem) {
      const { product, quantity, variantId } = state.pendingCartItem;
      const pendingId = getProductId(product);
      if (pendingId) {
        await api
          .addCartItem({
            productId: pendingId,
            ...(variantId ? { variantId } : {}),
            quantity,
          })
          .catch(() => {});
      }
    }

    setSession(signedInUser, token);

    let freshUser = signedInUser;
    try {
      await reloadUser();
      const me = await api.me();
      if (me) freshUser = me;
    } catch {
      // Keep verified session payload if /me is transiently slow
    }

    const treatAsCustomer =
      freshUser.role === 'customer' ||
      (freshUser.role === 'delivery_partner' && !hasActiveDeliveryPortalAccess(freshUser));
    const roleWorkspace = workspacePathForRole(freshUser.role, freshUser);
    const fromPath = state?.from;
    const safeFromPath = treatAsCustomer && fromPath?.startsWith('/delivery-partner') ? '/' : fromPath;
    const destination =
      treatAsCustomer
        ? (safeFromPath || '/')
        : (fromPath && fromPath.startsWith(roleWorkspace) ? fromPath : roleWorkspace);
    const profileIncomplete = !isCustomerProfileComplete(freshUser);
    const needsCheckoutProfile = (destination === '/checkout' || state?.intent === 'buy_now') && profileIncomplete;

    // Show Profile Details form ONLY when mandatory profile details are empty/incomplete
    if (treatAsCustomer && profileIncomplete && (isNewUser || needsCheckoutProfile)) {
      navigate('/complete-profile', {
        replace: true,
        state: {
          onboarding: true,
          isNewCustomer: isNewUser,
          requireForPurchase: needsCheckoutProfile,
          from: destination,
          checkoutState: state?.checkoutState,
        },
      });
      return;
    }

    navigate(destination, { replace: true, state: state?.checkoutState });
  };

  const handleRequestOtp = async () => {
    setError('');
    setInfo('');

    if (authMethod === 'email') {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setError('Please enter a valid registered email address.');
        return;
      }
      setLoading(true);
      try {
        const res = await api.sendOtp('', 'email', cleanEmail);
        setOtpRequested(true);
        setResendCooldown(30);
        setInfo(res.message || `Verification OTP sent to ${cleanEmail}.`);
      } catch (err) {
        setError(displayQuickyError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    const formatted = normalizePhoneE164(phone);
    if (!/^\+91[6-9]\d{9}$/.test(formatted)) {
      setError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.sendOtp(formatted);
      setOtpRequested(true);
      setResendCooldown(30);
      setInfo(res.message || `Verification code sent to ${formatted}.`);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (event: FormEvent) => {
    event.preventDefault();
    if (!otpRequested) {
      await handleRequestOtp();
      return;
    }
    setError('');
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Please enter the 6-digit OTP code.');
      return;
    }
    setLoading(true);
    try {
      const session = authMethod === 'email'
        ? await api.verifyOtp('', otp.trim(), 'email', email.trim().toLowerCase(), true)
        : await api.verifyOtp(normalizePhoneE164(phone), otp.trim());
      const token = session.token || session.accessToken;
      await finishSignIn(session.user, token, Boolean(session.isNewUser));
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setLoading(false);
    }
  };

  if (user) {
    return (
      <div className="q-page-narrow">
        <div className="q-card" style={{ padding: '2rem', textAlign: 'center', display: 'grid', gap: '1rem', justifyItems: 'center' }}>
          <CheckCircle2 size={36} style={{ color: 'var(--q-success)' }} />
          <h1 className="q-display-title" style={{ margin: 0, fontSize: '1.75rem' }}>
            You are signed in
          </h1>
          <p style={{ margin: 0, color: 'var(--q-text-body)' }}>
            Signed in as <strong>{user.name || user.phone || user.phoneE164 || user.email}</strong>.
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <Link to={workspacePathForRole(user.role, user)} className="q-btn q-btn-primary">
              Continue to Account
            </Link>
            <Link to="/shop" className="q-btn q-btn-secondary">
              Browse Local Shops
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="q-auth-shell" aria-label="Sign in to Quicky">
      <div className="q-auth-grid">
        {/* Left column: Quicky OTP Sign-In matching Customer Interface PDF p. 10 */}
        <div className="q-auth-form-col" style={{ maxWidth: 460, width: '100%', minWidth: 0, margin: '0 auto' }}>
          <div style={{ marginBottom: '1.15rem' }}>
            <QuickyLogo theme={theme} height={36} />
          </div>

          <h1
            className="q-display-title"
            style={{
              fontSize: 'clamp(2rem, 3.8vw, 2.85rem)',
              lineHeight: 1.12,
              margin: '0 0 0.65rem',
            }}
          >
            Sign in to continue
          </h1>
          <p style={{ margin: '0 0 1.6rem', color: 'var(--q-text-body)', fontSize: '0.96rem', lineHeight: 1.55 }}>
            {authMethod === 'phone'
              ? 'Sign in or create your Quicky account with your mobile number — first-time sign-up only needs your phone number.'
              : 'Existing users can log in with their registered & verified email via OTP. Signing up for the first time? Use your mobile number.'}
          </p>

          {state?.intent === 'buy_now' && (
            <div className="q-alert q-alert-brand" style={{ marginBottom: '1rem' }}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Sign in to continue directly to checkout{state.productName ? ` for ${state.productName}` : ''}.</span>
            </div>
          )}

          {state?.intent === 'add_to_cart' && state.productName && (
            <div className="q-alert q-alert-brand" style={{ marginBottom: '1rem' }}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Sign in to add <strong>{state.productName}</strong> to your cart.</span>
            </div>
          )}

          {error && (
            <div className="q-alert q-alert-error" role="alert" style={{ marginBottom: '1rem' }}>
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          {info && (
            <div className="q-alert q-alert-success" role="status" style={{ marginBottom: '1rem' }}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{info}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleVerifyOtp(e)} style={{ display: 'grid', gap: '1rem' }}>
            {authMethod === 'phone' ? (
              <div className="q-field">
                <label className="q-field-label" htmlFor="quicky-signin-phone">
                  Mobile number
                </label>
                <div className="q-auth-phone-row">
                  <span className="q-auth-phone-prefix">+91</span>
                  <input
                    id="quicky-signin-phone"
                    className="q-auth-phone-input"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={14}
                    placeholder="Enter Mobile Number"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="q-auth-otp-trigger"
                    disabled={loading || resendCooldown > 0}
                    onClick={() => void handleRequestOtp()}
                  >
                    {resendCooldown > 0
                      ? `Resend (${resendCooldown}s)`
                      : authMethod === 'phone'
                        ? otpRequested ? 'Resend code' : 'Get code'
                        : otpRequested ? 'Resend OTP' : 'Send OTP'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="q-field">
                <label className="q-field-label" htmlFor="quicky-signin-email">
                  Registered Email Address
                </label>
                <div className="q-auth-phone-row">
                  <input
                    id="quicky-signin-email"
                    className="q-auth-phone-input"
                    type="email"
                    autoComplete="email"
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="q-auth-otp-trigger"
                    disabled={loading || resendCooldown > 0}
                    onClick={() => void handleRequestOtp()}
                  >
                    {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : otpRequested ? 'Resend OTP' : 'Send OTP'}
                  </button>
                </div>
              </div>
            )}

            {otpRequested && (
              <div className="q-field">
                <label className="q-field-label" htmlFor="quicky-signin-otp">
                  Enter 6-digit verification code
                </label>
                <input
                  id="quicky-signin-otp"
                  className="q-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6-digit verification code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  required
                />
                {authMethod === 'phone' && import.meta.env.DEV && (
                  <p style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', color: 'var(--q-text-muted)' }}>
                    Local development code: 246810 (unless <code>FIXED_LOGIN_CODE</code> is customized on the backend).
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              className="q-btn q-btn-primary q-btn-lg q-btn-full"
              disabled={loading}
            >
              {loading && <RefreshCw size={16} className="animate-spin" />}
              <span>{otpRequested ? 'Verify & Sign In' : 'Continue'}</span>
            </button>

            <div style={{ textAlign: 'center', marginTop: '0.25rem' }}>
              {authMethod === 'phone' ? (
                <button
                  type="button"
                  className="q-btn q-btn-ghost q-btn-sm q-btn-wrap"
                  onClick={() => switchAuthMethod('email')}
                  style={{ color: 'var(--q-purple)', fontWeight: 700 }}
                >
                  <Mail size={15} style={{ flexShrink: 0 }} />
                  <span>Log in with Email (Existing Users)</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="q-btn q-btn-ghost q-btn-sm q-btn-wrap"
                  onClick={() => switchAuthMethod('phone')}
                  style={{ color: 'var(--q-purple)', fontWeight: 700 }}
                >
                  <Phone size={15} style={{ flexShrink: 0 }} />
                  <span>Use Mobile Number (Sign In / First-Time Sign Up)</span>
                </button>
              )}
            </div>
          </form>

          <p style={{ marginTop: '1.25rem', fontSize: '0.78rem', color: 'var(--q-text-muted)', lineHeight: 1.5 }}>
            {authMethod === 'phone'
              ? 'New customers complete their profile details right after verification. Selling locally? '
              : 'New to Quicky? Sign in with your mobile number first to create your account. Selling locally? '}
            <Link to="/seller/apply" style={{ color: 'var(--q-purple)', fontWeight: 700 }}>
              Apply as a Seller
            </Link>
            .
          </p>
        </div>

        {/* Right / Bottom: Traditional pottery & textiles illustration (desktop side-by-side, stacked on mobile) */}
        <div className="q-auth-art-wrap">
          <img
            src="/images/quicky-hero-light.png"
            alt="Quicky local marketplace pottery and textiles illustration"
            className="q-auth-art-img"
          />
        </div>
      </div>
    </section>
  );
}
