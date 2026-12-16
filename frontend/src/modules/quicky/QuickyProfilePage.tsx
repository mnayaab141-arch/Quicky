import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  Headphones,
  HelpCircle,
  Home,
  LogOut,
  MapPin,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { AddressBook, formatAddress } from '../../AddressBook';
import type { Address, CustomerBankAccount, Order, ServiceArea } from '../../types';
import { QuickyStatePanel } from './QuickyPrimitives';
import { displayQuickyError, formatINR, hasActiveDeliveryPortalAccess, isCustomerProfileComplete, normalizePhoneE164, workspacePathForRole } from './quickyFormat';

interface ProfileLocationState {
  onboarding?: boolean;
  isNewCustomer?: boolean;
  requireForPurchase?: boolean;
  from?: string;
  checkoutState?: unknown;
}

async function compressProfilePhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Please choose an image smaller than 5 MB.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.84));
    };
    img.onerror = () => reject(new Error('Unable to process the selected image.'));
    img.src = dataUrl;
  });
}

export function QuickyProfilePage({ forceOnboarding = false }: { forceOnboarding?: boolean } = {}) {
  const { user, ready, reloadUser, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state as ProfileLocationState | null) ?? null;
  const isOnboardingStep = Boolean(forceOnboarding || navState?.onboarding);

  const addressCardRef = useRef<HTMLElement | null>(null);
  const bankCardRef = useRef<HTMLElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const onboardingPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [serviceArea, setServiceArea] = useState<ServiceArea | null>(null);
  const [recentOrder, setRecentOrder] = useState<Order | null>(null);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const [switchingAddressId, setSwitchingAddressId] = useState('');

  useEffect(() => {
    if (!photoPreviewOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPhotoPreviewOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photoPreviewOpen]);

  // Profile details edit
  const [editingProfile, setEditingProfile] = useState(Boolean(navState?.onboarding));
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profileGender, setProfileGender] = useState('');
  const [profileDob, setProfileDob] = useState('');
  const [profilePhotoUrl, setProfilePhotoUrl] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState('');

  // OTP-verified mobile number change
  const [changingPhone, setChangingPhone] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneOtp, setPhoneOtp] = useState('');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneMsg, setPhoneMsg] = useState('');

  // OTP-verified email linking
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailOtp, setEmailOtp] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState('');

  // Refund Bank / UPI Details
  const [bankForm, setBankForm] = useState({
    accountHolderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    upiId: '',
  });
  const [existingBank, setExistingBank] = useState<CustomerBankAccount | null>(null);
  const [savingBank, setSavingBank] = useState(false);
  const [bankMsg, setBankMsg] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user) {
      const rawName = (user.name || '').trim();
      setProfileName(/^User \d{4}$/.test(rawName) ? '' : rawName);
      setProfileEmail(user.email || '');
      setProfileGender(user.gender || '');
      setProfileDob(user.dateOfBirth || '');
      setProfilePhotoUrl(user.profilePhotoUrl || '');
    }
  }, [user]);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      api.addresses().catch(() => []),
      api.serviceArea().catch(() => null),
      api.myOrders(1, 1).catch(() => ({ data: [] as Order[] })),
      api.getCustomerBankAccount().catch(() => null),
    ])
      .then(([addrList, area, ordersPage, bankRes]) => {
        if (!active) return;
        setAddresses(addrList);
        setServiceArea(area);
        setRecentOrder(ordersPage.data?.[0] ?? null);
        const acct = bankRes?.bankAccount;
        const hasLinkedBank = Boolean(acct && (acct.accountNumber?.trim() || acct.upiId?.trim()));
        if (hasLinkedBank && acct) {
          setExistingBank(acct);
          setBankForm({
            accountHolderName: acct.accountHolderName || user.name || '',
            bankName: acct.bankName || '',
            accountNumber: acct.accountNumber || '',
            ifscCode: acct.ifscCode || '',
            upiId: acct.upiId || '',
          });
        } else {
          setExistingBank(null);
          setBankForm((prev) => ({ ...prev, accountHolderName: prev.accountHolderName || user.name || '' }));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [ready, user]);

  // If profile details are already complete, skip the onboarding form and proceed directly
  useEffect(() => {
    if (!ready || !user || !isOnboardingStep) return;
    if (isCustomerProfileComplete(user)) {
      navigate(navState?.from || '/account', { replace: true, state: navState?.checkoutState });
    }
  }, [ready, user, isOnboardingStep, navState, navigate]);

  const handleSaveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setProfileMsg('');
    if (!profileName.trim()) {
      setError('Full name is required.');
      return;
    }
    const cleanEmail = profileEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('A valid email address is required.');
      return;
    }
    setSavingProfile(true);
    try {
      await api.updateMe({
        name: profileName.trim(),
        email: cleanEmail,
        gender: profileGender,
        dateOfBirth: profileDob,
        profilePhotoUrl: profilePhotoUrl.trim(),
      });
      await reloadUser();
      setEditingProfile(false);
      setProfileMsg('Profile details saved.');
      if (navState?.from) {
        navigate(navState.from, { replace: true, state: navState.checkoutState });
      } else if (isOnboardingStep) {
        navigate('/', { replace: true });
      }
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendPhoneChangeOtp = async () => {
    setError('');
    setPhoneMsg('');
    const formatted = normalizePhoneE164(newPhone);
    if (!/^\+91[6-9]\d{9}$/.test(formatted)) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    setPhoneBusy(true);
    try {
      await api.sendOtp(formatted);
      setPhoneOtpSent(true);
      setPhoneMsg(`Verification OTP sent to ${formatted}.`);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleConfirmPhoneChange = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setPhoneMsg('');
    const formatted = normalizePhoneE164(newPhone);
    if (!/^\d{6}$/.test(phoneOtp.trim())) {
      setError('Enter the 6-digit OTP sent to your new mobile number.');
      return;
    }
    setPhoneBusy(true);
    try {
      await api.changePhone(formatted, phoneOtp.trim());
      await reloadUser();
      setChangingPhone(false);
      setNewPhone('');
      setPhoneOtp('');
      setPhoneOtpSent(false);
      setProfileMsg(`Mobile number updated and verified (${formatted}).`);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleSendEmailVerifyOtp = async () => {
    setError('');
    setEmailMsg('');
    const cleanEmail = profileEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address first.');
      return;
    }
    setEmailBusy(true);
    try {
      const res = await api.requestEmailLinkOtp(cleanEmail);
      setEmailOtpSent(true);
      setEmailMsg(res.message || `Verification OTP sent to ${cleanEmail}.`);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setEmailBusy(false);
    }
  };

  const handleConfirmEmailVerify = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setEmailMsg('');
    const cleanEmail = profileEmail.trim().toLowerCase();
    if (!/^\d{6}$/.test(emailOtp.trim())) {
      setError('Enter the 6-digit OTP sent to your email address.');
      return;
    }
    setEmailBusy(true);
    try {
      await api.verifyEmailLinkOtp(cleanEmail, emailOtp.trim());
      await reloadUser();
      setVerifyingEmail(false);
      setEmailOtpSent(false);
      setEmailOtp('');
      setProfileMsg(`Email verified and linked (${cleanEmail}). You can now also sign in with Email OTP.`);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setEmailBusy(false);
    }
  };

  const handleSelectDefaultAddress = async (addr: Address) => {
    const id = addr.id ?? addr._id ?? '';
    if (!id || addr.isDefault) return;
    setSwitchingAddressId(id);
    setError('');
    try {
      await api.setDefaultAddress(id);
      const updated = await api.addresses();
      setAddresses(updated);
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setSwitchingAddressId('');
    }
  };

  const handleSaveBank = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBankMsg('');
    setSavingBank(true);
    try {
      const res = await api.upsertCustomerBankAccount({
        accountHolderName: bankForm.accountHolderName.trim(),
        bankName: bankForm.bankName.trim(),
        accountNumber: bankForm.accountNumber.trim(),
        ifscCode: bankForm.ifscCode.trim().toUpperCase(),
        ...(bankForm.upiId.trim() ? { upiId: bankForm.upiId.trim() } : {}),
      });
      setExistingBank(res.bankAccount);
      setBankMsg('Refund bank / UPI details saved.');
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setSavingBank(false);
    }
  };

  const handleResetBank = () => {
    if (existingBank) {
      setBankForm({
        accountHolderName: existingBank.accountHolderName,
        bankName: existingBank.bankName,
        accountNumber: existingBank.accountNumber,
        ifscCode: existingBank.ifscCode,
        upiId: existingBank.upiId || '',
      });
    } else {
      setBankForm({
        accountHolderName: user?.name || '',
        bankName: '',
        accountNumber: '',
        ifscCode: '',
        upiId: '',
      });
    }
    setBankMsg('');
  };

  if (!ready || loading) {
    return (
      <div className="q-page">
        <div className="q-skeleton" style={{ height: 42, width: 220, marginBottom: '1.25rem' }} />
        <div className="q-profile-grid">
          <div className="q-skeleton" style={{ height: 340 }} />
          <div className="q-skeleton" style={{ height: 340 }} />
          <div className="q-skeleton" style={{ height: 340 }} />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="q-page-narrow">
        <QuickyStatePanel
          variant="empty"
          title="Sign in to view your Quicky profile"
          description="Manage your saved delivery addresses, refund bank/UPI details, and orders."
          actionLabel="Sign In"
          onAction={() => navigate('/sign-in', { state: { from: '/account' } })}
        />
      </div>
    );
  }

  // Dedicated Customer Profile Completion Step (shown ONLY when profile details are incomplete; footer hidden)
  if (isOnboardingStep && !isCustomerProfileComplete(user)) {
    const goingToCheckout = Boolean(navState?.requireForPurchase || navState?.from === '/checkout');
    return (
      <div className="q-page-narrow" style={{ paddingTop: '2rem', paddingBottom: '2.5rem' }}>
        <section className="q-card" style={{ padding: '2rem', maxWidth: 560, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.45rem' }}>
            <span className="q-eyebrow" style={{ margin: 0 }}>Customer Profile Completion</span>
            {goingToCheckout && (
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--q-text-muted)' }}>
                Step 1 of 2 · Next: Full Checkout
              </span>
            )}
          </div>
          <h1 className="q-display-title" style={{ margin: '0 0 0.5rem', fontSize: '1.85rem' }}>
            {goingToCheckout ? 'Complete your profile before checkout' : 'Complete your Quicky profile'}
          </h1>
          <p style={{ margin: '0 0 1.4rem', color: 'var(--q-text-body)', fontSize: '0.92rem' }}>
            Full name, verified mobile number, and email address are required before placing orders.
            {goingToCheckout ? ' After saving, you will continue to the full checkout page for address, payment, and order summary.' : ''}
          </p>

          {error && (
            <div className="q-alert q-alert-error" style={{ marginBottom: '1rem' }}>
              <AlertCircle size={17} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveProfile(e)} style={{ display: 'grid', gap: '1rem' }}>
            <div className="q-field">
              <label className="q-field-label" htmlFor="onboard-name">Full Name *</label>
              <input
                id="onboard-name"
                className="q-input"
                required
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Enter your full name"
              />
            </div>

            <div className="q-field">
              <label className="q-field-label" htmlFor="onboard-phone">Verified Mobile Number *</label>
              <input
                id="onboard-phone"
                className="q-input"
                readOnly
                value={user.phoneE164 || user.phone || 'Verified account'}
              />
            </div>

            <div className="q-field">
              <label className="q-field-label" htmlFor="onboard-email">Email Address *</label>
              <input
                id="onboard-email"
                className="q-input"
                type="email"
                required
                value={profileEmail}
                onChange={(e) => setProfileEmail(e.target.value)}
                placeholder="name@example.com"
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.85rem' }}>
              <div className="q-field">
                <label className="q-field-label" htmlFor="onboard-gender">Gender (optional)</label>
                <select
                  id="onboard-gender"
                  className="q-input"
                  value={profileGender}
                  onChange={(e) => setProfileGender(e.target.value)}
                >
                  <option value="">Select gender</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="non_binary">Non-binary</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </div>

              <div className="q-field">
                <label className="q-field-label" htmlFor="onboard-dob">Date of Birth (optional)</label>
                <input
                  id="onboard-dob"
                  className="q-input"
                  type="date"
                  value={profileDob}
                  onChange={(e) => setProfileDob(e.target.value)}
                />
              </div>
            </div>

            <div className="q-field">
              <label className="q-field-label">Profile Photo (optional)</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <div className="q-profile-avatar" style={{ width: 52, height: 52, flexShrink: 0 }}>
                  {profilePhotoUrl ? (
                    <img src={profilePhotoUrl} alt="Profile preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    (profileName || user.name || 'Q').slice(0, 1).toUpperCase()
                  )}
                </div>
                <input
                  ref={onboardingPhotoInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e: ChangeEvent<HTMLInputElement>) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setError('');
                    try {
                      setProfilePhotoUrl(await compressProfilePhoto(file));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Unable to upload photo.');
                    }
                  }}
                />
                <button
                  type="button"
                  className="q-btn q-btn-secondary q-btn-sm"
                  onClick={() => onboardingPhotoInputRef.current?.click()}
                >
                  <Camera size={14} />
                  <span>{profilePhotoUrl ? 'Change Photo' : 'Upload Photo'}</span>
                </button>
                {profilePhotoUrl && (
                  <button
                    type="button"
                    className="q-btn q-btn-ghost q-btn-sm"
                    style={{ color: 'var(--q-error)' }}
                    onClick={() => setProfilePhotoUrl('')}
                  >
                    <Trash2 size={14} />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>

            <button type="submit" className="q-btn q-btn-primary q-btn-lg q-btn-full" disabled={savingProfile}>
              {savingProfile && <RefreshCw size={16} className="animate-spin" />}
              <span>{goingToCheckout ? 'Save & Continue to Checkout' : 'Save Profile & Continue'}</span>
            </button>

            {!goingToCheckout && (
              <button
                type="button"
                className="q-btn q-btn-ghost q-btn-sm"
                onClick={() => navigate(navState?.from || '/', { replace: true })}
              >
                Skip for now (you can browse, but profile is required before buying)
              </button>
            )}
          </form>
        </section>
      </div>
    );
  }

  const initials = (user.name || user.email || 'Q').slice(0, 1).toUpperCase();
  const defaultAddr = addresses.find((a) => a.isDefault) ?? addresses[0];
  const recentOrderItemCount = recentOrder?.items?.reduce((sum, item) => sum + (item.quantity || 1), 0) ?? 0;
  const recentOrderTitle = 'My Orders';
  const recentOrderSubtitle = recentOrder
    ? `${recentOrder.items?.[0]?.productName || recentOrder.orderReference} • ${formatINR(recentOrder.totalPaise)} • ${String(recentOrderItemCount || 1).padStart(2, '0')} ${recentOrderItemCount === 1 ? 'item' : 'items'}${recentOrder.fulfilmentStatus ? `, ${recentOrder.fulfilmentStatus.replace(/_/g, ' ')}` : ''}`
    : 'No orders placed yet';

  const bankSummary = existingBank
    ? existingBank.bankName
      ? `${existingBank.bankName}${existingBank.accountNumber ? ` (•••• ${existingBank.accountNumber.slice(-4)})` : ''}`
      : existingBank.upiId || 'Linked for refunds'
    : 'Not added yet';

  const isSuspendedDeliveryPartner = user.role === 'delivery_partner' && !hasActiveDeliveryPortalAccess(user);
  const effectiveHubRole = isSuspendedDeliveryPartner ? 'customer' : user.role;
  const hasOperationalHub = effectiveHubRole !== 'customer';
  const hubPath = hasOperationalHub ? workspacePathForRole(effectiveHubRole, user) : '';
  const hubLabel = hasOperationalHub ? `${effectiveHubRole.replace(/_/g, ' ')} Hub` : '';

  return (
    <div className="q-page">
      {/* Header matching Reference Mockup */}
      <div style={{ marginBottom: '1.25rem' }}>
        <span className="q-eyebrow" style={{ marginBottom: '0.2rem' }}>User Profile &amp; Settings</span>
        <h1 className="q-display-title" style={{ margin: 0, fontSize: 'clamp(1.75rem, 3vw, 2.25rem)' }}>
          Profile
        </h1>
      </div>

      {error && (
        <div className="q-alert q-alert-error" style={{ marginBottom: '1rem' }} role="alert">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      <div className="q-profile-grid">
        {/* Column 1: Main Account Summary Card */}
        <section className="q-profile-card q-profile-main-card">
          {/* Avatar + Name + Phone + Verified User pill */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', minWidth: 0 }}>
              {user.profilePhotoUrl ? (
                <button
                  type="button"
                  className="q-profile-avatar"
                  aria-label="View profile photo"
                  title="Tap to view larger photo"
                  onClick={() => setPhotoPreviewOpen(true)}
                  style={{ padding: 0, cursor: 'zoom-in', flexShrink: 0 }}
                >
                  <img src={user.profilePhotoUrl} alt={user.name || 'Profile'} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                </button>
              ) : (
                <div className="q-profile-avatar">
                  {initials}
                </div>
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <strong style={{ fontSize: '1.05rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {user.name || 'Quicky Customer'}
                  </strong>
                  <button
                    type="button"
                    aria-label="Edit profile details"
                    onClick={() => setEditingProfile((v) => !v)}
                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--q-text-muted)', padding: 2, display: 'inline-flex' }}
                  >
                    <Pencil size={13} />
                  </button>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--q-text-muted)', marginTop: '0.1rem' }}>
                  {user.phoneE164 || user.phone || user.email}
                </div>
              </div>
            </div>

            <span className="q-profile-verified-pill">
              {isCustomerProfileComplete(user) ? 'Verified User' : 'Complete Profile'}
            </span>
          </div>

          {profileMsg && (
            <div className="q-alert q-alert-success" style={{ padding: '0.55rem 0.75rem', fontSize: '0.8rem' }}>
              <CheckCircle2 size={15} />
              <span>{profileMsg}</span>
            </div>
          )}

          {/* Collapsible Inline Profile Editor (when pencil clicked) */}
          {editingProfile && (
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              style={{ display: 'grid', gap: '0.65rem', padding: '0.85rem', borderRadius: 12, background: 'var(--q-surface-muted)', border: '1px solid var(--q-border)' }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem' }}>
                <div className="q-field">
                  <label className="q-field-label" htmlFor="edit-profile-name">Full Name *</label>
                  <input
                    id="edit-profile-name"
                    className="q-profile-compact-input"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                  />
                </div>
                <div className="q-field">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                    <label className="q-field-label" htmlFor="edit-profile-email">Email Address *</label>
                    {user.emailVerified && user.email?.toLowerCase() === profileEmail.trim().toLowerCase() ? (
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--q-success)' }}>
                        Verified
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="q-btn q-btn-ghost q-btn-sm"
                        style={{ padding: '0.1rem 0.35rem', fontSize: '0.72rem', color: 'var(--q-purple)', fontWeight: 700 }}
                        onClick={() => {
                          setVerifyingEmail((v) => !v);
                          setEmailOtpSent(false);
                          setEmailOtp('');
                          setEmailMsg('');
                        }}
                      >
                        {verifyingEmail ? 'Close Email OTP' : 'Verify with OTP'}
                      </button>
                    )}
                  </div>
                  <input
                    id="edit-profile-email"
                    className="q-profile-compact-input"
                    type="email"
                    required
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.6rem' }}>
                <div className="q-field">
                  <label className="q-field-label" htmlFor="edit-profile-gender">Gender (optional)</label>
                  <select
                    id="edit-profile-gender"
                    className="q-profile-compact-input"
                    value={profileGender}
                    onChange={(e) => setProfileGender(e.target.value)}
                  >
                    <option value="">Select gender</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="non_binary">Non-binary</option>
                    <option value="prefer_not_to_say">Prefer not to say</option>
                  </select>
                </div>
                <div className="q-field">
                  <label className="q-field-label" htmlFor="edit-profile-dob">Date of Birth (optional)</label>
                  <input
                    id="edit-profile-dob"
                    className="q-profile-compact-input"
                    type="date"
                    value={profileDob}
                    onChange={(e) => setProfileDob(e.target.value)}
                  />
                </div>
              </div>
              <div className="q-field">
                <label className="q-field-label">Profile Photo (optional)</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', flexWrap: 'wrap' }}>
                  <div className="q-profile-avatar" style={{ width: 44, height: 44, flexShrink: 0, fontSize: '0.95rem' }}>
                    {profilePhotoUrl ? (
                      <img src={profilePhotoUrl} alt="Profile preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      initials
                    )}
                  </div>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async (e: ChangeEvent<HTMLInputElement>) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setError('');
                      try {
                        setProfilePhotoUrl(await compressProfilePhoto(file));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to upload photo.');
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="q-btn q-btn-secondary q-btn-sm"
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Camera size={14} />
                    <span>{profilePhotoUrl ? 'Change Photo' : 'Upload Photo'}</span>
                  </button>
                  {profilePhotoUrl && (
                    <button
                      type="button"
                      className="q-btn q-btn-ghost q-btn-sm"
                      style={{ color: 'var(--q-error)' }}
                      onClick={() => setProfilePhotoUrl('')}
                    >
                      <Trash2 size={14} />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="submit" className="q-btn q-btn-primary q-btn-sm" disabled={savingProfile}>
                  {savingProfile ? 'Saving…' : 'Save'}
                </button>
                <button type="button" className="q-btn q-btn-secondary q-btn-sm" onClick={() => setEditingProfile(false)}>
                  Cancel
                </button>
                {user.role !== 'city_admin' && (
                  <button
                    type="button"
                    className="q-btn q-btn-ghost q-btn-sm"
                    onClick={() => {
                      setChangingPhone((v) => !v);
                      setPhoneOtpSent(false);
                      setPhoneOtp('');
                      setPhoneMsg('');
                    }}
                  >
                    {changingPhone ? 'Close Mobile Change' : 'Change Mobile Number'}
                  </button>
                )}
              </div>
            </form>
          )}

          {verifyingEmail && (
            <form
              onSubmit={(e) => void handleConfirmEmailVerify(e)}
              style={{ display: 'grid', gap: '0.6rem', padding: '0.8rem', borderRadius: 12, background: 'var(--q-surface-muted)', border: '1px solid var(--q-border)' }}
            >
              <strong style={{ fontSize: '0.82rem' }}>Verify &amp; Link Email Address (Enables Email OTP Sign-In)</strong>
              {emailMsg && <span style={{ fontSize: '0.76rem', color: 'var(--q-success)' }}>{emailMsg}</span>}
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  className="q-profile-compact-input"
                  style={{ flex: 1, minWidth: 180 }}
                  type="email"
                  placeholder="name@example.com"
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  required
                />
                <button type="button" className="q-btn q-btn-secondary q-btn-sm" disabled={emailBusy} onClick={() => void handleSendEmailVerifyOtp()}>
                  {emailOtpSent ? 'Resend OTP' : 'Send OTP'}
                </button>
              </div>
              {emailOtpSent && (
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    className="q-profile-compact-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 6-digit email OTP"
                    value={emailOtp}
                    onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, ''))}
                    required
                  />
                  <button type="submit" className="q-btn q-btn-primary q-btn-sm" disabled={emailBusy}>
                    {emailBusy ? 'Verifying…' : 'Verify & Link'}
                  </button>
                </div>
              )}
            </form>
          )}

          {changingPhone && (
            <form
              onSubmit={(e) => void handleConfirmPhoneChange(e)}
              style={{ display: 'grid', gap: '0.6rem', padding: '0.8rem', borderRadius: 12, background: 'var(--q-surface-muted)', border: '1px solid var(--q-border)' }}
            >
              <strong style={{ fontSize: '0.82rem' }}>Verify New Mobile Number (OTP Required)</strong>
              {phoneMsg && <span style={{ fontSize: '0.76rem', color: 'var(--q-success)' }}>{phoneMsg}</span>}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  className="q-profile-compact-input"
                  type="tel"
                  inputMode="numeric"
                  maxLength={14}
                  placeholder="New 10-digit mobile"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  required
                />
                <button type="button" className="q-btn q-btn-secondary q-btn-sm" disabled={phoneBusy} onClick={() => void handleSendPhoneChangeOtp()}>
                  {phoneOtpSent ? 'Resend' : 'Send OTP'}
                </button>
              </div>
              {phoneOtpSent && (
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    className="q-profile-compact-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6-digit OTP"
                    value={phoneOtp}
                    onChange={(e) => setPhoneOtp(e.target.value.replace(/\D/g, ''))}
                    required
                  />
                  <button type="submit" className="q-btn q-btn-primary q-btn-sm" disabled={phoneBusy}>
                    {phoneBusy ? 'Verifying…' : 'Verify & Update'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* 3 Clean Summary Rows matching Reference Mockup */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '0.65rem', minWidth: 0, width: '100%' }}>
            {/* 1. Delivery Address */}
            <div className="q-profile-info-card q-profile-info-card--amber">
              <div className="q-profile-info-icon" aria-hidden="true">
                <MapPin size={17} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--q-text-heading)' }}>
                  Delivery Address
                </div>
                <div style={{ fontSize: '0.77rem', color: 'var(--q-text-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>
                  {defaultAddr ? formatAddress(defaultAddr) : 'No delivery address saved yet'}
                </div>
              </div>
              <button
                type="button"
                className="q-profile-pill-action"
                onClick={() => addressCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
              >
                Change
              </button>
            </div>

            {/* 2. Refund Method (Bank/UPI) */}
            <div className="q-profile-info-card q-profile-info-card--emerald">
              <div className="q-profile-info-icon" aria-hidden="true">
                <Building2 size={17} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--q-text-heading)' }}>
                  Refund Method (Bank/UPI)
                </div>
                <div style={{ fontSize: '0.77rem', color: 'var(--q-text-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>
                  {bankSummary}
                </div>
              </div>
              <button
                type="button"
                className="q-profile-pill-action"
                onClick={() => bankCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
              >
                Change
              </button>
            </div>

            {/* 3. Recent Order */}
            <div className="q-profile-info-card q-profile-info-card--purple">
              <div className="q-profile-info-icon" aria-hidden="true">
                <Package size={17} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--q-text-heading)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {recentOrderTitle}
                </div>
                <div style={{ fontSize: '0.77rem', color: 'var(--q-text-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>
                  {recentOrderSubtitle}
                </div>
              </div>
              <Link to="/orders" className="q-profile-pill-action">
                <span>Orders</span>
                <ChevronDown size={13} />
              </Link>
            </div>
          </div>

          {/* Utility Row: Operational Hub (only for non-customer roles) | Support & Help */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: hasOperationalHub ? 'space-between' : 'flex-end', gap: '0.75rem', paddingTop: '0.15rem', fontSize: '0.78rem', color: 'var(--q-text-muted)' }}>
            {hasOperationalHub && (
              <Link
                to={hubPath}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--q-text-body)', textDecoration: 'none', fontWeight: 600, textTransform: 'capitalize' }}
              >
                <Store size={14} />
                <span>{hubLabel}</span>
              </Link>
            )}

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.85rem' }}>
              <Link
                to="/notifications"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', color: 'var(--q-text-body)', textDecoration: 'none', fontWeight: 600 }}
              >
                <Headphones size={13} />
                <span>Support</span>
                <ChevronDown size={12} />
              </Link>
              <Link
                to="/help"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', color: 'var(--q-text-body)', textDecoration: 'none', fontWeight: 600 }}
              >
                <HelpCircle size={13} />
                <span>Help</span>
              </Link>
            </div>
          </div>

          {/* Gradient Explore CTA + Centered Sign Out */}
          <div style={{ display: 'grid', gap: '0.55rem', marginTop: 'auto', paddingTop: '0.15rem' }}>
            <Link to="/shop" className="q-btn q-btn-primary q-btn-full" style={{ padding: '0.72rem 1.2rem' }}>
              Explore Local Finds
            </Link>
            <button
              type="button"
              onClick={() => void signOut().then(() => navigate('/'))}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--q-text-muted)',
                fontSize: '0.82rem',
                fontWeight: 600,
                padding: '0.35rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.35rem',
              }}
            >
              <LogOut size={14} />
              <span>Sign Out</span>
            </button>
          </div>
        </section>

        {/* Column 2: Manage Delivery Addresses */}
        <section ref={addressCardRef} className="q-profile-card">
          <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
            Manage Delivery Addresses
          </h2>

          <div style={{ display: 'grid', gap: '0.7rem' }}>
            {addresses.length === 0 ? (
              <div style={{ padding: '1rem 0.75rem', borderRadius: 12, border: '1px dashed var(--q-border-strong)', textAlign: 'center', fontSize: '0.8rem', color: 'var(--q-text-muted)' }}>
                No delivery addresses saved yet.
              </div>
            ) : (
              addresses.map((addr) => {
                const id = addr.id ?? addr._id ?? '';
                const isCurrent = Boolean(addr.isDefault || (!defaultAddr && addr === addresses[0]));
                return (
                  <div
                    key={id || addr.addressLine1}
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleSelectDefaultAddress(addr)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void handleSelectDefaultAddress(addr); }}
                    className={`q-profile-addr-card${isCurrent ? ' q-profile-addr-card--current' : ''}`}
                    style={{ opacity: switchingAddressId === id ? 0.65 : 1 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.35rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.82rem', fontWeight: 700, color: 'var(--q-text-heading)' }}>
                        {isCurrent && <Home size={13} style={{ color: 'var(--q-purple)' }} />}
                        <span>{addr.label || 'Home'}</span>
                      </span>
                      {isCurrent && <span className="q-profile-current-tag">Current</span>}
                    </div>
                    <p style={{ margin: 0, fontSize: '0.78rem', lineHeight: 1.48, color: 'var(--q-text-body)' }}>
                      {formatAddress(addr)}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          <button
            type="button"
            className="q-profile-add-addr-btn"
            style={{ marginTop: 'auto' }}
            onClick={() => setAddressModalOpen(true)}
          >
            <Plus size={14} />
            <span>Add a New Delivery Address</span>
          </button>
        </section>

        {/* Column 3: Refund Bank / UPI Details */}
        <section ref={bankCardRef} className="q-profile-card">
          <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
            Refund Bank / UPI Details
          </h2>

          {bankMsg && (
            <div className="q-alert q-alert-success" style={{ padding: '0.55rem 0.75rem', fontSize: '0.78rem' }}>
              <CheckCircle2 size={14} />
              <span>{bankMsg}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveBank(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', flex: 1 }}>
            <div className="q-field" style={{ gap: '0.25rem' }}>
              <label style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--q-text-body)' }} htmlFor="bank-holder">
                Account Holder Name
              </label>
              <input
                id="bank-holder"
                className="q-profile-compact-input"
                value={bankForm.accountHolderName}
                onChange={(e) => setBankForm({ ...bankForm, accountHolderName: e.target.value })}
                placeholder="Name as on bank account"
              />
            </div>

            <div className="q-field" style={{ gap: '0.25rem' }}>
              <label style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--q-text-body)' }} htmlFor="bank-name">
                Bank Name
              </label>
              <input
                id="bank-name"
                className="q-profile-compact-input"
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                placeholder="Bank Name"
              />
            </div>

            <div className="q-field" style={{ gap: '0.25rem' }}>
              <label style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--q-text-body)' }} htmlFor="bank-acc">
                Account Number
              </label>
              <input
                id="bank-acc"
                className="q-profile-compact-input"
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value.replace(/\s/g, '') })}
                placeholder="Account Number"
              />
            </div>

            <div className="q-field" style={{ gap: '0.25rem' }}>
              <label style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--q-text-body)' }} htmlFor="bank-ifsc">
                IFSC Code
              </label>
              <input
                id="bank-ifsc"
                className="q-profile-compact-input"
                maxLength={11}
                value={bankForm.ifscCode}
                onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value.toUpperCase() })}
                placeholder="IFSC Code"
              />
            </div>

            <div className="q-field" style={{ gap: '0.25rem' }}>
              <label style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--q-text-body)' }} htmlFor="bank-upi">
                UPI ID (or Bank Account above)
              </label>
              <input
                id="bank-upi"
                className="q-profile-compact-input"
                value={bankForm.upiId}
                onChange={(e) => setBankForm({ ...bankForm, upiId: e.target.value })}
                placeholder="e.g. name@upi"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '0.75rem', marginTop: 'auto', paddingTop: '0.35rem' }}>
              <button
                type="button"
                onClick={handleResetBank}
                style={{ border: 'none', background: 'transparent', color: 'var(--q-text-muted)', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', padding: '0.35rem 0.5rem' }}
              >
                Cancel
              </button>
              <button type="submit" className="q-btn q-btn-primary q-btn-sm" style={{ padding: '0.48rem 1.05rem', fontSize: '0.8rem' }} disabled={savingBank}>
                {savingBank ? 'Saving…' : 'Save Details'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Full Address Manager Modal (opened via + Add a New Delivery Address) */}
      {addressModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add a New Delivery Address"
          className="q-modal-backdrop"
          onClick={() => setAddressModalOpen(false)}
        >
          <div className="q-modal-panel" onClick={(e) => e.stopPropagation()}>
            <AddressBook
              addresses={addresses}
              serviceLocalities={serviceArea?.serviceableLocalities ?? []}
              customerName={user.name || ''}
              customerPhone={user.phoneE164 || user.phone || ''}
              initialMode="add"
              embeddedInModal
              onCloseModal={() => setAddressModalOpen(false)}
              onChanged={async () => {
                const updated = await api.addresses();
                setAddresses(updated);
              }}
            />
          </div>
        </div>
      )}

      {/* Enlarged Profile Photo Lightbox */}
      {photoPreviewOpen && user.profilePhotoUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Profile Photo Preview"
          className="q-modal-backdrop"
          onClick={() => setPhotoPreviewOpen(false)}
        >
          <div
            className="q-modal-panel"
            style={{ maxWidth: 460, padding: '1rem 1.1rem', textAlign: 'center' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.75rem' }}>
              <strong style={{ fontSize: '0.95rem', color: 'var(--q-text-heading)' }}>
                {user.name || 'Profile Photo'}
              </strong>
              <button
                type="button"
                aria-label="Close photo preview"
                onClick={() => setPhotoPreviewOpen(false)}
                className="q-addr-icon-btn"
              >
                <X size={18} />
              </button>
            </div>
            <img
              src={user.profilePhotoUrl}
              alt={user.name || 'Profile photo'}
              style={{
                width: '100%',
                maxHeight: '70vh',
                objectFit: 'contain',
                borderRadius: 14,
                display: 'block',
                margin: '0 auto',
                background: '#0F0B1D',
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
