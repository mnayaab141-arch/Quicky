import { useState, useMemo } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { api } from './api';
import type { Address } from './types';
import {
  MapPin,
  Plus,
  Trash2,
  Check,
  CheckCircle2,
  RefreshCw,
  Home,
  Building2,
  AlertCircle,
  Phone,
  Pencil,
  X,
} from 'lucide-react';

export type ServiceLocality = { name: string; postalCodes: string[]; deliveryFeePaise?: number };
export type AddressFields = Omit<Address, 'id' | '_id'>;
export type AddressField = keyof AddressFields;
export type AddressFormErrors = Partial<Record<'name' | 'phone' | 'houseNumber' | 'street' | 'city' | 'state' | 'postalCode', string>>;

// Common Central India / MP Pincode Fast Lookup
const PINCODE_MAP: Record<string, { city: string; state: string; district?: string }> = {
  '470661': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470663': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470670': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470672': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470673': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470675': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470771': { city: 'Hatta', state: 'Madhya Pradesh', district: 'Damoh' },
  '470772': { city: 'Patera', state: 'Madhya Pradesh', district: 'Damoh' },
  '470775': { city: 'Tendukheda', state: 'Madhya Pradesh', district: 'Damoh' },
  '470880': { city: 'Jabera', state: 'Madhya Pradesh', district: 'Damoh' },
  '470881': { city: 'Damoh', state: 'Madhya Pradesh', district: 'Damoh' },
  '470001': { city: 'Sagar', state: 'Madhya Pradesh', district: 'Sagar' },
  '470002': { city: 'Sagar', state: 'Madhya Pradesh', district: 'Sagar' },
  '482001': { city: 'Jabalpur', state: 'Madhya Pradesh', district: 'Jabalpur' },
  '482002': { city: 'Jabalpur', state: 'Madhya Pradesh', district: 'Jabalpur' },
  '462001': { city: 'Bhopal', state: 'Madhya Pradesh', district: 'Bhopal' },
  '452001': { city: 'Indore', state: 'Madhya Pradesh', district: 'Indore' },
};

const DEFAULT_DAMOH_LOCALITY: ServiceLocality = {
  name: 'Damoh',
  postalCodes: ['470661'],
  deliveryFeePaise: 0,
};

function sanitizePrefillName(rawName: string): string {
  const trimmed = rawName.trim();
  return /^User \d{4}$/i.test(trimmed) ? '' : trimmed;
}

const emptyAddress = (name: string, phone: string, defaultLocality?: ServiceLocality, makeDefault = false): AddressFields => ({
  label: 'Home',
  isDefault: makeDefault,
  name: sanitizePrefillName(name),
  phone,
  addressLine1: '',
  addressLine2: '',
  locality: defaultLocality?.name ?? 'Damoh',
  city: 'Damoh',
  state: 'Madhya Pradesh',
  postalCode: defaultLocality?.postalCodes[0] ?? '470661',
  houseNumber: '',
  street: '',
  area: '',
  landmark: '',
  villageOrCity: 'Damoh',
  district: 'Damoh',
  deliveryInstructions: '',
});

export function formatAddress(address: AddressFields | Address): string {
  const dedupedParts: string[] = [];
  const pushUnique = (part?: string) => {
    const clean = part?.trim();
    if (!clean) return;
    if (!dedupedParts.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      dedupedParts.push(clean);
    }
  };

  pushUnique(address.houseNumber);
  pushUnique(address.street);
  pushUnique(address.area);
  if (address.landmark?.trim()) pushUnique(`Near ${address.landmark.trim()}`);
  pushUnique(address.city || address.villageOrCity);
  pushUnique(address.state);
  if (address.postalCode?.trim()) pushUnique(`PIN ${address.postalCode.trim()}`);

  return dedupedParts.join(', ') || address.addressLine1 || 'Delivery Address';
}

function AddressForm({
  initialAddress,
  serviceLocalities,
  customerName,
  customerPhone,
  defaultFirstAddress = false,
  embeddedInModal = false,
  onSave,
  onCancel,
}: {
  initialAddress?: Address;
  serviceLocalities: ServiceLocality[];
  customerName: string;
  customerPhone: string;
  defaultFirstAddress?: boolean;
  embeddedInModal?: boolean;
  onSave: (address: AddressFields, id?: string) => Promise<Address>;
  onCancel: () => void;
}): ReactNode {
  const primaryLocality = serviceLocalities[0] || DEFAULT_DAMOH_LOCALITY;

  const initial = useMemo(() => {
    const base = emptyAddress(customerName, customerPhone, primaryLocality, defaultFirstAddress);
    if (!initialAddress) return base;

    const existingLabel = initialAddress.label ?? 'Home';
    return {
      ...base,
      ...initialAddress,
      name: sanitizePrefillName(initialAddress.name || customerName),
      houseNumber: initialAddress.houseNumber ?? initialAddress.addressLine1 ?? '',
      street: initialAddress.street ?? '',
      area: initialAddress.area ?? '',
      landmark: initialAddress.landmark ?? initialAddress.addressLine2 ?? '',
      city: initialAddress.city ?? initialAddress.villageOrCity ?? 'Damoh',
      state: initialAddress.state ?? 'Madhya Pradesh',
      postalCode: initialAddress.postalCode ?? '470661',
      locality: initialAddress.locality ?? initialAddress.area ?? 'Damoh',
      label: ['Home', 'Work'].includes(existingLabel) ? existingLabel : 'Other',
    };
  }, [customerName, customerPhone, defaultFirstAddress, initialAddress, primaryLocality]);

  const [values, setValues] = useState<AddressFields>(initial);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<AddressFormErrors>({});
  const [gpsMessage, setGpsMessage] = useState('');
  const [customLabel, setCustomLabel] = useState(
    initialAddress?.label && !['Home', 'Work', 'Other'].includes(initialAddress.label) ? initialAddress.label : ''
  );

  const setField = (field: AddressField, value: string | boolean) => {
    setValues((prev) => ({
      ...prev,
      [field]: value,
    }));
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    setError('');
  };

  // Instant Pincode Auto-Fill (Local central India + Pan-India fallback)
  const handlePincodeChange = (pin: string) => {
    setField('postalCode', pin);
    if (pin.length === 6) {
      const match = PINCODE_MAP[pin];
      if (match) {
        setValues((prev) => ({
          ...prev,
          postalCode: pin,
          city: match.city,
          villageOrCity: match.city,
          state: match.state,
          district: match.district || match.city,
        }));
        return;
      }

      void fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal: AbortSignal.timeout(3000) })
        .then((res) => res.json())
        .then((data) => {
          const po = data?.[0]?.PostOffice?.[0];
          if (po?.District && po?.State) {
            setValues((prev) => ({
              ...prev,
              postalCode: pin,
              city: po.District,
              villageOrCity: po.District,
              state: po.State,
              district: po.District,
            }));
          }
        })
        .catch(() => {});
    }
  };

  // 1-Click GPS Doorstep Locator
  const locateMe = () => {
    setError('');
    setGpsMessage('');
    if (!navigator.geolocation) {
      setError('GPS location is not supported in this browser. Please type your address below.');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const suggestion = await api.reverseAddress(coords.latitude, coords.longitude);
          const detectedCity = suggestion.villageOrCity || suggestion.district || 'Damoh';
          const detectedStreetArea = [suggestion.street, suggestion.area]
            .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
            .join(', ') || detectedCity;
          const detectedHouse = suggestion.houseNumber || `Near ${detectedStreetArea}`;

          setValues((prev) => ({
            ...prev,
            latitude: coords.latitude,
            longitude: coords.longitude,
            locationAccuracyMeters: coords.accuracy,
            postalCode: suggestion.postalCode || prev.postalCode || '470661',
            city: detectedCity,
            villageOrCity: detectedCity,
            district: suggestion.district || detectedCity,
            state: suggestion.state || 'Madhya Pradesh',
            area: detectedStreetArea,
            street: suggestion.street || detectedStreetArea,
            locality: detectedStreetArea,
            houseNumber: (prev.houseNumber || '').trim() || detectedHouse,
            landmark: (prev.landmark || '').trim() || (suggestion.area && suggestion.area !== detectedCity ? `Near ${suggestion.area}` : prev.landmark),
            formattedAddress: suggestion.formattedAddress,
          }));
          setFieldErrors({});
          setGpsMessage(`Doorstep location detected (${detectedStreetArea}, ${detectedCity}) — review or edit house no. if needed.`);
        } catch {
          setValues((prev) => ({
            ...prev,
            latitude: coords.latitude,
            longitude: coords.longitude,
            postalCode: prev.postalCode || '470661',
            city: prev.city || 'Damoh',
            villageOrCity: prev.villageOrCity || 'Damoh',
            district: prev.district || 'Damoh',
            state: prev.state || 'Madhya Pradesh',
            area: prev.area || 'Damoh',
            street: prev.street || 'Damoh',
            locality: prev.locality || 'Damoh',
            houseNumber: (prev.houseNumber || '').trim() || 'Near Pinned GPS Location',
          }));
          setFieldErrors({});
          setGpsMessage('GPS coordinates pinned and mandatory fields pre-filled. Please verify your house and street details.');
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setError('Location access was denied. Please enter your address details below.');
        } else {
          setError('Could not detect location automatically. Please enter your address below.');
        }
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const rawPhoneDigits = values.phone.replace(/^\+91/, '').replace(/\D/g, '').slice(-10);

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    setError('');
    const errors: AddressFormErrors = {};

    if (!values.name.trim()) errors.name = 'Recipient full name is required.';
    if (!/^[6-9]\d{9}$/.test(rawPhoneDigits)) {
      errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    }
    if (!values.postalCode.trim() || !/^\d{6}$/.test(values.postalCode.trim())) {
      errors.postalCode = 'Enter a valid 6-digit PIN code.';
    } else if (values.postalCode.trim() !== '470661') {
      errors.postalCode = 'Quicky is not providing services here.';
    }
    if (!values.houseNumber?.trim() && !values.street?.trim()) {
      errors.houseNumber = 'Enter your house, flat, or building.';
    }
    if (!values.area?.trim() && !values.street?.trim()) {
      errors.street = 'Enter your street, area, or locality.';
    }
    if (!values.city.trim()) errors.city = 'Enter your city or town.';
    if (!values.state.trim()) errors.state = 'Enter your state.';

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      if (Object.keys(errors).length === 1 && errors.postalCode === 'Quicky is not providing services here.') {
        setError('Quicky is not providing services here.');
      } else {
        setError('Please check the highlighted fields before saving.');
      }
      return;
    }

    setSaving(true);
    try {
      const fullPhone = `+91${rawPhoneDigits}`;
      const resolvedLabel = values.label === 'Other' && customLabel.trim()
        ? customLabel.trim()
        : (values.label?.trim() || 'Home');

      const streetParts: string[] = [];
      for (const p of [values.houseNumber, values.area || values.street]) {
        const clean = p?.trim();
        if (clean && !streetParts.some((s) => s.toLowerCase() === clean.toLowerCase())) {
          streetParts.push(clean);
        }
      }
      const streetLine = streetParts.join(', ');

      const addressPayload: AddressFields = {
        label: resolvedLabel,
        isDefault: Boolean(values.isDefault),
        name: values.name.trim(),
        phone: fullPhone,
        addressLine1: streetLine || values.addressLine1 || 'Doorstep Address',
        addressLine2: values.landmark?.trim() || '',
        locality: values.area?.trim() || values.city.trim() || 'Damoh',
        city: values.city.trim() || 'Damoh',
        state: values.state.trim() || 'Madhya Pradesh',
        postalCode: values.postalCode.trim() || '470661',
        houseNumber: values.houseNumber?.trim() || '',
        street: values.street?.trim() || '',
        area: values.area?.trim() || values.street?.trim() || '',
        landmark: values.landmark?.trim() || '',
        villageOrCity: values.city.trim() || 'Damoh',
        district: values.district?.trim() || values.city.trim() || 'Damoh',
        deliveryInstructions: values.deliveryInstructions?.trim() || '',
        ...(values.latitude !== undefined && values.longitude !== undefined
          ? {
            latitude: values.latitude,
            longitude: values.longitude,
            ...(values.locationAccuracyMeters !== undefined ? { locationAccuracyMeters: values.locationAccuracyMeters } : {}),
            ...(values.formattedAddress ? { formattedAddress: values.formattedAddress } : {}),
          }
          : {}),
      };

      await onSave(addressPayload, initialAddress?.id ?? initialAddress?._id);
      onCancel();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to save address.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={embeddedInModal ? '' : 'q-addr-form-surface'}>
      {/* Header with 1-Click GPS locator + optional Modal Close */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
          paddingBottom: '0.9rem',
          marginBottom: '1rem',
          borderBottom: '1px solid var(--q-border)',
        }}
      >
        <div>
          <span className="q-eyebrow" style={{ marginBottom: '0.15rem' }}>
            Doorstep Delivery
          </span>
          <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
            {initialAddress ? 'Edit Delivery Address' : 'Add Delivery Address'}
          </h3>
          <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--q-text-muted)' }}>
            Accurate pin &amp; street details help nearby Quicky shops deliver faster.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={locateMe}
            disabled={locating}
            className="q-addr-gps-btn"
          >
            {locating ? <RefreshCw size={13} className="animate-spin" /> : <MapPin size={13} />}
            <span>{locating ? 'Detecting…' : 'Use Current Location'}</span>
          </button>

          {embeddedInModal && (
            <button
              type="button"
              aria-label="Close address dialog"
              onClick={onCancel}
              className="q-icon-btn"
              style={{ width: 32, height: 32 }}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {gpsMessage && (
        <div className="q-alert q-alert-success" style={{ marginBottom: '0.9rem', padding: '0.65rem 0.85rem', fontSize: '0.8rem' }}>
          <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{gpsMessage}</span>
        </div>
      )}

      {error && (
        <div className="q-alert q-alert-error" style={{ marginBottom: '0.9rem', padding: '0.65rem 0.85rem', fontSize: '0.8rem' }}>
          <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      <div style={{ display: 'grid', gap: '0.9rem' }}>
        {/* Row 1: Recipient Name & Mobile */}
        <div className="q-addr-form-grid-2">
          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-recipient-name">
              Recipient Full Name <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <input
              id="addr-recipient-name"
              type="text"
              required
              maxLength={100}
              placeholder="e.g. Nayaab Mirza"
              value={values.name}
              onChange={(e) => setField('name', e.target.value)}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
            {fieldErrors.name && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.name}</span>
            )}
          </div>

          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-recipient-phone">
              Mobile Number <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <div className="q-addr-phone-group">
              <span className="q-addr-phone-prefix">
                <Phone size={13} style={{ color: 'var(--q-text-muted)' }} />
                <span>+91</span>
              </span>
              <input
                id="addr-recipient-phone"
                type="tel"
                inputMode="numeric"
                required
                maxLength={10}
                placeholder="10-digit mobile number"
                value={rawPhoneDigits}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, '').slice(0, 10);
                  setField('phone', `+91${cleaned}`);
                }}
                className="q-addr-phone-input"
              />
            </div>
            {fieldErrors.phone && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.phone}</span>
            )}
          </div>
        </div>

        {/* Row 2: PIN Code, City, State */}
        <div className="q-addr-form-grid-3">
          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-pincode">
              6-Digit PIN Code <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <input
              id="addr-pincode"
              type="text"
              inputMode="numeric"
              required
              maxLength={6}
              placeholder="e.g. 470661"
              value={values.postalCode}
              onChange={(e) => {
                const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                handlePincodeChange(val);
              }}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem', fontWeight: 700 }}
            />
            {fieldErrors.postalCode && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.postalCode}</span>
            )}
          </div>

          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-city">
              City / Town <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <input
              id="addr-city"
              type="text"
              required
              placeholder="e.g. Damoh"
              value={values.city}
              onChange={(e) => {
                setField('city', e.target.value);
                setField('villageOrCity', e.target.value);
              }}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
            {fieldErrors.city && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.city}</span>
            )}
          </div>

          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-state">
              State <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <input
              id="addr-state"
              type="text"
              required
              placeholder="e.g. Madhya Pradesh"
              value={values.state}
              onChange={(e) => setField('state', e.target.value)}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
            {fieldErrors.state && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.state}</span>
            )}
          </div>
        </div>

        {/* Row 3: House / Flat & Street / Area */}
        <div className="q-addr-form-grid-2">
          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-house">
              House / Flat / Building <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <input
              id="addr-house"
              type="text"
              required
              placeholder="e.g. House No. 56, Flat 2A"
              value={values.houseNumber}
              onChange={(e) => setField('houseNumber', e.target.value)}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
            {fieldErrors.houseNumber && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.houseNumber}</span>
            )}
          </div>

          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-area">
              Street / Area / Locality <span style={{ color: 'var(--q-error)' }}>*</span>
            </label>
            <input
              id="addr-area"
              type="text"
              required
              placeholder="e.g. Futera Ward, Civil Lines"
              value={values.area || values.street}
              onChange={(e) => {
                setField('area', e.target.value);
                setField('street', e.target.value);
                setField('locality', e.target.value || 'Damoh');
              }}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
            {fieldErrors.street && (
              <span style={{ fontSize: '0.73rem', color: 'var(--q-error)' }}>{fieldErrors.street}</span>
            )}
          </div>
        </div>

        {/* Row 4: Landmark & Delivery Instructions */}
        <div className="q-addr-form-grid-2">
          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-landmark">
              Landmark <span style={{ fontWeight: 500, color: 'var(--q-text-muted)' }}>(Optional)</span>
            </label>
            <input
              id="addr-landmark"
              type="text"
              placeholder="e.g. Near Ghanta Ghar"
              value={values.landmark}
              onChange={(e) => setField('landmark', e.target.value)}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
          </div>

          <div className="q-field">
            <label className="q-field-label" htmlFor="addr-instructions">
              Delivery Note <span style={{ fontWeight: 500, color: 'var(--q-text-muted)' }}>(Optional)</span>
            </label>
            <input
              id="addr-instructions"
              type="text"
              placeholder="e.g. Call on arrival"
              value={values.deliveryInstructions}
              onChange={(e) => setField('deliveryInstructions', e.target.value)}
              className="q-input"
              style={{ padding: '0.6rem 0.85rem', fontSize: '0.86rem' }}
            />
          </div>
        </div>

        {/* Row 5: Save As Chips & Default Toggle */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.85rem',
            paddingTop: '0.8rem',
            borderTop: '1px solid var(--q-border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--q-text-body)', marginRight: '0.15rem' }}>
              Save as:
            </span>
            {[
              { key: 'Home', icon: <Home size={13} />, label: 'Home' },
              { key: 'Work', icon: <Building2 size={13} />, label: 'Work' },
              { key: 'Other', icon: <MapPin size={13} />, label: 'Other' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setField('label', item.key)}
                className={`q-addr-chip${values.label === item.key ? ' active' : ''}`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}

            {values.label === 'Other' && (
              <input
                type="text"
                placeholder="Custom label (e.g. Parents)"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                className="q-input"
                style={{ width: 175, padding: '0.38rem 0.7rem', fontSize: '0.8rem' }}
              />
            )}
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              cursor: 'pointer',
              fontSize: '0.8rem',
              fontWeight: 600,
              color: 'var(--q-text-body)',
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(values.isDefault)}
              onChange={(e) => setField('isDefault', e.target.checked)}
              style={{ width: 16, height: 16, accentColor: 'var(--q-purple)', cursor: 'pointer' }}
            />
            <span>Make default address</span>
          </label>
        </div>

        {/* Row 6: Primary Gradient Save + Secondary Cancel */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '0.65rem',
            paddingTop: '0.85rem',
            borderTop: '1px solid var(--q-border)',
          }}
        >
          <button
            type="button"
            onClick={onCancel}
            className="q-btn q-btn-secondary"
            style={{ padding: '0.6rem 1.15rem', fontSize: '0.85rem' }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={saving}
            className="q-btn q-btn-primary"
            style={{ padding: '0.62rem 1.35rem', fontSize: '0.86rem' }}
          >
            {saving ? <RefreshCw size={15} className="animate-spin" /> : <Check size={15} />}
            <span>{saving ? 'Saving…' : initialAddress ? 'Update Address' : 'Save Address'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function AddressBook({
  addresses,
  serviceLocalities,
  customerName,
  customerPhone,
  onChanged,
  selectedAddressId,
  onSelect,
  initialMode = 'list',
  initialEditAddress = null,
  embeddedInModal = false,
  onCloseModal,
}: {
  addresses: Address[];
  serviceLocalities: ServiceLocality[];
  customerName: string;
  customerPhone: string;
  onChanged: () => Promise<void>;
  selectedAddressId?: string;
  onSelect?: (address: Address) => void;
  initialMode?: 'list' | 'add';
  initialEditAddress?: Address | null;
  embeddedInModal?: boolean;
  onCloseModal?: () => void;
}): ReactNode {
  const [editing, setEditing] = useState<Address | null>(initialEditAddress);
  const [adding, setAdding] = useState<boolean>(initialMode === 'add' && !initialEditAddress);
  const [actionError, setActionError] = useState('');
  const [pendingDelete, setPendingDelete] = useState('');
  const selected = selectedAddressId ?? addresses.find((address) => address.isDefault)?.id ?? addresses[0]?.id;

  const save = async (address: AddressFields, id?: string): Promise<Address> => {
    const result = id
      ? await api.updateAddress(id, address)
      : await api.createAddress(address);
    await onChanged();
    onSelect?.(result);
    return result;
  };

  const setDefault = async (id: string) => {
    setActionError('');
    try {
      const address = await api.setDefaultAddress(id);
      await onChanged();
      onSelect?.(address);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update default address.');
    }
  };

  const deleteAddress = async (id: string) => {
    setActionError('');
    try {
      await api.deleteAddress(id);
      setPendingDelete('');
      await onChanged();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not delete address.');
    }
  };

  if (adding || editing) {
    return (
      <AddressForm
        initialAddress={editing ?? undefined}
        serviceLocalities={serviceLocalities}
        customerName={customerName}
        customerPhone={customerPhone}
        defaultFirstAddress={addresses.length === 0}
        embeddedInModal={embeddedInModal}
        onSave={save}
        onCancel={() => {
          if (onCloseModal && (initialMode === 'add' || initialEditAddress)) {
            onCloseModal();
            return;
          }
          setAdding(false);
          setEditing(null);
        }}
      />
    );
  }

  return (
    <div style={{ display: 'grid', gap: '0.85rem' }}>
      {actionError && (
        <div className="q-alert q-alert-error" style={{ padding: '0.65rem 0.85rem', fontSize: '0.8rem' }}>
          <AlertCircle size={15} />
          <span>{actionError}</span>
        </div>
      )}

      {/* List of Saved Addresses */}
      {addresses.length > 0 && (
        <div className="q-addr-form-grid-2">
          {addresses.map((address) => {
            const id = address.id ?? address._id ?? '';
            const isSelected = id === selected;
            const isHome = (address.label || '').toLowerCase().includes('home');
            const isWork = (address.label || '').toLowerCase().includes('work');
            const displayRecipient = sanitizePrefillName(address.name || '');

            return (
              <div
                key={id}
                role="button"
                tabIndex={0}
                onClick={() => onSelect?.(address)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect?.(address); }}
                className={`q-profile-addr-card${isSelected ? ' q-profile-addr-card--current' : ''}`}
                style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.5rem' }}
              >
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.4rem',
                      paddingBottom: '0.45rem',
                      borderBottom: '1px solid var(--q-border)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', minWidth: 0 }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          color: 'var(--q-text-heading)',
                        }}
                      >
                        {isHome ? (
                          <Home size={13} style={{ color: 'var(--q-purple)' }} />
                        ) : isWork ? (
                          <Building2 size={13} style={{ color: 'var(--q-purple)' }} />
                        ) : (
                          <MapPin size={13} style={{ color: 'var(--q-purple)' }} />
                        )}
                        <span>{address.label || 'Home'}</span>
                      </span>
                      {address.isDefault && <span className="q-profile-current-tag">Default</span>}
                    </div>

                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!address.isDefault && (
                        <button
                          type="button"
                          onClick={() => void setDefault(id)}
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 600,
                            color: 'var(--q-text-muted)',
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            padding: '0.15rem 0.35rem',
                          }}
                        >
                          Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Edit address"
                        onClick={() => setEditing(address)}
                        className="q-addr-icon-btn"
                      >
                        <Pencil size={13} />
                      </button>
                      {pendingDelete === id ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.72rem', fontWeight: 700, color: 'var(--q-error)' }}>
                          <button type="button" onClick={() => void deleteAddress(id)} style={{ color: 'var(--q-error)', textDecoration: 'underline', cursor: 'pointer' }}>
                            Delete
                          </button>
                          <button type="button" onClick={() => setPendingDelete('')} style={{ color: 'var(--q-text-muted)', cursor: 'pointer' }}>
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-label="Delete address"
                          onClick={() => setPendingDelete(id)}
                          className="q-addr-icon-btn q-addr-icon-btn--danger"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ marginTop: '0.45rem' }}>
                    {(displayRecipient || address.phone) && (
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--q-text-heading)', marginBottom: '0.2rem' }}>
                        {displayRecipient || 'Saved Recipient'}
                        {address.phone ? (
                          <span style={{ fontWeight: 500, color: 'var(--q-text-muted)' }}> · {address.phone}</span>
                        ) : null}
                      </div>
                    )}
                    <p style={{ margin: 0, fontSize: '0.77rem', lineHeight: 1.48, color: 'var(--q-text-body)' }}>
                      {formatAddress(address)}
                    </p>
                    {address.deliveryInstructions && (
                      <p style={{ margin: '0.35rem 0 0', fontSize: '0.72rem', color: 'var(--q-text-muted)' }}>
                        Note: {address.deliveryInstructions}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add New Address Button */}
      {addresses.length > 0 && addresses.length < 10 && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="q-profile-add-addr-btn"
        >
          <Plus size={14} />
          <span>Add a New Delivery Address</span>
        </button>
      )}

      {addresses.length === 0 && !adding && (
        <div className="q-addr-empty-box">
          <MapPin size={26} style={{ color: 'var(--q-purple)', margin: '0 auto 0.5rem' }} />
          <h4 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 800, color: 'var(--q-text-heading)' }}>
            No Saved Delivery Address
          </h4>
          <p style={{ margin: '0.3rem auto 0.9rem', fontSize: '0.8rem', color: 'var(--q-text-muted)', maxWidth: 320 }}>
            Add your doorstep delivery address to receive orders from nearby local shops.
          </p>
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="q-btn q-btn-primary q-btn-sm"
          >
            <Plus size={14} />
            <span>Add Delivery Address</span>
          </button>
        </div>
      )}
    </div>
  );
}
