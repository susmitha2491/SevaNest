import {
  AuditLogItem,
  AuditFilterCriteria,
  PaginatedAuditLogs,
  IAuditRepository,
  AuditActionType,
} from '../domain/types';
import { httpClient } from '../../../core/api/httpClient';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { env } from '../../../core/config/env';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';

const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Formats a date/timestamp into an India Standard Time calendar date string (`YYYY-MM-DD`).
 */
export function getISTDateString(dateInput: Date | string | number = new Date()): string {
  try {
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: IST_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return '';
  }
}

/**
 * Returns the inclusive 3-day IST date range covering today and the prior 2 calendar days.
 * IST is fixed UTC+05:30 (no DST), matching the backend `from`/`to` India-calendar contract.
 */
export function getLastThreeDaysISTRange(now: Date = new Date()): { from: string; to: string } {
  const to = getISTDateString(now);
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const from = getISTDateString(twoDaysAgo);
  return { from, to };
}

/**
 * Formats an IST `YYYY-MM-DD` date string for concise UI display (e.g. "28 Dec 2026").
 */
export function formatISTDateLabel(istDateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(istDateStr)) return istDateStr;
  const parsed = new Date(`${istDateStr}T00:00:00+05:30`);
  if (isNaN(parsed.getTime())) return istDateStr;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

/**
 * Authoritative SevaNest Administrative Account Personas
 * Fixed UUID mappings matching live deployed backend database records.
 */
export const KNOWN_ADMIN_ACTORS: Record<string, { name: string; email: string; role: string }> = {
  '01a11eec-ff90-73c8-972a-b88e3151ada0': {
    name: 'Super Admin',
    email: 'sevanest@admin.in',
    role: 'SUPER_ADMIN',
  },
  '01a12fa2-413e-7741-96e1-1047692e8527': {
    name: 'Operations Admin',
    email: 'operations.manager@sevanest.example.com',
    role: 'OPERATIONS_ADMIN',
  },
  '01a12fa2-3c86-7560-aff4-2da59d4b0a9e': {
    name: 'Verification Executive',
    email: 'verification.executive@sevanest.example.com',
    role: 'VERIFICATION_EXECUTIVE',
  },
  '01a12fa2-37c7-7531-ad8a-da94787eb8d3': {
    name: 'Support Executive',
    email: 'support.executive@sevanest.example.com',
    role: 'SUPPORT_EXECUTIVE',
  },
};

/**
 * Dynamic in-memory cache for admin user accounts fetched via GET /admin/users?type=ADMIN
 */
export const dynamicAdminAccountsCache = new Map<string, { name: string; email: string; role: string }>();

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  OPERATIONS_ADMIN: 'Operations Admin',
  VERIFICATION_EXECUTIVE: 'Verification Executive',
  VERIFICATION_SUPERVISOR: 'Verification Supervisor',
  SUPPORT_EXECUTIVE: 'Support Executive',
};

const PLACEHOLDER_SYNC_NAMES = new Set([
  'account',
  'staff',
  'admin',
  'administrator',
  'support staff',
  'admin user',
  'system operator',
  'user',
]);

let lastSuccessfulAdminSyncAt = 0;
let inFlightAdminSyncPromise: Promise<void> | null = null;

function extractAdminUsersList(payload: unknown): {
  list: Array<Record<string, unknown>>;
  total: number;
} {
  if (Array.isArray(payload)) {
    return { list: payload as Array<Record<string, unknown>>, total: payload.length };
  }
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    const list = Array.isArray(rec.data)
      ? (rec.data as Array<Record<string, unknown>>)
      : Array.isArray(rec.items)
      ? (rec.items as Array<Record<string, unknown>>)
      : Array.isArray(rec.users)
      ? (rec.users as Array<Record<string, unknown>>)
      : [];
    const meta = rec.meta as Record<string, unknown> | undefined;
    const total =
      typeof meta?.total === 'number'
        ? meta.total
        : typeof meta?.totalCount === 'number'
        ? meta.totalCount
        : list.length;
    return { list, total };
  }
  return { list: [], total: 0 };
}

function cacheAdminUserRecord(u: Record<string, unknown>): void {
  const ids = [u.id, u.userId, u.staffId]
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .map((v) => v.trim());
  if (ids.length === 0) return;

  const email = String(u.email || '').trim();
  const rawRole = String(
    (Array.isArray(u.roles) ? u.roles[0] : u.role || u.primaryRole) || 'ADMIN'
  )
    .trim()
    .toUpperCase();
  const combinedNames = [u.firstName, u.lastName]
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .join(' ')
    .trim();
  const candidatePersonalName =
    (typeof u.fullName === 'string' && u.fullName.trim()) ||
    (typeof u.name === 'string' && u.name.trim()) ||
    (typeof u.displayName === 'string' && u.displayName.trim()) ||
    combinedNames ||
    '';
  const normalizedCandidate = candidatePersonalName.trim().toLowerCase();
  const realPersonalName =
    candidatePersonalName && !PLACEHOLDER_SYNC_NAMES.has(normalizedCandidate)
      ? candidatePersonalName.trim()
      : '';
  const name =
    realPersonalName ||
    ROLE_DISPLAY_NAMES[rawRole] ||
    (email ? email.split('@')[0] : 'Administrator');

  for (const id of ids) {
    dynamicAdminAccountsCache.set(id, { name, email, role: rawRole });
  }
}

export function resetAdminAccountsSyncState(): void {
  lastSuccessfulAdminSyncAt = 0;
  inFlightAdminSyncPromise = null;
  dynamicAdminAccountsCache.clear();
}

export async function syncAdminAccountsCache(): Promise<void> {
  if (
    (lastSuccessfulAdminSyncAt > 0 && Date.now() - lastSuccessfulAdminSyncAt < 60_000) ||
    (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test')
  ) {
    return;
  }
  if (inFlightAdminSyncPromise) {
    return inFlightAdminSyncPromise;
  }
  inFlightAdminSyncPromise = (async () => {
    try {
      const firstRes = await httpClient.get<unknown>('/admin/users', {
        params: { type: 'ADMIN', page: 1, limit: 100 },
      });
      const first = extractAdminUsersList(firstRes.data);
      first.list.forEach(cacheAdminUserRecord);

      const totalPages = Math.min(Math.max(1, Math.ceil(first.total / 100)), 5);
      for (let page = 2; page <= totalPages; page++) {
        const nextRes = await httpClient.get<unknown>('/admin/users', {
          params: { type: 'ADMIN', page, limit: 100 },
        });
        const next = extractAdminUsersList(nextRes.data);
        if (next.list.length === 0) break;
        next.list.forEach(cacheAdminUserRecord);
      }

      lastSuccessfulAdminSyncAt = Date.now();
    } catch {
      // Non-blocking: preserves ability to retry when an authorized session signs in
    } finally {
      inFlightAdminSyncPromise = null;
    }
  })();
  return inFlightAdminSyncPromise;
}

/**
 * Truthfully resolves the actor's identity from authoritative backend data.
 * Never defaults to generic names like "System Operator".
 */
export function resolveActorIdentity(
  actorId?: string | null,
  actorRole?: string | null,
  metadata?: Record<string, unknown> | null,
  rawActorName?: string | null,
  rawActorEmail?: string | null,
  rawActorType?: string | null
): {
  name: string;
  email?: string;
  role: string;
  type: string;
} {
  const cleanId = String(actorId || '').trim();
  const rawRoleText = String(
    actorRole ||
      (typeof metadata?.actorRole === 'string' ? metadata.actorRole : '') ||
      (typeof metadata?.role === 'string' ? metadata.role : '') ||
      ''
  ).trim();
  const cleanRole = rawRoleText.toUpperCase();
  const cleanActorName = String(
    rawActorName ||
      (typeof metadata?.actorName === 'string' ? metadata.actorName : '') ||
      ''
  ).trim();
  const cleanActorEmail = String(
    rawActorEmail ||
      (typeof metadata?.actorEmail === 'string' ? metadata.actorEmail : '') ||
      (typeof metadata?.email === 'string' ? metadata.email : '') ||
      ''
  ).trim();
  const explicitType = String(
    rawActorType ||
      (typeof metadata?.actorType === 'string' ? metadata.actorType : '') ||
      (typeof metadata?.actorKind === 'string' ? metadata.actorKind : '') ||
      ''
  )
    .trim()
    .toUpperCase();

  const resolvedType =
    explicitType === 'CUSTOMER' || explicitType === 'WORKER' || explicitType === 'SYSTEM' || explicitType === 'ADMIN'
      ? explicitType
      : 'ADMIN';

  // If specific non-generic actor name is already passed (e.g. from enriched payload or fixtures)
  if (
    cleanActorName &&
    cleanActorName !== 'System Operator' &&
    cleanActorName !== 'STAFF' &&
    cleanActorName !== 'ADMIN' &&
    cleanActorName.toLowerCase() !== 'actor identity unavailable'
  ) {
    return {
      name: cleanActorName,
      email: cleanActorEmail || undefined,
      role: cleanRole || (resolvedType === 'CUSTOMER' || resolvedType === 'WORKER' || resolvedType === 'SYSTEM' ? resolvedType : 'ADMIN'),
      type: resolvedType,
    };
  }

  // If specific actor email is passed
  if (cleanActorEmail) {
    return {
      name: cleanActorEmail,
      email: cleanActorEmail,
      role: cleanRole || (resolvedType === 'CUSTOMER' || resolvedType === 'WORKER' || resolvedType === 'SYSTEM' ? resolvedType : 'ADMIN'),
      type: resolvedType,
    };
  }

  // Check known canonical admin personas
  if (cleanId && KNOWN_ADMIN_ACTORS[cleanId]) {
    const known = KNOWN_ADMIN_ACTORS[cleanId];
    return {
      name: known.name,
      email: known.email,
      role: cleanRole || known.role,
      type: 'ADMIN',
    };
  }

  // Check dynamic admin cache populated from GET /admin/users?type=ADMIN
  if (cleanId && dynamicAdminAccountsCache.has(cleanId)) {
    const cached = dynamicAdminAccountsCache.get(cleanId)!;
    return {
      name: cached.name,
      email: cached.email,
      role: cleanRole || cached.role,
      type: 'ADMIN',
    };
  }

  // Check already-authenticated staff session user if actor UUID matches directly
  if (cleanId) {
    const currentUser = useAuthStore.getState?.()?.user;
    if (
      currentUser &&
      (currentUser.id === cleanId || (currentUser.staffId && currentUser.staffId === cleanId))
    ) {
      const normalizedUserRole = String(currentUser.role || '').trim().toUpperCase();
      const userName =
        (currentUser.name && !PLACEHOLDER_SYNC_NAMES.has(currentUser.name.trim().toLowerCase())
          ? currentUser.name.trim()
          : '') ||
        ROLE_DISPLAY_NAMES[normalizedUserRole] ||
        currentUser.email;
      if (userName) {
        return {
          name: userName,
          email: currentUser.email || undefined,
          role: cleanRole || normalizedUserRole || 'ADMIN',
          type: 'ADMIN',
        };
      }
    }
  }

  // If role is known (case-insensitive, e.g. from backend actorRole)
  if (cleanRole) {
    const roleLabels: Record<string, string> = {
      SUPER_ADMIN: 'Super Admin',
      OPERATIONS_ADMIN: 'Operations Admin',
      VERIFICATION_EXECUTIVE: 'Verification Executive',
      VERIFICATION_SUPERVISOR: 'Verification Supervisor',
      SUPPORT_EXECUTIVE: 'Support Executive',
      ADMIN: 'Administrator',
      SYSTEM: 'System Automated Process',
    };
    if (roleLabels[cleanRole]) {
      return {
        name: roleLabels[cleanRole],
        role: cleanRole,
        type: cleanRole === 'SYSTEM' ? 'SYSTEM' : 'ADMIN',
      };
    }
  }

  // Check if this event was generated by a Customer or Domestic Worker
  const userType = String(
    explicitType ||
      metadata?.userType ||
      metadata?.type ||
      metadata?.creatorKind ||
      metadata?.authorKind ||
      metadata?.appType ||
      ''
  ).toUpperCase();
  if (cleanRole === 'CUSTOMER' || userType === 'CUSTOMER') {
    return {
      name: cleanId ? `Customer (${cleanId.slice(0, 8)}…)` : 'Customer Account',
      role: 'CUSTOMER',
      type: 'CUSTOMER',
    };
  }
  if (cleanRole === 'WORKER' || userType === 'WORKER') {
    return {
      name: cleanId ? `Worker (${cleanId.slice(0, 8)}…)` : 'Domestic Worker',
      role: 'WORKER',
      type: 'WORKER',
    };
  }

  // System-generated action with explicit SYSTEM indicator
  if (cleanId.toUpperCase() === 'SYSTEM' || cleanRole === 'SYSTEM' || explicitType === 'SYSTEM') {
    return {
      name: 'System Automated Process',
      role: 'SYSTEM',
      type: 'SYSTEM',
    };
  }

  // Explicit ADMIN type without resolved name/email/role
  if (explicitType === 'ADMIN') {
    return {
      name: cleanId ? `Administrator (${cleanId.slice(0, 8)}…)` : 'Administrator',
      role: cleanRole || 'ADMIN',
      type: 'ADMIN',
    };
  }

  // Unresolvable actor ID: state truthfully that identity is unavailable
  return {
    name: 'Actor identity unavailable',
    role: cleanRole || 'UNAVAILABLE',
    type: 'UNKNOWN',
  };
}

/**
 * Meaningful Human-Readable Descriptions & Status based on genuine backend event keys.
 */
export const ACTION_DESCRIPTIONS: Record<string, { label: string; outcome: string }> = {
  'auth.login': { label: 'Staff Sign In', outcome: 'SUCCESS' },
  'auth.logout': { label: 'Staff Sign Out', outcome: 'SUCCESS' },
  'worker.sensitive_view': { label: 'Sensitive Worker Profile Data Accessed', outcome: 'AUDITED_READ' },
  'attendance.correct': { label: 'Attendance Record Corrected', outcome: 'MUTATED' },
  'matching.candidates': { label: 'Candidate Matching Query Executed', outcome: 'QUERY' },
  'verification.start_review': { label: 'Worker KYC Review Initiated', outcome: 'IN_REVIEW' },
  'verification.approve': { label: 'Worker Verification Check Approved', outcome: 'APPROVED' },
  'verification.reject': { label: 'Worker Verification Check Rejected', outcome: 'REJECTED' },
  'verification.document_view': { label: 'KYC Verification Document Inspected', outcome: 'AUDITED_READ' },
  'ticket.close': { label: 'Support Grievance Ticket Closed', outcome: 'CLOSED' },
  'ticket.message': { label: 'Support Ticket Staff Message Logged', outcome: 'RECORDED' },
  'worker.emergency_contact.update': { label: 'Worker Emergency Contact Updated', outcome: 'MUTATED' },
  'emergency_contact_request.created': { label: 'Emergency Contact Update Request Submitted', outcome: 'SUBMITTED' },
  'emergency_contact_request.start_review': { label: 'Emergency Contact Request Claimed for Review', outcome: 'IN_REVIEW' },
  'emergency_contact_request.remark_added': { label: 'Emergency Contact Request Remark Added', outcome: 'RECORDED' },
  'emergency_contact_request.approved': { label: 'Emergency Contact Update Request Approved', outcome: 'APPROVED' },
  'emergency_contact_request.rejected': { label: 'Emergency Contact Update Request Rejected', outcome: 'REJECTED' },
  'emergency_contact_request.overridden': { label: 'Emergency Contact Request Overridden by Super Admin', outcome: 'OVERRIDDEN' },
  'payment.refund': { label: 'Customer Payment Refund Processed', outcome: 'REFUNDED' },
  'worker.blacklist': { label: 'Worker Blacklisted with Disciplinary Cause', outcome: 'BLACKLISTED' },
  'worker.unblacklist': { label: 'Worker Blacklist Disciplinary Hold Lifted', outcome: 'UNBLACKLISTED' },
  'worker.status_change': { label: 'Worker Account Status Modified', outcome: 'MUTATED' },
  'customer.profile_create': { label: 'Customer Account Profile Created', outcome: 'CREATED' },
  'user.register': { label: 'User Account Registered', outcome: 'REGISTERED' },
  'user.status_change': { label: 'Account Status Changed (Suspend / Reactivate)', outcome: 'MUTATED' },
  'user.role_change': { label: 'Admin User Role Modified', outcome: 'MUTATED' },
  'security.access_denied': { label: 'Attempted Access Denied (Unauthorized)', outcome: 'DENIED' },
  'security.access_denied_repeated': { label: 'Repeated Unauthorized Access Blocked', outcome: 'BLOCKED' },
  'role.permissions_set': { label: 'Role Permissions Modified', outcome: 'MUTATED' },
  'role.permissions_update': { label: 'Role Permission Matrix Updated', outcome: 'MUTATED' },
  'report.export': { label: 'Operational Analytics Report Exported', outcome: 'EXPORTED' },
  // Backward compatibility labels for mock fixtures
  'VERIF_APPROVE_DOC': { label: 'Approved Aadhaar Identity & Address Proof', outcome: 'APPROVED' },
  'VERIF_REJECT_DOC': { label: 'Rejected Worker Verification Document', outcome: 'REJECTED' },
  'CONFIG_PUBLISH_FEES': { label: 'Fee Schedule Revision Published', outcome: 'MUTATED' },
  'CONFIG_UPDATE_ROLE': { label: 'Administrative Role Privileges Updated', outcome: 'MUTATED' },
  'REFUND_PROCESSED': { label: 'Authorized 100% Customer Refund', outcome: 'REFUNDED' },
  'WORKER_SUSPEND': { label: 'Suspended Worker Account', outcome: 'MUTATED' },
  'CUSTOMER_SUSPEND': { label: 'Suspended Customer Account', outcome: 'MUTATED' },
  'PII_REVEAL_CONTACT': { label: 'Revealed Customer Phone Number for Mediation', outcome: 'AUDITED_READ' },
  'BOOKING_CANCEL': { label: 'Cancelled Household Booking', outcome: 'CANCELLED' },
  'DISPUTE_ESCALATE': { label: 'Escalated Customer Dispute to Operations', outcome: 'ESCALATED' },
};

/**
 * Human-readable Entity Type Labels
 */
export const ENTITY_TYPE_LABELS: Record<string, string> = {
  worker_profile: 'Worker Profile',
  customer_profile: 'Customer Profile',
  worker_verification_check: 'Verification Check',
  verification_document: 'Verification Document',
  support_ticket: 'Support Ticket',
  emergency_contact_request: 'Emergency Contact Request',
  attendance_record: 'Attendance Record',
  session: 'Session Context',
  route: 'API Endpoint / Route',
  matching_request: 'Candidate Matcher',
  user: 'User Account',
  booking: 'Household Booking',
  payment: 'Payment Transaction',
  configuration: 'System Configuration',
  role: 'Administrative Role',
  WORKER: 'Worker Profile',
  CUSTOMER: 'Customer Profile',
  BOOKING: 'Household Booking',
  TRANSACTION: 'Payment Transaction',
  SUPPORT_TICKET: 'Support Ticket',
  CONFIGURATION: 'System Configuration',
  USER: 'User Account',
};

/**
 * Formats timestamps in Indian Standard Time (IST - Asia/Kolkata / UTC+05:30)
 * Preserves original ISO timestamp when valid.
 */
export function formatAuditTimestampIST(dateInput: string | number | Date | undefined | null): string {
  if (!dateInput) return 'Timestamp unavailable';

  try {
    const date = new Date(dateInput);
    if (isNaN(date.getTime())) {
      if (typeof dateInput === 'string' && dateInput.trim()) return dateInput.trim();
      return 'Timestamp unavailable';
    }

    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    })
      .format(date)
      .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
  } catch {
    return 'Timestamp unavailable';
  }
}

/**
 * Maps raw backend audit log objects into truthful, high-integrity domain items.
 * Strictly eliminates fake values (e.g. "System Operator", "10.0.0.1", "INITIAL -> COMMITTED").
 */
export function mapBackendAuditLogToItem(raw: Record<string, unknown>): AuditLogItem {
  const id = String(raw.id || raw.auditId || 'AUD-0');
  const actorObj =
    raw.actor && typeof raw.actor === 'object' && !Array.isArray(raw.actor)
      ? (raw.actor as Record<string, unknown>)
      : null;
  const rawActorId = String(
    raw.actorId ||
      raw.actorStaffId ||
      raw.actorUserId ||
      raw.actor_id ||
      actorObj?.id ||
      actorObj?.userId ||
      ''
  ).trim();
  const rawActorRole =
    raw.actorRole !== undefined && raw.actorRole !== null
      ? String(raw.actorRole)
      : typeof actorObj?.role === 'string'
      ? actorObj.role
      : typeof actorObj?.primaryRole === 'string'
      ? actorObj.primaryRole
      : undefined;
  const rawActorType =
    typeof raw.actorType === 'string'
      ? raw.actorType
      : typeof raw.actorKind === 'string'
      ? raw.actorKind
      : typeof raw.actor_type === 'string'
      ? raw.actor_type
      : typeof actorObj?.type === 'string'
      ? actorObj.type
      : typeof actorObj?.kind === 'string'
      ? actorObj.kind
      : null;
  const rawActorName =
    typeof raw.actorName === 'string'
      ? raw.actorName
      : typeof actorObj?.fullName === 'string'
      ? actorObj.fullName
      : typeof actorObj?.name === 'string'
      ? actorObj.name
      : null;
  const rawActorEmail =
    typeof raw.actorEmail === 'string'
      ? raw.actorEmail
      : typeof actorObj?.email === 'string'
      ? actorObj.email
      : null;
  const rawAction = String(raw.action || raw.actionType || 'system.event');
  const metadata = (raw.metadata && typeof raw.metadata === 'object' ? (raw.metadata as Record<string, unknown>) : null);

  // 1. Truthful Actor Identity Resolution (never confuses actor UUID with target entityId)
  const actor = resolveActorIdentity(
    rawActorId,
    rawActorRole,
    metadata,
    rawActorName,
    rawActorEmail,
    rawActorType
  );

  // 2. Action and Outcome Details
  const actionKey = rawAction;
  const actionType = rawAction as Exclude<AuditActionType, 'ALL'>;
  const actionLookup = ACTION_DESCRIPTIONS[rawAction];

  let summary = '';
  if (typeof raw.summary === 'string' && raw.summary.trim() && raw.summary !== 'Audit action logged') {
    summary = raw.summary.trim();
  } else if (typeof raw.description === 'string' && raw.description.trim()) {
    summary = raw.description.trim();
  } else if (actionLookup) {
    summary = actionLookup.label;
    // Enrich with metadata context if available
    if (metadata) {
      if (Array.isArray(metadata.groups) && metadata.groups.length > 0) {
        summary = `${actionLookup.label} (${metadata.groups.join(', ')})`;
      } else if (metadata.checkType) {
        summary = `${actionLookup.label} (${metadata.checkType})`;
      } else if (metadata.from && metadata.to) {
        summary = `${actionLookup.label} (${metadata.from} → ${metadata.to})`;
      } else if (metadata.method) {
        summary = `${actionLookup.label} (via ${metadata.method})`;
      } else if (metadata.roleCode) {
        summary = `${actionLookup.label} (${metadata.roleCode})`;
      }
    }
  } else {
    // Humanize unknown dot-separated action key
    summary = rawAction
      .split('.')
      .map((part) => part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(': ');
  }

  // Determine outcome
  let outcome = actionLookup?.outcome || 'RECORDED';
  if (rawAction === 'security.access_denied') outcome = 'DENIED';
  else if (rawAction === 'security.access_denied_repeated') outcome = 'BLOCKED';
  else if (metadata?.to === 'REJECTED') outcome = 'REJECTED';
  else if (metadata?.to === 'APPROVED') outcome = 'APPROVED';

  // 3. Target Entity Resolution
  const rawEntityType = String(raw.entityType || raw.targetEntityType || 'system');
  const targetEntityType = rawEntityType;
  const targetEntityDisplay = ENTITY_TYPE_LABELS[rawEntityType] || rawEntityType;

  let targetRecordId = raw.entityId !== undefined && raw.entityId !== null ? String(raw.entityId) : '';
  if (!targetRecordId && raw.targetRecordId) {
    targetRecordId = String(raw.targetRecordId);
  }
  if (!targetRecordId && metadata?.route) {
    targetRecordId = String(metadata.route);
  }

  // 4. Genuine Timestamp
  const recordedAtUtc = raw.createdAt ? String(raw.createdAt) : raw.timestamp ? String(raw.timestamp) : undefined;
  const timestamp = recordedAtUtc ? formatAuditTimestampIST(recordedAtUtc) : 'Timestamp unavailable';

  // 5. Genuine Operational Justification (Reason)
  let operationalRemarks: string | undefined = undefined;
  if (
    typeof raw.operationalRemarks === 'string' &&
    raw.operationalRemarks.trim() &&
    raw.operationalRemarks.trim() !== 'Recorded in immutable audit trail.'
  ) {
    operationalRemarks = raw.operationalRemarks.trim();
  } else if (
    typeof raw.remarks === 'string' &&
    raw.remarks.trim() &&
    raw.remarks.trim() !== 'Recorded in immutable audit trail.'
  ) {
    operationalRemarks = raw.remarks.trim();
  } else if (typeof raw.reason === 'string' && raw.reason.trim()) {
    operationalRemarks = raw.reason.trim();
  } else if (typeof metadata?.reason === 'string' && metadata.reason.trim()) {
    operationalRemarks = metadata.reason.trim();
  } else if (typeof metadata?.reasonCode === 'string' && metadata.reasonCode.trim()) {
    operationalRemarks = `Reason code: ${metadata.reasonCode.trim()}`;
  } else if (typeof metadata?.justification === 'string' && metadata.justification.trim()) {
    operationalRemarks = metadata.justification.trim();
  } else if (typeof metadata?.auditReason === 'string' && metadata.auditReason.trim()) {
    operationalRemarks = metadata.auditReason.trim();
  } else if (typeof raw.auditReason === 'string' && raw.auditReason.trim()) {
    operationalRemarks = raw.auditReason.trim();
  }

  // 6. Before vs After State Snapshots
  let preMutationState = (raw.preMutationState || raw.before || raw.previousState || raw.oldValue || undefined) as Record<string, unknown> | undefined;
  let postMutationState = (raw.postMutationState || raw.after || raw.newState || raw.newValue || undefined) as Record<string, unknown> | undefined;
  let changedFields: string[] = [];

  if (raw.changedFields && Array.isArray(raw.changedFields)) {
    changedFields = raw.changedFields.map(String);
  }

  // Handle role.permissions_set metadata snapshots
  if (rawAction === 'role.permissions_set' && metadata) {
    if (Array.isArray(metadata.added) || Array.isArray(metadata.removed)) {
      preMutationState = {
        roleCode: metadata.roleCode,
        removedPermissions: Array.isArray(metadata.removed) ? metadata.removed : [],
      };
      postMutationState = {
        roleCode: metadata.roleCode,
        addedPermissions: Array.isArray(metadata.added) ? metadata.added : [],
      };
      changedFields = ['permissions'];
    }
  }

  // If explicit snapshots were not recorded, check if metadata records 'from' and 'to'
  if (!preMutationState && !postMutationState && metadata) {
    if (metadata.from !== undefined || metadata.to !== undefined) {
      preMutationState = { status: metadata.from ?? null };
      postMutationState = { status: metadata.to ?? null };
      changedFields = ['status'];
      if (metadata.date) {
        preMutationState.date = metadata.date;
        postMutationState.date = metadata.date;
      }
      if (metadata.checkType) {
        preMutationState.checkType = metadata.checkType;
        postMutationState.checkType = metadata.checkType;
      }
    }
  }

  // 7. Session & Network Metadata (Strictly NO fake 10.0.0.1)
  let ipAddress: string | undefined = undefined;
  if (typeof raw.ipAddress === 'string' && raw.ipAddress.trim() && raw.ipAddress.trim() !== '10.0.0.1') {
    ipAddress = raw.ipAddress.trim();
  } else if (typeof raw.ip === 'string' && raw.ip.trim() && raw.ip.trim() !== '10.0.0.1') {
    ipAddress = raw.ip.trim();
  } else if (typeof metadata?.ipAddress === 'string' && metadata.ipAddress.trim() && metadata.ipAddress.trim() !== '10.0.0.1') {
    ipAddress = metadata.ipAddress.trim();
  } else if (typeof metadata?.ip === 'string' && metadata.ip.trim() && metadata.ip.trim() !== '10.0.0.1') {
    ipAddress = metadata.ip.trim();
  } else if (typeof metadata?.clientIp === 'string' && metadata.clientIp.trim() && metadata.clientIp.trim() !== '10.0.0.1') {
    ipAddress = metadata.clientIp.trim();
  }

  const requestId =
    (typeof raw.requestId === 'string' && raw.requestId.trim()) ||
    (typeof raw.correlationId === 'string' && raw.correlationId.trim()) ||
    (typeof metadata?.requestId === 'string' && metadata.requestId.trim()) ||
    (typeof metadata?.correlationId === 'string' && metadata.correlationId.trim()) ||
    undefined;
  const sessionId =
    (typeof raw.sessionId === 'string' && raw.sessionId.trim()) ||
    (typeof metadata?.sessionId === 'string' && metadata.sessionId.trim()) ||
    (rawEntityType === 'session' && targetRecordId ? targetRecordId : undefined);

  return {
    id,
    actorStaffId: rawActorId || (actor.type === 'SYSTEM' ? 'SYSTEM' : ''),
    actorName: actor.name,
    actorEmail: actor.email,
    actorRole: actor.role,
    actorType: actor.type,
    actionType,
    actionKey,
    targetRecordId: targetRecordId || 'N/A',
    targetEntityType,
    targetEntityDisplay,
    summary,
    ipAddress,
    timestamp,
    recordedAtUtc,
    preMutationState,
    postMutationState,
    operationalRemarks,
    outcome,
    requestId,
    sessionId,
    metadata: metadata || undefined,
    changedFields: changedFields.length > 0 ? changedFields : undefined,
  };
}

function buildMockTimestamp(daysAgo: number, hoursOffset = 0): { timestamp: string; recordedAtUtc: string } {
  const dt = new Date(Date.now() - (daysAgo * 24 + hoursOffset) * 60 * 60 * 1000);
  return {
    timestamp: formatAuditTimestampIST(dt),
    recordedAtUtc: dt.toISOString(),
  };
}

export class MockAuditRepository implements IAuditRepository {
  private auditLogs: AuditLogItem[] = [
    {
      id: 'AUD-901',
      actorStaffId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      actorName: 'Verification Executive',
      actorEmail: 'verification.executive@sevanest.example.com',
      actorRole: 'VERIFICATION_EXECUTIVE',
      actorType: 'ADMIN',
      actionType: 'VERIF_APPROVE_DOC',
      actionKey: 'verification.approve',
      targetRecordId: 'W-10482',
      targetEntityType: 'WORKER',
      targetEntityDisplay: 'Worker Profile',
      summary: 'Approved Aadhaar Identity & Address Proof',
      ipAddress: '10.0.4.12',
      ...buildMockTimestamp(0, 1),
      preMutationState: {
        workerId: 'W-10482',
        verificationStatus: 'UNDER_REVIEW',
        checkAadhaar: 'PENDING',
      },
      postMutationState: {
        workerId: 'W-10482',
        verificationStatus: 'VERIFIED',
        checkAadhaar: 'APPROVED',
      },
      changedFields: ['verificationStatus', 'checkAadhaar'],
      operationalRemarks: 'Aadhaar QR verified against UIDAI offline XML standard. Photograph and address match residential inspection.',
      outcome: 'APPROVED',
    },
    {
      id: 'AUD-902',
      actorStaffId: '01a11eec-ff90-73c8-972a-b88e3151ada0',
      actorName: 'Super Admin',
      actorEmail: 'sevanest@admin.in',
      actorRole: 'SUPER_ADMIN',
      actorType: 'ADMIN',
      actionType: 'CONFIG_PUBLISH_FEES',
      actionKey: 'configuration.publish_fees',
      targetRecordId: 'CFG-FEES-V2',
      targetEntityType: 'CONFIGURATION',
      targetEntityDisplay: 'System Configuration',
      summary: 'Updated Commercial Maid Booking Fee from ₹399 to ₹499',
      ipAddress: '10.0.1.2',
      ...buildMockTimestamp(0, 2),
      preMutationState: {
        maidBookingFeeINR: 399,
        version: 'V1.4',
      },
      postMutationState: {
        maidBookingFeeINR: 499,
        version: 'V2.0',
      },
      changedFields: ['maidBookingFeeINR', 'version'],
      operationalRemarks: 'Q3 operational price revision approved by commercial management committee.',
      outcome: 'MUTATED',
    },
    {
      id: 'AUD-903',
      actorStaffId: '01a12fa2-413e-7741-96e1-1047692e8527',
      actorName: 'Operations Admin',
      actorEmail: 'operations.manager@sevanest.example.com',
      actorRole: 'OPERATIONS_ADMIN',
      actorType: 'ADMIN',
      actionType: 'REFUND_PROCESSED',
      actionKey: 'payment.refund',
      targetRecordId: 'TXN-892104',
      targetEntityType: 'TRANSACTION',
      targetEntityDisplay: 'Payment Transaction',
      summary: 'Authorized 100% Refund (₹499.00) for Unsatisfactory Trial',
      ipAddress: '10.0.2.18',
      ...buildMockTimestamp(0, 3),
      preMutationState: {
        transactionId: 'TXN-892104',
        paymentStatus: 'REFUND_PENDING',
        settledAmountINR: 499,
      },
      postMutationState: {
        transactionId: 'TXN-892104',
        paymentStatus: 'REFUNDED',
        refundAmountINR: 499,
      },
      changedFields: ['paymentStatus', 'refundAmountINR'],
      operationalRemarks: 'Customer reported punctuality mismatch in scheduled cook trial; replacement declined. Refund approved under 100% money-back policy.',
      outcome: 'REFUNDED',
    },
    {
      id: 'AUD-904',
      actorStaffId: '01a12fa2-413e-7741-96e1-1047692e8527',
      actorName: 'Operations Admin',
      actorEmail: 'operations.manager@sevanest.example.com',
      actorRole: 'OPERATIONS_ADMIN',
      actorType: 'ADMIN',
      actionType: 'WORKER_SUSPEND',
      actionKey: 'worker.blacklist',
      targetRecordId: 'W-3819',
      targetEntityType: 'WORKER',
      targetEntityDisplay: 'Worker Profile',
      summary: 'Suspended Worker: Unannounced absence and dispute escalation',
      ipAddress: '10.0.2.18',
      ...buildMockTimestamp(1, 1),
      preMutationState: {
        workerId: 'W-3819',
        status: 'ACTIVE',
        isSuspended: false,
      },
      postMutationState: {
        workerId: 'W-3819',
        status: 'SUSPENDED',
        isSuspended: true,
      },
      changedFields: ['status', 'isSuspended'],
      operationalRemarks: 'Worker logged 3 consecutive unannounced absences without notice; pending disciplinary review by Operations.',
      outcome: 'BLACKLISTED',
    },
    {
      id: 'AUD-905',
      actorStaffId: '01a12fa2-37c7-7531-ad8a-da94787eb8d3',
      actorName: 'Support Executive',
      actorEmail: 'support.executive@sevanest.example.com',
      actorRole: 'SUPPORT_EXECUTIVE',
      actorType: 'ADMIN',
      actionType: 'PII_REVEAL_CONTACT',
      actionKey: 'worker.reveal_emergency_contact',
      targetRecordId: 'C-1092',
      targetEntityType: 'CUSTOMER',
      targetEntityDisplay: 'Customer Profile',
      summary: 'Revealed Customer Phone Number for Mediation in Ticket TKT-4921',
      ipAddress: '10.0.3.45',
      ...buildMockTimestamp(1, 3),
      preMutationState: {
        maskedPhone: '+91 98765 43210',
      },
      postMutationState: {
        revealedSessionDurationSec: 300,
      },
      changedFields: ['revealedSessionDurationSec'],
      operationalRemarks: 'Customer requested direct callback regarding urgent morning maid schedule dispute.',
      outcome: 'AUDITED_READ',
    },
    {
      id: 'AUD-906',
      actorStaffId: '01a12fa2-413e-7741-96e1-1047692e8527',
      actorName: 'Operations Admin',
      actorEmail: 'operations.manager@sevanest.example.com',
      actorRole: 'OPERATIONS_ADMIN',
      actorType: 'ADMIN',
      actionType: 'BOOKING_CANCEL',
      actionKey: 'booking.cancel',
      targetRecordId: 'B-84920',
      targetEntityType: 'BOOKING',
      targetEntityDisplay: 'Household Booking',
      summary: 'Cancelled Booking B-84920 upon Customer Relocation',
      ipAddress: '10.0.2.18',
      ...buildMockTimestamp(1, 5),
      preMutationState: {
        bookingId: 'B-84920',
        status: 'INTERVIEW_SCHEDULED',
      },
      postMutationState: {
        bookingId: 'B-84920',
        status: 'CANCELLED',
      },
      changedFields: ['status'],
      operationalRemarks: 'Customer relocated outside Hyderabad operating zone; slot released to workforce roster.',
      outcome: 'CANCELLED',
    },
    {
      id: 'AUD-907',
      actorStaffId: '01a11eec-ff90-73c8-972a-b88e3151ada0',
      actorName: 'Super Admin',
      actorEmail: 'sevanest@admin.in',
      actorRole: 'SUPER_ADMIN',
      actorType: 'ADMIN',
      actionType: 'CONFIG_UPDATE_ROLE',
      actionKey: 'user.role_change',
      targetRecordId: 'ROLE-OPERATIONS_ADMIN',
      targetEntityType: 'CONFIGURATION',
      targetEntityDisplay: 'System Configuration',
      summary: 'Delegated refunds.manage privilege to Operations Admin role',
      ipAddress: '10.0.1.2',
      ...buildMockTimestamp(2, 0),
      preMutationState: {
        role: 'OPERATIONS_ADMIN',
        permissionsCount: 15,
      },
      postMutationState: {
        role: 'OPERATIONS_ADMIN',
        permissionsCount: 16,
      },
      changedFields: ['permissionsCount'],
      operationalRemarks: 'Empowered Operations Admins to directly arbitrate customer trial refund requests without Super Admin escalation.',
      outcome: 'MUTATED',
    },
    {
      id: 'AUD-908',
      actorStaffId: '01a12fa2-37c7-7531-ad8a-da94787eb8d3',
      actorName: 'Support Executive',
      actorEmail: 'support.executive@sevanest.example.com',
      actorRole: 'SUPPORT_EXECUTIVE',
      actorType: 'ADMIN',
      actionType: 'DISPUTE_ESCALATE',
      actionKey: 'ticket.message',
      targetRecordId: 'TKT-4902',
      targetEntityType: 'SUPPORT_TICKET',
      targetEntityDisplay: 'Support Ticket',
      summary: 'Escalated Grievance TKT-4902 to Operations for Replacement Rematch',
      ipAddress: '10.0.3.45',
      ...buildMockTimestamp(2, 0),
      preMutationState: {
        ticketId: 'TKT-4902',
        status: 'INVESTIGATION_PENDING',
      },
      postMutationState: {
        ticketId: 'TKT-4902',
        status: 'ESCALATED',
      },
      changedFields: ['status'],
      operationalRemarks: 'Mediation failed: Customer requests immediate replacement under 30-day guarantee.',
      outcome: 'ESCALATED',
    },
  ];

  async getAuditLogs(criteria?: AuditFilterCriteria): Promise<PaginatedAuditLogs> {
    let filtered = this.auditLogs;

    const rangeFrom = criteria?.from?.trim();
    const rangeTo = criteria?.to?.trim();
    if (rangeFrom || rangeTo) {
      filtered = filtered.filter((l) => {
        if (!l.recordedAtUtc) return false;
        const itemDate = getISTDateString(l.recordedAtUtc);
        if (!itemDate) return false;
        if (rangeFrom && itemDate < rangeFrom) return false;
        if (rangeTo && itemDate > rangeTo) return false;
        return true;
      });
    }

    if (criteria?.actionType && criteria.actionType !== 'ALL') {
      const selected = criteria.actionType.toLowerCase();
      if (selected === 'customer_suspend' || selected === 'worker_suspend') {
        filtered = filtered.filter(
          (l) =>
            l.actionType === criteria.actionType ||
            l.actionKey === 'user.status_change' ||
            l.actionType.toLowerCase() === 'user.status_change' ||
            (selected === 'worker_suspend' && l.actionKey === 'worker.status_change')
        );
      } else if (!selected.includes('.') || selected.endsWith('.')) {
        const cleanPrefix = selected.endsWith('.') ? selected.slice(0, -1) : selected;
        filtered = filtered.filter(
          (l) =>
            l.actionType.toLowerCase().startsWith(cleanPrefix) ||
            (l.actionKey && l.actionKey.toLowerCase().startsWith(cleanPrefix))
        );
      } else {
        filtered = filtered.filter(
          (l) => l.actionType === criteria.actionType || l.actionKey === criteria.actionType
        );
      }
    } else if (criteria?.actionPrefix) {
      const prefix = criteria.actionPrefix.toLowerCase();
      filtered = filtered.filter(
        (l) => l.actionType.toLowerCase().startsWith(prefix) || (l.actionKey && l.actionKey.toLowerCase().startsWith(prefix))
      );
    }

    if (criteria?.actorStaffId && criteria.actorStaffId.trim()) {
      const q = criteria.actorStaffId.toLowerCase();
      filtered = filtered.filter(
        (l) =>
          l.actorStaffId.toLowerCase().includes(q) ||
          l.actorName.toLowerCase().includes(q) ||
          (l.actorEmail && l.actorEmail.toLowerCase().includes(q))
      );
    }

    if (criteria?.targetRecordId && criteria.targetRecordId.trim()) {
      const q = criteria.targetRecordId.toLowerCase();
      filtered = filtered.filter((l) => l.targetRecordId.toLowerCase().includes(q));
    }

    if (criteria?.search && criteria.search.trim()) {
      const q = criteria.search.toLowerCase();
      filtered = filtered.filter(
        (l) =>
          l.summary.toLowerCase().includes(q) ||
          l.targetRecordId.toLowerCase().includes(q) ||
          l.actorName.toLowerCase().includes(q) ||
          (l.actorEmail && l.actorEmail.toLowerCase().includes(q)) ||
          l.actorStaffId.toLowerCase().includes(q) ||
          l.id.toLowerCase().includes(q) ||
          l.actionType.toLowerCase().includes(q) ||
          (l.operationalRemarks && l.operationalRemarks.toLowerCase().includes(q))
      );
    }

    const page = criteria?.page || 1;
    const pageSize = criteria?.pageSize || 10;
    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const startIndex = (page - 1) * pageSize;
    const items = filtered.slice(startIndex, startIndex + pageSize);

    return {
      items: JSON.parse(JSON.stringify(items)),
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  }

  async getAuditLogById(id: string): Promise<AuditLogItem | null> {
    const log = this.auditLogs.find((l) => l.id === id);
    return log ? JSON.parse(JSON.stringify(log)) : null;
  }
}

export class RealAuditRepository implements IAuditRepository {
  async getAuditLogs(criteria?: AuditFilterCriteria): Promise<PaginatedAuditLogs> {
    try {
      // Ensure admin accounts cache is synced before resolving actor identities (non-blocking on errors)
      await syncAdminAccountsCache();

      const page = criteria?.page || 1;
      const limit = criteria?.pageSize || 20;
      const defaultRange = getLastThreeDaysISTRange();
      const effectiveFrom = criteria?.from?.trim() || defaultRange.from;
      const effectiveTo = criteria?.to?.trim() || defaultRange.to;

      const params: Record<string, unknown> = {
        page,
        limit,
        from: effectiveFrom,
        to: effectiveTo,
      };

      if (criteria?.actionType && criteria.actionType !== 'ALL') {
        if (criteria.actionType === 'CUSTOMER_SUSPEND' || criteria.actionType === 'WORKER_SUSPEND') {
          params.action = 'user.status_change';
        } else if (!criteria.actionType.includes('.') || criteria.actionType.endsWith('.')) {
          params.actionPrefix = criteria.actionType.endsWith('.')
            ? criteria.actionType.slice(0, -1)
            : criteria.actionType;
        } else {
          params.action = criteria.actionType;
        }
      } else if (criteria?.actionPrefix) {
        params.actionPrefix = criteria.actionPrefix;
      }

      if (criteria?.actorStaffId?.trim()) {
        params.actorId = criteria.actorStaffId.trim();
      }
      if (criteria?.entityType?.trim()) {
        params.entityType = criteria.entityType.trim();
      }
      if (criteria?.targetRecordId?.trim()) {
        params.entityId = criteria.targetRecordId.trim();
      }

      const trimmedSearch = criteria?.search?.trim();
      if (trimmedSearch) {
        // If search looks like a UUID, supply it as an entity or actor filter
        if (/^[0-9a-f-]{36}$/i.test(trimmedSearch)) {
          if (!params.actorId && !params.entityId) {
            params.entityId = trimmedSearch;
          }
        } else {
          // If search matches a known or synced administrative staff name or email, filter by actorId
          const lower = trimmedSearch.toLowerCase();
          for (const [id, acc] of Object.entries(KNOWN_ADMIN_ACTORS)) {
            if (acc.name.toLowerCase().includes(lower) || acc.email.toLowerCase().includes(lower)) {
              params.actorId = id;
              break;
            }
          }
          if (!params.actorId) {
            for (const [id, acc] of dynamicAdminAccountsCache.entries()) {
              if (acc.name.toLowerCase().includes(lower) || acc.email.toLowerCase().includes(lower)) {
                params.actorId = id;
                break;
              }
            }
          }
        }
      }

      let response = await httpClient.get('/admin/audit-logs', { params });
      let data = response.data;

      // DEF-005: Backend records customer suspend/reactivate events under user.status_change
      // against userId rather than customer profile id. When searching by UUID yields no rows,
      // resolve customerId -> userId via authorized GET /admin/customers/{id} and re-query.
      const extractRawItems = (payload: unknown): unknown[] => {
        if (Array.isArray(payload)) return payload;
        if (payload && typeof payload === 'object') {
          const rec = payload as Record<string, unknown>;
          if (Array.isArray(rec.data)) return rec.data;
          if (Array.isArray(rec.items)) return rec.items;
          if (Array.isArray(rec.logs)) return rec.logs;
        }
        return [];
      };

      if (
        trimmedSearch &&
        /^[0-9a-f-]{36}$/i.test(trimmedSearch) &&
        !criteria?.targetRecordId &&
        extractRawItems(data).length === 0 &&
        hasPermission(useAuthStore.getState().user?.permissions, PERMISSIONS.CUSTOMER_VIEW)
      ) {
        try {
          const custRes = await httpClient.get<Record<string, unknown>>(
            `/admin/customers/${encodeURIComponent(trimmedSearch)}`
          );
          const custPayload =
            custRes?.data && typeof custRes.data === 'object' && 'data' in custRes.data && custRes.data.data && typeof custRes.data.data === 'object'
              ? (custRes.data.data as Record<string, unknown>)
              : (custRes?.data as Record<string, unknown> | undefined);
          const resolvedUserId =
            typeof custPayload?.userId === 'string' && custPayload.userId.trim()
              ? custPayload.userId.trim()
              : undefined;
          if (resolvedUserId && resolvedUserId.toLowerCase() !== trimmedSearch.toLowerCase()) {
            response = await httpClient.get('/admin/audit-logs', {
              params: { ...params, entityId: resolvedUserId },
            });
            data = response.data;
          }
        } catch {
          // Non-customer UUID or unauthorized lookup: keep original empty result safely.
        }
      }

      let items: unknown[] = [];
      let totalCount = 0;

      if (Array.isArray(data)) {
        items = data;
        totalCount = data.length;
      } else if (data && typeof data === 'object') {
        const record = data as Record<string, unknown>;
        if (Array.isArray(record.data)) items = record.data;
        else if (Array.isArray(record.items)) items = record.items;
        else if (Array.isArray(record.logs)) items = record.logs;

        const meta = record.meta as Record<string, unknown> | undefined;
        totalCount =
          typeof meta?.total === 'number'
            ? meta.total
            : typeof meta?.totalCount === 'number'
            ? meta.totalCount
            : typeof record.totalCount === 'number'
            ? record.totalCount
            : typeof record.total === 'number'
            ? record.total
            : items.length;
      }

      let mappedItems = items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(mapBackendAuditLogToItem);

      // Defensive IST date guard: exclude any event outside [effectiveFrom, effectiveTo] if the server ignores date filters
      const preDateFilterCount = mappedItems.length;
      mappedItems = mappedItems.filter((item) => {
        if (!item.recordedAtUtc) return true;
        const itemDateIST = getISTDateString(item.recordedAtUtc);
        if (!itemDateIST) return true;
        return itemDateIST >= effectiveFrom && itemDateIST <= effectiveTo;
      });
      if (mappedItems.length < preDateFilterCount) {
        if (mappedItems.length === 0 && page === 1) {
          totalCount = 0;
        } else {
          totalCount = Math.min(totalCount, (page - 1) * limit + mappedItems.length);
        }
      }

      const usedServerSearchFilter = Boolean(params.actorId || params.entityId);
      // Client-side text refinement for non-UUID searches
      if (trimmedSearch && !/^[0-9a-f-]{36}$/i.test(trimmedSearch)) {
        const q = trimmedSearch.toLowerCase();
        mappedItems = mappedItems.filter(
          (l) =>
            l.summary.toLowerCase().includes(q) ||
            l.targetRecordId.toLowerCase().includes(q) ||
            l.actorName.toLowerCase().includes(q) ||
            (l.actorEmail && l.actorEmail.toLowerCase().includes(q)) ||
            l.actorStaffId.toLowerCase().includes(q) ||
            l.id.toLowerCase().includes(q) ||
            l.actionType.toLowerCase().includes(q) ||
            (l.actionKey && l.actionKey.toLowerCase().includes(q)) ||
            (l.operationalRemarks && l.operationalRemarks.toLowerCase().includes(q))
        );
        if (!usedServerSearchFilter && mappedItems.length === 0 && page === 1) {
          totalCount = 0;
        }
      }

      const totalPages = totalCount === 0 ? 1 : Math.max(1, Math.ceil(totalCount / limit));

      return {
        items: mappedItems,
        totalCount,
        page,
        pageSize: limit,
        totalPages,
      };
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getAuditLogById(id: string): Promise<AuditLogItem | null> {
    if (!id?.trim()) return null;
    try {
      const result = await this.getAuditLogs({ pageSize: 100 });
      return result.items.find((l) => l.id === id) || null;
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export { RealAuditRepository as AuditRepositoryImpl };

export function createAuditRepository(): IAuditRepository {
  if (env.VITE_USE_MOCK_AUTH) {
    return new MockAuditRepository();
  }
  return new RealAuditRepository();
}

export const auditRepository = createAuditRepository();
