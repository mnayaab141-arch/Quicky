import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { SuperAdminCashSettlementsPanel } from './modules/superAdmin/SuperAdminCashSettlementsPanel';
import type {
  SupportTicketItem,
  CityAdminSettlementItem,
  SellerPayoutSettlementItem,
  PartnerPayoutSettlementItem,
  SuperAdminBankAccountDetails,
  SuperAdminOrder,
  SuperAdminSettlementsLedgerResponse,
} from './types';

function formatRupees(paise: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// ----------------------------------------------------------------------
// Reusable UI Badges & Helpers
// ----------------------------------------------------------------------

function PriorityBadge({ priority }: { priority: string }) {
  const map: Record<string, { bg: string; text: string; label: string }> = {
    critical: { bg: '#fee2e2', text: '#991b1b', label: 'CRITICAL' },
    high: { bg: '#ffedd5', text: '#9a3412', label: 'HIGH' },
    medium: { bg: '#fef3c7', text: '#92400e', label: 'MEDIUM' },
    low: { bg: '#f1f5f9', text: '#475569', label: 'LOW' },
  };
  const cfg = map[priority] || map.medium;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 9px',
        borderRadius: '9999px',
        fontSize: '11px',
        fontWeight: 700,
        letterSpacing: '0.04em',
        backgroundColor: cfg.bg,
        color: cfg.text,
      }}
    >
      {priority === 'critical' && (
        <span
          style={{
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            backgroundColor: '#ef4444',
            marginRight: '5px',
            animation: 'pulse 1.5s infinite',
          }}
        />
      )}
      {cfg.label}
    </span>
  );
}

function TicketStatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; text: string; label: string }> = {
    open: { bg: '#fef3c7', text: '#b45309', label: 'OPEN' },
    under_review: { bg: '#e0f2fe', text: '#0369a1', label: 'UNDER REVIEW' },
    action_taken: { bg: '#ede9fe', text: '#6d28d9', label: 'ACTION TAKEN' },
    resolved: { bg: '#dcfce7', text: '#15803d', label: 'RESOLVED' },
    closed: { bg: '#f1f5f9', text: '#64748b', label: 'CLOSED' },
  };
  const cfg = map[status] || map.open;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 10px',
        borderRadius: '9999px',
        fontSize: '11px',
        fontWeight: 700,
        backgroundColor: cfg.bg,
        color: cfg.text,
      }}
    >
      {cfg.label}
    </span>
  );
}

// ----------------------------------------------------------------------
// 1. Super Admin Support & Escalations Desk
// ----------------------------------------------------------------------

export const SuperAdminSupportDeskPage: React.FC = () => {
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCity, setSelectedCity] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Resolution modal state
  const [activeTicket, setActiveTicket] = useState<SupportTicketItem | null>(null);
  const [resolutionStatus, setResolutionStatus] = useState<'action_taken' | 'resolved' | 'closed'>('resolved');
  const [decisionNote, setDecisionNote] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [submittingResolution, setSubmittingResolution] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState('');

  const fetchTickets = async () => {
    setLoading(true);
    setError('');
    try {
      const city = selectedCity === 'all' ? undefined : selectedCity;
      const st = statusFilter === 'all' ? undefined : statusFilter;
      const cat = categoryFilter === 'all' ? undefined : categoryFilter;
      const data = await api.superAdminSupportTickets(st, cat, city);
      setTickets(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load support escalations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchTickets();
  }, [selectedCity, statusFilter, categoryFilter]);

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !decisionNote.trim()) return;
    setSubmittingResolution(true);
    try {
      const updated = await api.resolveSuperAdminSupportTicket(activeTicket._id, {
        status: resolutionStatus,
        decisionNote: decisionNote.trim(),
        ...(actionTaken.trim() ? { actionTaken: actionTaken.trim() } : {}),
      });
      setActionSuccessMessage(`Ticket #${updated.ticketReference} successfully updated to ${updated.status.toUpperCase()}!`);
      setActiveTicket(null);
      setDecisionNote('');
      setActionTaken('');
      await fetchTickets();
      setTimeout(() => setActionSuccessMessage(''), 5000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update ticket.');
    } finally {
      setSubmittingResolution(false);
    }
  };

  // Unique cities from tickets
  const availableCities = Array.from(new Set(['Damoh', ...tickets.map((t) => t.city)]));

  const openTicketsCount = tickets.filter((t) => t.status === 'open' || t.status === 'under_review').length;
  const criticalCount = tickets.filter((t) => t.priority === 'critical' && t.status !== 'resolved' && t.status !== 'closed').length;
  const sellerDisputesCount = tickets.filter((t) => t.category === 'seller_dispute').length;
  const deliveryDisputesCount = tickets.filter((t) => t.category === 'delivery_dispute').length;

  return (
    <div style={{ padding: '24px', maxWidth: '1280px', margin: '0 auto', fontFamily: 'inherit' }}>
      {/* Header Banner */}
      <div
        style={{
          background: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 60%, #4338ca 100%)',
          color: '#ffffff',
          borderRadius: '16px',
          padding: '28px 32px',
          marginBottom: '28px',
          boxShadow: '0 10px 25px -5px rgba(30, 27, 75, 0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <span
              style={{
                display: 'inline-block',
                background: 'rgba(255, 255, 255, 0.15)',
                color: '#e0e7ff',
                padding: '4px 12px',
                borderRadius: '9999px',
                fontSize: '12px',
                fontWeight: 600,
                marginBottom: '8px',
                letterSpacing: '0.05em',
              }}
            >
              CITY ESCALATIONS & LOCAL DISPUTES
            </span>
            <h1 style={{ fontSize: '26px', fontWeight: 800, margin: '4px 0 8px 0', color: '#ffffff' }}>
              Super Admin Support & Dispute Resolution Desk
            </h1>
            <p style={{ margin: 0, fontSize: '14px', color: '#c7d2fe', maxWidth: '720px', lineHeight: 1.5 }}>
              Centralized arbitration hub for City Admins (e.g. Damoh) to escalate local customer disputes, artisan seller conflicts, and delivery partner transit exceptions with direct Super Admin resolution.
            </p>
          </div>
          <button
            onClick={() => void fetchTickets()}
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.2)',
              color: '#ffffff',
              border: '1px solid rgba(255, 255, 255, 0.3)',
              borderRadius: '8px',
              padding: '10px 18px',
              fontWeight: 600,
              fontSize: '13px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            ↻ Refresh Escalations
          </button>
        </div>

        {/* Quick KPI Counters */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '16px',
            marginTop: '24px',
          }}
        >
          <div style={{ background: 'rgba(255, 255, 255, 0.1)', padding: '16px', borderRadius: '12px' }}>
            <span style={{ fontSize: '12px', color: '#cbd5e1' }}>Pending Escalations</span>
            <div style={{ fontSize: '28px', fontWeight: 800, color: '#fef08a', marginTop: '4px' }}>{openTicketsCount}</div>
            <span style={{ fontSize: '11px', color: '#e2e8f0' }}>Awaiting executive action</span>
          </div>
          <div style={{ background: 'rgba(255, 255, 255, 0.1)', padding: '16px', borderRadius: '12px' }}>
            <span style={{ fontSize: '12px', color: '#cbd5e1' }}>Critical Priority</span>
            <div style={{ fontSize: '28px', fontWeight: 800, color: '#fca5a5', marginTop: '4px' }}>{criticalCount}</div>
            <span style={{ fontSize: '11px', color: '#e2e8f0' }}>Urgent immediate resolution</span>
          </div>
          <div style={{ background: 'rgba(255, 255, 255, 0.1)', padding: '16px', borderRadius: '12px' }}>
            <span style={{ fontSize: '12px', color: '#cbd5e1' }}>Artisan Seller Disputes</span>
            <div style={{ fontSize: '28px', fontWeight: 800, color: '#fed7aa', marginTop: '4px' }}>{sellerDisputesCount}</div>
            <span style={{ fontSize: '11px', color: '#e2e8f0' }}>Catalog & payout queries</span>
          </div>
          <div style={{ background: 'rgba(255, 255, 255, 0.1)', padding: '16px', borderRadius: '12px' }}>
            <span style={{ fontSize: '12px', color: '#cbd5e1' }}>Delivery & Transit Issues</span>
            <div style={{ fontSize: '28px', fontWeight: 800, color: '#93c5fd', marginTop: '4px' }}>{deliveryDisputesCount}</div>
            <span style={{ fontSize: '11px', color: '#e2e8f0' }}>Damage / customer claims</span>
          </div>
        </div>
      </div>

      {actionSuccessMessage && (
        <div
          style={{
            backgroundColor: '#f0fdf4',
            border: '1px solid #86efac',
            color: '#166534',
            padding: '14px 18px',
            borderRadius: '10px',
            marginBottom: '20px',
            fontSize: '14px',
            fontWeight: 600,
          }}
        >
          ✓ {actionSuccessMessage}
        </div>
      )}

      {/* Filter Matrix Bar */}
      <div
        style={{
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          padding: '16px 20px',
          marginBottom: '24px',
          border: '1px solid #e2e8f0',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '16px',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#64748b', marginBottom: '4px' }}>
              TARGET CITY
            </label>
            <select
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '13px',
                fontWeight: 600,
                color: '#1e293b',
                backgroundColor: '#f8fafc',
              }}
            >
              <option value="all">All Cities ({tickets.length})</option>
              {availableCities.map((c) => (
                <option key={c} value={c}>
                  {c} City Matrix
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#64748b', marginBottom: '4px' }}>
              STATUS
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '13px',
                fontWeight: 600,
                color: '#1e293b',
                backgroundColor: '#f8fafc',
              }}
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="under_review">Under Review</option>
              <option value="action_taken">Action Taken</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#64748b', marginBottom: '4px' }}>
              CATEGORY
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '13px',
                fontWeight: 600,
                color: '#1e293b',
                backgroundColor: '#f8fafc',
              }}
            >
              <option value="all">All Dispute Categories</option>
              <option value="seller_dispute">Artisan Seller Dispute</option>
              <option value="delivery_dispute">Delivery Partner Dispute</option>
              <option value="customer_claim">Customer Return Claim</option>
              <option value="payout_query">Payout / Commission Query</option>
              <option value="policy_help">Policy & Exception Help</option>
            </select>
          </div>
        </div>

        <div style={{ fontSize: '13px', color: '#64748b' }}>
          Showing <strong>{tickets.length}</strong> escalated ticket{tickets.length === 1 ? '' : 's'}
        </div>
      </div>

      {/* Ticket List View */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: '60px 0', color: '#64748b' }}>
          <div style={{ fontSize: '24px', marginBottom: '8px' }}>⏳</div>
          <strong>Loading city escalations…</strong>
        </div>
      ) : error ? (
        <div style={{ padding: '24px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', color: '#991b1b' }}>
          {error}
        </div>
      ) : tickets.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 20px',
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            border: '1px dashed #cbd5e1',
          }}
        >
          <div style={{ fontSize: '42px', marginBottom: '12px' }}>🛡️</div>
          <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#1e293b', margin: '0 0 6px 0' }}>
            No Active Escalations Found
          </h3>
          <p style={{ fontSize: '14px', color: '#64748b', maxWidth: '480px', margin: '0 auto' }}>
            There are currently no disputes or escalations matching your selected filter. City administrators will raise tickets here when complex exceptions require Super Admin decision.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {tickets.map((t) => (
            <div
              key={t._id}
              style={{
                backgroundColor: '#ffffff',
                borderRadius: '14px',
                border: '1px solid #e2e8f0',
                padding: '20px 24px',
                boxShadow: '0 2px 8px -2px rgba(0, 0, 0, 0.05)',
                transition: 'box-shadow 0.2s ease',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                    <span style={{ fontFamily: 'monospace', fontSize: '13px', fontWeight: 700, color: '#4338ca', backgroundColor: '#eef2ff', padding: '2px 8px', borderRadius: '6px' }}>
                      {t.ticketReference}
                    </span>
                    <PriorityBadge priority={t.priority} />
                    <TicketStatusBadge status={t.status} />
                    <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>
                      📍 {t.city} City
                    </span>
                  </div>
                  <h3 style={{ fontSize: '17px', fontWeight: 700, color: '#0f172a', margin: '0 0 6px 0' }}>
                    {t.subject}
                  </h3>
                  <div style={{ fontSize: '12px', color: '#475569', display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
                    <span>
                      Escalated by: <strong>{t.cityAdminName}</strong> ({t.cityAdminPhone})
                    </span>
                    <span>
                      Created: {new Date(t.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {t.relatedOrderReference && (
                      <span style={{ color: '#0284c7', fontWeight: 600 }}>
                        Order Ref: #{t.relatedOrderReference}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  onClick={() => {
                    setActiveTicket(t);
                    setDecisionNote(t.superAdminResolution?.decisionNote || '');
                    setActionTaken(t.superAdminResolution?.actionTaken || '');
                    setResolutionStatus(t.status === 'resolved' || t.status === 'closed' ? (t.status as 'resolved' | 'closed') : 'resolved');
                  }}
                  style={{
                    backgroundColor: '#4338ca',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '8px 16px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Arbitrate & Resolve ➔
                </button>
              </div>

              {/* Description box */}
              <div
                style={{
                  marginTop: '14px',
                  backgroundColor: '#f8fafc',
                  borderRadius: '10px',
                  padding: '14px 16px',
                  fontSize: '13px',
                  lineHeight: 1.6,
                  color: '#334155',
                  border: '1px solid #f1f5f9',
                }}
              >
                <div style={{ fontWeight: 600, color: '#475569', marginBottom: '4px', fontSize: '11px', textTransform: 'uppercase' }}>
                  City Admin Description / Issue Report:
                </div>
                {t.description}

                {t.relatedParty?.name && (
                  <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #e2e8f0', fontSize: '12px', color: '#64748b' }}>
                    Involved Party: <strong style={{ color: '#0f172a' }}>{t.relatedParty.name}</strong> ({t.relatedParty.partyType.toUpperCase().replace('_', ' ')})
                    {t.relatedParty.phoneE164 && ` · Phone: ${t.relatedParty.phoneE164}`}
                  </div>
                )}
              </div>

              {/* Super Admin resolution note if present */}
              {t.superAdminResolution?.decisionNote && (
                <div
                  style={{
                    marginTop: '12px',
                    backgroundColor: '#ecfdf5',
                    borderRadius: '10px',
                    padding: '12px 16px',
                    fontSize: '13px',
                    color: '#065f46',
                    border: '1px solid #a7f3d0',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '11px', textTransform: 'uppercase', marginBottom: '4px', color: '#047857' }}>
                    Super Admin Resolution Decision ({t.superAdminResolution.resolvedByName || 'Super Admin'}):
                  </div>
                  <div>{t.superAdminResolution.decisionNote}</div>
                  {t.superAdminResolution.actionTaken && (
                    <div style={{ fontSize: '12px', marginTop: '4px', fontWeight: 600, color: '#065f46' }}>
                      Action: {t.superAdminResolution.actionTaken}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Resolution Modal / Drawer */}
      {activeTicket && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px',
          }}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              maxWidth: '640px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
              padding: '28px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
              <div>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#4338ca' }}>
                  {activeTicket.ticketReference} · {activeTicket.city} City
                </span>
                <h2 style={{ fontSize: '19px', fontWeight: 800, margin: '4px 0 0 0', color: '#0f172a' }}>
                  Executive Resolution & Decision
                </h2>
              </div>
              <button
                onClick={() => setActiveTicket(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  fontSize: '20px',
                  color: '#64748b',
                  cursor: 'pointer',
                }}
              >
                ✕
              </button>
            </div>

            <div style={{ backgroundColor: '#f8fafc', padding: '12px 16px', borderRadius: '10px', marginBottom: '18px', fontSize: '13px' }}>
              <strong style={{ color: '#1e293b' }}>{activeTicket.subject}</strong>
              <div style={{ color: '#475569', marginTop: '4px' }}>{activeTicket.description}</div>
            </div>

            <form onSubmit={handleResolveSubmit}>
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Decision Status
                </label>
                <select
                  value={resolutionStatus}
                  onChange={(e) => setResolutionStatus(e.target.value as 'action_taken' | 'resolved' | 'closed')}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    fontWeight: 600,
                  }}
                >
                  <option value="resolved">Resolved (Close with full settlement / resolution)</option>
                  <option value="action_taken">Action Taken (Instruction issued to City Admin)</option>
                  <option value="closed">Closed (No further action needed)</option>
                </select>
              </div>

              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Executive Decision Note (Recorded on Ticket Timeline) *
                </label>
                <textarea
                  required
                  rows={4}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="State the final ruling, e.g. 'Approved penalty waiver for seller, City Admin to disburse replacement item from Damoh center...'"
                  style={{
                    width: '100%',
                    padding: '12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    lineHeight: 1.5,
                    fontFamily: 'inherit',
                  }}
                />
              </div>

              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Action Taken (Optional)
                </label>
                <input
                  type="text"
                  value={actionTaken}
                  onChange={(e) => setActionTaken(e.target.value)}
                  placeholder="e.g. Penalty waived, refund issued, replacement order created"
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => setActiveTicket(null)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#ffffff',
                    color: '#475569',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingResolution || !decisionNote.trim()}
                  style={{
                    padding: '10px 22px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#4338ca',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: submittingResolution ? 'not-allowed' : 'pointer',
                  }}
                >
                  {submittingResolution ? 'Saving Decision…' : 'Confirm Resolution'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ----------------------------------------------------------------------
// 2. Super Admin Assisted Payout Desk (Customer Refunds, City Admins, Sellers, Delivery Partners)
// ----------------------------------------------------------------------

type BeneficiaryChannel =
  | 'customer_refunds'
  | 'sellers'
  | 'partners'
  | 'city_admins'
  | 'platform_income'
  | 'cash_deposits'
  | 'order_payments'
  | 'govt_tax_register';

interface PayoutBeneficiaryModalData {
  beneficiaryType: 'city_admin' | 'seller' | 'delivery_partner';
  beneficiaryId: string;
  name: string;
  phone: string;
  city: string;
  netLockedPayablePaise: number;
  bankAccount: SuperAdminBankAccountDetails;
}

export const SuperAdminAssistedPayoutDeskPage: React.FC<{ initialTab?: BeneficiaryChannel }> = ({ initialTab = 'customer_refunds' }) => {
  const [activeTab, setActiveTab] = useState<BeneficiaryChannel>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [cityAdmins, setCityAdmins] = useState<CityAdminSettlementItem[]>([]);
  const [sellers, setSellers] = useState<SellerPayoutSettlementItem[]>([]);
  const [partners, setPartners] = useState<PartnerPayoutSettlementItem[]>([]);
  const [refundLedger, setRefundLedger] = useState<SuperAdminSettlementsLedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCity, setSelectedCity] = useState('all');

  // Order Payments tab (lazy-loaded on tab click so initial Finance Hub load stays fast)
  const [orderPayments, setOrderPayments] = useState<SuperAdminOrder[]>([]);
  const [orderPaymentsPage, setOrderPaymentsPage] = useState(1);
  const [orderPaymentsTotalPages, setOrderPaymentsTotalPages] = useState(1);
  const [orderPaymentStatusFilter, setOrderPaymentStatusFilter] = useState('');
  const [orderPaymentsLoading, setOrderPaymentsLoading] = useState(false);
  const [orderPaymentsError, setOrderPaymentsError] = useState('');

  const loadOrderPayments = useCallback(async () => {
    setOrderPaymentsLoading(true);
    setOrderPaymentsError('');
    try {
      const q = new URLSearchParams({ page: String(orderPaymentsPage), limit: '20' });
      if (orderPaymentStatusFilter) q.set('paymentStatus', orderPaymentStatusFilter);
      const res = await api.superAdminOrders(q);
      setOrderPayments(res.data ?? []);
      setOrderPaymentsTotalPages(res.pagination?.totalPages ?? 1);
    } catch (err) {
      setOrderPaymentsError(err instanceof Error ? err.message : 'Unable to load order payment records.');
    } finally {
      setOrderPaymentsLoading(false);
    }
  }, [orderPaymentsPage, orderPaymentStatusFilter]);

  useEffect(() => {
    if (activeTab === 'order_payments') {
      void loadOrderPayments();
    }
  }, [activeTab, loadOrderPayments]);

  // Inline City Admin remuneration editor (PRD ₹100/eligible day + locked 1–5★ rating)
  const [remunerationEdits, setRemunerationEdits] = useState<Record<string, { eligibleDays: string; ratingStars: string }>>({});
  const [savingRemunerationId, setSavingRemunerationId] = useState<string | null>(null);
  const [markingPaidKey, setMarkingPaidKey] = useState<string | null>(null);

  // Inline customer refund disbursement state
  const [refundUtrByOrder, setRefundUtrByOrder] = useState<Record<string, string>>({});
  const [refundMethodByOrder, setRefundMethodByOrder] = useState<Record<string, 'upi' | 'bank_transfer' | 'payu'>>({});
  const [processingRefundId, setProcessingRefundId] = useState<string | null>(null);

  // Assisted Payout Drawer / Modal
  const [payoutModalData, setPayoutModalData] = useState<PayoutBeneficiaryModalData | null>(null);
  const [utrReference, setUtrReference] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'upi_intent' | 'bank_transfer' | 'razorpay_manual'>('upi_intent');
  const [notes, setNotes] = useState('');
  const [auditCertified, setAuditCertified] = useState(false);
  const [processingDisbursement, setProcessingDisbursement] = useState(false);
  const [disbursementSuccess, setDisbursementSuccess] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [simulateAbove5Lakh, setSimulateAbove5Lakh] = useState(false);

  const exportCsvFile = (filename: string, headers: string[], rows: string[][]) => {
    const csvContent = [
      headers.join(','),
      ...rows.map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')),
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportGstr8Csv = () => {
    const headers = [
      'Seller_ID',
      'SHG_Business_Name',
      'City',
      'Tax_Regime',
      'GSTIN_or_Enrolment_ID',
      'PAN_Number',
      'GSTR8_Table',
      'Gross_Supplies_INR',
      'Net_Taxable_Value_INR',
      'CGST_TCS_0.25_INR',
      'SGST_TCS_0.25_INR',
      'Total_GSTR8_TCS_0.5_INR',
    ];
    const rows = sellers.map((s) => {
      const st = s.statutoryTax;
      const isGst = Boolean(st?.hasGst);
      const grossInr = (s.grossSalesPaise / 100).toFixed(2);
      const taxableInr = ((st?.taxableSalesPaise ?? s.grossSalesPaise) / 100).toFixed(2);
      const cgstInr = ((st?.tcsCgstPaise ?? 0) / 100).toFixed(2);
      const sgstInr = ((st?.tcsSgstPaise ?? 0) / 100).toFixed(2);
      const totalTcsInr = (((s.tcsDeductionPaise ?? st?.tcsTotalPaise ?? 0)) / 100).toFixed(2);
      return [
        s.sellerId,
        s.sellerName,
        s.city,
        isGst ? 'GST_REGISTERED' : 'NON_GST_ENROLMENT_ID',
        isGst ? (st?.gstin || '23AAAAA0000A1Z5') : (st?.enrolmentId || 'ENR-MP-470661-0012'),
        st?.panNumber || 'ABCDE1234F',
        isGst ? 'Table 3 (GSTIN TCS)' : 'Table 4B (Unregistered Enrolment ID)',
        grossInr,
        taxableInr,
        cgstInr,
        sgstInr,
        totalTcsInr,
      ];
    });
    exportCsvFile(`Quicky_GSTR8_TCS_and_Enrolment_Return_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  };

  const handleExportForm26QCsv = () => {
    const headers = [
      'Seller_ID',
      'Deductee_SHG_Name',
      'PAN_Number',
      'Enrolment_ID_or_GSTIN',
      'Financial_Year',
      'FY_Cumulative_Gross_Sales_INR',
      'Above_5_Lakh_Threshold_194O',
      'TDS_Rate_Percent',
      'Section_194O_TDS_Deducted_INR',
      'IT_Filing_Form',
    ];
    const rows = sellers.map((s) => {
      const st = s.statutoryTax;
      const rawFy = st?.fyGrossSalesPaise ?? s.grossSalesPaise;
      const effectiveFy = simulateAbove5Lakh ? Math.max(rawFy, 54_500_000) : rawFy;
      const isAbove5L = effectiveFy > 50_000_000;
      const tdsPaise = isAbove5L
        ? Math.max(s.tdsDeductionPaise ?? 0, Math.round(effectiveFy * 0.001))
        : 0;
      return [
        s.sellerId,
        s.sellerName,
        st?.panNumber || 'ABCDE1234F',
        st?.hasGst ? (st.gstin || '23AAAAA0000A1Z5') : (st?.enrolmentId || 'ENR-MP-470661-0012'),
        st?.fyLabel || 'FY 2026-27',
        (effectiveFy / 100).toFixed(2),
        isAbove5L ? 'YES (> 5,00,000)' : 'NO (<= 5,00,000 Exempt)',
        isAbove5L ? '0.10%' : '0.00%',
        (tdsPaise / 100).toFixed(2),
        isAbove5L ? 'Form 26Q / Form 16A (Sec 194-O)' : 'Exempt u/s 194-O Proviso',
      ];
    });
    exportCsvFile(`Quicky_Form26Q_Sec194O_TDS_Return_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  };

  const loadSettlementData = async () => {
    setLoading(true);
    setError('');
    try {
      const [adminsSettled, sellersSettled, partnersSettled, ledgerSettled] = await Promise.allSettled([
        api.superAdminCityAdminSettlements(),
        api.superAdminSellerSettlements(),
        api.superAdminPartnerSettlements(),
        api.superAdminSettlements(),
      ]);

      const errors: string[] = [];
      if (adminsSettled.status === 'fulfilled') {
        const adminsRes = adminsSettled.value;
        setCityAdmins(adminsRes);
        setRemunerationEdits((prev) => {
          const next = { ...prev };
          for (const a of adminsRes) {
            if (!next[a.cityAdminId]) {
              next[a.cityAdminId] = {
                eligibleDays: String(a.eligibleDays ?? 0),
                ratingStars: a.ratingStars ? String(a.ratingStars) : '',
              };
            }
          }
          return next;
        });
      } else {
        errors.push(`City Admins: ${adminsSettled.reason instanceof Error ? adminsSettled.reason.message : 'Failed to load'}`);
      }

      if (sellersSettled.status === 'fulfilled') {
        setSellers(sellersSettled.value);
      } else {
        errors.push(`Sellers: ${sellersSettled.reason instanceof Error ? sellersSettled.reason.message : 'Failed to load'}`);
      }

      if (partnersSettled.status === 'fulfilled') {
        setPartners(partnersSettled.value);
      } else {
        errors.push(`Delivery Partners: ${partnersSettled.reason instanceof Error ? partnersSettled.reason.message : 'Failed to load'}`);
      }

      if (ledgerSettled.status === 'fulfilled') {
        setRefundLedger(ledgerSettled.value);
      } else {
        errors.push(`Customer Refunds: ${ledgerSettled.reason instanceof Error ? ledgerSettled.reason.message : 'Failed to load'}`);
      }

      if (errors.length === 4) {
        setError(
          adminsSettled.status === 'rejected' && adminsSettled.reason instanceof Error
            ? adminsSettled.reason.message
            : 'Failed to load settlement ledgers.',
        );
      } else if (errors.length > 0) {
        setError(errors.join(' · '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settlement ledgers.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCityAdminRemuneration = async (admin: CityAdminSettlementItem, lockRating: boolean) => {
    const draft = remunerationEdits[admin.cityAdminId];
    const eligibleDays = Number(draft?.eligibleDays ?? admin.eligibleDays ?? 0);
    const ratingVal = draft?.ratingStars ? Number(draft.ratingStars) : undefined;
    if (lockRating && (!ratingVal || ratingVal < 1 || ratingVal > 5)) {
      alert('Select a 1–5★ rating before finalizing and locking.');
      return;
    }
    setSavingRemunerationId(admin.cityAdminId);
    try {
      await api.updateSuperAdminCityAdminRemuneration(admin.cityAdminId, {
        ...(Number.isFinite(eligibleDays) ? { eligibleDays } : {}),
        ...(ratingVal && !admin.ratingLocked ? { ratingStars: ratingVal } : {}),
        ...(lockRating ? { lockRating: true } : {}),
      });
      setDisbursementSuccess(
        `Updated remuneration for ${admin.cityAdminName}${lockRating ? ' (rating finalized & locked)' : ''}.`,
      );
      await loadSettlementData();
      setTimeout(() => setDisbursementSuccess(null), 5000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update City Admin remuneration.');
    } finally {
      setSavingRemunerationId(null);
    }
  };

  const handleQuickRefundDisburse = async (
    orderId: string,
    orderReference: string,
    fallbackMethod: 'upi' | 'bank_transfer' | 'payu',
    rowKey: string,
    returnId?: string,
    returnRequestId?: string,
  ) => {
    setProcessingRefundId(rowKey);
    try {
      const utr = (refundUtrByOrder[rowKey] || '').trim();
      const method = refundMethodByOrder[rowKey] || fallbackMethod;
      await api.processSuperAdminRefund(orderId, {
        paymentMethod: method,
        markPaidDirect: true,
        ...(returnId ? { returnId } : {}),
        ...(utr.length >= 6 ? { utrReference: utr } : {}),
      });
      setDisbursementSuccess(
        `Customer return refund marked paid for ${returnRequestId ? `${returnRequestId} (` : ''}Order #${orderReference}${returnRequestId ? ')' : ''}! Pending balance is now ₹0.00.`,
      );
      setRefundUtrByOrder((prev) => ({ ...prev, [rowKey]: '' }));
      await loadSettlementData();
      setTimeout(() => setDisbursementSuccess(null), 6000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to disburse customer refund.');
    } finally {
      setProcessingRefundId(null);
    }
  };

  const handleOneTapMarkPaid = async (params: {
    beneficiaryType: 'city_admin' | 'seller' | 'delivery_partner';
    beneficiaryId: string;
    name: string;
    netLockedPayablePaise: number;
    upiId?: string;
  }) => {
    const key = `${params.beneficiaryType}:${params.beneficiaryId}`;
    const amtText = formatRupees(params.netLockedPayablePaise);
    const confirmed = window.confirm(
      `Confirm you have paid ${amtText} to ${params.name}?\n\nThis will immediately zero out their payable balance to ₹0.00 on BOTH Super Admin and ${params.name}'s portal.`,
    );
    if (!confirmed) return;

    setMarkingPaidKey(key);
    try {
      const res = await api.recordSuperAdminDisbursement({
        beneficiaryType: params.beneficiaryType,
        beneficiaryId: params.beneficiaryId,
        paymentMethod: params.upiId ? 'upi_intent' : 'bank_transfer',
        markPaidDirect: true,
        notes: `Marked Paid directly by Super Admin (${amtText})`,
      });
      setDisbursementSuccess(
        `Paid ${formatRupees(res.netPaidPaise)} to ${params.name} (Ref: ${res.utrReference}). Balance is now ₹0.00 on both Super Admin and ${params.name}'s dashboard.`,
      );
      await loadSettlementData();
      setTimeout(() => setDisbursementSuccess(null), 7000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not mark payout as paid.');
    } finally {
      setMarkingPaidKey(null);
    }
  };

  useEffect(() => {
    void loadSettlementData();
  }, []);

    const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2500);
  };

  const handleDisbursementSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutModalData || !utrReference.trim()) return;

    setProcessingDisbursement(true);
    try {
      const res = await api.recordSuperAdminDisbursement({
        beneficiaryType: payoutModalData.beneficiaryType,
        beneficiaryId: payoutModalData.beneficiaryId,
        paymentMethod,
        utrReference: utrReference.trim(),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });

      setDisbursementSuccess(
        `Disbursement ${res.payoutReference} successfully recorded! Net ₹${((res.netPaidPaise) / 100).toFixed(2)} disbursed with UTR: ${res.utrReference}.`
      );
      setPayoutModalData(null);
      setUtrReference('');
      setNotes('');
      setAuditCertified(false);
      await loadSettlementData();
      setTimeout(() => setDisbursementSuccess(null), 7000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Disbursement recording failed.');
    } finally {
      setProcessingDisbursement(false);
    }
  };

  // Grand totals across all 4 channels (Customer Refunds + City Admins + Sellers + Delivery Partners)
  const pendingRefundOrders = refundLedger?.pendingRefundOrders ?? [];
  const totalCustomerRefundPending = pendingRefundOrders.reduce(
    (sum, o) => sum + (o.refundCalculation?.refundAmountPaise ?? o.returnRequest?.eligibleAmountPaise ?? o.totalPaise ?? 0),
    0,
  );
  const totalCityAdminPending = cityAdmins.reduce((sum, a) => sum + (a.netLockedPayablePaise || 0), 0);
  const totalSellerPending = sellers.reduce((sum, s) => sum + (s.netLockedPayablePaise || 0), 0);
  const totalPartnerPending = partners.reduce((sum, p) => sum + (p.netLockedPayablePaise || 0), 0);
  const grandTotalPending = totalCustomerRefundPending + totalCityAdminPending + totalSellerPending + totalPartnerPending;

  // Filtered lists
  const filterPredicate = (city: string, name: string, phone: string) => {
    const cityMatch = selectedCity === 'all' || city.toLowerCase() === selectedCity.toLowerCase();
    const queryMatch =
      !searchQuery.trim() ||
      name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      phone.includes(searchQuery);
    return cityMatch && queryMatch;
  };

  const filteredAdmins = cityAdmins.filter((a) => filterPredicate(a.city, a.cityAdminName, a.phoneE164));
  const filteredSellers = sellers.filter((s) => filterPredicate(s.city, s.sellerName, s.phoneE164));
  const filteredPartners = partners.filter((p) => filterPredicate(p.city, p.partnerName, p.phoneE164));

  return (
    <div style={{ padding: '20px clamp(12px, 3vw, 24px)', maxWidth: '1280px', margin: '0 auto', fontFamily: 'inherit' }}>
      {/* Top Banner — Quicky Brand Royal Plum & Mint */}
      <div className="sa-payout-banner">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <span
              style={{
                display: 'inline-block',
                background: 'rgba(111, 220, 226, 0.16)',
                color: '#8EE3B6',
                border: '1px solid rgba(142, 227, 182, 0.3)',
                padding: '4px 12px',
                borderRadius: '9999px',
                fontSize: '11.5px',
                fontWeight: 700,
                marginBottom: '8px',
                letterSpacing: '0.06em',
              }}
            >
              QUICKY UNIFIED FINANCE HUB
            </span>
            <h1 style={{ fontSize: 'clamp(20px, 3vw, 26px)', fontWeight: 800, margin: '4px 0 8px 0', color: '#ffffff' }}>
              Finance, Refunds &amp; Payouts
            </h1>
            <p style={{ margin: 0, fontSize: '13.5px', color: '#E2DCF5', maxWidth: '820px', lineHeight: 1.5 }}>
              Everything finance-related in one simple place: Customer Refunds, Seller Settlements, Delivery Partner Payouts, City Admin Pay, Cash Deposits, and Order Payments.
            </p>
          </div>
          <button
            onClick={() => {
              void loadSettlementData();
              if (activeTab === 'order_payments') void loadOrderPayments();
            }}
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.14)',
              color: '#ffffff',
              border: '1px solid rgba(255, 255, 255, 0.28)',
              borderRadius: '10px',
              padding: '10px 18px',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            ↻ Refresh All
          </button>
        </div>

        {/* Global Pending KPI Strip (Click any tile to jump straight to that tab) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
            gap: '14px',
            marginTop: '20px',
          }}
        >
          <div style={{ background: 'rgba(255, 255, 255, 0.1)', padding: '14px 16px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.12)' }}>
            <span style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600 }}>Total Pending to Pay</span>
            <div style={{ fontSize: '24px', fontWeight: 800, color: '#fef08a', marginTop: '4px' }}>
              {formatRupees(grandTotalPending)}
            </div>
            <span style={{ fontSize: '11px', color: '#e2e8f0' }}>All refunds &amp; payouts combined</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('customer_refunds')}
            style={{ textAlign: 'left', cursor: 'pointer', background: activeTab === 'customer_refunds' ? 'rgba(239, 68, 68, 0.24)' : 'rgba(255, 255, 255, 0.1)', padding: '14px 16px', borderRadius: '12px', border: activeTab === 'customer_refunds' ? '1px solid rgba(252,165,165,0.65)' : '1px solid rgba(255,255,255,0.12)' }}
          >
            <span style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600 }}>Customer Refunds</span>
            <div style={{ fontSize: '22px', fontWeight: 800, color: '#fca5a5', marginTop: '4px' }}>
              {formatRupees(totalCustomerRefundPending)}
            </div>
            <span style={{ fontSize: '11px', color: '#fecaca' }}>{pendingRefundOrders.length} pending refund(s)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sellers')}
            style={{ textAlign: 'left', cursor: 'pointer', background: activeTab === 'sellers' ? 'rgba(139, 111, 240, 0.3)' : 'rgba(255, 255, 255, 0.1)', padding: '14px 16px', borderRadius: '12px', border: activeTab === 'sellers' ? '1px solid rgba(167,146,232,0.75)' : '1px solid rgba(255,255,255,0.12)' }}
          >
            <span style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600 }}>Sellers Payable</span>
            <div style={{ fontSize: '22px', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
              {formatRupees(totalSellerPending)}
            </div>
            <span style={{ fontSize: '11px', color: '#a7f3d0' }}>{sellers.length} seller account(s)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('partners')}
            style={{ textAlign: 'left', cursor: 'pointer', background: activeTab === 'partners' ? 'rgba(139, 111, 240, 0.3)' : 'rgba(255, 255, 255, 0.1)', padding: '14px 16px', borderRadius: '12px', border: activeTab === 'partners' ? '1px solid rgba(167,146,232,0.75)' : '1px solid rgba(255,255,255,0.12)' }}
          >
            <span style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600 }}>Delivery Partners</span>
            <div style={{ fontSize: '22px', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
              {formatRupees(totalPartnerPending)}
            </div>
            <span style={{ fontSize: '11px', color: '#a7f3d0' }}>{partners.length} partner(s) · trip payouts</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('city_admins')}
            style={{ textAlign: 'left', cursor: 'pointer', background: activeTab === 'city_admins' ? 'rgba(139, 111, 240, 0.3)' : 'rgba(255, 255, 255, 0.1)', padding: '14px 16px', borderRadius: '12px', border: activeTab === 'city_admins' ? '1px solid rgba(167,146,232,0.75)' : '1px solid rgba(255,255,255,0.12)' }}
          >
            <span style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600 }}>City Admins</span>
            <div style={{ fontSize: '22px', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
              {formatRupees(totalCityAdminPending)}
            </div>
            <span style={{ fontSize: '11px', color: '#a7f3d0' }}>{cityAdmins.length} active City Admin(s)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('platform_income')}
            style={{ textAlign: 'left', cursor: 'pointer', background: activeTab === 'platform_income' ? 'rgba(16, 185, 129, 0.28)' : 'rgba(255, 255, 255, 0.1)', padding: '14px 16px', borderRadius: '12px', border: activeTab === 'platform_income' ? '1px solid rgba(142,227,182,0.75)' : '1px solid rgba(255,255,255,0.12)' }}
          >
            <span style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600 }}>Quicky Net Income</span>
            <div style={{ fontSize: '22px', fontWeight: 800, color: '#8EE3B6', marginTop: '4px' }}>
              {formatRupees(refundLedger?.summary.quickyGrossRevenuePaise ?? 0)}
            </div>
            <span style={{ fontSize: '11px', color: '#d1fae5' }}>Net after reversals &amp; rider pay</span>
          </button>
        </div>
      </div>

      {disbursementSuccess && (
        <div
          style={{
            backgroundColor: 'var(--sa-green-soft, #f0fdf4)',
            border: '1px solid var(--sa-green-border, #86efac)',
            color: 'var(--sa-green-text, #166534)',
            padding: '14px 18px',
            borderRadius: '12px',
            marginBottom: '20px',
            fontSize: '13.5px',
            fontWeight: 700,
          }}
        >
          ✓ {disbursementSuccess}
        </div>
      )}

      {/* Tabs & Filter Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '20px',
        }}
      >
        {/* Beneficiary Switcher — All Finance Sections Under One Hood */}
        <div className="sa-tabs-bar">
          <button
            type="button"
            onClick={() => setActiveTab('customer_refunds')}
            className={`sa-tab-btn${activeTab === 'customer_refunds' ? ' is-active is-danger' : ''}`}
          >
            💸 Refunds ({pendingRefundOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sellers')}
            className={`sa-tab-btn${activeTab === 'sellers' ? ' is-active' : ''}`}
          >
            🛍️ Sellers ({sellers.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('partners')}
            className={`sa-tab-btn${activeTab === 'partners' ? ' is-active' : ''}`}
          >
            🚴 Delivery Partners ({partners.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('city_admins')}
            className={`sa-tab-btn${activeTab === 'city_admins' ? ' is-active' : ''}`}
          >
            🏛️ City Admins ({cityAdmins.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('platform_income')}
            className={`sa-tab-btn${activeTab === 'platform_income' ? ' is-active' : ''}`}
          >
            💰 Quicky Income
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cash_deposits')}
            className={`sa-tab-btn${activeTab === 'cash_deposits' ? ' is-active' : ''}`}
          >
            🏦 Cash Deposits
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('order_payments')}
            className={`sa-tab-btn${activeTab === 'order_payments' ? ' is-active' : ''}`}
          >
            📋 Order Payments
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('govt_tax_register')}
            className={`sa-tab-btn${activeTab === 'govt_tax_register' ? ' is-active' : ''}`}
          >
            ⚖️ Tax &amp; Enrolment
          </button>
        </div>

        {/* Search & City Filter (for payout tabs) */}
        {['sellers', 'partners', 'city_admins'].includes(activeTab) && (
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              <option value="all">All Cities</option>
              <option value="Damoh">Damoh</option>
              <option value="Saugor">Saugor</option>
            </select>
            <input
              type="text"
              placeholder="Search name or phone…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                fontSize: '13px',
                minWidth: '200px',
              }}
            />
          </div>
        )}
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--sa-muted, #64748b)' }}>
          <div style={{ fontSize: '24px', marginBottom: '8px' }}>⏳</div>
          <strong>Calculating financial ledgers and bank records…</strong>
        </div>
      ) : (
        <>
          {error && (
            <div
              style={{
                padding: '16px 20px',
                marginBottom: '16px',
                backgroundColor: 'var(--sa-red-soft, #fef2f2)',
                border: '1px solid var(--sa-red-border, #fecaca)',
                borderRadius: '12px',
                color: 'var(--sa-red-text, #991b1b)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                fontWeight: 600,
              }}
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadSettlementData()}
                className="sa-btn-outline"
                style={{ padding: '7px 14px', fontSize: '12.5px', fontWeight: 700 }}
              >
                ↻ Retry Now
              </button>
            </div>
          )}
          {/* TAB 0: CUSTOMER RETURN REFUNDS */}
          {activeTab === 'customer_refunds' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {pendingRefundOrders.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', backgroundColor: 'var(--sa-surface, #ffffff)', borderRadius: '12px', border: '1px dashed var(--sa-border-strong, #cbd5e1)', color: 'var(--sa-muted, #64748b)' }}>
                  ✓ No pending customer return refunds awaiting execution.
                </div>
              ) : (
                pendingRefundOrders.map((order, idx) => {
                  const rowReturnId = order.returnId || order.returnRequest?._id;
                  const rowRrCode = order.returnRequestId || order.returnRequest?.returnRequestId;
                  const rowKey = rowReturnId ? `${order._id}:${rowReturnId}` : `${order._id}:${idx}`;
                  const calc = order.refundCalculation;
                  const refundAmt = calc?.refundAmountPaise ?? order.returnRequest?.eligibleAmountPaise ?? order.totalPaise;
                  const bank = order.bankAccount;
                  const bankMissing = !bank || bank.isPending;
                  const accDisplay = bank?.accountNumber || bank?.accountNumberMasked || 'PENDING_REGISTRATION';
                  const defaultMethod: 'upi' | 'bank_transfer' | 'payu' = bank?.upiId && !bank?.accountNumber ? 'upi' : 'bank_transfer';
                  const upiString = bank?.upiId
                    ? `upi://pay?pa=${encodeURIComponent(bank.upiId)}&pn=${encodeURIComponent(bank.accountHolderName || order.customerName)}&am=${(refundAmt / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Quicky-Refund-${rowRrCode || order.orderReference}`)}`
                    : '';
                  return (
                    <div
                      key={rowKey}
                      className="sa-payout-card"
                      style={{
                        borderColor: 'var(--sa-red-border, #fca5a5)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--sa-red-text, #991b1b)', backgroundColor: 'var(--sa-red-soft, #fee2e2)', border: '1px solid var(--sa-red-border, #fecaca)', padding: '2px 8px', borderRadius: '6px' }}>
                              CUSTOMER RETURN REFUND
                            </span>
                            {rowRrCode && (
                              <code style={{ fontWeight: 800, fontSize: '12.5px', padding: '2px 8px', borderRadius: '6px', backgroundColor: 'var(--sa-plum-soft, #eef2ff)', color: 'var(--sa-plum, #5B3FD9)' }}>
                                {rowRrCode}
                              </code>
                            )}
                            <code style={{ fontWeight: 800, fontSize: '13px', color: 'var(--sa-text, #0f172a)' }}>Parent #{order.orderReference}</code>
                            <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '6px', backgroundColor: calc?.fault === 'customer' ? 'var(--sa-amber-soft, #fef3c7)' : 'var(--sa-blue-soft, #dbeafe)', color: calc?.fault === 'customer' ? 'var(--sa-amber-text, #92400e)' : 'var(--sa-blue-text, #1e40af)' }}>
                              {calc?.fault === 'customer' ? 'Customer Fault (Pickup + ₹5 Deducted)' : 'Seller Fault (100% Refund)'}
                            </span>
                          </div>
                          <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', margin: '2px 0 6px 0' }}>
                            {order.customerName}
                          </h3>
                          <div style={{ fontSize: '13px', color: 'var(--sa-muted, #64748b)' }}>
                            Phone: <strong>{order.customerPhoneE164 || '—'}</strong> · Paid via <strong>{order.paymentMethod.toUpperCase()}</strong>
                            {order.returnRequest?.productName ? <> · Item: <strong>{order.returnRequest.productName}</strong> (Full Qty {order.returnRequest.quantity ?? 1})</> : null}
                          </div>
                        </div>

                        <div style={{ textAlign: 'right' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--sa-green-text, #047857)', textTransform: 'uppercase' }}>
                            🔒 Exact Refund to Pay
                          </span>
                          <div style={{ fontSize: '24px', fontWeight: 900, color: 'var(--sa-green-text, #065f46)', marginTop: '2px' }}>
                            {formatRupees(refundAmt)}
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                            {(calc?.deductionAmountPaise ?? 0) > 0
                              ? 'Net after customer-fault return fee & ₹5 commission'
                              : 'Full refund (return charge deducted from seller)'}
                          </div>
                          {(calc?.deductionAmountPaise ?? 0) > 0 && (
                            <details style={{ marginTop: '4px', fontSize: '11px', color: 'var(--sa-muted, #64748b)' }}>
                              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>View calculation</summary>
                              <div style={{ marginTop: '4px' }}>
                                Eligible: {formatRupees(calc?.eligibleAmountPaise ?? order.totalPaise)} · Deducted: −{formatRupees(calc?.deductionAmountPaise ?? 0)}
                              </div>
                            </details>
                          )}
                        </div>
                      </div>

                      <div
                        style={{
                          marginTop: '14px',
                          padding: '12px 16px',
                          backgroundColor: 'var(--sa-surface-subtle, #f8fafc)',
                          borderRadius: '10px',
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '16px',
                          fontSize: '12.5px',
                          color: 'var(--sa-text, #334155)',
                          border: '1px solid var(--sa-border-strong, #e2e8f0)',
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px', flex: '1 1 320px' }}>
                          <div><small style={{ display: 'block', color: 'var(--sa-muted, #64748b)' }}>Holder</small><strong>{bank?.accountHolderName || order.customerName}</strong></div>
                          <div><small style={{ display: 'block', color: 'var(--sa-muted, #64748b)' }}>Bank</small><strong>{bank?.bankName || 'Bank Details Pending'}</strong></div>
                          <div>
                            <small style={{ display: 'block', color: 'var(--sa-muted, #64748b)' }}>Account No</small>
                            <code>{accDisplay}</code>
                            {bank?.accountNumber && (
                              <button type="button" onClick={() => copyToClipboard(bank.accountNumber!, `rf-acc-${rowKey}`)} style={{ marginLeft: 6, fontSize: 11, padding: '2px 7px', borderRadius: 5, border: '1px solid var(--sa-border-strong, #cbd5e1)', background: 'var(--sa-surface, #fff)', color: 'var(--sa-text, #0f172a)', cursor: 'pointer' }}>
                                {copiedField === `rf-acc-${rowKey}` ? '✓' : 'Copy'}
                              </button>
                            )}
                          </div>
                          <div>
                            <small style={{ display: 'block', color: 'var(--sa-muted, #64748b)' }}>IFSC</small>
                            <code>{bank?.ifscCode || 'PENDING'}</code>
                            {bank?.ifscCode && bank.ifscCode !== 'PENDING' && bank.ifscCode !== 'UPI_ONLY' && (
                              <button type="button" onClick={() => copyToClipboard(bank.ifscCode, `rf-ifsc-${rowKey}`)} style={{ marginLeft: 6, fontSize: 11, padding: '2px 7px', borderRadius: 5, border: '1px solid var(--sa-border-strong, #cbd5e1)', background: 'var(--sa-surface, #fff)', color: 'var(--sa-text, #0f172a)', cursor: 'pointer' }}>
                                {copiedField === `rf-ifsc-${rowKey}` ? '✓' : 'Copy'}
                              </button>
                            )}
                          </div>
                          <div>
                            <small style={{ display: 'block', color: 'var(--sa-muted, #64748b)' }}>UPI ID</small>
                            <code style={{ color: bank?.upiId ? 'var(--sa-blue-text, #1d4ed8)' : undefined, fontWeight: 700 }}>{bank?.upiId || '—'}</code>
                            {bank?.upiId && (
                              <button type="button" onClick={() => copyToClipboard(bank.upiId!, `rf-upi-${rowKey}`)} style={{ marginLeft: 6, fontSize: 11, padding: '2px 7px', borderRadius: 5, border: '1px solid var(--sa-blue-border, #bfdbfe)', background: 'var(--sa-blue-soft, #eff6ff)', color: 'var(--sa-blue-text, #1d4ed8)', cursor: 'pointer' }}>
                                {copiedField === `rf-upi-${rowKey}` ? '✓' : 'Copy'}
                              </button>
                            )}
                          </div>
                        </div>
                        {upiString && (
                          <div style={{ textAlign: 'center', flexShrink: 0 }}>
                            <img
                              src={`https://api.qrserver.com/v1/create-qr-code/?size=88x88&data=${encodeURIComponent(upiString)}`}
                              alt="Scan UPI QR to pay customer refund"
                              style={{ width: 78, height: 78, borderRadius: 8, background: '#ffffff', padding: 4, border: '1px solid var(--sa-border-strong, #cbd5e1)', display: 'block' }}
                            />
                            <small style={{ display: 'block', marginTop: 3, fontSize: 10, color: 'var(--sa-muted, #64748b)', fontWeight: 700 }}>
                              Scan UPI
                            </small>
                          </div>
                        )}
                      </div>

                      <div style={{ marginTop: '12px', display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'flex-end', alignItems: 'center' }}>
                        <select
                          value={refundMethodByOrder[rowKey] || defaultMethod}
                          onChange={(e) => setRefundMethodByOrder((p) => ({ ...p, [rowKey]: e.target.value as 'upi' | 'bank_transfer' | 'payu' }))}
                          style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--sa-border-strong, #cbd5e1)', background: 'var(--sa-input-bg, #ffffff)', color: 'var(--sa-text, #0f172a)', fontSize: '12.5px', fontWeight: 600 }}
                        >
                          <option value="bank_transfer">Bank Transfer (IMPS/NEFT)</option>
                          <option value="upi">UPI Transfer</option>
                          <option value="payu">PayU Gateway Refund</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Enter Bank UTR / UPI Ref (optional)"
                          value={refundUtrByOrder[rowKey] || ''}
                          onChange={(e) => setRefundUtrByOrder((p) => ({ ...p, [rowKey]: e.target.value.trim() }))}
                          style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--sa-border-strong, #cbd5e1)', background: 'var(--sa-input-bg, #ffffff)', color: 'var(--sa-text, #0f172a)', fontSize: '12.5px', fontFamily: 'monospace', minWidth: '250px' }}
                        />
                        <button
                          type="button"
                          disabled={processingRefundId === rowKey}
                          onClick={() => void handleQuickRefundDisburse(order._id, order.orderReference, defaultMethod, rowKey, rowReturnId, rowRrCode)}
                          className="sa-btn-mark-paid"
                        >
                          {processingRefundId === rowKey
                            ? 'Marking Paid…'
                            : `✓ Mark Refund Paid (${formatRupees(refundAmt)})${bankMissing ? ' · Direct' : ''}`}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              {(refundLedger?.completedRefundOrders?.length ?? 0) > 0 && (
                <div className="sa-payout-card" style={{ marginTop: 4 }}>
                  <h4 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 800, color: 'var(--sa-text, #0f172a)' }}>
                    ✓ Completed Customer Refunds ({refundLedger!.completedRefundOrders.length})
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {refundLedger!.completedRefundOrders.slice(0, 12).map((r, rIdx) => (
                      <div
                        key={`${r._id}:${r.returnId || rIdx}`}
                        style={{
                          padding: '10px 14px',
                          borderRadius: 10,
                          background: 'var(--sa-green-soft, #ecfdf5)',
                          border: '1px solid var(--sa-green-border, #a7f3d0)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 8,
                          fontSize: 12.5,
                        }}
                      >
                        <div>
                          {r.returnRequestId && <strong style={{ fontFamily: 'monospace', color: 'var(--sa-green-text, #15803d)' }}>{r.returnRequestId} · </strong>}
                          <strong style={{ fontFamily: 'monospace', color: 'var(--sa-text, #0f172a)' }}>#{r.orderReference}</strong> · {r.customerName}
                          {r.returnRequest?.productName && <> · {r.returnRequest.productName} (×{r.returnRequest.quantity ?? 1})</>}
                          {r.refund?.bankName && <> · {r.refund.bankName} ({r.refund.upiId || r.refund.bankAccountNumberMasked})</>}
                          {r.refund?.deductionNote && <div style={{ fontSize: 11.5, color: 'var(--sa-green-text, #15803d)', marginTop: 2 }}>{r.refund.deductionNote}</div>}
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <strong style={{ color: 'var(--sa-green-text, #15803d)', fontSize: 13.5 }}>
                            {formatRupees(r.refund?.refundAmountPaise ?? r.refundCalculation?.refundAmountPaise ?? r.totalPaise)}
                          </strong>
                          {r.refund?.transactionReference && (
                            <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--sa-muted, #64748b)' }}>
                              Ref: {r.refund.transactionReference}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: QUICKY NET INCOME (ALL PLATFORM INCOME SOURCES AFTER REVERSALS & PAYOUTS) */}
          {activeTab === 'platform_income' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="sa-payout-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
                  <div>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-green-text, #047857)', backgroundColor: 'var(--sa-green-soft, #dcfce7)', padding: '3px 9px', borderRadius: '6px' }}>
                      NET PLATFORM INCOME
                    </span>
                    <h2 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', margin: '6px 0 4px 0' }}>
                      Quicky Income Sources ({refundLedger?.monthLabel || 'Current Cycle'})
                    </h2>
                    <p style={{ margin: 0, fontSize: '13px', color: 'var(--sa-muted, #64748b)' }}>
                      Exact net income calculated after reversing commissions on returned products and deducting delivery partner payouts.
                    </p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                      Total Net Platform Income
                    </span>
                    <div style={{ fontSize: '28px', fontWeight: 900, color: 'var(--sa-green-text, #047857)', marginTop: '2px' }}>
                      {formatRupees(refundLedger?.summary.quickyGrossRevenuePaise ?? 0)}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '14px' }}>
                  <div style={{ padding: '16px', borderRadius: '12px', background: 'var(--sa-surface-subtle, #f8fafc)', border: '1px solid var(--sa-border-strong, #e2e8f0)' }}>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                      Net Product Commissions
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', marginTop: '6px' }}>
                      {formatRupees(refundLedger?.summary.productCommissionsPaise ?? 0)}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '4px' }}>
                      Category commissions on kept products only
                    </div>
                  </div>

                  <div style={{ padding: '16px', borderRadius: '12px', background: 'var(--sa-surface-subtle, #f8fafc)', border: '1px solid var(--sa-border-strong, #e2e8f0)' }}>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                      Return Commissions (₹5)
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', marginTop: '6px' }}>
                      {formatRupees(refundLedger?.summary.returnCommissionPaise ?? 0)}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '4px' }}>
                      Earned on completed customer-fault returns
                    </div>
                  </div>

                  <div style={{ padding: '16px', borderRadius: '12px', background: 'var(--sa-surface-subtle, #f8fafc)', border: '1px solid var(--sa-border-strong, #e2e8f0)' }}>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                      Net Delivery Margin
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', marginTop: '6px' }}>
                      {formatRupees(refundLedger?.summary.deliveryMarginPaise ?? 0)}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '4px' }}>
                      {(refundLedger?.summary.deliveryMarginRawPaise ?? 0) < 0
                        ? `Net delivery subsidy: −${formatRupees(Math.abs(refundLedger?.summary.deliveryMarginRawPaise ?? 0))}`
                        : 'Delivery fees & pickup recoveries minus rider payouts'}
                    </div>
                  </div>

                  <div style={{ padding: '16px', borderRadius: '12px', background: 'var(--sa-surface-subtle, #f8fafc)', border: '1px solid var(--sa-border-strong, #e2e8f0)' }}>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                      Fault Penalty Recoveries
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', marginTop: '6px' }}>
                      {formatRupees(refundLedger?.summary.penaltyIncomePaise ?? 0)}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '4px' }}>
                      Non-pickup handover &amp; dispute penalties
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: CITY ADMIN CASH DEPOSITS (Embedded under One Finance Hub) */}
          {activeTab === 'cash_deposits' && <SuperAdminCashSettlementsPanel />}

          {/* TAB: ORDER PAYMENTS & RECONCILIATION (Embedded under One Finance Hub) */}
          {activeTab === 'order_payments' && (
            <section className="super-admin-panel super-admin-order-directory">
              <div className="super-admin-panel-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <div>
                  <h2>Order Payments &amp; Reconciliation</h2>
                  <p>Payment method, verification status, and order state across all orders.</p>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    aria-label="Filter by payment status"
                    value={orderPaymentStatusFilter}
                    onChange={(event) => { setOrderPaymentsPage(1); setOrderPaymentStatusFilter(event.target.value); }}
                    style={{ padding: '8px 12px', borderRadius: 8, fontSize: 13 }}
                  >
                    <option value="">All payment states</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="pending_verification">Pending Verification</option>
                    <option value="refunded">Refunded</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <button type="button" className="sa-btn-outline" onClick={() => void loadOrderPayments()}>
                    ↻ Refresh
                  </button>
                </div>
              </div>
              {orderPaymentsError && (
                <div className="super-admin-error" role="alert">
                  {orderPaymentsError}
                  <button type="button" onClick={() => void loadOrderPayments()}>Retry</button>
                </div>
              )}
              {orderPaymentsLoading ? (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--sa-muted, #64748b)' }}>
                  Loading order payments…
                </div>
              ) : orderPayments.length > 0 ? (
                <div className="super-admin-table-wrap">
                  <table className="super-admin-table">
                    <thead>
                      <tr>
                        <th>Order</th>
                        <th>Customer</th>
                        <th>Method</th>
                        <th>Amount</th>
                        <th>Payment Status</th>
                        <th>Order Status</th>
                        <th>City</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orderPayments.map((order) => (
                        <tr key={order._id}>
                          <td><Link to={`/super-admin/orders/${order._id}`}><code>{order.orderReference}</code></Link></td>
                          <td>{order.customerId ? <Link to={`/super-admin/customers/${order.customerId}`}>{order.customerName}</Link> : order.customerName}</td>
                          <td><strong>{order.paymentMethod.toUpperCase()}</strong></td>
                          <td><strong>{formatRupees(order.totalPaise)}</strong></td>
                          <td><span className={`status-badge status-${order.paymentStatus}`}>{order.paymentStatus.replaceAll('_', ' ')}</span></td>
                          <td><span className={`status-badge status-${order.fulfilmentStatus}`}>{order.fulfilmentStatus.replaceAll('_', ' ')}</span></td>
                          <td>{order.address?.city ? <Link to={`/super-admin/cities/${encodeURIComponent(order.address.city)}`}>{order.address.city}</Link> : 'Pickup'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="super-admin-empty">No order payment records match this filter.</div>
              )}
              {orderPaymentsTotalPages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 18px', borderTop: '1px solid var(--sa-border)' }}>
                  <button
                    type="button"
                    className="sa-btn-outline"
                    disabled={orderPaymentsPage <= 1}
                    onClick={() => setOrderPaymentsPage((p) => Math.max(1, p - 1))}
                  >
                    ← Previous
                  </button>
                  <span style={{ fontSize: 12.5, color: 'var(--sa-muted)' }}>
                    Page {orderPaymentsPage} of {orderPaymentsTotalPages}
                  </span>
                  <button
                    type="button"
                    className="sa-btn-outline"
                    disabled={orderPaymentsPage >= orderPaymentsTotalPages}
                    onClick={() => setOrderPaymentsPage((p) => Math.min(orderPaymentsTotalPages, p + 1))}
                  >
                    Next →
                  </button>
                </div>
              )}
            </section>
          )}

          {/* TAB 1: CITY ADMINS */}
          {activeTab === 'city_admins' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {filteredAdmins.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', backgroundColor: 'var(--sa-surface, #ffffff)', borderRadius: '12px', border: '1px dashed var(--sa-border-strong, #cbd5e1)', color: 'var(--sa-muted, #64748b)' }}>
                  No City Admins found matching criteria.
                </div>
              ) : (
                filteredAdmins.map((admin) => (
                  <div key={admin.cityAdminId} className="sa-payout-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-plum, #5B3FD9)', backgroundColor: 'var(--sa-plum-soft, #eef2ff)', padding: '2px 8px', borderRadius: '6px' }}>
                            CITY ADMINISTRATOR
                          </span>
                          <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--sa-text, #0f172a)' }}>
                            📍 {admin.city} City Hub
                          </span>
                        </div>
                        <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', margin: '2px 0 6px 0' }}>
                          {admin.cityAdminName}
                        </h3>
                        <div style={{ fontSize: '13px', color: 'var(--sa-muted, #64748b)' }}>
                          Phone: <strong>{admin.phoneE164}</strong> {admin.email && `· Email: ${admin.email}`} · Completed Orders: <strong>{admin.ordersHandledCount}</strong>
                        </div>
                      </div>

                      {/* Locked Payout Card */}
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                          🔒 Exact Amount to Pay
                        </span>
                        <div style={{ fontSize: '24px', fontWeight: 800, color: admin.netLockedPayablePaise > 0 ? 'var(--sa-green-text, #047857)' : 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                          {formatRupees(admin.netLockedPayablePaise)}
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                          {admin.netLockedPayablePaise > 0
                            ? 'Net payable balance after prior payouts'
                            : 'All settled'}
                        </div>
                        <details style={{ marginTop: '4px', fontSize: '11px', color: 'var(--sa-muted, #64748b)' }}>
                          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>View calculation</summary>
                          <div style={{ marginTop: '4px' }}>
                            {admin.eligibleDays ?? 0}d × ₹100 = {formatRupees(admin.baseRemunerationPaise ?? 0)} · Bonus ({admin.incentivePercent ?? 0}%): +{formatRupees(admin.incentivePaise ?? 0)} · Paid: {formatRupees(admin.alreadyDisbursedPaise)}
                          </div>
                        </details>
                        <div className="sa-action-row">
                          <button
                            type="button"
                            className="sa-btn-mark-paid"
                            disabled={admin.netLockedPayablePaise <= 0 || markingPaidKey === `city_admin:${admin.cityAdminId}`}
                            onClick={() => void handleOneTapMarkPaid({
                              beneficiaryType: 'city_admin',
                              beneficiaryId: admin.cityAdminId,
                              name: admin.cityAdminName,
                              netLockedPayablePaise: admin.netLockedPayablePaise,
                              upiId: admin.bankAccount.upiId,
                            })}
                          >
                            {markingPaidKey === `city_admin:${admin.cityAdminId}`
                              ? 'Updating…'
                              : admin.netLockedPayablePaise > 0
                                ? `✓ Mark Paid (${formatRupees(admin.netLockedPayablePaise)})`
                                : '✓ All Settled (₹0)'}
                          </button>
                          {admin.netLockedPayablePaise > 0 && (
                            <button
                              type="button"
                              className="sa-btn-outline"
                              onClick={() => {
                                setPayoutModalData({
                                  beneficiaryType: 'city_admin',
                                  beneficiaryId: admin.cityAdminId,
                                  name: admin.cityAdminName,
                                  phone: admin.phoneE164,
                                  city: admin.city,
                                  netLockedPayablePaise: admin.netLockedPayablePaise,
                                  bankAccount: admin.bankAccount,
                                });
                              }}
                            >
                              Pay via QR / UTR
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* PRD City Admin Eligible Days & Performance Rating Controls (1–5★, Locked on Finalization) */}
                    <div
                      style={{
                        marginTop: '14px',
                        padding: '12px 16px',
                        backgroundColor: 'var(--sa-plum-soft, #eef2ff)',
                        borderRadius: '10px',
                        border: '1px solid var(--sa-border-strong, #c7d2fe)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        fontSize: '12px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--sa-text, #312e81)' }}>
                          Eligible Days:
                          <input
                            type="number"
                            min={0}
                            max={31}
                            value={remunerationEdits[admin.cityAdminId]?.eligibleDays ?? String(admin.eligibleDays ?? 0)}
                            onChange={(e) =>
                              setRemunerationEdits((prev) => ({
                                ...prev,
                                [admin.cityAdminId]: {
                                  eligibleDays: e.target.value,
                                  ratingStars: prev[admin.cityAdminId]?.ratingStars ?? (admin.ratingStars ? String(admin.ratingStars) : ''),
                                },
                              }))
                            }
                            style={{ width: '62px', padding: '4px 6px', borderRadius: '6px', fontWeight: 700 }}
                          />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--sa-text, #312e81)' }}>
                          Rating:
                          <select
                            disabled={Boolean(admin.ratingLocked)}
                            value={remunerationEdits[admin.cityAdminId]?.ratingStars ?? (admin.ratingStars ? String(admin.ratingStars) : '')}
                            onChange={(e) =>
                              setRemunerationEdits((prev) => ({
                                ...prev,
                                [admin.cityAdminId]: {
                                  eligibleDays: prev[admin.cityAdminId]?.eligibleDays ?? String(admin.eligibleDays ?? 0),
                                  ratingStars: e.target.value,
                                },
                              }))
                            }
                            style={{ padding: '4px 8px', borderRadius: '6px', fontWeight: 700 }}
                          >
                            <option value="">Pending</option>
                            <option value="1">1★ (0%)</option>
                            <option value="2">2★ (0%)</option>
                            <option value="3">3★ (+2%)</option>
                            <option value="4">4★ (+4%)</option>
                            <option value="5">5★ (+5%)</option>
                          </select>
                        </label>
                        {admin.ratingLocked && (
                          <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: 'var(--sa-green-soft, #dcfce7)', color: 'var(--sa-green-text, #166534)', fontWeight: 800, fontSize: '11px' }}>
                            🔒 Rating Finalized &amp; Locked ({admin.ratingStars}★)
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          disabled={savingRemunerationId === admin.cityAdminId}
                          onClick={() => void handleSaveCityAdminRemuneration(admin, false)}
                          className="sa-btn-outline"
                          style={{ padding: '6px 12px', fontSize: '12px' }}
                        >
                          Save Days / Draft
                        </button>
                        {!admin.ratingLocked && (
                          <button
                            type="button"
                            disabled={savingRemunerationId === admin.cityAdminId}
                            onClick={() => void handleSaveCityAdminRemuneration(admin, true)}
                            className="super-admin-primary-button"
                            style={{ padding: '6px 12px', fontSize: '12px' }}
                          >
                            Finalize &amp; Lock Rating
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Linked Bank Snapshot (Full Account Details for Super Admin Transfer) */}
                    <div className="sa-bank-strip">
                      <div><strong>Bank:</strong> {admin.bankAccount.bankName}</div>
                      <div>
                        <strong>Account:</strong> <code>{admin.bankAccount.accountNumber || admin.bankAccount.accountNumberMasked}</code>
                        {admin.bankAccount.accountNumber && (
                          <button type="button" onClick={() => copyToClipboard(admin.bankAccount.accountNumber!, `ca-acc-${admin.cityAdminId}`)} className="sa-btn-outline" style={{ marginLeft: 6, fontSize: 10.5, padding: '2px 7px' }}>
                            {copiedField === `ca-acc-${admin.cityAdminId}` ? '✓' : 'Copy'}
                          </button>
                        )}
                      </div>
                      <div><strong>IFSC:</strong> <code>{admin.bankAccount.ifscCode}</code></div>
                      <div><strong>UPI ID:</strong> {admin.bankAccount.upiId || '—'}</div>
                      <div><strong>Holder:</strong> {admin.bankAccount.accountHolderName}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 2: ARTISAN SELLERS */}
          {activeTab === 'sellers' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {filteredSellers.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', backgroundColor: 'var(--sa-surface, #ffffff)', borderRadius: '12px', border: '1px dashed var(--sa-border-strong, #cbd5e1)', color: 'var(--sa-muted, #64748b)' }}>
                  No Artisan Sellers found matching criteria.
                </div>
              ) : (
                filteredSellers.map((seller) => {
                  const st = seller.statutoryTax;
                  const isGst = Boolean(st?.hasGst);
                  const taxIdLabel = isGst ? 'GSTIN' : 'Enrolment ID';
                  const taxIdValue = isGst ? (st?.gstin || 'Not provided') : (st?.enrolmentId || 'Not provided');
                  const panVal = st?.panNumber || 'Not provided';
                  const fyGross = st?.fyGrossSalesPaise ?? seller.netSalesPaise ?? seller.grossSalesPaise;
                  const exceeds5L = Boolean(st?.exceeds5LakhThreshold || fyGross > 50_000_000);
                  const pct5L = Math.min(100, Math.round((fyGross / 50_000_000) * 1000) / 10);
                  const tcsPaise = seller.tcsDeductionPaise ?? st?.tcsTotalPaise ?? 0;
                  const tdsPaise = seller.tdsDeductionPaise ?? st?.tds194OPaise ?? 0;

                  return (
                    <div key={seller.sellerId} className="sa-payout-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-amber-text, #b45309)', backgroundColor: 'var(--sa-amber-soft, #fef3c7)', padding: '2px 8px', borderRadius: '6px' }}>
                              QUICKY SELLER
                            </span>
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '6px',
                                backgroundColor: isGst ? 'var(--sa-blue-soft, #dbeafe)' : 'var(--sa-green-soft, #dcfce7)',
                                color: isGst ? 'var(--sa-blue-text, #1e40af)' : 'var(--sa-green-text, #166534)',
                              }}
                            >
                              {isGst ? `GSTIN: ${taxIdValue}` : `Enrolment ID: ${taxIdValue}`}
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 700, fontFamily: 'monospace', backgroundColor: 'var(--sa-surface-subtle, #f1f5f9)', color: 'var(--sa-text-soft, #334155)', padding: '2px 8px', borderRadius: '6px' }}>
                              PAN: {panVal}
                            </span>
                            <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--sa-text, #0f172a)' }}>
                              📍 {seller.city}
                            </span>
                          </div>
                          <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', margin: '2px 0 6px 0' }}>
                            {seller.sellerName}
                          </h3>
                          <div style={{ fontSize: '13px', color: 'var(--sa-muted, #64748b)' }}>
                            Owner: <strong>{seller.representative}</strong> · Phone: <strong>{seller.phoneE164}</strong> · Units Sold: <strong>{seller.unitsSold}</strong>
                          </div>
                        </div>

                        {/* Locked Payout Card */}
                        <div style={{ textAlign: 'right' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                            🔒 Exact Amount to Pay
                          </span>
                          <div style={{ fontSize: '24px', fontWeight: 800, color: seller.netLockedPayablePaise > 0 ? 'var(--sa-green-text, #047857)' : 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                            {formatRupees(seller.netLockedPayablePaise)}
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                            {seller.netLockedPayablePaise > 0
                              ? 'Net after commission, returns, taxes & penalties'
                              : (seller.negativeCarryForwardPaise ?? 0) > 0
                                ? `Carry-forward deduction: ${formatRupees(seller.negativeCarryForwardPaise ?? 0)}`
                                : 'All settled'}
                          </div>
                          <details style={{ marginTop: '4px', fontSize: '11px', color: 'var(--sa-muted, #64748b)' }}>
                            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>View deduction breakdown</summary>
                            <div style={{ marginTop: '4px', lineHeight: 1.5 }}>
                              Net Sales: {formatRupees(seller.netSalesPaise ?? seller.grossSalesPaise)}
                              {(seller.returnedGrossPaise ?? 0) > 0 ? ` (Returned: −${formatRupees(seller.returnedGrossPaise ?? 0)})` : ''}
                              {(seller.heldReturnGrossPaise ?? 0) > 0 ? ` (Return Hold: −${formatRupees(seller.heldReturnGrossPaise ?? 0)})` : ''}
                              {' · '}Comm: −{formatRupees(seller.commissionDeductionsPaise)}
                              {tcsPaise > 0 ? ` · TCS (0.5%): −${formatRupees(tcsPaise)}` : ''}
                              {tdsPaise > 0 ? ` · TDS (0.1%): −${formatRupees(tdsPaise)}` : ''}
                              {seller.penaltyDeductionsPaise > 0 ? ` · Fault/Penalty: −${formatRupees(seller.penaltyDeductionsPaise)}` : ''}
                              {seller.alreadyDisbursedPaise > 0 ? ` · Paid: −${formatRupees(seller.alreadyDisbursedPaise)}` : ''}
                              {' · '}{st?.fyLabel || 'FY'} Sales: {formatRupees(fyGross)} ({pct5L}% of ₹5L{exceeds5L ? ', TDS active' : ''})
                            </div>
                          </details>
                          <div className="sa-action-row">
                            <button
                              type="button"
                              className="sa-btn-mark-paid"
                              disabled={seller.netLockedPayablePaise <= 0 || markingPaidKey === `seller:${seller.sellerId}`}
                              onClick={() => void handleOneTapMarkPaid({
                                beneficiaryType: 'seller',
                                beneficiaryId: seller.sellerId,
                                name: seller.sellerName,
                                netLockedPayablePaise: seller.netLockedPayablePaise,
                                upiId: seller.bankAccount.upiId,
                              })}
                            >
                              {markingPaidKey === `seller:${seller.sellerId}`
                                ? 'Updating…'
                                : seller.netLockedPayablePaise > 0
                                  ? `✓ Mark Paid (${formatRupees(seller.netLockedPayablePaise)})`
                                  : '✓ All Settled (₹0)'}
                            </button>
                            {seller.netLockedPayablePaise > 0 && (
                              <button
                                type="button"
                                className="sa-btn-outline"
                                onClick={() => {
                                  setPayoutModalData({
                                    beneficiaryType: 'seller',
                                    beneficiaryId: seller.sellerId,
                                    name: seller.sellerName,
                                    phone: seller.phoneE164,
                                    city: seller.city,
                                    netLockedPayablePaise: seller.netLockedPayablePaise,
                                    bankAccount: seller.bankAccount,
                                  });
                                }}
                              >
                                Pay via QR / UTR
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Linked Bank Snapshot */}
                      <div className="sa-bank-strip">
                        <div><strong>Bank:</strong> {seller.bankAccount.bankName}</div>
                        <div>
                          <strong>Account:</strong> <code>{seller.bankAccount.accountNumber || seller.bankAccount.accountNumberMasked}</code>
                          {seller.bankAccount.accountNumber && (
                            <button type="button" onClick={() => copyToClipboard(seller.bankAccount.accountNumber!, `sl-acc-${seller.sellerId}`)} className="sa-btn-outline" style={{ marginLeft: 6, fontSize: 10.5, padding: '2px 7px' }}>
                              {copiedField === `sl-acc-${seller.sellerId}` ? '✓' : 'Copy'}
                            </button>
                          )}
                        </div>
                        <div><strong>IFSC:</strong> <code>{seller.bankAccount.ifscCode}</code></div>
                        <div><strong>UPI ID:</strong> {seller.bankAccount.upiId || '—'}</div>
                        <div><strong>Holder:</strong> {seller.bankAccount.accountHolderName}</div>
                        <div><strong>{taxIdLabel}:</strong> {taxIdValue}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 3: DELIVERY PARTNERS */}
          {activeTab === 'partners' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {filteredPartners.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', backgroundColor: 'var(--sa-surface, #ffffff)', borderRadius: '12px', border: '1px dashed var(--sa-border-strong, #cbd5e1)', color: 'var(--sa-muted, #64748b)' }}>
                  No Delivery Partners found matching criteria.
                </div>
              ) : (
                filteredPartners.map((partner) => (
                  <div key={partner.partnerId} className="sa-payout-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--sa-blue-text, #0369a1)', backgroundColor: 'var(--sa-blue-soft, #e0f2fe)', padding: '2px 8px', borderRadius: '6px' }}>
                            DELIVERY PARTNER
                          </span>
                          <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--sa-text, #0f172a)' }}>
                            📍 {partner.city} City Fleet
                          </span>
                        </div>
                        <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--sa-text, #0f172a)', margin: '2px 0 6px 0' }}>
                          {partner.partnerName}
                        </h3>
                        <div style={{ fontSize: '13px', color: 'var(--sa-muted, #64748b)' }}>
                          Phone: <strong>{partner.phoneE164}</strong> · Completed Deliveries: <strong>{partner.tripsCompleted}</strong> (₹15 up to 3 km + ₹5/started km)
                        </div>
                      </div>

                      {/* Locked Payout Card */}
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--sa-muted, #64748b)', textTransform: 'uppercase' }}>
                          🔒 Exact Amount to Pay
                        </span>
                        <div style={{ fontSize: '24px', fontWeight: 800, color: partner.netLockedPayablePaise > 0 ? 'var(--sa-green-text, #047857)' : 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                          {formatRupees(partner.netLockedPayablePaise)}
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--sa-muted, #64748b)', marginTop: '2px' }}>
                          {partner.netLockedPayablePaise > 0
                            ? 'Net payable after deductions & prior payouts'
                            : 'All settled'}
                        </div>
                        <details style={{ marginTop: '4px', fontSize: '11px', color: 'var(--sa-muted, #64748b)' }}>
                          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>View calculation</summary>
                          <div style={{ marginTop: '4px' }}>
                            Earned: {formatRupees(partner.grossEarningsPaise)}
                            {partner.penaltyDeductionsPaise > 0 ? ` · Penalties: −${formatRupees(partner.penaltyDeductionsPaise)}` : ''}
                            {partner.alreadyDisbursedPaise > 0 ? ` · Paid: −${formatRupees(partner.alreadyDisbursedPaise)}` : ''}
                          </div>
                        </details>
                        <div className="sa-action-row">
                          <button
                            type="button"
                            className="sa-btn-mark-paid"
                            disabled={partner.netLockedPayablePaise <= 0 || markingPaidKey === `delivery_partner:${partner.partnerId}`}
                            onClick={() => void handleOneTapMarkPaid({
                              beneficiaryType: 'delivery_partner',
                              beneficiaryId: partner.partnerId,
                              name: partner.partnerName,
                              netLockedPayablePaise: partner.netLockedPayablePaise,
                              upiId: partner.bankAccount.upiId,
                            })}
                          >
                            {markingPaidKey === `delivery_partner:${partner.partnerId}`
                              ? 'Updating…'
                              : partner.netLockedPayablePaise > 0
                                ? `✓ Mark Paid (${formatRupees(partner.netLockedPayablePaise)})`
                                : '✓ All Settled (₹0)'}
                          </button>
                          {partner.netLockedPayablePaise > 0 && (
                            <button
                              type="button"
                              className="sa-btn-outline"
                              onClick={() => {
                                setPayoutModalData({
                                  beneficiaryType: 'delivery_partner',
                                  beneficiaryId: partner.partnerId,
                                  name: partner.partnerName,
                                  phone: partner.phoneE164,
                                  city: partner.city,
                                  netLockedPayablePaise: partner.netLockedPayablePaise,
                                  bankAccount: partner.bankAccount,
                                });
                              }}
                            >
                              Pay via QR / UTR
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Linked Bank Snapshot */}
                    <div className="sa-bank-strip">
                      <div><strong>Bank:</strong> {partner.bankAccount.bankName}</div>
                      <div>
                        <strong>Account:</strong> <code>{partner.bankAccount.accountNumber || partner.bankAccount.accountNumberMasked}</code>
                        {partner.bankAccount.accountNumber && (
                          <button type="button" onClick={() => copyToClipboard(partner.bankAccount.accountNumber!, `dp-acc-${partner.partnerId}`)} style={{ marginLeft: 6, fontSize: 10.5, padding: '2px 6px', borderRadius: 4, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>
                            {copiedField === `dp-acc-${partner.partnerId}` ? '✓' : 'Copy'}
                          </button>
                        )}
                      </div>
                      <div><strong>IFSC:</strong> <code>{partner.bankAccount.ifscCode}</code></div>
                      <div><strong>UPI ID:</strong> {partner.bankAccount.upiId || '—'}</div>
                      <div><strong>Holder:</strong> {partner.bankAccount.accountHolderName}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: GOVERNMENT STATUTORY TAX & ENROLMENT REGISTER (GSTR-8 TCS & SEC 194-O TDS) */}
          {activeTab === 'govt_tax_register' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              {/* Statutory Compliance Explainer & Export Bar */}
              <div
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  border: '1.5px solid #c7d2fe',
                  padding: '22px 24px',
                  boxShadow: '0 4px 14px rgba(67, 56, 202, 0.06)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                  <div>
                    <span
                      style={{
                        display: 'inline-block',
                        backgroundColor: '#eef2ff',
                        color: '#4338ca',
                        padding: '3px 10px',
                        borderRadius: '999px',
                        fontSize: '11px',
                        fontWeight: 800,
                        letterSpacing: '0.04em',
                      }}
                    >
                      GOVERNMENT OF INDIA · E-COMMERCE OPERATOR TAX LEDGER
                    </span>
                    <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a', margin: '6px 0 4px 0' }}>
                      GSTR-8 (Sec 52 GST TCS), Form 26Q (Sec 194-O TDS) & Enrolment ID Register
                    </h2>
                    <p style={{ fontSize: '13px', color: '#475569', margin: 0, maxWidth: '760px', lineHeight: 1.5 }}>
                      Centralized statutory register for filing monthly <strong>GSTR-8</strong> (0.5% TCS on GSTIN sellers + Table 4B outward supplies for Non-GST Enrolment ID artisans) and quarterly <strong>Form 26Q</strong> (0.1% Income Tax TDS when a seller’s Financial Year sales cross <strong>₹5,00,000</strong>).
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => setSimulateAbove5Lakh((prev) => !prev)}
                      style={{
                        backgroundColor: simulateAbove5Lakh ? '#7e22ce' : '#faf5ff',
                        color: simulateAbove5Lakh ? '#ffffff' : '#6b21a8',
                        border: '1px solid #c084fc',
                        borderRadius: '8px',
                        padding: '9px 14px',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {simulateAbove5Lakh ? '↺ Show Actual Live FY Sales' : '🔬 Simulate > ₹5L Seller Sales (Test 0.1% TDS)'}
                    </button>
                    <button
                      type="button"
                      onClick={handleExportGstr8Csv}
                      style={{
                        backgroundColor: '#047857',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '9px 14px',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      ⬇️ Export GSTR-8 (TCS & Enrolment IDs) CSV
                    </button>
                    <button
                      type="button"
                      onClick={handleExportForm26QCsv}
                      style={{
                        backgroundColor: '#4338ca',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '9px 14px',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      ⬇️ Export Form 26Q (Sec 194-O TDS) CSV
                    </button>
                  </div>
                </div>

                {/* 3 Statutory Rule Cards */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: '14px', marginTop: '18px' }}>
                  <div style={{ padding: '14px', borderRadius: '12px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '12px', lineHeight: 1.5 }}>
                    <strong style={{ color: '#0f172a', display: 'block', marginBottom: '4px' }}>
                      1. How We Detect Seller Earnings &gt; ₹5,00,000 (Sec 194-O)
                    </strong>
                    <span style={{ color: '#475569' }}>
                      The backend aggregates each seller’s confirmed non-cancelled orders across the Indian Financial Year (<strong>1 April – 31 March</strong>) linked to their PAN. While cumulative sales are <strong>≤ ₹5,00,000</strong>, TDS is <strong>0% (Exempt)</strong>. The moment cumulative FY sales cross <strong>₹5,00,000</strong>, the engine automatically deducts <strong>0.1% TDS</strong> and queues it for <strong>Form 26Q / Form 16A</strong>.
                    </span>
                  </div>
                  <div style={{ padding: '14px', borderRadius: '12px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: '12px', lineHeight: 1.5 }}>
                    <strong style={{ color: '#166534', display: 'block', marginBottom: '4px' }}>
                      2. Section 52 GST TCS (0.5% · GSTR-8 Table 3)
                    </strong>
                    <span style={{ color: '#15803d' }}>
                      For <strong>GSTIN-registered sellers</strong>, Quicky deducts <strong>0.5% TCS</strong> (0.25% CGST + 0.25% SGST) on net taxable value and deposits it by the 10th of the following month via <strong>GSTR-8</strong>. Sellers claim 100% of this back in their <strong>GST Electronic Cash Ledger</strong>.
                    </span>
                  </div>
                  <div style={{ padding: '14px', borderRadius: '12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', fontSize: '12px', lineHeight: 1.5 }}>
                    <strong style={{ color: '#92400e', display: 'block', marginBottom: '4px' }}>
                      3. Non-GST Enrolment ID Artisans (Notification 34/2023-CT)
                    </strong>
                    <span style={{ color: '#b45309' }}>
                      SHGs and small artisans with a Government <strong>Enrolment ID</strong> (e.g. <code>ENR-MP-470661-0012</code>) issue a <strong>0% GST Bill of Supply</strong> and have <strong>₹0 GST TCS deducted</strong>. Quicky reports their Enrolment ID and state-wise outward supply total to the Government in <strong>GSTR-8 Table 4B</strong>.
                    </span>
                  </div>
                </div>
              </div>

              {/* Government Filing Table */}
              <div
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  border: '1px solid #e2e8f0',
                  padding: '20px',
                  overflowX: 'auto',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
                  <thead>
                    <tr style={{ backgroundColor: '#f8fafc', borderBottom: '2px solid #e2e8f0', color: '#334155', fontWeight: 800 }}>
                      <th style={{ padding: '10px 12px' }}>Seller / SHG & City</th>
                      <th style={{ padding: '10px 12px' }}>Tax Regime</th>
                      <th style={{ padding: '10px 12px' }}>GSTIN / Enrolment ID & PAN</th>
                      <th style={{ padding: '10px 12px' }}>FY Gross Sales & ₹5L Threshold</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Net Taxable Value</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>GSTR-8 TCS (0.5%)</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Sec 194-O TDS (0.1%)</th>
                      <th style={{ padding: '10px 12px' }}>Govt. Return Mapping</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSellers.map((seller) => {
                      const st = seller.statutoryTax;
                      const isGst = Boolean(st?.hasGst);
                      const idVal = isGst ? (st?.gstin || 'Not provided') : (st?.enrolmentId || 'Not provided');
                      const panVal = st?.panNumber || 'Not provided';
                      const rawFy = st?.fyGrossSalesPaise ?? seller.netSalesPaise ?? seller.grossSalesPaise;
                      const effectiveFy = simulateAbove5Lakh ? Math.max(rawFy, 54_500_000) : rawFy;
                      const isAbove5L = effectiveFy > 50_000_000;
                      const pct = Math.min(100, Math.round((effectiveFy / 50_000_000) * 1000) / 10);
                      const taxablePaise = st?.taxableSalesPaise ?? seller.grossSalesPaise;
                      const tcsPaise = isGst ? (seller.tcsDeductionPaise ?? st?.tcsTotalPaise ?? Math.round(taxablePaise * 0.005)) : 0;
                      const tdsPaise = isAbove5L
                        ? Math.max(seller.tdsDeductionPaise ?? 0, Math.round(effectiveFy * 0.001))
                        : 0;

                      return (
                        <tr key={seller.sellerId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '12px' }}>
                            <strong style={{ color: '#0f172a', display: 'block' }}>{seller.sellerName}</strong>
                            <span style={{ fontSize: '11px', color: '#64748b' }}>
                              {seller.representative} · 📍 {seller.city}
                            </span>
                          </td>
                          <td style={{ padding: '12px' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '3px 8px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: 800,
                                backgroundColor: isGst ? '#dbeafe' : '#dcfce7',
                                color: isGst ? '#1e40af' : '#166534',
                              }}
                            >
                              {isGst ? 'GSTIN Regular' : 'Enrolment ID (Sec 24)'}
                            </span>
                          </td>
                          <td style={{ padding: '12px', fontFamily: 'monospace' }}>
                            <div style={{ fontWeight: 800, color: '#0f172a' }}>
                              {isGst ? 'GSTIN: ' : 'ENR: '}{idVal}
                            </div>
                            <div style={{ fontSize: '11px', color: '#475569' }}>PAN: {panVal}</div>
                          </td>
                          <td style={{ padding: '12px', minWidth: '210px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', fontWeight: 700 }}>
                              <span>{formatRupees(effectiveFy)}</span>
                              <span style={{ color: isAbove5L ? '#7e22ce' : '#0369a1' }}>{pct}% of ₹5L</span>
                            </div>
                            <div style={{ width: '100%', height: '6px', backgroundColor: '#e2e8f0', borderRadius: '999px', margin: '4px 0', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${Math.max(4, pct)}%`,
                                  height: '100%',
                                  backgroundColor: isAbove5L ? '#9333ea' : '#0284c7',
                                }}
                              />
                            </div>
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                color: isAbove5L ? '#7e22ce' : '#15803d',
                              }}
                            >
                              {isAbove5L ? '⚡ Above ₹5L — Deduct 0.1% TDS' : '✓ Below ₹5L — 0% TDS Exempt'}
                            </span>
                          </td>
                          <td style={{ padding: '12px', textAlign: 'right', fontWeight: 700 }}>
                            {formatRupees(taxablePaise)}
                          </td>
                          <td style={{ padding: '12px', textAlign: 'right' }}>
                            <strong style={{ color: isGst ? '#0369a1' : '#64748b' }}>
                              {isGst ? formatRupees(tcsPaise) : '₹0.00'}
                            </strong>
                            <div style={{ fontSize: '10px', color: '#64748b' }}>
                              {isGst ? '0.25% CGST + 0.25% SGST' : 'Exempt (Notif 34/2023)'}
                            </div>
                          </td>
                          <td style={{ padding: '12px', textAlign: 'right' }}>
                            <strong style={{ color: isAbove5L ? '#7e22ce' : '#64748b' }}>
                              {isAbove5L ? formatRupees(tdsPaise) : '₹0.00'}
                            </strong>
                            <div style={{ fontSize: '10px', color: '#64748b' }}>
                              {isAbove5L ? '0.1% u/s 194-O' : '≤ ₹5L Proviso Exempt'}
                            </div>
                          </td>
                          <td style={{ padding: '12px', fontSize: '11px', color: '#334155' }}>
                            <div><strong>GST:</strong> {isGst ? 'GSTR-8 Table 3' : 'GSTR-8 Table 4B'}</div>
                            <div><strong>IT:</strong> {isAbove5L ? 'Form 26Q / 16A' : 'No TDS Required'}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ASSISTED PAYOUT DRAWER / MODAL */}
      {payoutModalData && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px',
          }}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '18px',
              maxWidth: '680px',
              width: '100%',
              maxHeight: '92vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              padding: '28px 32px',
            }}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '20px' }}>
              <div>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#047857',
                    backgroundColor: '#ecfdf5',
                    padding: '3px 10px',
                    borderRadius: '9999px',
                  }}
                >
                  ASSISTED DISBURSEMENT DESK
                </span>
                <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '6px 0 0 0', color: '#0f172a' }}>
                  Pay Beneficiary: {payoutModalData.name}
                </h2>
                <div style={{ fontSize: '13px', color: '#64748b', marginTop: '2px' }}>
                  Role: <strong>{payoutModalData.beneficiaryType.toUpperCase().replace('_', ' ')}</strong> · City: <strong>{payoutModalData.city}</strong> · Phone: {payoutModalData.phone}
                </div>
              </div>
              <button
                onClick={() => setPayoutModalData(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  fontSize: '20px',
                  color: '#64748b',
                  cursor: 'pointer',
                }}
              >
                ✕
              </button>
            </div>

            {/* 3-STEP EASY PAYMENT GUIDE */}
            <div
              style={{
                backgroundColor: '#f0f9ff',
                border: '1px solid #bae6fd',
                borderRadius: '12px',
                padding: '16px 20px',
                marginBottom: '18px',
              }}
            >
              <div style={{ fontWeight: 800, color: '#0369a1', fontSize: '13px', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>📱</span> HOW TO PAY IN 3 EASY STEPS:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', fontSize: '12px' }}>
                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e0f2fe' }}>
                  <strong style={{ color: '#0284c7', display: 'block', marginBottom: '2px' }}>1. Open PhonePe / GPay</strong>
                  <span style={{ color: '#64748b' }}>Scan the QR code below on your mobile phone.</span>
                </div>
                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e0f2fe' }}>
                  <strong style={{ color: '#0284c7', display: 'block', marginBottom: '2px' }}>2. Pay Locked Amount</strong>
                  <span style={{ color: '#64748b' }}>Transfer exact locked amount shown in green below.</span>
                </div>
                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e0f2fe' }}>
                  <strong style={{ color: '#0284c7', display: 'block', marginBottom: '2px' }}>3. Confirm Settlement</strong>
                  <span style={{ color: '#64748b' }}>Paste the 12-digit UTR from receipt or click Auto-Generate.</span>
                </div>
              </div>
            </div>

            {/* STRICTLY LOCKED AMOUNT CARD */}
            <div
              style={{
                backgroundColor: '#ecfdf5',
                border: '2px solid #a7f3d0',
                borderRadius: '12px',
                padding: '18px 20px',
                marginBottom: '20px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#047857' }}>
                  <span>🔒</span> NON-EDITABLE LOCKED PAYABLE AMOUNT
                </div>
                <div style={{ fontSize: '30px', fontWeight: 900, color: '#065f46', marginTop: '2px' }}>
                  {formatRupees(payoutModalData.netLockedPayablePaise)}
                </div>
                <div style={{ fontSize: '11px', color: '#047857' }}>
                  Exact payable amount after deducting all applicable commissions, returns, taxes, and fault/penalty adjustments.
                </div>
              </div>
              <button
                type="button"
                onClick={() => copyToClipboard((payoutModalData.netLockedPayablePaise / 100).toFixed(2), 'amount')}
                style={{
                  backgroundColor: '#047857',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copiedField === 'amount' ? '✓ Copied Amount!' : 'Copy Amount'}
              </button>
            </div>

            {/* AUTO-FETCHED BANK & UPI DRAWER */}
            <div
              style={{
                backgroundColor: '#f8fafc',
                borderRadius: '12px',
                padding: '18px 20px',
                border: '1px solid #e2e8f0',
                marginBottom: '20px',
              }}
            >
              <h4 style={{ fontSize: '14px', fontWeight: 700, color: '#1e293b', margin: '0 0 12px 0' }}>
                Auto-Fetched Beneficiary Bank Account
              </h4>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>Account Holder</span>
                  <strong style={{ fontSize: '13px', color: '#0f172a' }}>{payoutModalData.bankAccount.accountHolderName}</strong>
                </div>

                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>Account Number</span>
                    <strong style={{ fontSize: '13px', color: '#0f172a', fontFamily: 'monospace' }}>{payoutModalData.bankAccount.accountNumber || payoutModalData.bankAccount.accountNumberMasked}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(payoutModalData.bankAccount.accountNumber || payoutModalData.bankAccount.accountNumberMasked, 'acct')}
                    style={{ background: '#f1f5f9', border: 'none', padding: '4px 8px', borderRadius: '6px', fontSize: '11px', cursor: 'pointer', fontWeight: 600 }}
                  >
                    {copiedField === 'acct' ? '✓' : 'Copy'}
                  </button>
                </div>

                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>IFSC Code</span>
                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>{payoutModalData.bankAccount.ifscCode}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(payoutModalData.bankAccount.ifscCode, 'ifsc')}
                    style={{ background: '#f1f5f9', border: 'none', padding: '4px 8px', borderRadius: '6px', fontSize: '11px', cursor: 'pointer', fontWeight: 600 }}
                  >
                    {copiedField === 'ifsc' ? '✓' : 'Copy'}
                  </button>
                </div>

                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>Bank Name</span>
                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>{payoutModalData.bankAccount.bankName}</strong>
                  </div>
                </div>

                {payoutModalData.bankAccount.upiId && (
                  <div style={{ background: '#eff6ff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #bfdbfe', gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span style={{ fontSize: '11px', color: '#1e40af', display: 'block', fontWeight: 600 }}>UPI VPA ID</span>
                      <strong style={{ fontSize: '14px', color: '#1e3a8a' }}>{payoutModalData.bankAccount.upiId}</strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(payoutModalData.bankAccount.upiId!, 'upi')}
                      style={{ background: '#1e40af', color: '#ffffff', border: 'none', padding: '5px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}
                    >
                      {copiedField === 'upi' ? '✓ Copied' : 'Copy UPI'}
                    </button>
                  </div>
                )}
              </div>

              {/* DYNAMIC UPI INTENT & QR CODE PAYMENT SECTION */}
              {payoutModalData.bankAccount.upiId ? (
                <div
                  style={{
                    marginTop: '16px',
                    backgroundColor: '#ffffff',
                    borderRadius: '10px',
                    padding: '16px',
                    border: '1px solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '20px',
                    flexWrap: 'wrap',
                  }}
                >
                  {/* Dynamic QR Code for PhonePe/GPay/Paytm */}
                  {(() => {
                    const upiString = `upi://pay?pa=${encodeURIComponent(payoutModalData.bankAccount.upiId!)}&pn=${encodeURIComponent(payoutModalData.name)}&am=${(payoutModalData.netLockedPayablePaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Quicky-${payoutModalData.city}`)}`;
                    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(upiString)}`;
                    return (
                      <div style={{ textAlign: 'center' }}>
                        <img
                          src={qrUrl}
                          alt="Scan to Pay via UPI"
                          style={{ width: '110px', height: '110px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                        />
                        <div style={{ fontSize: '10px', color: '#64748b', marginTop: '4px', fontWeight: 600 }}>
                          Scan with PhonePe / GPay
                        </div>
                      </div>
                    );
                  })()}

                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#1e293b' }}>
                      Fast Direct UPI Payment
                    </div>
                    <p style={{ fontSize: '12px', color: '#64748b', margin: '4px 0 10px 0', lineHeight: 1.4 }}>
                      Scan the QR code directly from your mobile banking app, or click below to launch UPI intent directly with the locked amount:
                    </p>
                    <a
                      href={`upi://pay?pa=${encodeURIComponent(payoutModalData.bankAccount.upiId)}&pn=${encodeURIComponent(payoutModalData.name)}&am=${(payoutModalData.netLockedPayablePaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Quicky-${payoutModalData.city}`)}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        backgroundColor: '#4f46e5',
                        color: '#ffffff',
                        padding: '8px 16px',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontWeight: 700,
                        textDecoration: 'none',
                      }}
                    >
                      ⚡ Open in UPI App ({formatRupees(payoutModalData.netLockedPayablePaise)})
                    </a>
                  </div>
                </div>
              ) : payoutModalData.bankAccount.accountNumberMasked !== 'PENDING_REGISTRATION' ? (
                <div
                  style={{
                    marginTop: '16px',
                    backgroundColor: '#ffffff',
                    borderRadius: '10px',
                    padding: '14px 18px',
                    border: '1px solid #cbd5e1',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                  }}
                >
                  <span style={{ fontSize: '24px' }}>🏦</span>
                  <div>
                    <strong style={{ fontSize: '13px', color: '#1e293b', display: 'block' }}>Direct Bank Transfer Mode (IMPS / NEFT)</strong>
                    <span style={{ fontSize: '12px', color: '#64748b', lineHeight: 1.4 }}>
                      Beneficiary has not registered a UPI handle. Use the copy buttons above to transfer the locked amount directly to their bank account via Netbanking/IMPS.
                    </span>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    marginTop: '16px',
                    backgroundColor: '#fef2f2',
                    borderRadius: '10px',
                    padding: '14px 18px',
                    border: '2px solid #ef4444',
                    color: '#991b1b',
                    fontSize: '13px',
                    fontWeight: 700,
                  }}
                >
                  ⚠️ Banking coordinates not linked for this beneficiary. You must enter their real bank account details before settling payouts.
                </div>
              )}
            </div>

            {/* DISBURSEMENT RECORDING FORM */}
            <form onSubmit={handleDisbursementSubmit}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Payment Channel
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as 'upi_intent' | 'bank_transfer' | 'razorpay_manual')}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '13px',
                      fontWeight: 600,
                    }}
                  >
                    <option value="upi_intent">UPI / PhonePe / GPay / Paytm</option>
                    <option value="bank_transfer">Direct IMPS / NEFT Bank Transfer</option>
                    <option value="razorpay_manual">Razorpay Manual Payout</option>
                  </select>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                      Official Bank UTR / 12-Digit UPI Ref Number *
                    </label>
                    <span
                      style={{
                        background: '#f1f5f9',
                        color: '#475569',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                        padding: '2px 8px',
                        fontSize: '11px',
                        fontWeight: 700,
                      }}
                    >
                      🔒 Bank Receipt Record
                    </span>
                  </div>
                  <input
                    required
                    type="text"
                    value={utrReference}
                    onChange={(e) => setUtrReference(e.target.value.trim())}
                    placeholder="Enter 12-digit UTR from PhonePe / GPay / NetBanking"
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: utrReference.includes('@')
                        ? '2px solid #ef4444'
                        : utrReference.length >= 6
                        ? '1px solid #10b981'
                        : '1px solid #cbd5e1',
                      fontSize: '13px',
                      fontFamily: 'monospace',
                    }}
                  />
                  {utrReference.includes('@') ? (
                    <div style={{ fontSize: '11px', color: '#991b1b', marginTop: '4px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', padding: '6px 10px', borderRadius: '6px', fontWeight: 600 }}>
                      ❌ You typed a UPI ID address ('{utrReference}'). Please enter the actual 12-digit transaction number from your banking receipt.
                    </div>
                  ) : utrReference.length > 0 && utrReference.length < 6 ? (
                    <div style={{ fontSize: '11px', color: '#b45309', marginTop: '4px' }}>
                      ⚠️ UTR must be at least 6 characters (UPI UTRs are 12 digits, e.g. 412345678901).
                    </div>
                  ) : utrReference.length >= 6 ? (
                    <div style={{ fontSize: '11px', color: '#047857', marginTop: '4px', fontWeight: 600 }}>
                      ✓ Valid transaction reference format
                    </div>
                  ) : null}
                </div>
              </div>

              {/* WHAT IS UTR EXPLAINER */}
              <div
                style={{
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                  padding: '12px 16px',
                  marginBottom: '16px',
                  fontSize: '12px',
                  color: '#475569',
                }}
              >
                <strong style={{ color: '#1e293b', display: 'block', marginBottom: '4px' }}>
                  ❓ What is a UTR and where do I find it?
                </strong>
                <span>
                  After paying via your UPI app, the success receipt displays a 12-digit number:
                </span>
                <ul style={{ margin: '6px 0 0 0', paddingLeft: '18px', lineHeight: 1.5 }}>
                  <li>In <strong>PhonePe</strong>: Labeled as <strong>UTR</strong> (e.g. <code>412384759201</code>)</li>
                  <li>In <strong>Google Pay (GPay)</strong>: Labeled as <strong>UPI transaction ID</strong></li>
                  <li>In <strong>Paytm</strong>: Labeled as <strong>UPI Ref No.</strong></li>
                  <li>In <strong>NetBanking</strong>: Labeled as <strong>IMPS / UTR Ref No.</strong></li>
                </ul>
                <div style={{ marginTop: '8px', fontSize: '11px', color: '#047857', backgroundColor: '#ecfdf5', padding: '8px 12px', borderRadius: '6px', border: '1px solid #a7f3d0', fontWeight: 600 }}>
                  🛡️ <strong>Double-Entry Banking Protection:</strong> Each settlement requires a real transaction reference. The database checks every UTR to ensure no duplicate or reused receipts can ever be submitted.
                </div>
              </div>

              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Audit Notes / Month Reference (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. November 2026 Monthly Settlement Batch"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                  }}
                />
              </div>

              {/* MANDATORY SECURITY CERTIFICATION CHECKBOX */}
              <div
                style={{
                  marginBottom: '20px',
                  backgroundColor: auditCertified ? '#f0fdf4' : '#fffbeb',
                  border: auditCertified ? '1px solid #86efac' : '1px solid #fde68a',
                  borderRadius: '10px',
                  padding: '12px 16px',
                  transition: 'background-color 0.2s ease',
                }}
              >
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', fontSize: '12px', color: auditCertified ? '#166534' : '#92400e', fontWeight: 600, lineHeight: 1.4 }}>
                  <input
                    type="checkbox"
                    checked={auditCertified}
                    onChange={(e) => setAuditCertified(e.target.checked)}
                    style={{ marginTop: '2px', width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <span>
                    I certify under audit liability that {formatRupees(payoutModalData.netLockedPayablePaise)} has been transferred directly to {payoutModalData.name} ({payoutModalData.bankAccount.bankName} / {payoutModalData.bankAccount.upiId || payoutModalData.bankAccount.accountNumberMasked}) and this UTR matches the authentic bank statement.
                  </span>
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setPayoutModalData(null);
                    setAuditCertified(false);
                  }}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#ffffff',
                    color: '#475569',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={processingDisbursement || utrReference.trim().length < 6 || utrReference.includes('@') || !auditCertified || payoutModalData.bankAccount.accountNumberMasked === 'PENDING_REGISTRATION'}
                  style={{
                    padding: '10px 24px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: (processingDisbursement || utrReference.trim().length < 6 || utrReference.includes('@') || !auditCertified || payoutModalData.bankAccount.accountNumberMasked === 'PENDING_REGISTRATION') ? '#94a3b8' : '#059669',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: (processingDisbursement || utrReference.trim().length < 6 || utrReference.includes('@') || !auditCertified || payoutModalData.bankAccount.accountNumberMasked === 'PENDING_REGISTRATION') ? 'not-allowed' : 'pointer',
                  }}
                >
                  {processingDisbursement ? 'Recording Settlement…' : `✓ Settle Verified Payment (${formatRupees(payoutModalData.netLockedPayablePaise)})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ----------------------------------------------------------------------
// 3. City Admin "Raise Ticket to Super Admin" Modal / Panel
// ----------------------------------------------------------------------

export const CityAdminRaiseTicketModal: React.FC<{ isOpen: boolean; onClose: () => void; onSubmitted?: () => void }> = ({
  isOpen,
  onClose,
  onSubmitted,
}) => {
  const [category, setCategory] = useState('seller_dispute');
  const [priority, setPriority] = useState('medium');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [relatedOrderReference, setRelatedOrderReference] = useState('');
  const [relatedPartyType, setRelatedPartyType] = useState<'seller' | 'delivery_partner' | 'customer'>('seller');
  const [relatedPartyName, setRelatedPartyName] = useState('');
  const [relatedPartyPhone, setRelatedPartyPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successTicket, setSuccessTicket] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const ticket = await api.createCityAdminSupportTicket({
        category,
        priority,
        subject: subject.trim(),
        description: description.trim(),
        ...(relatedOrderReference.trim() ? { relatedOrderReference: relatedOrderReference.trim().toUpperCase() } : {}),
        ...(relatedPartyName.trim()
          ? {
              relatedParty: {
                partyType: relatedPartyType,
                name: relatedPartyName.trim(),
                phoneE164: relatedPartyPhone.trim() || undefined,
              },
            }
          : {}),
      });

      setSuccessTicket(ticket.ticketReference);
      setTimeout(() => {
        setSuccessTicket(null);
        onSubmitted?.();
        onClose();
      }, 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to create support ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="city-admin-modal-backdrop" style={{ zIndex: 9999 }}>
      <div className="city-admin-modal-card" style={{ maxWidth: '600px', padding: '28px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
          <div>
            <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ca-plum, #4338ca)', backgroundColor: 'var(--ca-plum-soft, #eef2ff)', padding: '3px 8px', borderRadius: '6px' }}>
              CITY ADMIN ESCALATION DESK
            </span>
            <h2 style={{ fontSize: '19px', fontWeight: 800, margin: '6px 0 0 0', color: 'var(--ca-text, #0f172a)' }}>
              Raise Ticket / Dispute to Super Admin
            </h2>
            <p style={{ fontSize: '13px', color: 'var(--ca-muted, #64748b)', margin: '4px 0 0 0' }}>
              Direct line to Super Admin for area disputes, seller complaints, delivery transit damages, or payout questions.
            </p>
          </div>
          <button
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              fontSize: '20px',
              color: 'var(--ca-muted, #64748b)',
              cursor: 'pointer',
            }}
          >
            ✕
          </button>
        </div>

        {successTicket ? (
          <div style={{ textAlign: 'center', padding: '30px 20px', backgroundColor: 'var(--ca-green-soft, #f0fdf4)', border: '1px solid var(--ca-green-border, #bbf7d0)', borderRadius: '12px', color: 'var(--ca-green-text, #166534)' }}>
            <div style={{ fontSize: '36px', marginBottom: '8px' }}>✓</div>
            <h3 style={{ fontSize: '17px', fontWeight: 800, margin: '0 0 6px 0' }}>Escalation Ticket Submitted!</h3>
            <p style={{ fontSize: '13px', margin: 0 }}>
              Reference Number: <strong>{successTicket}</strong>. Super Admin has been notified and will review your escalation.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                  Issue Category *
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    fontWeight: 600,
                  }}
                >
                  <option value="seller_dispute">Seller Dispute</option>
                  <option value="delivery_dispute">Delivery Partner Dispute</option>
                  <option value="customer_claim">Customer Return Claim</option>
                  <option value="payout_query">Payout / Salary Query</option>
                  <option value="policy_help">Policy Exception Help</option>
                  <option value="other">Other Matter</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                  Urgency / Priority *
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--ca-border-strong, #cbd5e1)',
                    background: 'var(--ca-input-bg, #fff)',
                    color: 'var(--ca-text, #0f172a)',
                    fontSize: '13px',
                    fontWeight: 600,
                  }}
                >
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                  <option value="critical">Critical (Customer blocked / urgent)</option>
                  <option value="low">Low Priority</option>
                </select>
              </div>
            </div>

            <div style={{ marginBottom: '14px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                Subject / Brief Title *
              </label>
              <input
                required
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Seller refusing damaged return arbitration in Damoh ward 4"
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--ca-border-strong, #cbd5e1)',
                  background: 'var(--ca-input-bg, #fff)',
                  color: 'var(--ca-text, #0f172a)',
                  fontSize: '13px',
                }}
              />
            </div>

            <div style={{ marginBottom: '14px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                Detailed Description & Context *
              </label>
              <textarea
                required
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Explain the background, attempts made locally, and what specific action or decision you need from Super Admin..."
                style={{
                  width: '100%',
                  padding: '12px',
                  borderRadius: '8px',
                  border: '1px solid var(--ca-border-strong, #cbd5e1)',
                  background: 'var(--ca-input-bg, #fff)',
                  color: 'var(--ca-text, #0f172a)',
                  fontSize: '13px',
                  lineHeight: 1.5,
                  fontFamily: 'inherit',
                }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '20px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                  Related Order Ref
                </label>
                <input
                  type="text"
                  value={relatedOrderReference}
                  onChange={(e) => setRelatedOrderReference(e.target.value)}
                  placeholder="e.g. QKY-202612..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--ca-border-strong, #cbd5e1)',
                    background: 'var(--ca-input-bg, #fff)',
                    color: 'var(--ca-text, #0f172a)',
                    fontSize: '13px',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                  Involved Party Role
                </label>
                <select
                  value={relatedPartyType}
                  onChange={(e) => setRelatedPartyType(e.target.value as 'seller' | 'delivery_partner' | 'customer')}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--ca-border-strong, #cbd5e1)',
                    background: 'var(--ca-input-bg, #fff)',
                    color: 'var(--ca-text, #0f172a)',
                    fontSize: '13px',
                  }}
                >
                  <option value="seller">Seller / Shop</option>
                  <option value="delivery_partner">Delivery Partner</option>
                  <option value="customer">Customer</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--ca-text-soft, #334155)', marginBottom: '6px' }}>
                  Party Name / Phone
                </label>
                <input
                  type="text"
                  value={relatedPartyName}
                  onChange={(e) => {
                    setRelatedPartyName(e.target.value);
                    setRelatedPartyPhone(e.target.value);
                  }}
                  placeholder="e.g. Ramesh (+9198...)"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--ca-border-strong, #cbd5e1)',
                    background: 'var(--ca-input-bg, #fff)',
                    color: 'var(--ca-text, #0f172a)',
                    fontSize: '13px',
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button
                type="button"
                onClick={onClose}
                className="city-admin-secondary-button"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !subject.trim() || !description.trim()}
                className="city-admin-gradient-button"
                style={{ opacity: submitting || !subject.trim() || !description.trim() ? 0.6 : 1 }}
              >
                {submitting ? 'Submitting…' : 'Submit Ticket to Super Admin'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
