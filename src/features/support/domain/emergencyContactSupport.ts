import { SupportMessage, SupportTicketDetail } from '../domain/types';

const EMERGENCY_CONTACT_REGEX =
  /\bemergency\s*(?:contact|number|mobile|phone)\b|\b(?:update|change|edit|modify)\s+(?:my\s+|the\s+|worker'?s\s+)?emergency\b/i;

const NAME_ALLOWED_REGEX = /^[A-Za-z][A-Za-z\s.'-]*$/;
const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

/**
 * Resolves the authoritative worker lookup reference (workerId or complainant userId)
 * associated with a support ticket, if any.
 */
export function getLinkedWorkerReferenceId(ticket?: SupportTicketDetail | null): string | undefined {
  if (!ticket) return undefined;
  if (ticket.subjectWorkerId && ticket.subjectWorkerId.trim() && ticket.subjectWorkerId !== 'U-00') {
    return ticket.subjectWorkerId.trim();
  }
  if (
    ticket.complainantType === 'WORKER' &&
    ticket.complainantId &&
    ticket.complainantId.trim() &&
    ticket.complainantId !== 'U-00'
  ) {
    return ticket.complainantId.trim();
  }
  return undefined;
}

/**
 * Identifies whether a support ticket represents a worker emergency contact update request.
 * Excludes unrelated support tickets and tickets without an identifiable worker.
 */
export function isEmergencyContactUpdateTicket(
  ticket?: SupportTicketDetail | null,
  messages: SupportMessage[] = []
): boolean {
  if (!ticket || !getLinkedWorkerReferenceId(ticket)) {
    return false;
  }

  const candidateTexts: string[] = [
    ticket.subject || '',
    ticket.description || '',
    ticket.serviceCategory || '',
    ticket.disputeCategory || '',
    ...messages.filter((m) => m.from === 'WORKER' || !m.internal).map((m) => m.body || ''),
  ];

  return candidateTexts.some((txt) => EMERGENCY_CONTACT_REGEX.test(txt));
}

/**
 * Extracts an Indian 10-digit mobile number explicitly mentioned in the worker's
 * emergency-contact support request, if present, to offer a one-click prefill hint.
 */
export function extractRequestedEmergencyPhone(
  ticket?: SupportTicketDetail | null,
  messages: SupportMessage[] = []
): string | undefined {
  if (!ticket) return undefined;
  const sources = [
    ticket.description || '',
    ticket.subject || '',
    ...messages.filter((m) => m.from === 'WORKER').map((m) => m.body || ''),
  ];

  for (const text of sources) {
    const matches = text.match(/(?:\+?91[\s-]?)?0?([6-9]\d{4}[\s-]?\d{5}|[6-9]\d{9})\b/g);
    if (!matches) continue;
    for (const raw of matches) {
      const normalized = normalizeEmergencyMobile(raw);
      if (normalized) {
        return normalized;
      }
    }
  }
  return undefined;
}

/**
 * Normalizes user phone input into a canonical 10-digit Indian mobile number, or null if invalid.
 * Preserves 10-digit numbers beginning with '91' (e.g. 9182275673) while stripping +91/91 country code
 * on 12-digit inputs and leading 0 on 11-digit inputs.
 */
export function normalizeEmergencyMobile(input?: string | null): string | null {
  if (!input || !input.trim()) return null;
  const trimmed = input.trim();
  if (/[^0-9+\-\s()]/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  let national = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    national = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    national = digits.slice(1);
  } else if (digits.length !== 10) {
    return null;
  }
  return INDIAN_MOBILE_REGEX.test(national) ? national : null;
}

export interface EmergencyContactFormValidationInput {
  name: string;
  mobile: string;
  existingMobile?: string | null;
}

export interface EmergencyContactFormValidationResult {
  valid: boolean;
  nameError?: string;
  mobileError?: string;
  normalizedName: string;
  normalizedMobile: string | null;
}

/**
 * Validates Emergency Contact Name and New Mobile Number against backend UpdateEmergencyContactDto rules.
 */
export function validateEmergencyContactUpdateForm(
  input: EmergencyContactFormValidationInput
): EmergencyContactFormValidationResult {
  const normalizedName = input.name.trim();
  const rawMobile = input.mobile.trim();
  const normalizedMobile = normalizeEmergencyMobile(rawMobile);

  let nameError: string | undefined;
  let mobileError: string | undefined;

  if (!normalizedName) {
    nameError = 'Emergency contact name is required.';
  } else if (normalizedName.length > 100 || !NAME_ALLOWED_REGEX.test(normalizedName)) {
    nameError = "Emergency contact name may contain letters, spaces, ., ', and - only.";
  }

  if (!rawMobile) {
    mobileError = 'New emergency contact number is required.';
  } else if (!normalizedMobile) {
    mobileError = 'Enter a valid 10-digit Indian mobile number starting with 6-9.';
  } else if (input.existingMobile && !input.existingMobile.includes('*')) {
    const existingNormalized = normalizeEmergencyMobile(input.existingMobile);
    if (existingNormalized && existingNormalized === normalizedMobile) {
      mobileError = 'New emergency contact number must differ from the existing number.';
    }
  }

  return {
    valid: !nameError && !mobileError,
    nameError,
    mobileError,
    normalizedName,
    normalizedMobile,
  };
}
