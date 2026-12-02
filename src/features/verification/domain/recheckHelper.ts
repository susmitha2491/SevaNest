import { VerificationCheck, VerificationCheckType } from './types';
import { getDocumentTypeDisplayName } from './documentUtils';

export function getLatestReVerificationEvent(check?: VerificationCheck) {
  if (!check?.history || check.history.length === 0) return undefined;
  const recheckEvents = check.history.filter(
    (ev) => ev.fromStatus === 'APPROVED' && ev.toStatus === 'IN_REVIEW'
  );
  if (recheckEvents.length === 0) return undefined;
  if (recheckEvents.length === 1) return recheckEvents[0];
  return [...recheckEvents].sort((a, b) => {
    if (a.createdAt && b.createdAt) {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
    return 0;
  })[0];
}

/**
 * Determines from backend check status and event history whether re-verification is already pending.
 */
export function hasPendingReVerification(check?: VerificationCheck): boolean {
  if (!check) return false;
  if (check.status === 'RECHECK_DUE') return true;
  if (check.status === 'IN_REVIEW' && Boolean(getLatestReVerificationEvent(check))) {
    return true;
  }
  return false;
}

/**
 * Extracts the backend-recorded re-verification reason when pending.
 */
export function getPendingReVerificationReason(check?: VerificationCheck): string | undefined {
  const ev = getLatestReVerificationEvent(check);
  if (ev?.remarks && ev.remarks.trim() !== '') {
    return ev.remarks.trim();
  }
  if (check?.rejectionRemarks && check.rejectionRemarks.trim() !== '') {
    return check.rejectionRemarks.trim();
  }
  if (check?.notes && check.notes.length > 0) {
    const lastNote = check.notes[check.notes.length - 1];
    if (lastNote && lastNote.trim()) return lastNote.trim();
  }
  return undefined;
}

/**
 * Backend POST /admin/verification/checks/{checkId}/recheck strictly transitions APPROVED -> IN_REVIEW.
 */
export function canRequestReVerification(check?: VerificationCheck, fallbackCheckId?: string): boolean {
  if (!check) return false;
  const checkId = (check.id || check.checkId || fallbackCheckId || '').trim();
  if (!checkId) return false;
  return check.status === 'APPROVED' && !hasPendingReVerification(check);
}

export function formatCheckTypeLabel(checkType?: VerificationCheckType | string): string {
  return getDocumentTypeDisplayName(checkType);
}

/**
 * Validates human-readable Re-verification Reason input.
 * Rejects blank, symbol-only, numeric-only, and obvious repeated-number / numeric-spam text
 * while accepting normal explanations containing letters, spaces, punctuation, and contextual numbers.
 */
export function validateReVerificationReason(rawReason: string): string | null {
  const trimmed = rawReason.trim();
  if (!trimmed) {
    return 'Re-verification reason is required.';
  }

  const letterMatches = trimmed.match(/\p{L}/gu) ?? [];
  if (letterMatches.length === 0) {
    if (/\d/.test(trimmed)) {
      return 'Re-verification reason cannot be numeric-only. Please enter a clear explanation using words.';
    }
    return 'Please enter a valid re-verification reason using words.';
  }

  if (letterMatches.length < 3) {
    return 'Please enter a descriptive re-verification reason with at least 3 letters.';
  }

  const digitCount = (trimmed.match(/\d/g) ?? []).length;
  const hasRepeatedDigitSpam =
    /([1-9])\1{4,}/.test(trimmed) ||
    /0{7,}/.test(trimmed) ||
    /(\d{2,3})\1{2,}/.test(trimmed) ||
    /(\b\d+\b)(?:[\s,;-]+\1){2,}/.test(trimmed);

  if (hasRepeatedDigitSpam) {
    return 'Re-verification reason appears to contain repeated numbers or numeric spam. Please describe the actual issue.';
  }

  if (digitCount >= 8 && digitCount >= letterMatches.length * 2) {
    return 'Re-verification reason contains excessive numbers. Please provide a clear human-readable explanation.';
  }

  return null;
}

