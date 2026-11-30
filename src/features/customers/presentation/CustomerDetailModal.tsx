import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  X,
  MapPin,
  CheckCircle,
  ShieldAlert,
  Eye,
  AlertCircle,
  Send,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { customerRepository } from '../data/customerRepository';
import { updateCustomerStatusInCache } from '../utils/customerCache';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { VerificationBadge } from '../../../shared/components/VerificationBadge/VerificationBadge';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { RequiredIndicator } from '../../../components/common/RequiredIndicator';
import { formatCurrencyINR } from '../../../shared/formatters/currency';
import { formatRegistrationDateIST } from '../../../shared/formatters/dateTime';
import { PermissionGate } from '../../../core/rbac/PermissionGate';
import { PERMISSIONS } from '../../../core/rbac/permissions';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';


const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English (Standard)',
  hi: 'Hindi',
  te: 'Telugu',
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  bn: 'Bengali',
  gu: 'Gujarati',
  pa: 'Punjabi',
  ur: 'Urdu',
  or: 'Odia',
};

interface CustomerDetailModalProps {
  customerId: string;
  onClose: () => void;
  onStatusChanged?: () => void;
  readOnly?: boolean;
}

export const CustomerDetailModal: React.FC<CustomerDetailModalProps> = ({
  customerId,
  onClose,
  onStatusChanged,
  readOnly = false,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'profile' | 'bookings' | 'complaints' | 'notes'>('profile');
  const [isSuspendOpen, setIsSuspendOpen] = useState(false);
  const [isActivateOpen, setIsActivateOpen] = useState(false);
  const [isVerifyDialogOpen, setIsVerifyDialogOpen] = useState(false);
  const [targetVerificationStatus, setTargetVerificationStatus] = useState<'PENDING' | 'VERIFIED'>('VERIFIED');
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Global reference-counted modal scroll lock
  useBodyScrollLock(true);

  // PII Reveal State
  const [isRevealDialogOpen, setIsRevealDialogOpen] = useState(false);
  const [revealReason, setRevealReason] = useState('');
  const [revealedPII, setRevealedPII] = useState<{ phone: string; email: string } | null>(null);
  const [isRevealing, setIsRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  // New Note State
  const [newNoteText, setNewNoteText] = useState('');
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const { data: customer, isLoading, refetch } = useQuery({
    queryKey: ['customers', 'detail', customerId],
    queryFn: () => customerRepository.getCustomerById(customerId),
  });

  const handleSuspendConfirm = async (remarks?: string) => {
    try {
      setIsActionLoading(true);
      setActionError(null);
      await customerRepository.suspendCustomer(customerId, remarks || 'Operational account suspension');
      setIsSuspendOpen(false);
      await refetch();
      updateCustomerStatusInCache(queryClient, customerId, 'SUSPENDED');
      onStatusChanged?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to suspend customer account.';
      setActionError(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleReactivateConfirm = async () => {
    try {
      setIsActionLoading(true);
      setActionError(null);
      await customerRepository.reactivateCustomer(customerId);
      setIsActivateOpen(false);
      await refetch();
      updateCustomerStatusInCache(queryClient, customerId, 'ACTIVE');
      onStatusChanged?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to activate customer account.';
      setActionError(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleVerificationConfirm = async (remarks?: string) => {
    try {
      setIsActionLoading(true);
      setActionError(null);
      await customerRepository.updateCustomerVerificationStatus(
        customerId,
        targetVerificationStatus,
        remarks?.trim() || undefined
      );
      setIsVerifyDialogOpen(false);
      await refetch();
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      onStatusChanged?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update customer verification status.';
      setActionError(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleRevealPIIConfirm = async () => {
    if (!revealReason.trim() || revealReason.trim().length < 5) {
      setRevealError('A detailed operational rationale is mandatory (minimum 5 characters).');
      return;
    }
    try {
      setIsRevealing(true);
      setRevealError(null);
      const res = await customerRepository.revealPII(customerId, revealReason.trim());
      setRevealedPII(res);
      setIsRevealDialogOpen(false);
      setRevealReason('');
      await refetch();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to retrieve unmasked contact from backend.';
      setRevealError(msg);
    } finally {
      setIsRevealing(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteText.trim() || newNoteText.trim().length < 3) {
      setNoteError('Note must be at least 3 characters.');
      return;
    }

    try {
      setIsSavingNote(true);
      setNoteError(null);
      await customerRepository.addCustomerNote(customerId, newNoteText.trim());
      setNewNoteText('');
      await refetch();
      queryClient.invalidateQueries({ queryKey: ['customers', 'detail', customerId] });
      queryClient.invalidateQueries({ queryKey: ['customers', 'list'] });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to persist operational note.';
      setNoteError(msg);
    } finally {
      setIsSavingNote(false);
    }
  };

  if (isLoading) {
    return (
      <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
        <div style={{ backgroundColor: 'var(--color-bg-surface)', padding: 'var(--space-8)', borderRadius: 'var(--radius-lg)' }}>
          <LoadingSpinner message="Loading customer dossier..." />
        </div>
      </div>
    );
  }

  if (!customer) {
    return null;
  }

  const effectivePhone = revealedPII?.phone || customer.unmaskedPhone || customer.phone || customer.maskedPhone;
  const effectiveEmail = revealedPII?.email || customer.unmaskedEmail || customer.email || customer.maskedEmail;
  const isPIIRevealed = Boolean(revealedPII || (customer.unmaskedEmail && !customer.unmaskedEmail.includes('*')) || (customer.email && !customer.email.includes('*')));

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-modal-title"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 'var(--space-4)',
        overscrollBehavior: 'contain',
      }}
      onClick={onClose}
    >
      <div
        className="modal-content"
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderRadius: 'var(--radius-xl)',
          boxShadow: 'var(--shadow-xl)',
          width: '100%',
          maxWidth: '840px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          border: '1px solid var(--color-border-subtle)',
          overscrollBehavior: 'contain',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="modal-header-container"
          style={{
            padding: 'var(--space-4) var(--space-6)',
            borderBottom: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-subtle)',
          }}
        >
          <div className="modal-header-content">
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <h2 id="customer-modal-title" style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-text-primary)', margin: 0, wordBreak: 'break-word' }}>
                {customer.name}
              </h2>
              <StatusBadge status={customer.status} />
              <VerificationBadge
                isFullyVerified={customer.verificationStatus === 'VERIFIED'}
                status={customer.verificationStatus || 'PENDING'}
              />
            </div>
            <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-accent)', fontFamily: 'monospace', fontWeight: 600, wordBreak: 'break-all' }}>
              {customer.id} • Registered {formatRegistrationDateIST(customer.registeredDate)}
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Close dossier"
            title="Close dossier"
            className="modal-close-btn"
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-subtle)',
            padding: '0 var(--space-6)',
            overflowX: 'auto',
            flexShrink: 0,
          }}
        >
          {[
            { key: 'profile', label: '1. Profile & Household' },
            { key: 'bookings', label: `2. Bookings & History (${customer.bookings?.length || 0})` },
            { key: 'complaints', label: `3. Support & Complaints (${customer.complaints?.length || customer.openGrievances || 0})` },
            { key: 'notes', label: `4. Operational Notes (${customer.notes?.length || 0})` },
          ].map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key as typeof activeTab)}
                style={{
                  padding: '12px 16px',
                  background: 'none',
                  border: 'none',
                  borderBottom: isActive ? '3px solid var(--color-primary)' : '3px solid transparent',
                  color: isActive ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                  fontWeight: isActive ? 700 : 500,
                  fontSize: 'var(--font-size-xs)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'all 0.15s ease',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div
          className="modal-scrollable-body"
          style={{
            padding: 'var(--space-6)',
            overflowY: 'auto',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-6)',
            overscrollBehavior: 'contain',
          }}
        >
          {/* TAB 1: PROFILE & OVERVIEW */}
          {activeTab === 'profile' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
              {/* Quick Metrics */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: 'var(--space-3)',
                }}
              >
                <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border-subtle)' }}>
                  <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)' }}>Total Bookings</div>
                  <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 700, color: 'var(--color-text-primary)' }}>{customer.totalBookings}</div>
                </div>
                <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border-subtle)' }}>
                  <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)' }}>Active Service</div>
                  <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 700, color: 'var(--color-accent)' }}>{customer.activeBookings}</div>
                </div>
                <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border-subtle)' }}>
                  <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)' }}>Total Platform Spend</div>
                  <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 700, color: 'var(--color-text-primary)' }}>{formatCurrencyINR(customer.totalSpendINR)}</div>
                </div>
                <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border-subtle)' }}>
                  <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)' }}>Open Grievances</div>
                  <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 700, color: customer.openGrievances > 0 ? 'var(--color-status-danger-text)' : 'var(--color-status-success-text)' }}>
                    {customer.openGrievances}
                  </div>
                </div>
              </div>

              {/* Contact & Address Section */}
              <div
                style={{
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-lg)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  border: '1px solid var(--color-border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-3)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                    Household Contact & Locality Details
                  </h3>
                  <PermissionGate permission={PERMISSIONS.CUSTOMERS_MANAGE}>
                    {!isPIIRevealed ? (
                      <button
                        onClick={() => setIsRevealDialogOpen(true)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--color-surface)',
                          border: '1px solid var(--color-border-subtle)',
                          color: 'var(--color-accent)',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Eye size={12} />
                        <span>Reveal Contact Details</span>
                      </button>
                    ) : (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: 'var(--color-status-success-text)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <ShieldCheck size={12} />
                        <span>Verified Unmasked Contact</span>
                      </span>
                    )}
                  </PermissionGate>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
                  <div>
                    <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', display: 'block' }}>Phone Number:</span>
                    <MaskedPhoneText
                      phone={effectivePhone}
                      unmaskedPhone={revealedPII?.phone || customer.unmaskedPhone || (customer.phone && !customer.phone.includes('*') ? customer.phone : undefined)}
                      entityId={customer.id}
                      entityType="customer"
                      allowReveal={true}
                      textStyle={{ fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'monospace' }}
                      initialRevealed={Boolean(revealedPII?.phone || customer.unmaskedPhone)}
                    />
                  </div>
                  <div>
                    <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', display: 'block' }}>Email Address:</span>
                    <span style={{ fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'monospace' }}>
                      {effectiveEmail}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 'var(--space-4)', paddingTop: 'var(--space-2)', borderTop: '1px solid var(--color-border-subtle)' }}>
                  <div>
                    <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '2px' }}>
                      <MapPin size={13} /> Registered Locality & Address:
                    </span>
                    <span style={{ color: 'var(--color-text-primary)', fontWeight: 500, fontSize: 'var(--font-size-sm)' }}>
                      {customer.fullAddress} ({customer.locality} Cluster)
                    </span>
                  </div>
                  <div>
                    <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', display: 'block', marginBottom: '2px' }}>
                      Preferred Communication:
                    </span>
                    <span style={{ color: 'var(--color-text-primary)', fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                      {(customer.preferredLanguage && (LANGUAGE_LABELS[customer.preferredLanguage.toLowerCase()] || customer.preferredLanguage)) || 'English (Standard)'}
                    </span>
                  </div>
                </div>

                {customer.addresses && customer.addresses.length > 0 && (
                  <div style={{ paddingTop: 'var(--space-2)', borderTop: '1px solid var(--color-border-subtle)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <MapPin size={12} /> Saved Household Addresses ({customer.addresses.length}):
                    </span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '8px' }}>
                      {customer.addresses.map((addr) => (
                        <div
                          key={addr.id}
                          style={{
                            padding: '8px 10px',
                            backgroundColor: 'var(--color-bg-surface)',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--color-border-subtle)',
                            fontSize: '11px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                              {addr.label || 'Household'}
                            </span>
                            {addr.isDefault && (
                              <span style={{ fontSize: '9px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', backgroundColor: 'var(--color-status-info-bg)', color: 'var(--color-status-info-text)' }}>
                                DEFAULT
                              </span>
                            )}
                          </div>
                          <div style={{ color: 'var(--color-text-secondary)', lineHeight: 1.3 }}>
                            {[addr.line, addr.line2, addr.area, addr.city, addr.pincode].filter(Boolean).join(', ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Historical Service Engagements & Requests preview in Profile tab */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-3)' }}>
                  <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                    Historical Service Engagements & Requests
                  </h3>
                  <button
                    onClick={() => setActiveTab('bookings')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--color-primary)',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    View All ({customer.bookings.length}) <ExternalLink size={12} />
                  </button>
                </div>
                <div style={{ border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                    <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>
                        <th style={{ padding: '8px 12px' }}>Booking Ref</th>
                        <th style={{ padding: '8px 12px' }}>Service Category</th>
                        <th style={{ padding: '8px 12px' }}>Assigned Domestic Worker</th>
                        <th style={{ padding: '8px 12px' }}>Operational Status</th>
                        <th style={{ padding: '8px 12px' }}>Timeline</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customer.bookings.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', padding: 'var(--space-6)', color: 'var(--color-text-muted)' }}>
                            No booking engagements on record for this customer.
                          </td>
                        </tr>
                      ) : (
                        customer.bookings.slice(0, 5).map((b) => (
                          <tr
                            key={b.bookingId}
                            tabIndex={0}
                            role="button"
                            aria-label={`View booking ${b.bookingId}`}
                            className="clickable-table-row"
                            onClick={() => {
                              onClose();
                              navigate('/bookings');
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onClose();
                                navigate('/bookings');
                              }
                            }}
                            style={{ borderBottom: '1px solid var(--color-border-subtle)', cursor: 'pointer' }}
                          >
                            <td style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'monospace' }}>
                              {b.bookingId}
                            </td>
                            <td style={{ padding: '10px 12px', color: 'var(--color-text-secondary)' }}>
                              {b.category}
                            </td>
                            <td style={{ padding: '10px 12px', color: 'var(--color-text-primary)', fontWeight: 500 }}>
                              {b.workerName || <span style={{ color: 'var(--color-text-muted)', fontStyle: 'italic' }}>Pending Match</span>}
                            </td>
                            <td style={{ padding: '10px 12px' }}>
                              <StatusBadge status={b.status} />
                            </td>
                            <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                              {b.date}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: BOOKINGS & SERVICE HISTORY */}
          {activeTab === 'bookings' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-3)' }}>
                <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                  Historical Service Engagements & Requests
                </h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                  <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)' }}>
                    Total: {customer.bookings.length} Records
                  </span>
                  <Link
                    to={`/bookings?search=${customer.id}`}
                    style={{
                      fontSize: 'var(--font-size-xs)',
                      color: 'var(--color-primary)',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      textDecoration: 'none',
                    }}
                  >
                    <span>Open in Booking Management</span>
                    <ExternalLink size={12} />
                  </Link>
                </div>
              </div>
              <div style={{ border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border-subtle)' }}>
                    <tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>
                      <th style={{ padding: '8px 12px' }}>Booking Ref</th>
                      <th style={{ padding: '8px 12px' }}>Service Category</th>
                      <th style={{ padding: '8px 12px' }}>Assigned Domestic Worker</th>
                      <th style={{ padding: '8px 12px' }}>Operational Status</th>
                      <th style={{ padding: '8px 12px' }}>Timeline</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customer.bookings.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-text-muted)' }}>
                          No booking engagements on record for this customer.
                        </td>
                      </tr>
                    ) : (
                      customer.bookings.map((b) => (
                        <tr
                          key={b.bookingId}
                          tabIndex={0}
                          role="button"
                          aria-label={`View booking ${b.bookingId}`}
                          className="clickable-table-row"
                          onClick={() => {
                            onClose();
                            navigate('/bookings');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onClose();
                              navigate('/bookings');
                            }
                          }}
                          style={{ borderBottom: '1px solid var(--color-border-subtle)', cursor: 'pointer' }}
                        >
                          <td style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'monospace' }}>
                            {b.bookingId}
                          </td>
                          <td style={{ padding: '10px 12px', color: 'var(--color-text-secondary)' }}>
                            {b.category}
                          </td>
                          <td style={{ padding: '10px 12px', color: 'var(--color-text-primary)', fontWeight: 500 }}>
                            {b.workerName || <span style={{ color: 'var(--color-text-muted)', fontStyle: 'italic' }}>Pending Match</span>}
                          </td>
                          <td style={{ padding: '10px 12px' }}>
                            <StatusBadge status={b.status} />
                          </td>
                          <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                            {formatRegistrationDateIST(b.date)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: SUPPORT & COMPLAINTS */}
          {activeTab === 'complaints' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-3)' }}>
                <div>
                  <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                    Customer Complaints & Grievance Tickets
                  </h3>
                  <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', marginTop: '2px' }}>
                    Household grievances, dispute escalations, and warranty replacement requests.
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '11px',
                      fontWeight: 700,
                      backgroundColor: customer.openGrievances > 0 ? 'var(--color-status-danger-bg)' : 'var(--color-status-success-bg)',
                      color: customer.openGrievances > 0 ? 'var(--color-status-danger-text)' : 'var(--color-status-success-text)',
                    }}
                  >
                    {customer.openGrievances} Open Grievances
                  </span>
                  <Link
                    to={`/support?searchTerm=${customer.id}`}
                    style={{
                      fontSize: 'var(--font-size-xs)',
                      color: 'var(--color-primary)',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      textDecoration: 'none',
                    }}
                  >
                    <span>Open in Support Console</span>
                    <ExternalLink size={12} />
                  </Link>
                </div>
              </div>

              <div style={{ border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border-subtle)' }}>
                    <tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>
                      <th style={{ padding: '8px 12px' }}>Ticket ID</th>
                      <th style={{ padding: '8px 12px' }}>Dispute Category</th>
                      <th style={{ padding: '8px 12px' }}>Associated Service</th>
                      <th style={{ padding: '8px 12px' }}>Grievance Status</th>
                      <th style={{ padding: '8px 12px' }}>Date Filed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!customer.complaints || customer.complaints.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-text-muted)' }}>
                          No support complaints or dispute tickets recorded for this customer.
                        </td>
                      </tr>
                    ) : (
                      customer.complaints.map((c) => (
                        <tr
                          key={c.ticketId}
                          tabIndex={0}
                          role="button"
                          aria-label={`View support ticket ${c.ticketId}`}
                          className="clickable-table-row"
                          onClick={() => {
                            onClose();
                            navigate('/support');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onClose();
                              navigate('/support');
                            }
                          }}
                          style={{ borderBottom: '1px solid var(--color-border-subtle)', cursor: 'pointer' }}
                        >
                          <td style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'monospace' }}>
                            {c.ticketId}
                          </td>
                          <td style={{ padding: '10px 12px', color: 'var(--color-text-secondary)', fontWeight: 500 }}>
                            <div>{c.disputeCategory}</div>
                            {c.description && (
                              <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginTop: '2px', fontWeight: 400 }}>
                                {c.description}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                            {c.serviceCategory || 'Platform Engagement'}
                          </td>
                          <td style={{ padding: '10px 12px' }}>
                            <StatusBadge status={c.status} />
                          </td>
                          <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                            {formatRegistrationDateIST(c.createdAt)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: OPERATIONAL NOTES */}
          {activeTab === 'notes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              <div>
                <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 'var(--space-2)' }}>
                  Operational & Case Notes
                </h3>
                <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', marginBottom: 'var(--space-3)' }}>
                  Immutable notes ledger for customer preferences, account warnings, and staff audit history.
                </p>
                {customer.notes.length === 0 ? (
                  <div style={{ padding: 'var(--space-4)', textAlign: 'center', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', color: 'var(--color-text-muted)', fontSize: 'var(--font-size-xs)' }}>
                    No operational notes recorded for this customer yet.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    {customer.notes.map((note, idx) => {
                      const isObj = typeof note === 'object' && note !== null;
                      const text = isObj ? note.note : String(note);
                      const authorId = isObj ? note.authorId : undefined;
                      const createdAt = isObj ? note.createdAt : undefined;
                      return (
                        <div
                          key={isObj ? note.id : idx}
                          style={{
                            padding: '10px 14px',
                            backgroundColor: 'var(--color-bg-subtle)',
                            borderRadius: 'var(--radius-md)',
                            fontSize: 'var(--font-size-xs)',
                            color: 'var(--color-text-secondary)',
                            borderLeft: '3px solid var(--color-accent)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '4px',
                          }}
                        >
                          <div style={{ color: 'var(--color-text-primary)', whiteSpace: 'pre-wrap' }}>{text}</div>
                          {(authorId || createdAt) && (
                            <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', display: 'flex', gap: '8px', alignItems: 'center' }}>
                              {authorId && <span>Logged by: {authorId}</span>}
                              {authorId && createdAt && <span>•</span>}
                              {createdAt && <span>{formatRegistrationDateIST(createdAt)}</span>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Add Note Form (hidden in read-only mode) */}
              {!readOnly && (
                <div
                  style={{
                    padding: 'var(--space-4)',
                    backgroundColor: 'var(--color-bg-subtle)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 'var(--space-2)' }}>
                    Record New Operational Note
                  </h4>
                  <form onSubmit={handleAddNote} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    <textarea
                      rows={3}
                      placeholder="Enter operational note, customer feedback, or case update..."
                      value={newNoteText}
                      onChange={(e) => setNewNoteText(e.target.value)}
                      aria-label="New operational note text"
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border-subtle)',
                        backgroundColor: 'var(--color-surface)',
                        fontSize: 'var(--font-size-xs)',
                        color: 'var(--color-text-primary)',
                        resize: 'vertical',
                      }}
                    />
                    {noteError && (
                      <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-status-danger-text)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <AlertCircle size={12} />
                        <span>{noteError}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="submit"
                        disabled={isSavingNote || !newNoteText.trim()}
                        style={{
                          padding: '6px 14px',
                          borderRadius: 'var(--radius-md)',
                          backgroundColor: 'var(--color-brand-600, var(--color-primary))',
                          color: '#ffffff',
                          border: 'none',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: isSavingNote || !newNoteText.trim() ? 'not-allowed' : 'pointer',
                          opacity: isSavingNote || !newNoteText.trim() ? 0.6 : 1,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <Send size={12} />
                        <span>{isSavingNote ? 'Saving...' : 'Save Note'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: 'var(--space-4) var(--space-6)',
            borderTop: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          {!readOnly ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <PermissionGate permission={PERMISSIONS.CUSTOMERS_MANAGE}>
                <button
                  type="button"
                  onClick={() => {
                    setActionError(null);
                    setTargetVerificationStatus(customer.verificationStatus === 'VERIFIED' ? 'PENDING' : 'VERIFIED');
                    setIsVerifyDialogOpen(true);
                  }}
                  disabled={isActionLoading}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: customer.verificationStatus === 'VERIFIED' ? 'var(--color-status-warning-bg)' : 'var(--color-brand-50, #eff6ff)',
                    color: customer.verificationStatus === 'VERIFIED' ? 'var(--color-status-warning-text)' : 'var(--color-brand-700, #1d4ed8)',
                    border: customer.verificationStatus === 'VERIFIED' ? '1px solid var(--color-status-warning-border)' : '1px solid var(--color-brand-300, #93c5fd)',
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: 600,
                    cursor: isActionLoading ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <ShieldCheck size={14} />
                  <span>
                    {customer.verificationStatus === 'VERIFIED' ? 'Mark Verification Pending' : 'Mark Customer Verified'}
                  </span>
                </button>
              </PermissionGate>

              <PermissionGate permission={PERMISSIONS.CUSTOMERS_MANAGE_STATUS}>
                {customer.status === 'ACTIVE' ? (
                  <button
                    onClick={() => setIsSuspendOpen(true)}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--color-status-danger-bg)',
                      color: 'var(--color-status-danger-text)',
                      border: '1px solid var(--color-status-danger-text)',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <ShieldAlert size={14} />
                    <span>Suspend Customer Account</span>
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setActionError(null);
                      setIsActivateOpen(true);
                    }}
                    disabled={isActionLoading}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--color-status-success-bg)',
                      color: 'var(--color-status-success-text)',
                      border: '1px solid var(--color-status-success-text)',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 600,
                      cursor: isActionLoading ? 'not-allowed' : 'pointer',
                      opacity: isActionLoading ? 0.6 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <CheckCircle size={14} />
                    <span>Unsuspend Account</span>
                  </button>
                )}
              </PermissionGate>
            </div>
          ) : (
            <div />
          )}

          <button
            onClick={onClose}
            style={{
              padding: '6px 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-bg-surface)',
              border: '1px solid var(--color-border-subtle)',
              color: 'var(--color-text-secondary)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>

      {/* PII Reveal Dialog */}
      {isRevealDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: 'var(--space-4)',
            overscrollBehavior: 'contain',
          }}
          onClick={() => setIsRevealDialogOpen(false)}
        >
          <div
            className="modal-content"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderRadius: 'var(--radius-xl)',
              maxWidth: '480px',
              width: '100%',
              padding: 'var(--space-6)',
              boxShadow: 'var(--shadow-xl)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-4)',
              border: '1px solid var(--color-border-subtle)',
              overscrollBehavior: 'contain',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              <ShieldAlert size={22} color="var(--color-accent)" />
              <h3 style={{ fontSize: 'var(--font-size-base)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                Audited Contact PII Disclosure
              </h3>
            </div>
            <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
              Access to full unmasked phone numbers and emails is recorded in the administrative compliance ledger. Please supply your operational justification.
            </p>
            <div>
              <label htmlFor="reveal-reason-input" style={{ fontSize: '11px', fontWeight: 600, color: 'var(--color-text-muted)', display: 'block', marginBottom: '4px' }}>
                Operational Rationale <RequiredIndicator />
              </label>
              <textarea
                id="reveal-reason-input"
                rows={3}
                placeholder="e.g., Direct dispute resolution call requested by customer..."
                value={revealReason}
                onChange={(e) => setRevealReason(e.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border-subtle)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-text-primary)',
                }}
              />
              {revealError && (
                <span style={{ fontSize: '11px', color: 'var(--color-status-danger-text)', marginTop: '4px', display: 'block' }}>
                  {revealError}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
              <button
                onClick={() => setIsRevealDialogOpen(false)}
                disabled={isRevealing}
                style={{
                  padding: '6px 14px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  border: '1px solid var(--color-border-subtle)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleRevealPIIConfirm}
                disabled={isRevealing || !revealReason.trim()}
                style={{
                  padding: '6px 16px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-accent)',
                  color: '#ffffff',
                  border: 'none',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: isRevealing || !revealReason.trim() ? 'not-allowed' : 'pointer',
                  opacity: isRevealing || !revealReason.trim() ? 0.6 : 1,
                }}
              >
                {isRevealing ? 'Authorizing...' : 'Confirm & Reveal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Suspend Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isSuspendOpen}
        title={`Suspend Customer Account: ${customer.name}`}
        description="Suspending this customer account will block customer login and prevent access to protected customer features across the platform."
        confirmLabel="Confirm Suspension"
        isDestructive={true}
        requireRemarks={true}
        remarksPlaceholder="Enter mandatory suspension reason (e.g., Repeated payment chargeback dispute)..."
        isLoading={isActionLoading}
        errorMessage={actionError}
        onConfirm={handleSuspendConfirm}
        onCancel={() => {
          if (!isActionLoading) {
            setIsSuspendOpen(false);
            setActionError(null);
          }
        }}
      />

      {/* Unsuspend Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isActivateOpen}
        title={`Unsuspend Customer Account: ${customer.name}`}
        description="Unsuspending this customer account will restore their ability to log in and access all permitted customer services across the platform."
        confirmLabel="Unsuspend"
        isDestructive={false}
        requireRemarks={false}
        isLoading={isActionLoading}
        errorMessage={actionError}
        onConfirm={handleReactivateConfirm}
        onCancel={() => {
          if (!isActionLoading) {
            setIsActivateOpen(false);
            setActionError(null);
          }
        }}
      />
      {/* Customer Verification Status Dialog */}
      <ConfirmDialog
        isOpen={isVerifyDialogOpen}
        title={
          targetVerificationStatus === 'VERIFIED'
            ? `Verify Customer: ${customer.name}`
            : `Mark Verification Pending: ${customer.name}`
        }
        description={
          targetVerificationStatus === 'VERIFIED'
            ? 'Confirm customer profile, mobile, and residential address checks according to the PRD Trust Framework (§9). Recorded in the backend audit log.'
            : 'Reset customer verification status to PENDING pending additional mobile/address checks. Recorded in the backend audit log.'
        }
        confirmLabel={targetVerificationStatus === 'VERIFIED' ? 'Confirm Verified' : 'Set Pending'}
        isDestructive={false}
        requireRemarks={true}
        remarksPlaceholder="Enter operational verification note (recorded in audit log)..."
        isLoading={isActionLoading}
        errorMessage={actionError}
        onConfirm={handleVerificationConfirm}
        onCancel={() => {
          if (!isActionLoading) {
            setIsVerifyDialogOpen(false);
            setActionError(null);
          }
        }}
      />
    </div>
  );
};
