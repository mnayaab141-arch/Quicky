import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Camera,
  CheckCircle2,
  Home,
  LogOut,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { api } from '../../api';
import type { Address, ServiceArea, User } from '../../types';
import { displayQuickyError, normalizePhoneE164 } from './quickyFormat';

interface QuickyCreateAccountFormProps {
  user: User;
  existingAddresses: Address[];
  serviceArea: ServiceArea | null;
  goingToCheckout: boolean;
  onCompressPhoto: (file: File) => Promise<string>;
  onComplete: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

const PINCODE_LOOKUP: Record<string, { city: string; state: string }> = {
  '470661': { city: 'Damoh', state: 'Madhya Pradesh' },
};

export function QuickyCreateAccountForm({
  user,
  existingAddresses,
  serviceArea,
  goingToCheckout,
  onCompressPhoto,
  onComplete,
  onSignOut,
}: QuickyCreateAccountFormProps) {
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const initialName = (() => {
    const raw = (user.name || '').trim();
    return /^User \d{4}$/i.test(raw) ? '' : raw;
  })();

  const existingPhoneE164 = (user.phoneE164 || user.phone || '').trim();
  const hasVerifiedPhone = Boolean(/^\+91[6-9]\d{9}$/.test(existingPhoneE164) && user.phoneVerified);

  const existingEmail = (user.email || '').trim().toLowerCase();
  const hasVerifiedEmail = Boolean(
    existingEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(existingEmail) && user.emailVerified,
  );

  const primaryLocality = serviceArea?.serviceableLocalities?.[0];
  const defaultPincode = primaryLocality?.postalCodes?.[0] || '470661';
  const defaultLocalityName = primaryLocality?.name || 'Damoh';

  const [fullName, setFullName] = useState(initialName);
  const [phoneInput, setPhoneInput] = useState(
    existingPhoneE164 ? existingPhoneE164.replace(/^\+91/, '') : '',
  );
  const [emailInput, setEmailInput] = useState(existingEmail);
  const [profilePhotoUrl, setProfilePhotoUrl] = useState(user.profilePhotoUrl || '');

  // Delivery address fields (mandatory if user doesn't already have a saved address)
  const [addressLabel, setAddressLabel] = useState<'Home' | 'Work' | 'Other'>('Home');
  const [houseNumber, setHouseNumber] = useState('');
  const [street, setStreet] = useState('');
  const [area, setArea] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState(defaultLocalityName);
  const [stateName, setStateName] = useState('Madhya Pradesh');
  const [postalCode, setPostalCode] = useState(defaultPincode);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const hasSavedAddress = existingAddresses.length > 0;
  const normalizedPhone = useMemo(() => normalizePhoneE164(phoneInput), [phoneInput]);

  const nameDone = fullName.trim().length >= 2 && !/^User \d{4}$/i.test(fullName.trim());
  const phoneDone = /^\+91[6-9]\d{9}$/.test(normalizedPhone);
  const emailDone = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim().toLowerCase());
  const addressDone =
    hasSavedAddress ||
    Boolean(
      (houseNumber.trim() || street.trim() || area.trim()) &&
        (area.trim() || city.trim()) &&
        city.trim() &&
        stateName.trim() &&
        /^\d{6}$/.test(postalCode.trim()),
    );

  const completedCount = [nameDone, phoneDone, emailDone, addressDone].filter(Boolean).length;

  const handlePincodeChange = (value: string) => {
    const clean = value.replace(/\D/g, '').slice(0, 6);
    setPostalCode(clean);
    const match = PINCODE_LOOKUP[clean];
    if (match) {
      setCity(match.city);
      setStateName(match.state);
    }
  };

  const handlePhotoUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      setProfilePhotoUrl(await onCompressPhoto(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload photo.');
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');

    const cleanName = fullName.trim();
    if (cleanName.length < 2 || /^User \d{4}$/i.test(cleanName)) {
      setError('Please enter your full name.');
      return;
    }

    const formattedPhone = normalizePhoneE164(phoneInput);
    if (!/^\+91[6-9]\d{9}$/.test(formattedPhone)) {
      setError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    const cleanEmail = emailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    const cleanHouse = houseNumber.trim();
    const cleanStreet = street.trim();
    const cleanArea = area.trim();
    const cleanLandmark = landmark.trim();
    const cleanCity = city.trim();
    const cleanState = stateName.trim();
    const cleanPin = postalCode.trim();
    const line1 = [cleanHouse, cleanStreet, cleanArea].filter(Boolean).join(', ');

    if (!hasSavedAddress) {
      if (!cleanHouse && !cleanStreet) {
        setError('Please enter your house/flat number and street or colony for delivery.');
        return;
      }
      if (!cleanArea && !cleanCity) {
        setError('Please enter your area or locality.');
        return;
      }
      if (!cleanCity || !cleanState) {
        setError('Please enter your city and state.');
        return;
      }
      if (!/^\d{6}$/.test(cleanPin)) {
        setError('Please enter a valid 6-digit PIN code.');
        return;
      }
    }

    setSubmitting(true);
    try {
      await api.updateMe({
        name: cleanName,
        email: cleanEmail,
        ...(!hasVerifiedPhone ? { phone: formattedPhone } : {}),
        ...(profilePhotoUrl.trim() ? { profilePhotoUrl: profilePhotoUrl.trim() } : {}),
      });

      if (!hasSavedAddress) {
        await api.createAddress({
          label: addressLabel,
          name: cleanName,
          phone: formattedPhone,
          addressLine1: line1,
          ...(cleanHouse ? { houseNumber: cleanHouse } : {}),
          ...(cleanStreet ? { street: cleanStreet } : {}),
          ...(cleanArea ? { area: cleanArea } : {}),
          ...(cleanLandmark ? { landmark: cleanLandmark } : {}),
          locality: cleanArea || cleanCity,
          city: cleanCity,
          villageOrCity: cleanCity,
          state: cleanState,
          postalCode: cleanPin,
          isDefault: true,
        });
      }

      await onComplete();
    } catch (err) {
      setError(displayQuickyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="q-create-account-shell">
      <div className="q-create-account-glow" aria-hidden="true" />
      <section className="q-create-account-card" aria-labelledby="q-create-account-heading">
        <div className="q-create-account-accent" aria-hidden="true" />

        {/* Header */}
        <div className="q-create-account-header">
          <div className="q-create-account-avatar-wrap">
            <div className="q-create-account-avatar">
              {profilePhotoUrl ? (
                <img src={profilePhotoUrl} alt="Profile preview" />
              ) : (
                <span>{(fullName || emailInput || 'Q').slice(0, 1).toUpperCase()}</span>
              )}
            </div>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => void handlePhotoUpload(e)}
            />
            <button
              type="button"
              className="q-create-account-avatar-btn"
              onClick={() => photoInputRef.current?.click()}
              title={profilePhotoUrl ? 'Change profile photo' : 'Add profile photo'}
              aria-label={profilePhotoUrl ? 'Change profile photo' : 'Add profile photo'}
            >
              <Camera size={14} />
            </button>
            {profilePhotoUrl && (
              <button
                type="button"
                className="q-create-account-avatar-remove"
                onClick={() => setProfilePhotoUrl('')}
                title="Remove profile photo"
                aria-label="Remove profile photo"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>

          <div className="q-create-account-heading-block">
            <span className="q-auth-welcome-pill">
              <Sparkles size={13} aria-hidden="true" />
              <span>{goingToCheckout ? 'Step 1 of 2 · Account Setup' : 'One-Time Account Setup'}</span>
            </span>
            <h1 id="q-create-account-heading" className="q-display-title q-create-account-title">
              Create your Quicky account
            </h1>
            <p className="q-create-account-subtitle">
              Fill in your <strong>name</strong>, <strong>mobile number</strong>, <strong>email address</strong>, and{' '}
              <strong>delivery address</strong> to get started with local shopping &amp; doorstep delivery.
            </p>
          </div>
        </div>

        {/* Live 4-part progress checklist */}
        <div className="q-create-progress" aria-label="Account completion progress">
          <div className="q-create-progress-head">
            <span className="q-create-progress-label">Mandatory Details</span>
            <span className="q-create-progress-count">{completedCount} of 4 completed</span>
          </div>
          <div className="q-create-progress-pills">
            <span className={`q-create-pill${nameDone ? ' done' : ''}`}>
              <CheckCircle2 size={13} aria-hidden="true" /> Full Name
            </span>
            <span className={`q-create-pill${phoneDone ? ' done' : ''}`}>
              <CheckCircle2 size={13} aria-hidden="true" /> Mobile Number
            </span>
            <span className={`q-create-pill${emailDone ? ' done' : ''}`}>
              <CheckCircle2 size={13} aria-hidden="true" /> Email Address
            </span>
            <span className={`q-create-pill${addressDone ? ' done' : ''}`}>
              <CheckCircle2 size={13} aria-hidden="true" /> Delivery Address
            </span>
          </div>
        </div>

        {error && (
          <div className="q-alert q-alert-error" role="alert" style={{ marginBottom: '1.1rem' }}>
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="q-create-form">
          {/* Section 1: Personal & Contact Information */}
          <div className="q-create-section">
            <div className="q-create-section-head">
              <span className="q-create-section-icon" aria-hidden="true">
                <UserIcon size={16} />
              </span>
              <div>
                <h2 className="q-create-section-title">Personal &amp; Contact Details</h2>
                <p className="q-create-section-desc">Used for order updates, receipts, and secure account recovery.</p>
              </div>
            </div>

            <div className="q-create-fields">
              <div className="q-field">
                <label className="q-field-label" htmlFor="create-account-name">
                  Full Name <span className="q-req-star">*</span>
                </label>
                <div className="q-input-icon-wrap">
                  <UserIcon size={16} className="q-input-icon" aria-hidden="true" />
                  <input
                    id="create-account-name"
                    className="q-input q-input-with-icon"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Priya Sharma"
                  />
                </div>
              </div>

              <div className="q-create-two-col">
                <div className="q-field">
                  <div className="q-create-label-row">
                    <label className="q-field-label" htmlFor="create-account-phone">
                      Mobile Number <span className="q-req-star">*</span>
                    </label>
                    {hasVerifiedPhone && (
                      <span className="q-verified-chip">
                        <ShieldCheck size={12} aria-hidden="true" /> Verified
                      </span>
                    )}
                  </div>
                  <div className={`q-auth-phone-row${hasVerifiedPhone ? ' is-locked' : ''}`}>
                    <span className="q-auth-phone-prefix">+91</span>
                    <input
                      id="create-account-phone"
                      className="q-auth-phone-input"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={14}
                      required
                      readOnly={hasVerifiedPhone}
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="10-digit mobile number"
                    />
                    <span className="q-input-trailing-icon" aria-hidden="true">
                      <Phone size={15} />
                    </span>
                  </div>
                </div>

                <div className="q-field">
                  <div className="q-create-label-row">
                    <label className="q-field-label" htmlFor="create-account-email">
                      Email Address <span className="q-req-star">*</span>
                    </label>
                    {hasVerifiedEmail && (
                      <span className="q-verified-chip">
                        <ShieldCheck size={12} aria-hidden="true" /> Verified
                      </span>
                    )}
                  </div>
                  <div className={`q-input-icon-wrap${hasVerifiedEmail ? ' is-locked' : ''}`}>
                    <Mail size={16} className="q-input-icon" aria-hidden="true" />
                    <input
                      id="create-account-email"
                      className="q-input q-input-with-icon"
                      type="email"
                      autoComplete="email"
                      required
                      readOnly={hasVerifiedEmail}
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="name@example.com"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Delivery Address */}
          <div className="q-create-section">
            <div className="q-create-section-head">
              <span className="q-create-section-icon q-create-section-icon-mint" aria-hidden="true">
                <MapPin size={16} />
              </span>
              <div>
                <h2 className="q-create-section-title">Delivery Address</h2>
                <p className="q-create-section-desc">Where should Quicky deliver your orders? You can add more addresses later.</p>
              </div>
            </div>

            {hasSavedAddress ? (
              <div className="q-create-saved-address-box">
                <CheckCircle2 size={18} style={{ color: 'var(--q-success)', flexShrink: 0 }} />
                <div>
                  <strong>Default delivery address already saved</strong>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.84rem', color: 'var(--q-text-muted)' }}>
                    {existingAddresses[0]?.formattedAddress ||
                      [existingAddresses[0]?.addressLine1, existingAddresses[0]?.city, existingAddresses[0]?.postalCode]
                        .filter(Boolean)
                        .join(', ')}
                  </p>
                </div>
              </div>
            ) : (
              <div className="q-create-fields">
                <div className="q-address-label-pills" role="radiogroup" aria-label="Address type">
                  {(['Home', 'Work', 'Other'] as const).map((label) => (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={addressLabel === label}
                      className={`q-address-label-pill${addressLabel === label ? ' active' : ''}`}
                      onClick={() => setAddressLabel(label)}
                    >
                      {label === 'Home' ? (
                        <Home size={14} aria-hidden="true" />
                      ) : label === 'Work' ? (
                        <Building2 size={14} aria-hidden="true" />
                      ) : (
                        <MapPin size={14} aria-hidden="true" />
                      )}
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="q-create-two-col">
                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-house">
                      House / Flat / Building No. <span className="q-req-star">*</span>
                    </label>
                    <input
                      id="create-addr-house"
                      className="q-input"
                      type="text"
                      required
                      value={houseNumber}
                      onChange={(e) => setHouseNumber(e.target.value)}
                      placeholder="e.g. House 14, Near Bus Stand"
                    />
                  </div>

                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-street">
                      Street / Road / Colony <span className="q-req-star">*</span>
                    </label>
                    <input
                      id="create-addr-street"
                      className="q-input"
                      type="text"
                      required
                      value={street}
                      onChange={(e) => setStreet(e.target.value)}
                      placeholder="e.g. Civil Lines, Station Road"
                    />
                  </div>
                </div>

                <div className="q-create-two-col">
                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-area">
                      Area / Locality <span className="q-req-star">*</span>
                    </label>
                    <input
                      id="create-addr-area"
                      className="q-input"
                      type="text"
                      required
                      value={area}
                      onChange={(e) => setArea(e.target.value)}
                      placeholder="e.g. Subhash Colony"
                    />
                  </div>

                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-landmark">
                      Landmark (optional)
                    </label>
                    <input
                      id="create-addr-landmark"
                      className="q-input"
                      type="text"
                      value={landmark}
                      onChange={(e) => setLandmark(e.target.value)}
                      placeholder="e.g. Opposite City Hospital"
                    />
                  </div>
                </div>

                <div className="q-create-three-col">
                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-city">
                      City <span className="q-req-star">*</span>
                    </label>
                    <input
                      id="create-addr-city"
                      className="q-input"
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Damoh"
                    />
                  </div>

                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-state">
                      State <span className="q-req-star">*</span>
                    </label>
                    <input
                      id="create-addr-state"
                      className="q-input"
                      type="text"
                      required
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      placeholder="Madhya Pradesh"
                    />
                  </div>

                  <div className="q-field">
                    <label className="q-field-label" htmlFor="create-addr-pin">
                      PIN Code <span className="q-req-star">*</span>
                    </label>
                    <input
                      id="create-addr-pin"
                      className="q-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={postalCode}
                      onChange={(e) => handlePincodeChange(e.target.value)}
                      placeholder="470661"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="q-btn q-btn-primary q-btn-lg q-btn-full q-create-submit-btn"
            disabled={submitting}
          >
            {submitting ? (
              <RefreshCw size={17} className="animate-spin" />
            ) : (
              <Sparkles size={17} aria-hidden="true" />
            )}
            <span>
              {submitting
                ? 'Creating your account…'
                : goingToCheckout
                  ? 'Create Account & Continue to Checkout'
                  : 'Create Account & Enter Quicky'}
            </span>
            {!submitting && <ArrowRight size={17} aria-hidden="true" />}
          </button>

          <div className="q-create-footer-row">
            <span style={{ fontSize: '0.8rem', color: 'var(--q-text-muted)' }}>
              Signed in with the wrong email or number?
            </span>
            <button
              type="button"
              className="q-btn q-btn-ghost q-btn-sm"
              onClick={() => void onSignOut()}
              style={{ color: 'var(--q-purple)', fontWeight: 700 }}
            >
              <LogOut size={14} aria-hidden="true" />
              <span>Switch Account</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
