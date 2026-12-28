import {
  SupportMessage,
  SupportTicketDetail,
  TicketCaseNote,
  TicketHistoryEvent,
} from './types';
import { dynamicAdminAccountsCache } from '../../audit/data/auditRepository';

export interface EscalationUiConfig {
  actionLabel: string;
  rowActionLabel: string;
  actionAriaLabel: string;
  actionTitle: string;
  dialogTitle: (ticketId: string) => string;
  dialogDescription: string;
  dialogConfirmLabel: string;
  remarksLabel: string;
  remarksPlaceholder: string;
  successMessage: (ticketId: string) => string;
  duplicateErrorMessage: string;
}

export interface SupportEscalationOverview {
  statusLabel: string;
  isAutomaticSlaEscalation: boolean;
  initiatedByName: string;
  initiatedByRole?: string;
  reason: string;
  escalatedAt?: string;
  currentTicketOwner: string;
  hasAssignedOwner: boolean;
}

export type SupportTimelineEntryKind =
  | 'GRIEVANCE'
  | 'CUSTOMER_MESSAGE'
  | 'WORKER_MESSAGE'
  | 'STAFF_REPLY'
  | 'INTERNAL_NOTE'
  | 'RESOLUTION_EVENT'
  | 'ESCALATION_EVENT'
  | 'LIFECYCLE_EVENT';

export interface SupportTimelineEntry {
  id: string;
  kind: SupportTimelineEntryKind;
  title: string;
  badgeLabel?: string;
  body: string;
  secondaryText?: string;
  actorName: string;
  actorRole?: string;
  createdAt: string;
  isPrivate: boolean;
}

export interface StaffSessionUser {
  id?: string;
  name?: string;
  role?: string;
}

const SUPPORT_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  CREATED: 'Created',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In Progress',
  INVESTIGATION_PENDING: 'In Investigation',
  ESCALATED: 'Escalated',
  REPLACEMENT_INITIATED: 'Replacement Initiated',
  RESOLVED: 'Resolved',
  CLOSED: 'Resolved',
};

const PRIORITY_LABELS: Record<string, string> = {
  NONE: 'None',
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  OPERATIONS_ADMIN: 'Operations Admin',
  OPS_ADMIN: 'Operations Admin',
  OPS_MANAGER: 'Operations Admin',
  OPERATIONS_MANAGER: 'Operations Admin',
  SUPPORT_EXECUTIVE: 'Support Executive',
  SUPPORT_EXEC: 'Support Executive',
  VERIFICATION_EXECUTIVE: 'Verification Executive',
  VERIF_EXEC: 'Verification Executive',
  VERIFICATION_SUPERVISOR: 'Verification Supervisor',
  VERIF_SUPERVISOR: 'Verification Supervisor',
};

const PLACEHOLDER_ACTOR_NAMES = new Set([
  'account',
  'staff',
  'admin',
  'administrator',
  'support staff',
  'admin user',
  'system operator',
  'unknown',
  'user',
  'staff-current',
]);

const ROLE_DISPLAY_VALUES = new Set([
  'super admin',
  'operations admin',
  'support executive',
  'verification executive',
  'verification supervisor',
  'super_admin',
  'operations_admin',
  'support_executive',
  'verification_executive',
  'verification_supervisor',
]);

/**
 * Returns true when a raw display name is a non-personal placeholder, UUID, or role label.
 */
function sanitizePersonalActorName(value?: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_ACTOR_NAMES.has(lower)) return undefined;
  if (ROLE_DISPLAY_VALUES.has(lower)) return undefined;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Formats a raw backend ticket status enum into a clean administrative label.
 */
export function formatSupportStatusLabel(status?: string | null): string {
  if (!status) return 'Open';
  const normalized = String(status).trim().toUpperCase();
  return SUPPORT_STATUS_LABELS[normalized] || normalized.replace(/_/g, ' ');
}

/**
 * Formats a raw backend priority string into title case.
 */
export function formatPriorityLabel(priority?: string | null): string {
  if (!priority) return 'None';
  const normalized = String(priority).trim().toUpperCase();
  return PRIORITY_LABELS[normalized] || normalized;
}

/**
 * Formats an administrative role code into a readable title.
 */
export function getRoleDisplayLabel(role?: string | null): string | undefined {
  if (!role) return undefined;
  const trimmed = String(role).trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.toUpperCase().replace(/[\s-]+/g, '_');
  if (ROLE_LABELS[normalized]) return ROLE_LABELS[normalized];
  if (
    normalized === 'ADMIN' ||
    normalized === 'STAFF' ||
    normalized === 'ADMINISTRATOR' ||
    normalized === 'UNKNOWN' ||
    normalized === 'UNAVAILABLE'
  ) {
    return undefined;
  }
  return trimmed;
}

/**
 * Formats a resolved administrative actor into display name + optional role without leaking placeholders or duplicates.
 * - With real personal name + role: { name: "Susmitha Polugari", role: "Super Admin" } -> "Susmitha Polugari (Super Admin)"
 * - Role known without personal name: { name: "Super Admin", role: undefined } -> "Super Admin"
 * - Unresolved: { name: "Administrator", role: undefined } -> "Administrator"
 */
export function formatResolvedStaffActor(
  rawName?: string | null,
  rawRole?: string | null
): { name: string; role?: string; isSystem: boolean } {
  const roleLabel = getRoleDisplayLabel(rawRole);
  const personalName = sanitizePersonalActorName(rawName);

  if (personalName) {
    return {
      name: personalName,
      role: roleLabel && personalName.toLowerCase() !== roleLabel.toLowerCase() ? roleLabel : undefined,
      isSystem: false,
    };
  }

  if (roleLabel) {
    return {
      name: roleLabel,
      role: undefined,
      isSystem: false,
    };
  }

  return {
    name: 'Administrator',
    role: undefined,
    isSystem: false,
  };
}

/**
 * Returns PRD-aligned escalation copy targeting Operations across all authorized support roles.
 */
export function getEscalationUiConfig(): EscalationUiConfig {
  return {
    actionLabel: 'Escalate Ops',
    rowActionLabel: 'Escalate',
    actionAriaLabel: 'Escalate Ops',
    actionTitle: 'Escalate to Operations',
    dialogTitle: (ticketId: string) => `Escalate Ticket ${ticketId} to Operations`,
    dialogDescription:
      'Escalate this grievance for operational follow-up (such as replacement rematching, refund review, or disciplinary review). This updates the ticket status to Escalated and records your internal rationale.',
    dialogConfirmLabel: 'Escalate to Operations',
    remarksLabel: 'Operational Remarks',
    remarksPlaceholder: 'Enter mandatory escalation rationale for Operations...',
    successMessage: (ticketId: string) => `Ticket ${ticketId} escalated to Operations (status updated to Escalated).`,
    duplicateErrorMessage: 'This ticket has already been escalated and cannot be escalated again.',
  };
}

/**
 * Determines whether the authenticated staff member can resolve a ticket in its current state.
 * Frontline Support Executives cannot resolve cases once escalated; Operations Admin and Super Admin retain resolution control.
 */
export function canUserResolveTicket(
  status: string | undefined,
  userRole: string | undefined,
  canManage: boolean
): boolean {
  if (!canManage) return false;
  const upperStatus = String(status || '').toUpperCase();
  if (upperStatus === 'RESOLVED' || upperStatus === 'CLOSED') {
    return false;
  }
  const isEscalated = upperStatus === 'ESCALATED' || upperStatus === 'REPLACEMENT_INITIATED';
  if (!isEscalated) {
    return true;
  }
  const upperRole = String(userRole || '').toUpperCase();
  return upperRole === 'SUPER_ADMIN' || upperRole === 'OPERATIONS_ADMIN';
}

/**
 * Parses backend raw priority transition strings (e.g. "priority none -> LOW") into plain language.
 */
export function parsePriorityChangeNote(rawNote?: string | null): string | null {
  if (!rawNote) return null;
  const trimmed = rawNote.trim();
  if (!trimmed) return null;

  const transitionMatch = trimmed.match(
    /^(?:priority\s*:?\s*)?([a-zA-Z_]+)\s*(?:->|→)\s*([a-zA-Z_]+)$/i
  );
  if (transitionMatch) {
    const fromVal = transitionMatch[1].toUpperCase();
    const toVal = transitionMatch[2].toUpperCase();
    if (fromVal === 'NONE' || fromVal === 'NULL' || fromVal === 'UNSET') {
      return `Priority set to ${formatPriorityLabel(toVal)}`;
    }
    return `Priority changed from ${formatPriorityLabel(fromVal)} to ${formatPriorityLabel(toVal)}`;
  }

  return trimmed;
}

/**
 * Resolves a real actor identity strictly from historical event metadata, backend admin directory cache,
 * ticket assignee metadata (for matching actorUserId), or authenticated user session (only when actorUserId matches).
 * Never assumes the logged-in user performed someone else's historical action and never leaks raw internal IDs.
 */
export function resolveStaffActorDisplay(
  actorUserId: string | null | undefined,
  explicitName?: string | null,
  explicitRole?: string | null,
  ticket?: Pick<SupportTicketDetail, 'assignedToStaffId' | 'assignedToStaffName'>,
  currentUser?: StaffSessionUser | null
): { name: string; role?: string; isSystem: boolean } {
  if (actorUserId === null) {
    return {
      name: 'System (Automatic SLA Policy)',
      role: 'Automated Policy',
      isSystem: true,
    };
  }

  const cleanActorId = typeof actorUserId === 'string' ? actorUserId.trim() : '';
  let resolvedRole: string | undefined = explicitRole || undefined;
  let resolvedName: string | undefined =
    sanitizePersonalActorName(explicitName) ||
    (explicitName && getRoleDisplayLabel(explicitName) ? explicitName.trim() : undefined);

  if (cleanActorId) {
    if (ticket?.assignedToStaffId && cleanActorId === ticket.assignedToStaffId && ticket.assignedToStaffName) {
      if (!sanitizePersonalActorName(resolvedName)) {
        resolvedName = ticket.assignedToStaffName;
      }
    }

    const cached = dynamicAdminAccountsCache.get(cleanActorId);
    if (cached) {
      if (!getRoleDisplayLabel(resolvedRole) && cached.role) {
        resolvedRole = cached.role;
      }
      if (!sanitizePersonalActorName(resolvedName)) {
        const cachedPersonal = sanitizePersonalActorName(cached.name);
        if (cachedPersonal) {
          resolvedName = cachedPersonal;
        }
      }
    }

    if (currentUser?.id && cleanActorId === currentUser.id) {
      if (!getRoleDisplayLabel(resolvedRole) && currentUser.role) {
        resolvedRole = currentUser.role;
      }
      if (!sanitizePersonalActorName(resolvedName)) {
        const sessionPersonal = sanitizePersonalActorName(currentUser.name);
        if (sessionPersonal) {
          resolvedName = sessionPersonal;
        }
      }
    }
  }

  return formatResolvedStaffActor(resolvedName, resolvedRole);
}

/**
 * Strips redundant legacy transition prefixes (e.g. "Event: CREATED (START -> OPEN)") from raw history notes.
 */
function sanitizeHistoryInternalNote(rawNote?: string | null): string | null {
  if (!rawNote) return null;
  const trimmed = rawNote.trim();
  if (!trimmed) return null;
  if (/^Event:\s*[A-Z_]+\s*\([^)]*(?:->|→)[^)]*\)$/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Builds an authoritative escalation overview strictly from verified backend fields without fabricating routing or owners.
 */
export function buildEscalationOverview(
  ticket: SupportTicketDetail,
  currentUser?: StaffSessionUser | null
): SupportEscalationOverview {
  const escHistory = [...(ticket.history || [])]
    .reverse()
    .find((h) => String(h.type).toUpperCase() === 'ESCALATED');
  const escCaseNote = [...(ticket.caseNotes || [])]
    .reverse()
    .find((cn) => cn.noteType === 'ESCALATION_SUMMARY');

  const details = ticket.escalationDetails;
  const isAutomaticSlaEscalation = Boolean(
    details?.isAutomaticSlaEscalation ||
      (escHistory && escHistory.actorUserId === null)
  );

  const actorUserId =
    details?.escalatedByUserId !== undefined
      ? details.escalatedByUserId
      : escHistory?.actorUserId;

  const actor = isAutomaticSlaEscalation
    ? { name: 'System (Automatic SLA Policy)', role: 'Automated Policy', isSystem: true }
    : escHistory || details?.escalatedByUserId || details?.escalatedByName
      ? resolveStaffActorDisplay(
          actorUserId,
          details?.escalatedByName || escHistory?.actorName || escCaseNote?.authorName,
          details?.escalatedByRole || escHistory?.actorRole || escCaseNote?.authorRole,
          ticket,
          currentUser
        )
      : escCaseNote
        ? formatResolvedStaffActor(escCaseNote.authorName, escCaseNote.authorRole)
        : {
            name: 'Not recorded by backend',
            role: undefined,
            isSystem: false,
          };

  const rawReason =
    details?.reason ||
    sanitizeHistoryInternalNote(escHistory?.internalNote) ||
    escCaseNote?.noteText ||
    null;

  const reason = rawReason
    ? rawReason
    : isAutomaticSlaEscalation
      ? 'Automatic SLA escalation triggered after resolution deadline expired.'
      : 'No escalation reason recorded.';

  const upperStatus = String(ticket.status || '').toUpperCase();
  const isReplacement =
    upperStatus === 'REPLACEMENT_INITIATED' ||
    Boolean(rawReason && /^Replacement handoff:/i.test(rawReason));

  const hasAssignedOwner = Boolean(ticket.assignedToStaffName || ticket.assignedToStaffId);
  const currentTicketOwner = hasAssignedOwner
    ? resolveStaffActorDisplay(
        ticket.assignedToStaffId,
        ticket.assignedToStaffName,
        undefined,
        ticket,
        currentUser
      ).name
    : 'Unassigned';

  const statusLabel = isReplacement
    ? 'Replacement Initiated'
    : isAutomaticSlaEscalation
      ? 'Escalated (SLA Breached)'
      : 'Escalated';

  return {
    statusLabel,
    isAutomaticSlaEscalation,
    initiatedByName: actor.name,
    initiatedByRole: actor.role,
    reason,
    escalatedAt: details?.escalatedAt || ticket.escalatedAt || escHistory?.createdAt || escCaseNote?.timestamp,
    currentTicketOwner,
    hasAssignedOwner,
  };
}

/**
 * Formats a structured backend history event into a clear human-readable timeline entry.
 */
function formatHistoryEventEntry(
  event: TicketHistoryEvent,
  ticket: SupportTicketDetail,
  currentUser?: StaffSessionUser | null
): SupportTimelineEntry {
  const typeUpper = String(event.type || 'STATUS_UPDATE').toUpperCase();
  const actor = resolveStaffActorDisplay(
    event.actorUserId,
    event.actorName,
    event.actorRole,
    ticket,
    currentUser
  );
  const cleanNote = sanitizeHistoryInternalNote(event.internalNote);
  const fromLabel = event.fromStatus ? formatSupportStatusLabel(event.fromStatus) : null;
  const toLabel = event.toStatus ? formatSupportStatusLabel(event.toStatus) : null;

  if (typeUpper === 'CREATED') {
    const creatorLabel = ticket.complainantType === 'WORKER' ? 'Domestic Worker' : 'Customer';
    return {
      id: event.id,
      kind: 'LIFECYCLE_EVENT',
      title: 'Ticket Created',
      badgeLabel: 'Intake',
      body: cleanNote || `Support ticket opened by ${ticket.complainantName || creatorLabel} with status ${toLabel || 'Open'}.`,
      actorName: ticket.complainantName || creatorLabel,
      actorRole: creatorLabel,
      createdAt: event.createdAt,
      isPrivate: false,
    };
  }

  if (typeUpper === 'ASSIGNED') {
    const statusText =
      fromLabel && toLabel && fromLabel !== toLabel
        ? `Status updated from ${fromLabel} to ${toLabel}.`
        : undefined;
    return {
      id: event.id,
      kind: 'LIFECYCLE_EVENT',
      title: 'Case Assigned',
      badgeLabel: 'Ownership',
      body:
        cleanNote ||
        (ticket.assignedToStaffName
          ? `Case assigned to ${ticket.assignedToStaffName}.`
          : 'Case ownership assigned to support staff.'),
      secondaryText: statusText,
      actorName: actor.name,
      actorRole: actor.role,
      createdAt: event.createdAt,
      isPrivate: true,
    };
  }

  if (typeUpper === 'PRIORITY_SET' || typeUpper === 'PRIORITY_CHANGED') {
    const parsedPriority = parsePriorityChangeNote(event.internalNote);
    return {
      id: event.id,
      kind: 'LIFECYCLE_EVENT',
      title: 'Priority Updated',
      badgeLabel: 'Priority',
      body:
        parsedPriority ||
        `Ticket priority set to ${formatPriorityLabel(ticket.priority)}.`,
      actorName: actor.name,
      actorRole: actor.role,
      createdAt: event.createdAt,
      isPrivate: true,
    };
  }

  if (typeUpper === 'ESCALATED') {
    const title = actor.isSystem ? 'Automatic SLA Escalation' : 'Escalated to Operations';
    const statusText =
      fromLabel && fromLabel !== 'Escalated'
        ? `Status changed from ${fromLabel} to Escalated.`
        : undefined;
    return {
      id: event.id,
      kind: 'ESCALATION_EVENT',
      title,
      badgeLabel: actor.isSystem ? 'SLA Policy' : 'Escalated',
      body:
        cleanNote ||
        (actor.isSystem
          ? 'Automatic escalation triggered when the SLA resolution target expired.'
          : 'Ticket escalated to Operations.'),
      secondaryText: statusText,
      actorName: actor.name,
      actorRole: actor.role,
      createdAt: event.createdAt,
      isPrivate: true,
    };
  }

  if (typeUpper === 'CLOSED') {
    const hasInternalHistoryNote = Boolean(cleanNote);
    const hasCustomerVisibleResolution = Boolean(ticket.resolution?.trim());
    return {
      id: event.id,
      kind: 'RESOLUTION_EVENT',
      title: hasInternalHistoryNote
        ? 'Resolution Record (Internal)'
        : hasCustomerVisibleResolution
          ? 'Resolution Summary'
          : 'Ticket Closed',
      badgeLabel: hasInternalHistoryNote
        ? 'Private • Staff-Only'
        : hasCustomerVisibleResolution
          ? 'Visible to Customer'
          : 'Status Update',
      body: cleanNote || ticket.resolution || 'Support ticket resolved and closed.',
      secondaryText:
        fromLabel && fromLabel !== 'Resolved'
          ? `Status updated from ${fromLabel} to Resolved.`
          : undefined,
      actorName: actor.name,
      actorRole: actor.role,
      createdAt: event.createdAt,
      isPrivate: hasInternalHistoryNote,
    };
  }

  return {
    id: event.id,
    kind: 'LIFECYCLE_EVENT',
    title: 'Case Status Updated',
    badgeLabel: 'Activity',
    body:
      cleanNote ||
      (fromLabel && toLabel && fromLabel !== toLabel
        ? `Status updated from ${fromLabel} to ${toLabel}.`
        : `Status updated to ${toLabel || formatSupportStatusLabel(ticket.status)}.`),
    actorName: actor.name,
    actorRole: actor.role,
    createdAt: event.createdAt,
    isPrivate: true,
  };
}

/**
 * Merges and chronologically orders initial grievance, conversation messages, case notes, and audit history.
 */
export function buildUnifiedTimeline(
  ticket: SupportTicketDetail,
  fetchedMessages: SupportMessage[],
  currentUser?: StaffSessionUser | null
): SupportTimelineEntry[] {
  type IndexedEntry = {
    entry: SupportTimelineEntry;
    sortMs: number | null;
    order: number;
    priorityWeight: number;
  };

  const entries: IndexedEntry[] = [];
  let seq = 0;

  const pushEntry = (entry: SupportTimelineEntry, priorityWeight = 2) => {
    const parsed = Date.parse(entry.createdAt);
    entries.push({
      entry,
      sortMs: Number.isNaN(parsed) ? null : parsed,
      order: seq++,
      priorityWeight,
    });
  };

  // 1. Original complainant grievance
  if (ticket.description) {
    const displayComplainant = ticket.complainantName || (ticket.complainantType === 'WORKER' ? 'Worker' : 'Customer');
    pushEntry(
      {
        id: `grievance-${ticket.id}`,
        kind: 'GRIEVANCE',
        title: 'Initial Grievance',
        body: ticket.description,
        actorName: displayComplainant,
        actorRole: ticket.complainantType === 'WORKER' ? 'Worker' : 'Customer',
        createdAt: ticket.createdAt,
        isPrivate: false,
      },
      0
    );
  }

  // 2. Structured audit history events from backend AdminTicketDetailView.history
  const structuredHistory = Array.isArray(ticket.history) ? ticket.history : [];
  const escalationTextsFromHistory = new Set<string>();
  const resolutionTextsFromHistory = new Set<string>();

  structuredHistory.forEach((h, idx) => {
    const normalizedEvent: TicketHistoryEvent = {
      ...h,
      id: h.id || `hist-${idx}-${h.createdAt}`,
    };
    const formatted = formatHistoryEventEntry(normalizedEvent, ticket, currentUser);
    if (formatted.kind === 'ESCALATION_EVENT') {
      escalationTextsFromHistory.add(formatted.body.trim().toLowerCase());
    }
    if (formatted.kind === 'RESOLUTION_EVENT') {
      resolutionTextsFromHistory.add(formatted.body.trim().toLowerCase());
    }
    // Keep CREATED right after Initial Grievance (priorityWeight 1)
    const weight = String(h.type).toUpperCase() === 'CREATED' ? 1 : 2;
    pushEntry(formatted, weight);
  });

  // 3. Messages from /admin/support/tickets/{id}/messages (falling back to ticket.messages)
  const rawMessages =
    fetchedMessages && fetchedMessages.length > 0
      ? fetchedMessages
      : ticket.messages && ticket.messages.length > 0
      ? ticket.messages
      : [];

  const seenBodies = new Set<string>();
  const normalizeBodyKey = (text: string) => text.trim().toLowerCase();

  rawMessages.forEach((msg, idx) => {
    const bodyTrimmed = String(msg.body || '').trim();
    if (!bodyTrimmed) return;
    seenBodies.add(normalizeBodyKey(bodyTrimmed));

    if (msg.internal) {
      const isResolution = bodyTrimmed.startsWith('Case Resolved:');
      const isEscalation =
        bodyTrimmed.startsWith('Escalated to ') ||
        bodyTrimmed.startsWith('Replacement Handoff Triggered:');
      const actor = resolveStaffActorDisplay(
        msg.authorUserId || undefined,
        msg.authorName,
        msg.authorRole,
        ticket,
        currentUser
      );

      if (isEscalation && escalationTextsFromHistory.has(normalizeBodyKey(bodyTrimmed))) {
        return;
      }

      pushEntry({
        id: msg.id || `msg-${idx}`,
        kind: isResolution
          ? 'RESOLUTION_EVENT'
          : isEscalation
            ? 'ESCALATION_EVENT'
            : 'INTERNAL_NOTE',
        title: isResolution
          ? 'Resolution Record (Internal)'
          : isEscalation
            ? 'Case Escalated'
            : 'Internal Staff Note',
        badgeLabel: 'Private • Staff-Only',
        body: bodyTrimmed,
        actorName: actor.name,
        actorRole: actor.role,
        createdAt: msg.createdAt,
        isPrivate: true,
      });
      return;
    }

    if (msg.from === 'ADMIN') {
      pushEntry({
        id: msg.id || `msg-${idx}`,
        kind: 'STAFF_REPLY',
        title: 'Support Team',
        badgeLabel: 'Staff Reply',
        body: bodyTrimmed,
        actorName: 'Support Team',
        createdAt: msg.createdAt,
        isPrivate: false,
      });
      return;
    }

    const isWorkerSender = msg.from === 'WORKER';
    pushEntry({
      id: msg.id || `msg-${idx}`,
      kind: isWorkerSender ? 'WORKER_MESSAGE' : 'CUSTOMER_MESSAGE',
      title: `${ticket.complainantName} (${isWorkerSender ? 'Worker' : 'Customer'})`,
      badgeLabel: isWorkerSender ? 'Worker Message' : 'Customer Message',
      body: bodyTrimmed,
      actorName: ticket.complainantName,
      actorRole: isWorkerSender ? 'Worker' : 'Customer',
      createdAt: msg.createdAt,
      isPrivate: false,
    });
  });

  // 4. Case notes from ticket.caseNotes (deduplicated against messages & structured history)
  const caseNotes: TicketCaseNote[] = Array.isArray(ticket.caseNotes) ? ticket.caseNotes : [];
  caseNotes.forEach((cn, idx) => {
    const bodyTrimmed = String(cn.noteText || '').trim();
    if (!bodyTrimmed) return;

    const normalizedKey = normalizeBodyKey(bodyTrimmed);
    if (seenBodies.has(normalizedKey)) return;
    if (cn.noteType === 'ESCALATION_SUMMARY' && escalationTextsFromHistory.has(normalizedKey)) return;
    if (cn.noteType === 'RESOLUTION_SUMMARY' && resolutionTextsFromHistory.has(normalizedKey)) return;
    seenBodies.add(normalizedKey);

    if (cn.noteType === 'TELEPHONIC_LOG') {
      const noteActor = formatResolvedStaffActor(cn.authorName, cn.authorRole);
      pushEntry({
        id: cn.id || `note-${idx}`,
        kind: 'INTERNAL_NOTE',
        title: 'Internal Staff Note',
        badgeLabel: 'Private • Staff-Only',
        body: bodyTrimmed,
        secondaryText: 'Telephonic Investigation Log',
        actorName: noteActor.name,
        actorRole: noteActor.role,
        createdAt: cn.timestamp,
        isPrivate: true,
      });
      return;
    }

    if (cn.noteType === 'ESCALATION_SUMMARY') {
      const noteActor = formatResolvedStaffActor(cn.authorName, cn.authorRole);
      pushEntry({
        id: cn.id || `note-${idx}`,
        kind: 'ESCALATION_EVENT',
        title: 'Case Escalated',
        badgeLabel: 'Private • Staff-Only',
        body: bodyTrimmed,
        actorName: noteActor.name,
        actorRole: noteActor.role,
        createdAt: cn.timestamp,
        isPrivate: true,
      });
      return;
    }

    if (cn.noteType === 'RESOLUTION_SUMMARY') {
      const noteActor = formatResolvedStaffActor(cn.authorName, cn.authorRole);
      pushEntry({
        id: cn.id || `note-${idx}`,
        kind: 'RESOLUTION_EVENT',
        title: 'Resolution Record (Internal)',
        badgeLabel: 'Private • Staff-Only',
        body: bodyTrimmed,
        actorName: noteActor.name,
        actorRole: noteActor.role,
        createdAt: cn.timestamp,
        isPrivate: true,
      });
      return;
    }

    const noteActor = formatResolvedStaffActor(cn.authorName, cn.authorRole);
    pushEntry({
      id: cn.id || `note-${idx}`,
      kind: 'INTERNAL_NOTE',
      title: 'Internal Staff Note',
      badgeLabel: 'Private • Staff-Only',
      body: bodyTrimmed,
      actorName: noteActor.name,
      actorRole: noteActor.role,
      createdAt: cn.timestamp,
      isPrivate: true,
    });
  });

  entries.sort((a, b) => {
    // Always keep Initial Grievance at the very top when comparing against unparseable timestamps
    if (a.entry.kind === 'GRIEVANCE' && b.entry.kind !== 'GRIEVANCE') {
      if (a.sortMs === null || b.sortMs === null || a.sortMs <= b.sortMs) return -1;
    }
    if (b.entry.kind === 'GRIEVANCE' && a.entry.kind !== 'GRIEVANCE') {
      if (a.sortMs === null || b.sortMs === null || b.sortMs <= a.sortMs) return 1;
    }

    if (a.sortMs !== null && b.sortMs !== null) {
      if (a.sortMs !== b.sortMs) return a.sortMs - b.sortMs;
      if (a.priorityWeight !== b.priorityWeight) return a.priorityWeight - b.priorityWeight;
      return a.order - b.order;
    }

    return a.order - b.order;
  });

  return entries.map((item) => item.entry);
}
