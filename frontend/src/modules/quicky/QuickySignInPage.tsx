import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Mail, Phone, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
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

  const [authMethod, setAuthMethod] = useState<'email' | 'phone'>('email');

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

    // If new user or mandatory account details (name, mobile, email, delivery address) are not yet filled, go to Create Account
    if (treatAsCustomer && profileIncomplete) {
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

    // Existing user with complete account (or role portal user) -> automatically open user interface
    navigate(destination, { replace: true, state: state?.checkoutState });
  };

  const handleRequestOtp = async () => {
    setError('');
    setInfo('');

    if (authMethod === 'email') {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setError('Please enter a valid email address.');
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
    const treatAsCustomer =
      user.role === 'customer' ||
      (user.role === 'delivery_partner' && !hasActiveDeliveryPortalAccess(user));
    if (treatAsCustomer && !isCustomerProfileComplete(user)) {
      return (
        <Navigate
          to="/complete-profile"
          replace
          state={{ onboarding: true, from: state?.from || '/', checkoutState: state?.checkoutState }}
        />
      );
    }
    const destination = treatAsCustomer
      ? (state?.from && state.from !== '/sign-in' && state.from !== '/signin' ? state.from : '/')
      : workspacePathForRole(user.role, user);
    return <Navigate to={destination} replace state={state?.checkoutState} />;
  }

  return (
    <section className="q-auth-shell" aria-label="Sign in to Quicky">
      <div className="q-auth-grid">
        {/* Left column: Quicky Open Email & Mobile OTP Sign-In / Registration */}
        <div className="q-auth-form-col" style={{ maxWidth: 468, width: '100%', minWidth: 0, margin: '0 auto' }}>
          <div style={{ marginBottom: '1.15rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
            <QuickyLogo theme={theme} height={36} />
            <span className="q-auth-welcome-pill">
              <Sparkles size={13} aria-hidden="true" />
              <span>Instant OTP Access</span>
            </span>
          </div>

          <h1
            className="q-display-title"
            style={{
              fontSize: 'clamp(2rem, 3.8vw, 2.75rem)',
              lineHeight: 1.12,
              margin: '0 0 0.6rem',
            }}
          >
            Welcome to Quicky
          </h1>
          <p style={{ margin: '0 0 1.35rem', color: 'var(--q-text-body)', fontSize: '0.95rem', lineHeight: 1.55 }}>
            Sign in or create your account with your <strong>Email</strong> or <strong>Mobile Number</strong>. Existing accounts open right away; new users complete a quick account setup.
          </p>

          {/* Clean segmented switcher for Email & Mobile Number */}
          <div className="q-auth-method-tabs" role="tablist" aria-label="Choose sign-in method">
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === 'email'}
              className={`q-auth-method-tab${authMethod === 'email' ? ' active' : ''}`}
              onClick={() => switchAuthMethod('email')}
            >
              <Mail size={16} aria-hidden="true" />
              <span>Email Address</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === 'phone'}
              className={`q-auth-method-tab${authMethod === 'phone' ? ' active' : ''}`}
              onClick={() => switchAuthMethod('phone')}
            >
              <Phone size={16} aria-hidden="true" />
              <span>Mobile Number</span>
            </button>
          </div>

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
            {authMethod === 'email' ? (
              <div className="q-field">
                <label className="q-field-label" htmlFor="quicky-signin-email">
                  Email Address
                </label>
                <div className="q-auth-phone-row">
                  <span className="q-auth-phone-prefix" aria-hidden="true">
                    <Mail size={16} />
                  </span>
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
            ) : (
              <div className="q-field">
                <label className="q-field-label" htmlFor="quicky-signin-phone">
                  Mobile Number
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
                    placeholder="Enter 10-digit mobile number"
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
              <span>{otpRequested ? 'Verify & Continue' : 'Continue'}</span>
            </button>
          </form>

          <div className="q-auth-trust-note">
            <ShieldCheck size={15} style={{ flexShrink: 0, color: 'var(--q-success)' }} aria-hidden="true" />
            <span>
              New to Quicky? After verifying your {authMethod === 'email' ? 'email' : 'mobile number'}, you&apos;ll create your account with your name, mobile, email &amp; delivery address.
            </span>
          </div>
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
