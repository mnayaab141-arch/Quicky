import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';

type PartnerDetailsPayload = Awaited<ReturnType<typeof api.cityAdminDeliveryPartnerDetails>>;

interface CityAdminPartnerDetailModalProps {
  partnerId: string;
  onClose: () => void;
  onUpdated: () => void;
}

export const CityAdminPartnerDetailModal: React.FC<CityAdminPartnerDetailModalProps> = ({
  partnerId,
  onClose,
  onUpdated,
}) => {
  const [data, setData] = useState<PartnerDetailsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, { name: string; dataUrl: string }>>({});

  const handlePhotoUpload = (key: string, file: File | null) => {
    if (!file) return;
    if (file.size > 1_500_000) {
      setError('Photo/document file must be under 1.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setUploadedDocs((prev) => ({ ...prev, [key]: { name: file.name, dataUrl: String(reader.result || '') } }));
    };
    reader.readAsDataURL(file);
  };

  // Editable form state (City Admin only)
  const [form, setForm] = useState({
    name: '',
    email: '',
    dateOfBirth: '',
    gender: '',
    residentialAddress: '',
    state: '',
    pincode: '',
    identityDocType: '',
    identityDocNumber: '',
    addressProofType: '',
    vehicleType: 'MOTORCYCLE',
    vehicleRcNumber: '',
    dlNumber: '',
    dlExpiryDate: '',
    accountHolderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    emergencyContactName: '',
    emergencyContactRel: '',
    emergencyContactPhone: '',
    remarks: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.cityAdminDeliveryPartnerDetails(partnerId);
      setData(res);
      setForm({
        name: res.partner.name || '',
        email: res.partner.email || '',
        dateOfBirth: res.details?.dateOfBirth || '',
        gender: res.details?.gender || '',
        residentialAddress: res.details?.residentialAddress || '',
        state: res.details?.state || 'Madhya Pradesh',
        pincode: res.details?.pincode || '',
        identityDocType: res.details?.identityDocType || 'Aadhaar',
        identityDocNumber: '',
        addressProofType: res.details?.addressProofType || 'Aadhaar',
        vehicleType: res.details?.vehicleType || 'MOTORCYCLE',
        vehicleRcNumber: res.details?.vehicleRcNumber || '',
        dlNumber: res.details?.dlNumber || '',
        dlExpiryDate: res.details?.dlExpiryDate || '',
        accountHolderName: res.details?.bankDetails?.accountHolderName || '',
        bankName: res.details?.bankDetails?.bankName || '',
        accountNumber: '',
        ifscCode: res.details?.bankDetails?.ifscCode || '',
        emergencyContactName: res.details?.emergencyContactName || '',
        emergencyContactRel: res.details?.emergencyContactRel || '',
        emergencyContactPhone: res.details?.emergencyContactPhone || '',
        remarks: res.details?.reviewNote || '',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to load partner details.');
    } finally {
      setLoading(false);
    }
  }, [partnerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        email: form.email.trim(),
        dateOfBirth: form.dateOfBirth,
        gender: form.gender,
        residentialAddress: form.residentialAddress.trim(),
        state: form.state.trim(),
        pincode: form.pincode.trim(),
        identityDocType: form.identityDocType,
        addressProofType: form.addressProofType,
        vehicleType: form.vehicleType,
        vehicleRcNumber: form.vehicleRcNumber.trim().toUpperCase(),
        dlNumber: form.dlNumber.trim().toUpperCase(),
        ...(form.dlExpiryDate ? { dlExpiryDate: form.dlExpiryDate } : {}),
        accountHolderName: form.accountHolderName.trim(),
        bankName: form.bankName.trim(),
        ifscCode: form.ifscCode.trim().toUpperCase(),
        emergencyContactName: form.emergencyContactName.trim(),
        emergencyContactRel: form.emergencyContactRel.trim(),
        emergencyContactPhone: form.emergencyContactPhone.trim(),
        remarks: form.remarks.trim(),
      };
      if (form.identityDocNumber.trim()) payload.identityDocNumber = form.identityDocNumber.trim();
      if (form.accountNumber.trim()) payload.accountNumber = form.accountNumber.trim();
      for (const [key, doc] of Object.entries(uploadedDocs)) {
        if (doc?.dataUrl) payload[key] = doc.dataUrl;
      }

      const res = await api.updateCityAdminDeliveryPartnerDetails(partnerId, payload);
      setSuccess(res.message);
      setUploadedDocs({});
      setEditing(false);
      await load();
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update partner details.');
    } finally {
      setSaving(false);
    }
  };

  const sectionBox: React.CSSProperties = {
    background: 'var(--ca-surface-subtle)',
    border: '1px solid var(--ca-border)',
    borderRadius: 12,
    padding: '12px 14px',
    display: 'grid',
    gap: 8,
  };

  const gridStyle: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: 10,
  };

  const fieldLabel = (label: string, value?: string) => (
    <div>
      <small style={{ display: 'block', fontSize: '0.68rem', color: 'var(--ca-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        {label}
      </small>
      <strong style={{ fontSize: '0.84rem', color: 'var(--ca-text)' }}>{value || '—'}</strong>
    </div>
  );

  const inputStyle: React.CSSProperties = { padding: '7px 10px', fontSize: '0.8rem', width: '100%', boxSizing: 'border-box' };

  return (
    <div className="city-admin-modal-backdrop" onClick={onClose}>
      <div className="city-admin-modal-card" style={{ maxWidth: 740 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {data?.details?.selfieUrl ? (
              <img src={data.details.selfieUrl} alt="" style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--ca-plum)' }} />
            ) : (
              <span style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--ca-plum-soft)', color: 'var(--ca-plum)', display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: '1.1rem' }}>
                {(data?.partner.name || 'D').slice(0, 1).toUpperCase()}
              </span>
            )}
            <div>
              <p className="city-admin-eyebrow" style={{ marginBottom: 2 }}>DELIVERY PARTNER PROFILE · CITY ADMIN CONTROL</p>
              <h2 style={{ margin: 0, fontSize: '1.18rem', color: 'var(--ca-text)' }}>
                {data?.partner.name || 'Loading…'}
              </h2>
              {data && (
                <small style={{ color: 'var(--ca-muted)', fontSize: '0.76rem' }}>
                  {data.partner.phoneE164} · {data.partner.assignedCity} · {data.partner.status.toUpperCase()}
                </small>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {data && !editing && (
              <button type="button" className="city-admin-primary-button" style={{ minHeight: 32, padding: '0 12px', fontSize: '0.76rem' }} onClick={() => setEditing(true)}>
                ✎ Edit Details
              </button>
            )}
            <button type="button" className="city-admin-secondary-button" style={{ minHeight: 32, padding: '0 10px' }} onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        {error && <div className="city-admin-error" role="alert" style={{ margin: '0 0 12px' }}>{error}</div>}
        {success && (
          <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 8, background: 'var(--ca-green-soft)', border: '1px solid var(--ca-green-border)', color: 'var(--ca-green-text)', fontSize: '0.82rem', fontWeight: 700 }}>
            ✓ {success}
          </div>
        )}

        {loading ? (
          <div className="city-admin-empty">Loading full rider details…</div>
        ) : data && !editing ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Personal &amp; Contact</strong>
              <div style={gridStyle}>
                {fieldLabel('Full Name', data.partner.name)}
                {fieldLabel('Mobile', data.partner.phoneE164)}
                {fieldLabel('Email', data.partner.email)}
                {fieldLabel('Date of Birth', data.details?.dateOfBirth)}
                {fieldLabel('Gender', data.details?.gender)}
                {fieldLabel('Assigned District', data.partner.assignedCity)}
              </div>
              {fieldLabel('Residential Address', [data.details?.residentialAddress, data.partner.assignedCity, data.details?.state, data.details?.pincode].filter(Boolean).join(', '))}
            </section>

            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Identity &amp; Vehicle</strong>
              <div style={gridStyle}>
                {fieldLabel('Identity Doc', data.details?.identityDocType ? `${data.details.identityDocType} (${data.details.identityDocNumberMasked || 'Recorded'})` : '')}
                {fieldLabel('Address Proof', data.details?.addressProofType)}
                {fieldLabel('Vehicle Type', data.details?.vehicleType === 'E_RICKSHAW' ? 'E-Rickshaw' : data.details?.vehicleType)}
                {fieldLabel('Vehicle RC Number', data.details?.vehicleRcNumber)}
                {fieldLabel('Driving Licence', data.details?.dlNumber)}
                {fieldLabel('DL Validity', data.details?.dlExpiryDate)}
              </div>
            </section>

            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Bank &amp; Emergency Contact</strong>
              <div style={gridStyle}>
                {fieldLabel('Account Holder', data.details?.bankDetails?.accountHolderName)}
                {fieldLabel('Bank Name', data.details?.bankDetails?.bankName)}
                {fieldLabel('Account Number', data.details?.bankDetails?.accountNumberMasked)}
                {fieldLabel('IFSC Code', data.details?.bankDetails?.ifscCode)}
                {fieldLabel('Emergency Contact', data.details?.emergencyContactName ? `${data.details.emergencyContactName} (${data.details.emergencyContactRel || 'Contact'})` : '')}
                {fieldLabel('Emergency Phone', data.details?.emergencyContactPhone)}
              </div>
            </section>

            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Profile &amp; Document Photos</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10 }}>
                {[
                  { label: 'Profile Photo', url: data.details?.selfieUrl },
                  { label: 'Identity Doc', url: data.details?.govIdUrl },
                  { label: 'Address Proof', url: data.details?.addressProofUrl },
                  { label: 'Driving Licence', url: data.details?.dlFrontUrl },
                  { label: 'Vehicle RC', url: data.details?.vehicleRcUrl },
                  { label: 'Insurance', url: data.details?.vehicleInsuranceUrl },
                  { label: 'PUC', url: data.details?.pollutionCertUrl },
                ].map((doc) => (
                  <div
                    key={doc.label}
                    style={{
                      background: 'var(--ca-surface)',
                      border: '1px solid var(--ca-border)',
                      borderRadius: 10,
                      padding: 8,
                      display: 'grid',
                      gap: 6,
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ width: '100%', aspectRatio: '4 / 3', borderRadius: 6, overflow: 'hidden', background: 'var(--ca-surface-subtle)', display: 'grid', placeItems: 'center' }}>
                      {doc.url ? (
                        <a href={doc.url} target="_blank" rel="noreferrer" style={{ width: '100%', height: '100%', display: 'block' }} title={`Open ${doc.label}`}>
                          <img src={doc.url} alt={doc.label} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                        </a>
                      ) : (
                        <span style={{ fontSize: '0.7rem', color: 'var(--ca-muted)' }}>Not uploaded</span>
                      )}
                    </div>
                    <small style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ca-text-soft)' }}>{doc.label}</small>
                  </div>
                ))}
              </div>
            </section>

            <div style={{ fontSize: '0.75rem', color: 'var(--ca-muted)' }}>
              🔒 These exact details appear read-only in the Delivery Partner&apos;s own dashboard profile. Only City Admin can edit them.
            </div>
          </div>
        ) : data && editing ? (
          <form onSubmit={handleSave} style={{ display: 'grid', gap: 12 }}>
            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Edit Personal &amp; Address</strong>
              <div style={gridStyle}>
                <label className="field"><span>Full Name</span><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>Email</span><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>Date of Birth</span><input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>Gender</span><select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} style={inputStyle}><option value="">Select</option><option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option></select></label>
                <label className="field"><span>State</span><input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>PIN Code</span><input maxLength={6} value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })} style={inputStyle} /></label>
              </div>
              <label className="field"><span>Residential Address</span><input value={form.residentialAddress} onChange={(e) => setForm({ ...form, residentialAddress: e.target.value })} style={inputStyle} /></label>
            </section>

            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Edit Identity &amp; Vehicle</strong>
              <div style={gridStyle}>
                <label className="field"><span>Identity Doc Type</span><select value={form.identityDocType} onChange={(e) => setForm({ ...form, identityDocType: e.target.value })} style={inputStyle}><option value="Aadhaar">Aadhaar</option><option value="Voter ID">Voter ID</option><option value="PAN">PAN</option><option value="Passport">Passport</option></select></label>
                <label className="field"><span>New ID Number (optional)</span><input value={form.identityDocNumber} onChange={(e) => setForm({ ...form, identityDocNumber: e.target.value })} placeholder="Leave blank to keep existing" style={inputStyle} /></label>
                <label className="field"><span>Vehicle Type</span><select value={form.vehicleType} onChange={(e) => setForm({ ...form, vehicleType: e.target.value })} style={inputStyle}><option value="MOTORCYCLE">Motorcycle</option><option value="SCOOTER">Scooter</option><option value="BICYCLE">Bicycle</option><option value="E_RICKSHAW">E-Rickshaw</option><option value="OTHER">Other</option></select></label>
                <label className="field"><span>Vehicle RC Number</span><input value={form.vehicleRcNumber} onChange={(e) => setForm({ ...form, vehicleRcNumber: e.target.value.toUpperCase() })} style={inputStyle} /></label>
                <label className="field"><span>Driving Licence</span><input value={form.dlNumber} onChange={(e) => setForm({ ...form, dlNumber: e.target.value.toUpperCase() })} style={inputStyle} /></label>
                <label className="field"><span>DL Validity Date</span><input type="date" value={form.dlExpiryDate} onChange={(e) => setForm({ ...form, dlExpiryDate: e.target.value })} style={inputStyle} /></label>
              </div>
            </section>

            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Edit Bank &amp; Emergency Contact</strong>
              <div style={gridStyle}>
                <label className="field"><span>Account Holder</span><input value={form.accountHolderName} onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>Bank Name</span><input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>New Account # (optional)</span><input value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value.replace(/\D/g, '') })} placeholder="Leave blank to keep existing" style={inputStyle} /></label>
                <label className="field"><span>IFSC Code</span><input maxLength={11} value={form.ifscCode} onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })} style={inputStyle} /></label>
                <label className="field"><span>Emergency Contact Name</span><input value={form.emergencyContactName} onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>Relationship</span><input value={form.emergencyContactRel} onChange={(e) => setForm({ ...form, emergencyContactRel: e.target.value })} style={inputStyle} /></label>
                <label className="field"><span>Emergency Phone</span><input maxLength={10} value={form.emergencyContactPhone} onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value.replace(/\D/g, '') })} style={inputStyle} /></label>
              </div>
              <label className="field"><span>City Admin Remarks</span><textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} style={inputStyle} /></label>
            </section>

            <section style={sectionBox}>
              <strong style={{ fontSize: '0.8rem', color: 'var(--ca-plum)' }}>Upload / Update Photos &amp; Documents</strong>
              <div style={gridStyle}>
                {[
                  { key: 'selfieUrl', label: 'Profile Photo' },
                  { key: 'govIdUrl', label: 'Identity Document' },
                  { key: 'addressProofUrl', label: 'Address Proof' },
                  { key: 'dlFrontUrl', label: 'Driving Licence' },
                  { key: 'vehicleRcUrl', label: 'Vehicle RC' },
                  { key: 'vehicleInsuranceUrl', label: 'Vehicle Insurance' },
                  { key: 'pollutionCertUrl', label: 'PUC Certificate' },
                ].map((item) => (
                  <label key={item.key} className="field">
                    <span>{item.label}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => handlePhotoUpload(item.key, e.target.files?.[0] || null)}
                      style={{ padding: '6px 8px', fontSize: '0.74rem' }}
                    />
                    {uploadedDocs[item.key] && (
                      <small style={{ color: 'var(--ca-green-text)', fontWeight: 700 }}>
                        ✓ {uploadedDocs[item.key].name}
                      </small>
                    )}
                  </label>
                ))}
              </div>
            </section>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="city-admin-secondary-button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
              <button type="submit" className="city-admin-gradient-button" disabled={saving}>{saving ? 'Saving…' : '✓ Save Rider Details'}</button>
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
};
