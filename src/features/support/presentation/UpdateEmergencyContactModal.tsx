/* global HTMLDivElement */
import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { X, Phone, UserCheck, ShieldCheck, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { SupportMessage, SupportTicketDetail } from '../domain/types';
import { supportRepository } from '../data/supportRepository';
import { workerRepository } from '../../workers/data/workerRepository';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { ForbiddenError } from '../../../core/errors/DomainError';
import { formatPhoneNumber } from '../../../core/utils/phoneDirectory';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';
import { useDialogA11y } from '../../../shared/hooks/useDialogA11y';
import {
  extractRequestedEmergencyPhone,
  getLinkedWorkerReferenceId,
  validateEmergencyContactUpdateForm,
} from '../domain/emergencyContactSupport';

export interface UpdateEmergencyContactModalProps {
  ticket: SupportTicketDetail | null;
  messages?: SupportMessage[];
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (message: string) => void;
}

export const UpdateEmergencyContactModal: React.FC<UpdateEmergencyContactModalProps> = ({
  ticket,
  messages = [],
  isOpen,
  onClose,
  onSuccess,
}) => {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const dialogRef = useRef<HTMLDivElement>(null);
  useBodyScrollLock(isOpen);

  const canUpdateEmergencyContact = hasPermission(user?.permissions, PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE);
  const canRevealEmergencyContact =
    hasPermission(user?.permissions, PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT) ||
    hasPermission(user?.permissions, '*');
  const canLogSupportNote = hasPermission(user?.permissions, PERMISSIONS.SUPPORT_MANAGE);

  const workerRefId = getLinkedWorkerReferenceId(ticket);
  const requestedPhoneHint = extractRequestedEmergencyPhone(ticket, messages);

  const [contactName, setContactName] = useState('');
  const [hasUserEditedName, setHasUserEditedName] = useState(false);
  const [newMobile, setNewMobile] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [mobileError, setMobileError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setContactName('');
      setHasUserEditedName(false);
      setNewMobile('');
      setNameError(null);
      setMobileError(null);
      setSubmitError(null);
      setSuccessMessage(null);
    }
  }, [isOpen, ticket?.id]);

  const {
    data: worker,
    isLoading: isWorkerLoading,
    isError: isWorkerError,
    error: workerLoadError,
  } = useQuery({
    queryKey: ['workers', 'detail', workerRefId, 'emergency-contact-update'],
    queryFn: () => workerRepository.getWorkerById(workerRefId!),
    enabled: Boolean(isOpen && canUpdateEmergencyContact && workerRefId),
    retry: false,
  });

  const {
    data: revealedContact,
    isLoading: isRevealLoading,
    error: revealError,
  } = useQuery({
    queryKey: ['workers', 'emergency-contact', worker?.id, user?.id],
    queryFn: async () => {
      if (!worker?.id || typeof workerRepository.revealEmergencyContact !== 'function') {
        return null;
      }
      return await workerRepository.revealEmergencyContact(
        worker.id,
        `Support ticket ${ticket?.id || ''} emergency contact update verification`
      );
    },
    enabled: Boolean(
      isOpen &&
      canUpdateEmergencyContact &&
      canRevealEmergencyContact &&
      worker?.id &&
      worker.hasEmergencyContact &&
      !worker.emergencyContact
    ),
    retry: false,
  });

  const existingContact = revealedContact || worker?.emergencyContact || null;
  const resolvedContactName = hasUserEditedName
    ? contactName
    : (existingContact?.name?.trim() || contactName);

  const updateMutation = useMutation({
    mutationFn: async ({
      targetWorkerId,
      name,
      mobile,
      etag,
    }: {
      targetWorkerId: string;
      name: string;
      mobile: string;
      etag?: string;
    }) => {
      if (!canUpdateEmergencyContact) {
        throw new ForbiddenError('You do not have permission to update worker emergency contacts.');
      }
      if (typeof workerRepository.updateEmergencyContact !== 'function') {
        throw new Error('Emergency contact update endpoint is unavailable in the current repository.');
      }
      const updatedWorker = await workerRepository.updateEmergencyContact(
        targetWorkerId,
        {
          name,
          mobile,
          supportTicketId: ticket?.id,
        },
        etag
      );
      return updatedWorker;
    },
    onSuccess: async (updatedWorker) => {
      const canonicalWorkerId = updatedWorker.id || worker?.id || workerRefId;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workers'] }),
        queryClient.invalidateQueries({ queryKey: ['workers', 'detail', canonicalWorkerId] }),
        queryClient.invalidateQueries({ queryKey: ['workers', 'detail', workerRefId] }),
        queryClient.invalidateQueries({ queryKey: ['workers', 'emergency-contact', canonicalWorkerId] }),
      ]);

      if (ticket?.id && canLogSupportNote) {
        const refLabel = updatedWorker.applicationReference || worker?.applicationReference || canonicalWorkerId;
        await supportRepository
          .addCaseNote(
            ticket.id,
            `Emergency contact updated on worker profile (${refLabel}) via Support Desk.`,
            'INTERNAL_NOTE',
            user?.name || 'Administrator'
          )
          .catch(() => {});
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['support'] }),
        queryClient.invalidateQueries({ queryKey: ['support', 'ticket', ticket?.id] }),
        queryClient.invalidateQueries({ queryKey: ['support', 'messages', ticket?.id] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);

      const msg = `Emergency contact updated for ${updatedWorker.name || worker?.name || 'worker'}.`;
      setSuccessMessage(msg);
      setSubmitError(null);
      setNewMobile('');
      onSuccess?.(msg);
    },
    onError: (err: unknown) => {
      setSubmitError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to update worker emergency contact. Please verify inputs and try again.'
      );
    },
  });

  useDialogA11y(dialogRef, {
    isOpen: isOpen && Boolean(ticket),
    onClose,
    isBusy: updateMutation.isPending,
  });

  if (!isOpen || !ticket) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (updateMutation.isPending) return;

    setSubmitError(null);
    setSuccessMessage(null);

    if (!canUpdateEmergencyContact) {
      setSubmitError('You do not have permission (worker.emergency_contact.update) to perform this update.');
      return;
    }

    if (!worker?.id && !workerRefId) {
      setSubmitError('Unable to locate the linked worker profile for this support ticket.');
      return;
    }

    const validation = validateEmergencyContactUpdateForm({
      name: resolvedContactName,
      mobile: newMobile,
      existingMobile: existingContact?.mobile || null,
    });

    setNameError(validation.nameError || null);
    setMobileError(validation.mobileError || null);

    if (!validation.valid || !validation.normalizedMobile) {
      return;
    }

    updateMutation.mutate({
      targetWorkerId: worker?.id || workerRefId!,
      name: validation.normalizedName,
      mobile: validation.normalizedMobile,
      etag: worker?.etag,
    });
  };

  const formattedWorkerMobile = worker?.phone || worker?.mobile
    ? formatPhoneNumber(worker.phone || worker.mobile || '')
    : 'Unavailable';

  const existingPhoneDisplay = existingContact?.mobile ? formatPhoneNumber(existingContact.mobile) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-emergency-contact-title"
      data-testid="update-emergency-contact-modal"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.58)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1100,
        padding: '16px',
      }}
      onClick={() => {
        if (!updateMutation.isPending) onClose();
      }}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--color-surface, #ffffff)',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '520px',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.24)',
          border: '1px solid var(--color-border, #e2e8f0)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--color-border, #e2e8f0)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: '#f8fafc',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '8px',
                backgroundColor: '#ccfbf1',
                color: '#0f766e',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Phone size={17} />
            </div>
            <div>
              <h2
                id="update-emergency-contact-title"
                style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0f172a' }}
              >
                Update Worker Emergency Contact
              </h2>
              <p style={{ margin: 0, fontSize: '11px', color: '#64748b' }}>
                Support Ticket #{ticket.id}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={updateMutation.isPending}
            aria-label="Close update emergency contact dialog"
            style={{
              background: 'none',
              border: '1px solid transparent',
              borderRadius: '6px',
              color: '#64748b',
              cursor: updateMutation.isPending ? 'not-allowed' : 'pointer',
              padding: '4px',
              display: 'inline-flex',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Worker Identification Card */}
          <div
            data-testid="emergency-update-worker-summary"
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              fontSize: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: '#0f172a' }}>
              <UserCheck size={14} color="#0f766e" />
              <span>Worker Profile</span>
            </div>

            {isWorkerLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b' }}>
                <Loader2 size={14} className="animate-spin" />
                <span>Loading worker profile...</span>
              </div>
            ) : isWorkerError || !worker ? (
              <div style={{ color: '#b91c1c' }}>
                {workerLoadError instanceof Error
                  ? workerLoadError.message
                  : 'Unable to load linked worker profile.'}
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                  <span>
                    Worker: <strong>{worker.name}</strong>
                    {worker.applicationReference ? ` (${worker.applicationReference})` : ''}
                  </span>
                  <span style={{ fontFamily: 'monospace', color: '#475569' }}>{worker.id}</span>
                </div>
                <div style={{ color: '#475569' }}>
                  Registered Mobile: <strong style={{ fontFamily: 'monospace' }}>{formattedWorkerMobile}</strong>
                </div>

                <div
                  data-testid="existing-emergency-contact-info"
                  style={{
                    marginTop: '4px',
                    paddingTop: '8px',
                    borderTop: '1px dashed #cbd5e1',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                  }}
                >
                  {isRevealLoading ? (
                    <span style={{ color: '#64748b' }}>Checking existing emergency contact...</span>
                  ) : existingContact ? (
                    <>
                      <span>
                        Existing Emergency Contact Name:{' '}
                        <strong>{existingContact.name || 'Not provided'}</strong>
                      </span>
                      <span>
                        Existing Emergency Contact Number:{' '}
                        <strong style={{ fontFamily: 'monospace' }}>
                          {existingPhoneDisplay || 'Not provided'}
                        </strong>
                      </span>
                    </>
                  ) : !canRevealEmergencyContact ? (
                    <span style={{ color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      <ShieldCheck size={13} color="#0f766e" />
                      <span>
                        Existing Emergency Contact:{' '}
                        <strong>
                          {worker.hasEmergencyContact
                            ? 'On file (masked for privacy under your role)'
                            : 'Not set on profile'}
                        </strong>
                      </span>
                    </span>
                  ) : (
                    <span style={{ color: '#64748b' }}>
                      {revealError
                        ? 'Existing emergency contact could not be loaded.'
                        : worker.hasEmergencyContact
                          ? 'On file'
                          : 'No existing emergency contact on file.'}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          {requestedPhoneHint && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                backgroundColor: '#f0fdfa',
                border: '1px solid #99f6e4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                fontSize: '12px',
                color: '#0f766e',
              }}
            >
              <span>
                Requested in ticket: <strong style={{ fontFamily: 'monospace' }}>{formatPhoneNumber(requestedPhoneHint)}</strong>
              </span>
              <button
                type="button"
                disabled={updateMutation.isPending}
                onClick={() => {
                  setNewMobile(requestedPhoneHint);
                  setMobileError(null);
                }}
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #0f766e',
                  backgroundColor: '#ffffff',
                  color: '#0f766e',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: updateMutation.isPending ? 'not-allowed' : 'pointer',
                }}
              >
                Use Number
              </button>
            </div>
          )}

          {/* Emergency Contact Name */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label
              htmlFor="emergency-contact-name-input"
              style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a' }}
            >
              Emergency Contact Name <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <input
              id="emergency-contact-name-input"
              type="text"
              value={resolvedContactName}
              onChange={(e) => {
                setHasUserEditedName(true);
                setContactName(e.target.value);
                if (nameError) setNameError(null);
              }}
              placeholder="e.g. Lakshmi Devi"
              disabled={updateMutation.isPending}
              style={{
                padding: '9px 12px',
                borderRadius: '8px',
                border: `1px solid ${nameError ? '#ef4444' : '#cbd5e1'}`,
                fontSize: '13px',
                color: '#0f172a',
                outline: 'none',
              }}
            />
            {nameError && (
              <span role="alert" style={{ fontSize: '11px', color: '#dc2626' }}>
                {nameError}
              </span>
            )}
          </div>

          {/* New Emergency Contact Number */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label
              htmlFor="emergency-contact-mobile-input"
              style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a' }}
            >
              New Emergency Contact Number <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <input
              id="emergency-contact-mobile-input"
              type="tel"
              value={newMobile}
              onChange={(e) => {
                setNewMobile(e.target.value);
                if (mobileError) setMobileError(null);
              }}
              placeholder="e.g. 9876543210 or +91 98765 43210"
              disabled={updateMutation.isPending}
              style={{
                padding: '9px 12px',
                borderRadius: '8px',
                border: `1px solid ${mobileError ? '#ef4444' : '#cbd5e1'}`,
                fontSize: '13px',
                fontFamily: 'monospace',
                color: '#0f172a',
                outline: 'none',
              }}
            />
            {mobileError && (
              <span role="alert" style={{ fontSize: '11px', color: '#dc2626' }}>
                {mobileError}
              </span>
            )}
          </div>

          {submitError && (
            <div
              role="alert"
              style={{
                padding: '9px 12px',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '12px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <AlertCircle size={15} />
              <span>{submitError}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              style={{
                padding: '9px 12px',
                borderRadius: '8px',
                backgroundColor: '#f0fdf4',
                border: '1px solid #bbf7d0',
                color: '#166534',
                fontSize: '12px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <CheckCircle2 size={15} />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Actions */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={updateMutation.isPending}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#ffffff',
                color: '#334155',
                fontSize: '13px',
                fontWeight: 600,
                cursor: updateMutation.isPending ? 'not-allowed' : 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={updateMutation.isPending || isWorkerLoading || !worker}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                border: '1px solid #0f766e',
                backgroundColor: updateMutation.isPending || isWorkerLoading || !worker ? '#94a3b8' : '#0f766e',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: updateMutation.isPending || isWorkerLoading || !worker ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              {updateMutation.isPending && <Loader2 size={14} className="animate-spin" />}
              <span>{updateMutation.isPending ? 'Saving...' : 'Save Emergency Contact'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
