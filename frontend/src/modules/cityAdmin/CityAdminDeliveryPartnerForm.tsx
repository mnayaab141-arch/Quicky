import React, { useState } from 'react';
import { api } from '../../api';

interface CityAdminDeliveryPartnerFormProps {
  assignedCity: string;
  onCancel: () => void;
  onSuccess: (message: string) => void;
}

type DocKey =
  | 'selfieUrl'
  | 'govIdUrl'
  | 'addressProofUrl'
  | 'dlFrontUrl'
  | 'vehicleRcUrl'
  | 'vehicleInsuranceUrl'
  | 'pollutionCertUrl'
  | 'passbookDocUrl';

const MAX_UPLOAD_BYTES = 1_500_000;

export const CityAdminDeliveryPartnerForm: React.FC<CityAdminDeliveryPartnerFormProps> = ({
  assignedCity,
  onCancel,
  onSuccess,
}) => {
  // A. Personal Information
  const [name, setName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [residentialAddress, setResidentialAddress] = useState('');
  const [stateName, setStateName] = useState('Madhya Pradesh');
  const [pincode, setPincode] = useState('470661');

  // B. Identity Verification
  const [identityDocType, setIdentityDocType] = useState('Aadhaar');
  const [identityDocNumber, setIdentityDocNumber] = useState('');
  const [addressProofType, setAddressProofType] = useState('Aadhaar');

  // C. Vehicle Information
  const [vehicleType, setVehicleType] = useState<'BICYCLE' | 'SCOOTER' | 'MOTORCYCLE' | 'E_RICKSHAW' | 'OTHER'>('MOTORCYCLE');
  const [vehicleRcNumber, setVehicleRcNumber] = useState('');
  const [dlNumber, setDlNumber] = useState('');
  const [dlExpiryDate, setDlExpiryDate] = useState('');

  // D. Bank & Payment Details
  const [accountHolderName, setAccountHolderName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('');

  // E. Emergency Contact
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactRel, setEmergencyContactRel] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');

  // F. Internal Verification
  const [documentsChecked, setDocumentsChecked] = useState(false);
  const [identityStatus, setIdentityStatus] = useState<'pending' | 'verified' | 'correction_required'>('pending');
  const [vehicleStatus, setVehicleStatus] = useState<'pending' | 'verified' | 'correction_required'>('pending');
  const [bankStatus, setBankStatus] = useState<'pending' | 'verified' | 'correction_required'>('pending');
  const [physicalInductionStatus, setPhysicalInductionStatus] = useState<'pending' | 'completed'>('pending');
  const [remarks, setRemarks] = useState('');

  // Document uploads (stored as data URLs / secure references)
  const [docs, setDocs] = useState<Partial<Record<DocKey, { name: string; dataUrl: string }>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<null | 'draft' | 'pending' | 'activate'>(null);

  const handleFileUpload = (key: DocKey, file: File | null) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrors((prev) => ({ ...prev, [key]: 'File must be under 1.5 MB.' }));
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setDocs((prev) => ({ ...prev, [key]: { name: file.name, dataUrl: String(reader.result || '') } }));
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    };
    reader.readAsDataURL(file);
  };

  const validate = (mode: 'draft' | 'pending' | 'activate'): boolean => {
    const next: Record<string, string> = {};
    if (!name.trim() || name.trim().length < 2) next.name = 'Full legal name is required.';
    const cleanPhone = phone.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) next.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email address.';
    if (pincode.trim() && !/^\d{6}$/.test(pincode.trim())) next.pincode = 'PIN code must be 6 digits.';
    if (accountNumber.trim() && accountNumber.trim() !== confirmAccountNumber.trim()) {
      next.confirmAccountNumber = 'Bank account numbers do not match.';
    }
    if (ifscCode.trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode.trim().toUpperCase())) {
      next.ifscCode = 'Enter a valid 11-character IFSC code (e.g. SBIN0000364).';
    }
    if (mode === 'activate') {
      if (!documentsChecked) next.documentsChecked = 'Confirm documents checked before activating.';
      if (physicalInductionStatus !== 'completed') {
        next.physicalInductionStatus = 'Mark physical induction as Completed before activating.';
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submitForm = async (saveMode: 'draft' | 'pending' | 'activate') => {
    if (!validate(saveMode)) return;
    if (saveMode === 'activate') {
      const ok = window.confirm(
        `Activate Delivery Partner "${name.trim()}" in ${assignedCity}? They will immediately be able to sign in and receive deliveries.`,
      );
      if (!ok) return;
    }

    setSubmitting(saveMode);
    setErrors((prev) => {
      const next = { ...prev };
      delete next.submit;
      return next;
    });

    try {
      const res = await api.registerCityAdminDeliveryPartner({
        saveMode,
        name: name.trim(),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        ...(gender ? { gender } : {}),
        phone: phone.replace(/\D/g, ''),
        ...(email.trim() ? { email: email.trim().toLowerCase() } : {}),
        ...(docs.selfieUrl?.dataUrl ? { selfieUrl: docs.selfieUrl.dataUrl } : {}),
        ...(residentialAddress.trim() ? { residentialAddress: residentialAddress.trim() } : {}),
        ...(stateName.trim() ? { state: stateName.trim() } : {}),
        ...(pincode.trim() ? { pincode: pincode.trim() } : {}),
        ...(identityDocType ? { identityDocType } : {}),
        ...(identityDocNumber.trim() ? { identityDocNumber: identityDocNumber.trim() } : {}),
        ...(docs.govIdUrl?.dataUrl ? { govIdUrl: docs.govIdUrl.dataUrl } : {}),
        ...(addressProofType ? { addressProofType } : {}),
        ...(docs.addressProofUrl?.dataUrl ? { addressProofUrl: docs.addressProofUrl.dataUrl } : {}),
        vehicleType,
        ...(vehicleRcNumber.trim() ? { vehicleRcNumber: vehicleRcNumber.trim().toUpperCase() } : {}),
        ...(dlNumber.trim() ? { dlNumber: dlNumber.trim().toUpperCase() } : {}),
        ...(dlExpiryDate ? { dlExpiryDate } : {}),
        ...(docs.dlFrontUrl?.dataUrl ? { dlFrontUrl: docs.dlFrontUrl.dataUrl } : {}),
        ...(docs.vehicleRcUrl?.dataUrl ? { vehicleRcUrl: docs.vehicleRcUrl.dataUrl } : {}),
        ...(docs.vehicleInsuranceUrl?.dataUrl ? { vehicleInsuranceUrl: docs.vehicleInsuranceUrl.dataUrl } : {}),
        ...(docs.pollutionCertUrl?.dataUrl ? { pollutionCertUrl: docs.pollutionCertUrl.dataUrl } : {}),
        ...(accountHolderName.trim() ? { accountHolderName: accountHolderName.trim() } : {}),
        ...(bankName.trim() ? { bankName: bankName.trim() } : {}),
        ...(accountNumber.trim() ? { accountNumber: accountNumber.trim() } : {}),
        ...(confirmAccountNumber.trim() ? { confirmAccountNumber: confirmAccountNumber.trim() } : {}),
        ...(ifscCode.trim() ? { ifscCode: ifscCode.trim().toUpperCase() } : {}),
        ...(docs.passbookDocUrl?.dataUrl ? { passbookDocUrl: docs.passbookDocUrl.dataUrl } : {}),
        ...(emergencyContactName.trim() ? { emergencyContactName: emergencyContactName.trim() } : {}),
        ...(emergencyContactRel.trim() ? { emergencyContactRel: emergencyContactRel.trim() } : {}),
        ...(emergencyContactPhone.trim() ? { emergencyContactPhone: emergencyContactPhone.trim() } : {}),
        internalVerification: {
          documentsChecked,
          identityStatus,
          vehicleStatus,
          bankStatus,
          physicalInductionStatus,
          ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
        },
      });
      onSuccess(res.message);
    } catch (cause) {
      setErrors((prev) => ({
        ...prev,
        submit: cause instanceof Error ? cause.message : 'Failed to register delivery partner.',
      }));
    } finally {
      setSubmitting(null);
    }
  };

  const renderUpload = (label: string, key: DocKey, optional = true) => (
    <label style={{ display: 'grid', gap: 5, fontSize: '0.78rem', fontWeight: 700, color: 'var(--ca-text)' }}>
      <span>
        {label} {!optional && <span style={{ color: 'var(--ca-red)' }}>*</span>}
        {optional && <small style={{ color: 'var(--ca-muted)', fontWeight: 500 }}> (optional)</small>}
      </span>
      <input
        type="file"
        accept="image/*,.pdf"
        onChange={(e) => handleFileUpload(key, e.target.files?.[0] || null)}
        style={{ padding: '7px 10px', fontSize: '0.76rem' }}
      />
      {docs[key] && (
        <span style={{ fontSize: '0.72rem', color: 'var(--ca-green-text)', fontWeight: 700 }}>
          ✓ Uploaded: {docs[key]?.name}
        </span>
      )}
      {errors[key] && <span style={{ fontSize: '0.72rem', color: 'var(--ca-red-text)' }}>{errors[key]}</span>}
    </label>
  );

  const sectionStyle: React.CSSProperties = {
    background: 'var(--ca-surface-subtle)',
    border: '1px solid var(--ca-border)',
    borderRadius: 12,
    padding: '16px 18px',
    display: 'grid',
    gap: 12,
  };

  const gridStyle: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: 12,
  };

  const labelStyle: React.CSSProperties = {
    display: 'grid',
    gap: 5,
    fontSize: '0.78rem',
    fontWeight: 700,
    color: 'var(--ca-text)',
  };

  const inputStyle: React.CSSProperties = {
    padding: '9px 11px',
    fontSize: '0.82rem',
    width: '100%',
    boxSizing: 'border-box',
  };

  return (
    <div className="city-admin-panel" style={{ marginTop: 14, marginBottom: 18 }}>
      <div className="city-admin-panel-heading">
        <div>
          <h2>Add Delivery Partner · {assignedCity} Hub Onboarding</h2>
          <p>City Admin controlled onboarding. Mandatory fields are marked with *. Pending partners cannot accept orders until activated.</p>
        </div>
        <button type="button" className="city-admin-secondary-button" onClick={onCancel}>
          ✕ Close Form
        </button>
      </div>

      <div style={{ padding: 18, display: 'grid', gap: 16 }}>
        {errors.submit && (
          <div className="city-admin-error" role="alert" style={{ margin: 0 }}>
            <span>{errors.submit}</span>
          </div>
        )}

        {/* A. Personal Information */}
        <section style={sectionStyle}>
          <strong style={{ fontSize: '0.88rem', color: 'var(--ca-plum)' }}>A. Personal Information</strong>
          <div style={gridStyle}>
            <label style={labelStyle}>
              <span>Full Legal Name <span style={{ color: 'var(--ca-red)' }}>*</span></span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ramesh Patel" style={inputStyle} />
              {errors.name && <small style={{ color: 'var(--ca-red-text)' }}>{errors.name}</small>}
            </label>
            <label style={labelStyle}>
              <span>Mobile Number (10 digits) <span style={{ color: 'var(--ca-red)' }}>*</span></span>
              <input type="tel" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="9876543210" style={inputStyle} />
              {errors.phone && <small style={{ color: 'var(--ca-red-text)' }}>{errors.phone}</small>}
            </label>
            <label style={labelStyle}>
              <span>Email Address</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="partner@email.com" style={inputStyle} />
              {errors.email && <small style={{ color: 'var(--ca-red-text)' }}>{errors.email}</small>}
            </label>
            <label style={labelStyle}>
              <span>Date of Birth</span>
              <input type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Gender</span>
              <select value={gender} onChange={(e) => setGender(e.target.value)} style={inputStyle}>
                <option value="">Select</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </label>
            {renderUpload('Profile Photograph', 'selfieUrl')}
          </div>
          <div style={gridStyle}>
            <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>
              <span>Complete Residential Address</span>
              <input type="text" value={residentialAddress} onChange={(e) => setResidentialAddress(e.target.value)} placeholder="House / Street / Locality" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Assigned City / District</span>
              <input type="text" value={assignedCity} disabled style={{ ...inputStyle, opacity: 0.75 }} />
            </label>
            <label style={labelStyle}>
              <span>State</span>
              <input type="text" value={stateName} onChange={(e) => setStateName(e.target.value)} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>PIN Code</span>
              <input type="text" maxLength={6} value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))} placeholder="470661" style={inputStyle} />
              {errors.pincode && <small style={{ color: 'var(--ca-red-text)' }}>{errors.pincode}</small>}
            </label>
          </div>
        </section>

        {/* B. Identity Verification */}
        <section style={sectionStyle}>
          <strong style={{ fontSize: '0.88rem', color: 'var(--ca-plum)' }}>B. Identity Verification</strong>
          <div style={gridStyle}>
            <label style={labelStyle}>
              <span>Identity Document Type</span>
              <select value={identityDocType} onChange={(e) => setIdentityDocType(e.target.value)} style={inputStyle}>
                <option value="Aadhaar">Aadhaar Card</option>
                <option value="Voter ID">Voter ID</option>
                <option value="PAN">PAN Card</option>
                <option value="Passport">Passport</option>
              </select>
            </label>
            <label style={labelStyle}>
              <span>Identity Document Number (stored masked &amp; hashed)</span>
              <input type="text" value={identityDocNumber} onChange={(e) => setIdentityDocNumber(e.target.value)} placeholder="Document ID number" style={inputStyle} />
            </label>
            {renderUpload('Identity Document Upload', 'govIdUrl')}
            <label style={labelStyle}>
              <span>Address Proof Document Type</span>
              <select value={addressProofType} onChange={(e) => setAddressProofType(e.target.value)} style={inputStyle}>
                <option value="Aadhaar">Aadhaar Card</option>
                <option value="Utility Bill">Utility Bill</option>
                <option value="Voter ID">Voter ID</option>
                <option value="Rent Agreement">Rent Agreement</option>
              </select>
            </label>
            {renderUpload('Address Proof Upload', 'addressProofUrl')}
          </div>
        </section>

        {/* C. Vehicle Information */}
        <section style={sectionStyle}>
          <strong style={{ fontSize: '0.88rem', color: 'var(--ca-plum)' }}>C. Vehicle Information</strong>
          <div style={gridStyle}>
            <label style={labelStyle}>
              <span>Vehicle Type</span>
              <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value as typeof vehicleType)} style={inputStyle}>
                <option value="MOTORCYCLE">Motorcycle</option>
                <option value="SCOOTER">Scooter</option>
                <option value="BICYCLE">Bicycle (No DL required)</option>
                <option value="E_RICKSHAW">E-Rickshaw (3-Wheeler EV)</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <label style={labelStyle}>
              <span>Vehicle Registration Number (RC)</span>
              <input type="text" value={vehicleRcNumber} onChange={(e) => setVehicleRcNumber(e.target.value.toUpperCase())} placeholder="MP34AB1234" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Driving Licence Number</span>
              <input type="text" value={dlNumber} onChange={(e) => setDlNumber(e.target.value.toUpperCase())} placeholder="MP3420200012345" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Driving Licence Validity Date</span>
              <input type="date" value={dlExpiryDate} onChange={(e) => setDlExpiryDate(e.target.value)} style={inputStyle} />
            </label>
            {renderUpload('Driving Licence Upload', 'dlFrontUrl')}
            {renderUpload('Vehicle RC Upload', 'vehicleRcUrl')}
            {renderUpload('Vehicle Insurance Upload', 'vehicleInsuranceUrl')}
            {renderUpload('Pollution Certificate (PUC)', 'pollutionCertUrl')}
          </div>
        </section>

        {/* D. Bank & Payment Details */}
        <section style={sectionStyle}>
          <strong style={{ fontSize: '0.88rem', color: 'var(--ca-plum)' }}>D. Bank &amp; Payment Details</strong>
          <div style={gridStyle}>
            <label style={labelStyle}>
              <span>Account Holder Name</span>
              <input type="text" value={accountHolderName} onChange={(e) => setAccountHolderName(e.target.value)} placeholder="As on bank passbook" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Bank Name</span>
              <input type="text" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. State Bank of India" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Account Number</span>
              <input type="text" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))} placeholder="Enter account number" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Confirm Account Number</span>
              <input type="text" value={confirmAccountNumber} onChange={(e) => setConfirmAccountNumber(e.target.value.replace(/\D/g, ''))} placeholder="Re-enter account number" style={inputStyle} />
              {errors.confirmAccountNumber && <small style={{ color: 'var(--ca-red-text)' }}>{errors.confirmAccountNumber}</small>}
            </label>
            <label style={labelStyle}>
              <span>IFSC Code</span>
              <input type="text" maxLength={11} value={ifscCode} onChange={(e) => setIfscCode(e.target.value.toUpperCase())} placeholder="SBIN0000364" style={inputStyle} />
              {errors.ifscCode && <small style={{ color: 'var(--ca-red-text)' }}>{errors.ifscCode}</small>}
            </label>
          </div>
        </section>

        {/* E. Emergency Contact */}
        <section style={sectionStyle}>
          <strong style={{ fontSize: '0.88rem', color: 'var(--ca-plum)' }}>E. Emergency Contact</strong>
          <div style={gridStyle}>
            <label style={labelStyle}>
              <span>Contact Person Name</span>
              <input type="text" value={emergencyContactName} onChange={(e) => setEmergencyContactName(e.target.value)} placeholder="Full name" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Relationship</span>
              <input type="text" value={emergencyContactRel} onChange={(e) => setEmergencyContactRel(e.target.value)} placeholder="Father / Spouse / Sibling" style={inputStyle} />
            </label>
            <label style={labelStyle}>
              <span>Emergency Mobile Number</span>
              <input type="tel" maxLength={10} value={emergencyContactPhone} onChange={(e) => setEmergencyContactPhone(e.target.value.replace(/\D/g, ''))} placeholder="10-digit mobile" style={inputStyle} />
            </label>
          </div>
        </section>

        {/* F. Internal Verification */}
        <section style={sectionStyle}>
          <strong style={{ fontSize: '0.88rem', color: 'var(--ca-plum)' }}>F. Internal Verification (City Admin)</strong>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 700, color: 'var(--ca-text)', cursor: 'pointer' }}>
            <input type="checkbox" checked={documentsChecked} onChange={(e) => setDocumentsChecked(e.target.checked)} style={{ width: 18, height: 18 }} />
            <span>Original documents physically checked at {assignedCity} Hub</span>
          </label>
          {errors.documentsChecked && <small style={{ color: 'var(--ca-red-text)' }}>{errors.documentsChecked}</small>}

          <div style={gridStyle}>
            <label style={labelStyle}>
              <span>Identity Verification Status</span>
              <select value={identityStatus} onChange={(e) => setIdentityStatus(e.target.value as typeof identityStatus)} style={inputStyle}>
                <option value="pending">Pending</option>
                <option value="verified">Verified</option>
                <option value="correction_required">Correction Required</option>
              </select>
            </label>
            <label style={labelStyle}>
              <span>Vehicle Document Status</span>
              <select value={vehicleStatus} onChange={(e) => setVehicleStatus(e.target.value as typeof vehicleStatus)} style={inputStyle}>
                <option value="pending">Pending</option>
                <option value="verified">Verified</option>
                <option value="correction_required">Correction Required</option>
              </select>
            </label>
            <label style={labelStyle}>
              <span>Bank Details Verification Status</span>
              <select value={bankStatus} onChange={(e) => setBankStatus(e.target.value as typeof bankStatus)} style={inputStyle}>
                <option value="pending">Pending</option>
                <option value="verified">Verified</option>
                <option value="correction_required">Correction Required</option>
              </select>
            </label>
            <label style={labelStyle}>
              <span>Physical Induction Status</span>
              <select value={physicalInductionStatus} onChange={(e) => setPhysicalInductionStatus(e.target.value as typeof physicalInductionStatus)} style={inputStyle}>
                <option value="pending">Pending</option>
                <option value="completed">Completed</option>
              </select>
              {errors.physicalInductionStatus && <small style={{ color: 'var(--ca-red-text)' }}>{errors.physicalInductionStatus}</small>}
            </label>
          </div>
          <label style={labelStyle}>
            <span>City Admin Remarks</span>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Verification notes, induction observations, or correction remarks…" style={inputStyle} />
          </label>
        </section>

        {/* Actions */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', paddingTop: 4 }}>
          <button type="button" className="city-admin-secondary-button" disabled={submitting !== null} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="city-admin-secondary-button" disabled={submitting !== null} onClick={() => void submitForm('draft')}>
            {submitting === 'draft' ? 'Saving Draft…' : 'Save Draft'}
          </button>
          <button type="button" className="city-admin-primary-button" disabled={submitting !== null} onClick={() => void submitForm('pending')}>
            {submitting === 'pending' ? 'Submitting…' : 'Submit (Pending Verification)'}
          </button>
          <button type="button" className="city-admin-gradient-button" disabled={submitting !== null} onClick={() => void submitForm('activate')}>
            {submitting === 'activate' ? 'Activating…' : '✓ Verify & Activate Partner'}
          </button>
        </div>
      </div>
    </div>
  );
};
