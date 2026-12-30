import {
  SupportTicketDetail,
  SupportFilterCriteria,
  PaginatedSupportTickets,
  ISupportRepository,
  TicketCaseNote,
  DisputeCategory,
  SupportMessage,
  TicketHistoryEvent,
  SupportEscalationDetails,
} from '../domain/types';
import { formatResolvedStaffActor, getRoleDisplayLabel } from '../domain/supportTimeline';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasAnyPermission } from '../../../core/rbac/permissions';
import { dynamicAdminAccountsCache } from '../../audit/data/auditRepository';
import { httpClient } from '../../../core/api/httpClient';
import {
  getCustomerPhone,
  getWorkerPhone,
  preloadCustomerPhones,
  preloadWorkerPhones,
  formatPhoneNumber,
  getCustomerName,
  setCustomerName,
  getWorkerName,
  setWorkerName,
} from '../../../core/utils/phoneDirectory';
import { env } from '../../../core/config/env';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';

export class MockSupportRepository implements ISupportRepository {
  private tickets: SupportTicketDetail[] = [
    {
      id: 'TKT-4921',
      complainantId: 'C-1092',
      complainantName: 'Anand Sharma',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 98765 43210',
      subjectWorkerId: 'W-10482',
      subjectWorkerName: 'Sunita Devi',
      serviceCategory: 'House Maid',
      disputeCategory: 'ATTENDANCE_BREACH',
      description: 'Worker did not arrive for scheduled morning cleaning shift (07:00 AM); customer phone calls went unanswered.',
      bookingRef: 'B-84920',
      priority: 'HIGH',
      slaStatus: 'AT_RISK',
      slaRemainingText: 'SLA Window: Impending Breach (<25% remaining)',
      assignedToStaffId: 'STAFF-SUPP-01',
      assignedToStaffName: 'Pooja (Support Exec)',
      status: 'INVESTIGATION_PENDING',
      createdAt: 'Recent Intake',
      caseNotes: [
        {
          id: 'NOTE-01',
          authorName: 'System / Customer App',
          authorRole: 'Automated Intake',
          timestamp: 'Recent Event',
          noteText: 'Customer submitted grievance ticket via mobile app. SLA timer initialized.',
          noteType: 'INTERNAL_NOTE',
        },
        {
          id: 'NOTE-02',
          authorName: 'Pooja (Support Exec)',
          authorRole: 'Support Executive',
          timestamp: 'Recent Event',
          noteText: 'Telephonic call to worker: Phone unreachable. Dialed emergency contact: Family member states worker has family medical emergency.',
          noteType: 'TELEPHONIC_LOG',
        },
      ],
    },
    {
      id: 'TKT-4919',
      complainantId: 'W-10484',
      complainantName: 'Meena Bai',
      complainantType: 'WORKER',
      complainantPhoneMasked: '+91 91234 56789',
      serviceCategory: 'Cook',
      disputeCategory: 'PAYMENT_QUERY',
      description: 'Worker requested clarification regarding monthly platform fee deduction and payout timeline.',
      priority: 'MEDIUM',
      slaStatus: 'NORMAL',
      slaRemainingText: 'SLA Window: Normal (>50% remaining)',
      status: 'CREATED',
      createdAt: 'Recent Intake',
      caseNotes: [
        {
          id: 'NOTE-03',
          authorName: 'System / Worker App',
          authorRole: 'Automated Intake',
          timestamp: 'Recent Event',
          noteText: 'Worker logged payout inquiry via worker mobile application.',
          noteType: 'INTERNAL_NOTE',
        },
      ],
    },
    {
      id: 'TKT-4902',
      complainantId: 'C-2091',
      complainantName: 'Priya Reddy',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 94401 23456',
      subjectWorkerId: 'W-10484',
      subjectWorkerName: 'Meena Bai',
      serviceCategory: 'Cook',
      disputeCategory: 'REPLACEMENT_REQUEST',
      description: 'Customer requested immediate cook rematch due to ongoing dietary preparation mismatches.',
      bookingRef: 'B-84912',
      priority: 'CRITICAL',
      slaStatus: 'BREACHED',
      slaRemainingText: 'SLA Window: Breached / Escalated',
      status: 'ESCALATED',
      createdAt: 'Escalated Case',
      caseNotes: [
        {
          id: 'NOTE-04',
          authorName: 'Amit (Support Exec)',
          authorRole: 'Support Executive',
          timestamp: 'Recent Event',
          noteText: 'Mediation concluded: Customer requests alternative verified cook under 30-day guarantee.',
          noteType: 'TELEPHONIC_LOG',
        },
        {
          id: 'NOTE-05',
          authorName: 'Amit (Support Exec)',
          authorRole: 'Support Executive',
          timestamp: 'Recent Event',
          noteText: 'Case escalated to Operations Admin for immediate candidate matching from verified pool.',
          noteType: 'ESCALATION_SUMMARY',
        },
      ],
    },
    {
      id: 'TKT-4890',
      complainantId: 'C-3081',
      complainantName: 'Rajesh Kumar',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 99881 23456',
      subjectWorkerId: 'W-10483',
      subjectWorkerName: 'Ramesh Yadav',
      serviceCategory: 'Driver',
      disputeCategory: 'SERVICE_QUALITY',
      description: 'Customer raised query regarding driver route knowledge for airport pickup route.',
      bookingRef: 'B-84890',
      priority: 'LOW',
      slaStatus: 'NORMAL',
      assignedToStaffId: 'STAFF-SUPP-01',
      assignedToStaffName: 'Pooja (Support Exec)',
      status: 'RESOLVED',
      createdAt: 'Case Closed',
      caseNotes: [
        {
          id: 'NOTE-06',
          authorName: 'Pooja (Support Exec)',
          authorRole: 'Support Executive',
          timestamp: 'Case Closed',
          noteText: 'Contacted driver: Provided GPS navigation guidelines. Customer confirmed issue resolved satisfactorily.',
          noteType: 'RESOLUTION_SUMMARY',
        },
      ],
    },
    {
      id: 'TKT-4877',
      complainantId: 'W-10485',
      complainantName: 'Lakshmi Devi',
      complainantType: 'WORKER',
      complainantPhoneMasked: '+91 99887 65432',
      serviceCategory: 'Babysitter',
      disputeCategory: 'BEHAVIORAL_DISPUTE',
      description: 'Worker reported unannounced late-evening overtime requirements without prior agreement.',
      bookingRef: 'B-84870',
      priority: 'MEDIUM',
      slaStatus: 'NORMAL',
      status: 'ASSIGNED',
      assignedToStaffId: 'STAFF-SUPP-02',
      assignedToStaffName: 'Vikram (Support Exec)',
      createdAt: 'Recent Assignment',
      caseNotes: [
        {
          id: 'NOTE-07',
          authorName: 'Vikram (Support Exec)',
          authorRole: 'Support Executive',
          timestamp: 'Recent Event',
          noteText: 'Claimed ticket. Initiating telephonic discussion with customer family regarding shift hours.',
          noteType: 'INTERNAL_NOTE',
        },
      ],
    },
  ];

  private isResolvedTicket(t: SupportTicketDetail): boolean {
    return t.status === 'RESOLVED' || t.status === 'CLOSED';
  }

  private isEscalatedTicket(t: SupportTicketDetail): boolean {
    if (this.isResolvedTicket(t)) return false;
    return t.status === 'ESCALATED' || t.status === 'REPLACEMENT_INITIATED';
  }

  private isOpenInquiryTicket(t: SupportTicketDetail): boolean {
    if (this.isResolvedTicket(t) || this.isEscalatedTicket(t)) return false;
    const status = String(t.status || '').toUpperCase();
    if (
      status === 'IN_PROGRESS' ||
      status === 'ASSIGNED' ||
      status === 'INVESTIGATION_PENDING'
    ) {
      return false;
    }
    return (
      status === 'CREATED' ||
      status === 'OPEN' ||
      status === 'UNASSIGNED' ||
      (!t.assignedToStaffId && !t.assignedToStaffName)
    );
  }

  private isInInvestigationTicket(t: SupportTicketDetail): boolean {
    return !this.isResolvedTicket(t) && !this.isEscalatedTicket(t) && !this.isOpenInquiryTicket(t);
  }

  async getTickets(filter?: SupportFilterCriteria): Promise<PaginatedSupportTickets> {
    let kpiPopulation = [...this.tickets];

    if (filter?.priority && filter.priority !== 'ALL') {
      kpiPopulation = kpiPopulation.filter((t) => t.priority === filter.priority);
    }

    if (filter?.complainantType && filter.complainantType !== 'ALL') {
      kpiPopulation = kpiPopulation.filter((t) => t.complainantType === filter.complainantType);
    }

    if (filter?.assignedToUserId) {
      kpiPopulation = kpiPopulation.filter(
        (t) =>
          t.assignedToStaffId === filter.assignedToUserId ||
          t.assignedToStaffName?.toLowerCase().includes('support exec') ||
          t.assignedToStaffId?.startsWith('STAFF-SUPP-')
      );
    }

    const trimmedSearch = filter?.searchTerm?.trim().toLowerCase() || '';
    if (trimmedSearch) {
      kpiPopulation = kpiPopulation.filter(
        (t) =>
          t.id.toLowerCase().includes(trimmedSearch) ||
          t.complainantName.toLowerCase().includes(trimmedSearch) ||
          (t.subjectWorkerName && t.subjectWorkerName.toLowerCase().includes(trimmedSearch)) ||
          (t.bookingRef && t.bookingRef.toLowerCase().includes(trimmedSearch)) ||
          t.description.toLowerCase().includes(trimmedSearch) ||
          t.serviceCategory.toLowerCase().includes(trimmedSearch)
      );
    }

    let result = [...kpiPopulation];

    if (filter?.status && filter.status !== 'ALL') {
      if (filter.status === 'CREATED' || filter.status === 'UNASSIGNED') {
        result = result.filter((t) => this.isOpenInquiryTicket(t));
      } else if (filter.status === 'INVESTIGATION_PENDING') {
        result = result.filter((t) => this.isInInvestigationTicket(t));
      } else if (filter.status === 'ESCALATED') {
        result = result.filter((t) => this.isEscalatedTicket(t));
      } else if (filter.status === 'RESOLVED' || filter.status === 'CLOSED') {
        result = result.filter((t) => this.isResolvedTicket(t));
      } else {
        result = result.filter((t) => t.status === filter.status);
      }
    }

    if (filter?.slaStatus && filter.slaStatus !== 'ALL') {
      if (filter.slaStatus === 'AT_RISK_OR_BREACHED') {
        result = result.filter(
          (t) => (t.slaStatus === 'AT_RISK' || t.slaStatus === 'BREACHED') && !this.isResolvedTicket(t)
        );
      } else if (filter.slaStatus === 'AT_RISK' || filter.slaStatus === 'BREACHED') {
        result = result.filter((t) => t.slaStatus === filter.slaStatus && !this.isResolvedTicket(t));
      } else {
        result = result.filter((t) => t.slaStatus === filter.slaStatus);
      }
    }

    const page = filter?.page || 1;
    const pageSize = filter?.pageSize || 10;
    const totalCount = result.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    const paginated = result.slice((page - 1) * pageSize, page * pageSize);

    const slaAtRiskCount = kpiPopulation.filter(
      (t) => (t.slaStatus === 'AT_RISK' || t.slaStatus === 'BREACHED') && !this.isResolvedTicket(t)
    ).length;
    const unassignedCount = kpiPopulation.filter((t) => this.isOpenInquiryTicket(t)).length;
    const escalatedCount = kpiPopulation.filter((t) => this.isEscalatedTicket(t)).length;
    const resolvedTodayCount = kpiPopulation.filter((t) => this.isResolvedTicket(t)).length;

    return {
      items: paginated,
      totalCount,
      page,
      pageSize,
      totalPages,
      slaAtRiskCount,
      unassignedCount,
      escalatedCount,
      resolvedTodayCount,
    };
  }

  async getTicketById(id: string): Promise<SupportTicketDetail | null> {
    const item = this.tickets.find((t) => t.id === id);
    if (!item) return null;
    const cloned = JSON.parse(JSON.stringify(item));
    cloned.etag = cloned.etag || '"mock-v1"';
    return cloned;
  }

  async claimTicket(
    ticketId: string,
    staffName?: string,
    _etag?: string,
    options?: { assigneeUserId?: string; note?: string }
  ): Promise<void> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (item) {
      item.assignedToStaffName = staffName || options?.assigneeUserId || 'Support Executive';
      item.status = 'ASSIGNED';
      item.etag = `"mock-v${Date.now()}"`;
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName: item.assignedToStaffName,
        authorRole: 'Support Executive',
        timestamp: 'Recent Event',
        noteText: options?.note || `Ticket claimed by ${item.assignedToStaffName}. Status transitioned to Assigned.`,
        noteType: 'INTERNAL_NOTE',
      });
    }
  }

  async assignTicket(
    ticketId: string,
    options: { assigneeUserId?: string; note?: string; etag?: string }
  ): Promise<void> {
    return this.claimTicket(ticketId, options.assigneeUserId, options.etag, options);
  }

  async setPriority(ticketId: string, priority: 'LOW' | 'MEDIUM' | 'HIGH', _etag?: string): Promise<void> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (item) {
      item.priority = priority;
      item.etag = `"mock-v${Date.now()}"`;
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName: 'Support Executive',
        authorRole: 'Support Executive',
        timestamp: 'Recent Event',
        noteText: `Priority updated to ${priority}.`,
        noteType: 'INTERNAL_NOTE',
      });
    }
  }

  async addCaseNote(
    ticketId: string,
    noteText: string,
    noteType: TicketCaseNote['noteType'],
    authorName: string
  ): Promise<void> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (item) {
      item.etag = `"mock-v${Date.now()}"`;
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName,
        authorRole: 'Support Staff',
        timestamp: 'Recent Event',
        noteText,
        noteType,
      });
      if (item.status === 'ASSIGNED') {
        item.status = 'IN_PROGRESS';
      }
    }
  }

  async resolveTicket(ticketId: string, resolutionSummary: string, _etag?: string): Promise<void> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (item) {
      item.status = 'RESOLVED';
      item.etag = `"mock-v${Date.now()}"`;
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName: 'Support Executive',
        authorRole: 'Support Executive',
        timestamp: 'Recent Event',
        noteText: `Case Resolved: ${resolutionSummary}`,
        noteType: 'RESOLUTION_SUMMARY',
      });
      if (!this.messagesMap[ticketId]) {
        this.messagesMap[ticketId] = [];
      }
      this.messagesMap[ticketId].push({
        id: `msg-res-${Date.now()}`,
        ticketId,
        from: 'ADMIN',
        body: `Case Resolved: ${resolutionSummary}`,
        createdAt: new Date().toISOString(),
        authorUserId: 'STAFF-SUPP-01',
        internal: true,
      });
    }
  }

  async escalateToOperations(ticketId: string, rationale: string, _etag?: string): Promise<void> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (item) {
      const currentUser = useAuthStore.getState().user;
      const actorName = currentUser?.name || 'Support Executive';
      const actorRole = getRoleDisplayLabel(currentUser?.role) || 'Support Executive';
      const nowIso = new Date().toISOString();
      const previousStatus = item.status;

      item.status = 'ESCALATED';
      item.escalatedAt = nowIso;
      item.etag = `"mock-v${Date.now()}"`;
      item.history = [
        ...(item.history || []),
        {
          id: `HIST-ESC-${Date.now()}`,
          type: 'ESCALATED',
          fromStatus: previousStatus,
          toStatus: 'ESCALATED',
          createdAt: nowIso,
          actorUserId: currentUser?.id || null,
          actorName,
          actorRole: currentUser?.role || 'SUPPORT_EXECUTIVE',
          internalNote: rationale,
        },
      ];
      item.escalationDetails = {
        isEscalated: true,
        escalatedAt: nowIso,
        escalatedByUserId: currentUser?.id || null,
        escalatedByName: actorName,
        escalatedByRole: currentUser?.role || 'SUPPORT_EXECUTIVE',
        isAutomaticSlaEscalation: false,
        reason: rationale,
      };
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName: actorName,
        authorRole: actorRole,
        timestamp: nowIso,
        noteText: rationale,
        noteType: 'ESCALATION_SUMMARY',
      });
    }
  }

  private messagesMap: Record<string, SupportMessage[]> = {
    'TKT-4921': [
      {
        id: 'msg-4921-1',
        ticketId: 'TKT-4921',
        from: 'ADMIN',
        body: 'Hello Anand, we have contacted Sunita Devi and are checking her emergency contact regarding the missed shift.',
        createdAt: '2026-11-06T11:50:00.000Z',
        authorUserId: 'STAFF-SUPP-01',
        internal: false,
      },
      {
        id: 'msg-4921-2',
        ticketId: 'TKT-4921',
        from: 'CUSTOMER',
        body: 'Thank you for following up so promptly. Please let me know as soon as you have an update.',
        createdAt: '2026-11-06T11:55:00.000Z',
        authorUserId: 'C-1092',
        internal: false,
      },
      {
        id: 'msg-4921-3',
        ticketId: 'TKT-4921',
        from: 'ADMIN',
        body: 'Spoke with emergency contact: family medical emergency confirmed. Proposing replacement candidate.',
        createdAt: '2026-11-06T12:05:00.000Z',
        authorUserId: 'STAFF-SUPP-01',
        internal: true,
      },
    ],
    'TKT-4919': [
      {
        id: 'msg-4919-1',
        ticketId: 'TKT-4919',
        from: 'ADMIN',
        body: 'Namaste Meena Bai, payouts for completed weekly engagements are credited every Tuesday by 6:00 PM IST.',
        createdAt: '2026-11-08T09:30:00.000Z',
        authorUserId: 'STAFF-SUPP-01',
        internal: false,
      },
    ],
  };

  async getTicketMessages(ticketId: string): Promise<SupportMessage[]> {
    if (!this.messagesMap[ticketId]) {
      this.messagesMap[ticketId] = [];
    }
    return [...this.messagesMap[ticketId]];
  }

  async sendTicketMessage(
    ticketId: string,
    body: string,
    isInternal: boolean = false
  ): Promise<SupportMessage> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (!item) {
      throw new Error(`Ticket ${ticketId} not found`);
    }
    if (item.status === 'CLOSED' || item.status === 'RESOLVED') {
      const err = new Error('Cannot send messages to a closed or resolved ticket.');
      (err as { statusCode?: number }).statusCode = 409;
      throw err;
    }

    const newMsg: SupportMessage = {
      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ticketId,
      from: 'ADMIN',
      body,
      createdAt: new Date().toISOString(),
      authorUserId: 'STAFF-SUPP-01',
      internal: isInternal,
    };

    if (!this.messagesMap[ticketId]) {
      this.messagesMap[ticketId] = [];
    }
    this.messagesMap[ticketId].push(newMsg);

    if (isInternal) {
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName: 'Support Executive',
        authorRole: 'Support Executive',
        timestamp: new Date().toISOString(),
        noteText: body,
        noteType: 'INTERNAL_NOTE',
      });
    }

    if (item.status === 'CREATED' || item.status === 'ASSIGNED') {
      item.status = 'IN_PROGRESS';
    }
    item.etag = `"mock-v${Date.now()}"`;

    return newMsg;
  }

  async getAllTickets(): Promise<{ items: SupportTicketDetail[]; totalCount: number }> {
    const cloned = JSON.parse(JSON.stringify(this.tickets)) as SupportTicketDetail[];
    return { items: cloned, totalCount: cloned.length };
  }

  async initiateReplacementHandoff(ticketId: string, remarks: string, _etag?: string): Promise<void> {
    const item = this.tickets.find((t) => t.id === ticketId);
    if (item) {
      item.status = 'REPLACEMENT_INITIATED';
      item.etag = `"mock-v${Date.now()}"`;
      item.caseNotes.push({
        id: `NOTE-${Date.now()}`,
        authorName: 'Support Executive',
        authorRole: 'Support Executive',
        timestamp: 'Recent Event',
        noteText: `Replacement Handoff Triggered: ${remarks}. Case linked to Operations Replacement Queue.`,
        noteType: 'ESCALATION_SUMMARY',
      });
    }
  }
}

const GENERIC_STAFF_NAMES = new Set([
  'account',
  'staff',
  'admin',
  'administrator',
  'support staff',
  'admin user',
  'system operator',
  'unknown',
  'user',
]);

function pickNonGenericName(...candidates: unknown[]): string | undefined {
  for (const cand of candidates) {
    if (typeof cand !== 'string') continue;
    const trimmed = cand.trim();
    if (!trimmed) continue;
    if (GENERIC_STAFF_NAMES.has(trimmed.toLowerCase())) continue;
    return trimmed;
  }
  return undefined;
}

function extractActorRoleCode(obj?: Record<string, unknown> | null): string | undefined {
  if (!obj) return undefined;
  const candidates: unknown[] = [
    obj.actorRole,
    obj.role,
    obj.roleCode,
    obj.primaryRole,
    obj.authorRole,
    Array.isArray(obj.roles) ? obj.roles[0] : undefined,
  ];
  for (const rawRole of candidates) {
    if (typeof rawRole === 'string' && rawRole.trim()) {
      return rawRole.trim().toUpperCase();
    }
    if (rawRole && typeof rawRole === 'object') {
      const rObj = rawRole as Record<string, unknown>;
      const nested = rObj.code || rObj.role || rObj.name || rObj.id;
      if (typeof nested === 'string' && nested.trim()) {
        return nested.trim().toUpperCase();
      }
    }
  }
  return undefined;
}

function extractActorPersonalName(obj?: Record<string, unknown> | null): string | undefined {
  if (!obj) return undefined;
  const fullFromParts = [obj.firstName, obj.lastName]
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .join(' ')
    .trim();
  return pickNonGenericName(
    obj.fullName,
    obj.actorName,
    obj.authorName,
    obj.name,
    obj.displayName,
    fullFromParts
  );
}

function mapSupportTicketToDomain_ExtractActorFromObject(
  container: Record<string, unknown>,
  nested?: Record<string, unknown>
): { actorName?: string; actorRole?: string } {
  const actorName = extractActorPersonalName(container) || extractActorPersonalName(nested);
  const actorRole = extractActorRoleCode(container) || extractActorRoleCode(nested);
  return { actorName, actorRole };
}

function extractCategoryText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === '[object object]') return undefined;
    return trimmed;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const candidate of [obj.label, obj.name, obj.title, obj.code, obj.slug]) {
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        if (trimmed && trimmed.toLowerCase() !== '[object object]') {
          return trimmed;
        }
      }
    }
  }
  return undefined;
}

function mapBackendSupportTicketToDomain(raw: Record<string, unknown>, etag?: string): SupportTicketDetail {
  const creator = raw.creator as Record<string, unknown> | undefined;
  const assignee = raw.assignee as Record<string, unknown> | undefined;
  const messages = Array.isArray(raw.messages) ? (raw.messages as Record<string, unknown>[]) : [];
  const historyEvents = Array.isArray(raw.history) ? (raw.history as Record<string, unknown>[]) : [];

  if (assignee) {
    const assigneeId = String(assignee.id || assignee.userId || raw.assignedToUserId || raw.assignedToStaffId || '').trim();
    const assigneeRole = extractActorRoleCode(assignee);
    const assigneePersonalName = extractActorPersonalName(assignee);
    if (assigneeId && (assigneeRole || assigneePersonalName)) {
      const formatted = formatResolvedStaffActor(assigneePersonalName, assigneeRole);
      dynamicAdminAccountsCache.set(assigneeId, {
        name: formatted.name,
        email: typeof assignee.email === 'string' ? assignee.email : '',
        role: assigneeRole || '',
      });
    }
  }

  const categoryText = extractCategoryText(raw.category);
  const categoryLabel = categoryText || extractCategoryText(raw.serviceCategory) || 'General Support';
  const rawDisputeText = extractCategoryText(raw.disputeCategory) || categoryText;
  const resolvedDisputeCategory = (
    rawDisputeText
      ? rawDisputeText.toUpperCase().replace(/\s+/g, '_')
      : 'OTHER'
  ) as DisputeCategory;

  const rawStatusUpper = String(raw.status || '').toUpperCase();
  const isClosedOrResolved = rawStatusUpper === 'CLOSED' || rawStatusUpper === 'RESOLVED' || Boolean(raw.closedAt);

  let slaStatus: SupportTicketDetail['slaStatus'] = (raw.slaStatus as SupportTicketDetail['slaStatus']) || 'NORMAL';
  let slaRemainingText = String(raw.slaRemainingText || '');
  if (raw.slaBreachedAt) {
    slaStatus = 'BREACHED';
    slaRemainingText = 'SLA Target Breached';
  } else if (raw.dueAt && !isClosedOrResolved) {
    const diffMs = new Date(String(raw.dueAt)).getTime() - Date.now();
    if (diffMs <= 0) {
      slaStatus = 'BREACHED';
      slaRemainingText = 'SLA Target Expired';
    } else if (diffMs < 4 * 60 * 60 * 1000) {
      slaStatus = 'AT_RISK';
      const hours = Math.max(1, Math.round(diffMs / (60 * 60 * 1000)));
      slaRemainingText = `SLA Window: Impending Breach (~${hours}h remaining)`;
    } else {
      slaStatus = 'NORMAL';
      slaRemainingText = `Due by ${new Date(String(raw.dueAt)).toLocaleDateString()}`;
    }
  } else if (isClosedOrResolved && slaStatus !== 'BREACHED') {
    slaStatus = 'NORMAL';
    slaRemainingText = 'Resolved / Closed';
  }
  if (!slaRemainingText) {
    slaRemainingText = 'Standard SLA Window';
  }

  const messageNotes: TicketCaseNote[] = messages.map((m: Record<string, unknown>) => {
    const sender = (m.sender || m.author) as Record<string, unknown> | undefined;
    const { actorName, actorRole } = mapSupportTicketToDomain_ExtractActorFromObject(m, sender);
    const formatted = m.internal
      ? formatResolvedStaffActor(actorName, actorRole)
      : { name: actorName || 'User', role: 'Complainant' };
    return {
      id: String(m.id || `M-${Math.random()}`),
      authorName: formatted.name,
      authorRole: formatted.role || '',
      timestamp: String(m.createdAt || 'Recent'),
      noteText: String(m.body || ''),
      noteType: (m.noteType as TicketCaseNote['noteType']) || 'INTERNAL_NOTE',
    };
  });

  const history: TicketHistoryEvent[] = historyEvents.map((h: Record<string, unknown>, idx: number) => {
    const nestedActor = (h.actor || h.actorUser) as Record<string, unknown> | undefined;
    const { actorName, actorRole } = mapSupportTicketToDomain_ExtractActorFromObject(h, nestedActor);
    return {
      id: String(h.id || `HIST-${idx}-${h.createdAt || idx}`),
      type: String(h.type || 'STATUS_UPDATE'),
      fromStatus: h.fromStatus !== undefined && h.fromStatus !== null ? String(h.fromStatus) : null,
      toStatus: h.toStatus !== undefined && h.toStatus !== null ? String(h.toStatus) : null,
      createdAt: String(h.createdAt || raw.createdAt || ''),
      actorUserId:
        h.actorUserId !== undefined && h.actorUserId !== null
          ? String(h.actorUserId)
          : h.actorUserId === null
            ? null
            : undefined,
      actorName: actorName || null,
      actorRole: actorRole || null,
      internalNote: h.internalNote !== undefined && h.internalNote !== null ? String(h.internalNote) : null,
    };
  });

  const latestEscalatedEvent = [...history]
    .reverse()
    .find((h) => String(h.type).toUpperCase() === 'ESCALATED');
  const resolvedEscalatedAt =
    (typeof raw.escalatedAt === 'string' && raw.escalatedAt ? raw.escalatedAt : undefined) ||
    (latestEscalatedEvent?.createdAt ? latestEscalatedEvent.createdAt : undefined);

  const isEscalatedState =
    rawStatusUpper === 'ESCALATED' ||
    rawStatusUpper === 'REPLACEMENT_INITIATED' ||
    Boolean(resolvedEscalatedAt);

  const escalationDetails: SupportEscalationDetails | undefined = isEscalatedState
    ? {
        isEscalated: true,
        escalatedAt: resolvedEscalatedAt,
        escalatedByUserId:
          latestEscalatedEvent?.actorUserId !== undefined
            ? latestEscalatedEvent.actorUserId
            : typeof raw.escalatedByUserId === 'string'
              ? raw.escalatedByUserId
              : undefined,
        escalatedByName:
          latestEscalatedEvent?.actorName ||
          (typeof raw.escalatedByName === 'string' ? raw.escalatedByName : undefined),
        escalatedByRole:
          latestEscalatedEvent?.actorRole ||
          (typeof raw.escalatedByRole === 'string' ? raw.escalatedByRole : undefined),
        isAutomaticSlaEscalation: Boolean(
          (latestEscalatedEvent && latestEscalatedEvent.actorUserId === null) ||
            (!latestEscalatedEvent && raw.slaBreachedAt && resolvedEscalatedAt)
        ),
        reason:
          latestEscalatedEvent?.internalNote ||
          (typeof raw.escalationReason === 'string' ? raw.escalationReason : null),
      }
    : undefined;

  const allNotes = [...messageNotes];
  const mappedMessages: SupportMessage[] = messages.map((m: Record<string, unknown>) => {
    const sender = (m.sender || m.author) as Record<string, unknown> | undefined;
    const { actorName, actorRole } = mapSupportTicketToDomain_ExtractActorFromObject(m, sender);
    const resolvedAuthorId = String(
      m.authorUserId || m.senderUserId || sender?.id || sender?.userId || ''
    );
    return {
      id: String(m.id || `msg-${Math.random()}`),
      ticketId: String(raw.id || raw.ticketId || ''),
      from: (m.from as SupportMessage['from']) || (m.internal ? 'ADMIN' : 'CUSTOMER'),
      body: String(m.body || ''),
      createdAt: String(m.createdAt || new Date().toISOString()),
      authorUserId: resolvedAuthorId,
      authorName: actorName || null,
      authorRole: actorRole || null,
      internal: Boolean(m.internal),
    };
  });
  let updatedAtEtag: string | undefined;
  if (!etag && !raw.etag && raw.version === undefined && raw.updatedAt) {
    const parsedUpdatedAt = Date.parse(String(raw.updatedAt));
    if (!Number.isNaN(parsedUpdatedAt)) {
      updatedAtEtag = `"${parsedUpdatedAt}"`;
    }
  }
  const resolvedEtag =
    etag ||
    (raw.etag as string | undefined) ||
    (raw.version !== undefined ? `"${raw.version}"` : updatedAtEtag);

  const compUserId = String(raw.creatorUserId || raw.complainantId || raw.customerUserId || raw.workerId || raw.creatorId || 'U-00');
  const compType: 'CUSTOMER' | 'WORKER' =
    (raw.creatorKind as SupportTicketDetail['complainantType']) ||
    (raw.complainantType as SupportTicketDetail['complainantType']) ||
    (raw.customerUserId ? 'CUSTOMER' : raw.workerId ? 'WORKER' : 'CUSTOMER');

  const creatorProfile = creator?.profile as Record<string, unknown> | undefined;
  const workerObj = raw.worker as Record<string, unknown> | undefined;
  const customerObj = raw.customer as Record<string, unknown> | undefined;

  const rawNameCandidate =
    (typeof raw.complainantName === 'string' && raw.complainantName.trim() && raw.complainantName !== 'Worker' && raw.complainantName !== 'Customer' ? raw.complainantName.trim() : undefined) ||
    (typeof raw.creatorName === 'string' && raw.creatorName.trim() ? raw.creatorName.trim() : undefined) ||
    (typeof creator?.fullName === 'string' && creator.fullName.trim() ? creator.fullName.trim() : undefined) ||
    (typeof creator?.name === 'string' && creator.name.trim() ? creator.name.trim() : undefined) ||
    (typeof creatorProfile?.fullName === 'string' ? (creatorProfile.fullName as string).trim() : undefined) ||
    (typeof creatorProfile?.name === 'string' ? (creatorProfile.name as string).trim() : undefined) ||
    (creator?.firstName ? `${creator.firstName} ${creator.lastName || ''}`.trim() : undefined) ||
    (compType === 'WORKER' && typeof workerObj?.fullName === 'string' ? (workerObj.fullName as string).trim() : undefined) ||
    (compType === 'WORKER' && typeof workerObj?.name === 'string' ? (workerObj.name as string).trim() : undefined) ||
    (compType === 'WORKER' && typeof raw.workerName === 'string' && raw.workerName.trim() ? raw.workerName.trim() : undefined) ||
    (compType === 'CUSTOMER' && typeof customerObj?.fullName === 'string' ? (customerObj.fullName as string).trim() : undefined) ||
    (compType === 'CUSTOMER' && typeof customerObj?.name === 'string' ? (customerObj.name as string).trim() : undefined) ||
    (compType === 'CUSTOMER' && typeof raw.customerName === 'string' && raw.customerName.trim() ? raw.customerName.trim() : undefined) ||
    (compType === 'WORKER' && typeof raw.subjectWorkerName === 'string' && raw.subjectWorkerName.trim() ? raw.subjectWorkerName.trim() : undefined);

  const dirName = compType === 'WORKER'
    ? (getWorkerName(compUserId) || (raw.workerId ? getWorkerName(String(raw.workerId)) : undefined) || (raw.creatorUserId ? getWorkerName(String(raw.creatorUserId)) : undefined))
    : (getCustomerName(compUserId) || (raw.customerId ? getCustomerName(String(raw.customerId)) : undefined) || (raw.customerUserId ? getCustomerName(String(raw.customerUserId)) : undefined));

  const resolvedComplainantName = rawNameCandidate || dirName || (compType === 'WORKER' ? 'Worker' : 'Customer');

  if (rawNameCandidate) {
    if (compType === 'WORKER') {
      setWorkerName(compUserId, rawNameCandidate);
      if (raw.workerId) setWorkerName(String(raw.workerId), rawNameCandidate);
    } else {
      setCustomerName(compUserId, rawNameCandidate);
      if (raw.customerId) setCustomerName(String(raw.customerId), rawNameCandidate);
    }
  }

  const compPhone = getCustomerPhone(compUserId) || getWorkerPhone(compUserId) || raw.complainantPhone || raw.phone || (raw.complainantPhoneMasked && !String(raw.complainantPhoneMasked).includes('*') ? raw.complainantPhoneMasked : undefined);
  const cleanCompPhone = compPhone ? formatPhoneNumber(String(compPhone)) : undefined;

  return {
    id: String(raw.id || raw.ticketId || ''),
    etag: resolvedEtag,
    complainantId: compUserId,
    complainantName: resolvedComplainantName,
    complainantType: compType,
    complainantPhoneMasked: String(cleanCompPhone || raw.complainantPhoneMasked || '+91 98765 43210'),
    subjectWorkerId: raw.subjectWorkerId ? String(raw.subjectWorkerId) : undefined,
    subjectWorkerName: raw.subjectWorkerName ? String(raw.subjectWorkerName) : undefined,
    serviceCategory: categoryLabel,
    disputeCategory: resolvedDisputeCategory,
    subject: typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject.trim() : undefined,
    description: String(raw.description || raw.subject || 'Support Ticket'),
    bookingRef: raw.bookingId ? String(raw.bookingId) : raw.bookingRef ? String(raw.bookingRef) : undefined,
    priority: raw.priority ? (String(raw.priority).toUpperCase() as SupportTicketDetail['priority']) : null,
    slaStatus,
    slaRemainingText,
    assignedToStaffId: (raw.assignedToStaffId || raw.assigneeUserId) ? String(raw.assignedToStaffId || raw.assigneeUserId) : undefined,
    assignedToStaffName: (raw.assignedToStaffName || assignee?.name) ? String(raw.assignedToStaffName || assignee?.name) : undefined,
    status: (raw.status as SupportTicketDetail['status']) || 'OPEN',
    createdAt: String(raw.createdAt || 'Recent Intake'),
    assignedAt: typeof raw.assignedAt === 'string' ? raw.assignedAt : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    escalatedAt: resolvedEscalatedAt,
    closedAt: typeof raw.closedAt === 'string' ? raw.closedAt : undefined,
    closedByUserId: typeof raw.closedByUserId === 'string' ? raw.closedByUserId : undefined,
    resolution: typeof raw.resolution === 'string' ? raw.resolution : undefined,
    slaBreachedAt: typeof raw.slaBreachedAt === 'string' ? raw.slaBreachedAt : undefined,
    dueAt: typeof raw.dueAt === 'string' ? raw.dueAt : undefined,
    caseNotes: allNotes,
    messages: mappedMessages,
    history,
    escalationDetails,
  };
}

function isResolvedRawTicket(t: Record<string, unknown>): boolean {
  const s = String(t.status || '').toUpperCase();
  return s === 'CLOSED' || s === 'RESOLVED' || Boolean(t.closedAt);
}

function isEscalatedRawTicket(t: Record<string, unknown>): boolean {
  if (isResolvedRawTicket(t)) return false;
  const s = String(t.status || '').toUpperCase();
  if (s === 'ESCALATED' || s === 'REPLACEMENT_INITIATED') return true;
  if (
    s === 'OPEN' ||
    s === 'CREATED' ||
    s === 'UNASSIGNED' ||
    s === 'IN_PROGRESS' ||
    s === 'ASSIGNED' ||
    s === 'INVESTIGATION_PENDING'
  ) {
    return false;
  }
  return Boolean(t.escalatedAt);
}

function isOpenInquiryRawTicket(t: Record<string, unknown>): boolean {
  if (isResolvedRawTicket(t) || isEscalatedRawTicket(t)) return false;
  const s = String(t.status || '').toUpperCase();
  if (s === 'IN_PROGRESS' || s === 'ASSIGNED' || s === 'INVESTIGATION_PENDING') {
    return false;
  }
  return !t.assignedToUserId && !t.assignedToStaffId && !t.assigneeUserId && !t.assignedAt;
}

function isInInvestigationRawTicket(t: Record<string, unknown>): boolean {
  if (isResolvedRawTicket(t) || isEscalatedRawTicket(t) || isOpenInquiryRawTicket(t)) return false;
  return true;
}

function isSlaAtRiskRawTicket(t: Record<string, unknown>, nowMs: number): boolean {
  if (isResolvedRawTicket(t)) return false;
  if (Boolean(t.slaBreachedAt) || t.slaStatus === 'BREACHED') return true;
  if (t.slaStatus === 'AT_RISK') return true;
  if (t.dueAt) {
    const dueMs = new Date(String(t.dueAt)).getTime();
    return !isNaN(dueMs) && dueMs - nowMs <= 24 * 3600 * 1000;
  }
  return false;
}

function matchesTicketSearch(mapped: SupportTicketDetail, queryLower: string): boolean {
  return (
    mapped.id.toLowerCase().includes(queryLower) ||
    mapped.complainantName.toLowerCase().includes(queryLower) ||
    Boolean(mapped.subjectWorkerName && mapped.subjectWorkerName.toLowerCase().includes(queryLower)) ||
    Boolean(mapped.bookingRef && mapped.bookingRef.toLowerCase().includes(queryLower)) ||
    mapped.description.toLowerCase().includes(queryLower) ||
    mapped.serviceCategory.toLowerCase().includes(queryLower)
  );
}

export class RealSupportRepository implements ISupportRepository {
  private lastPhonePreloadAt = 0;
  private fullPopulationCache: {
    rawTickets: Record<string, unknown>[];
    fetchedAt: number;
  } | null = null;
  private adminDirectoryCache: {
    actors: Map<string, { name?: string; role?: string; email?: string }>;
    fetchedAt: number;
  } | null = null;

  public invalidateCache(): void {
    this.fullPopulationCache = null;
  }

  private async loadAuthoritativeAdminActors(): Promise<
    Map<string, { name?: string; role?: string; email?: string }>
  > {
    const now = Date.now();
    if (this.adminDirectoryCache && now - this.adminDirectoryCache.fetchedAt < 60_000) {
      return this.adminDirectoryCache.actors;
    }

    const actors = new Map<string, { name?: string; role?: string; email?: string }>();
    try {
      const res = await httpClient.get<{
        data?: Array<Record<string, unknown>>;
        users?: Array<Record<string, unknown>>;
      } | Array<Record<string, unknown>>>('/admin/users', { params: { type: 'ADMIN', limit: 100 } });

      const rawList = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data?.data)
          ? res.data.data
          : Array.isArray(res.data?.users)
            ? res.data.users
            : [];

      rawList.forEach((u) => {
        const id = String(u.id || u.userId || '').trim();
        if (!id) return;
        const role = extractActorRoleCode(u);
        const personalName = extractActorPersonalName(u);
        const email = typeof u.email === 'string' ? u.email.trim() : '';
        actors.set(id, { name: personalName, role, email });

        const formatted = formatResolvedStaffActor(personalName, role);
        dynamicAdminAccountsCache.set(id, {
          name: personalName || formatted.name,
          email,
          role: role || '',
        });
      });

      if (actors.size > 0) {
        this.adminDirectoryCache = { actors, fetchedAt: now };
      }
    } catch {
      // Non-blocking: unauthorized roles fall back cleanly without failing ticket load
    }

    return actors;
  }

  private async enrichTicketWithAuthoritativeActors(
    ticket: SupportTicketDetail
  ): Promise<SupportTicketDetail> {
    const history = ticket.history ? [...ticket.history] : [];
    const messages = ticket.messages ? [...ticket.messages] : [];
    const activeUser = useAuthStore.getState().user;
    const perms = activeUser?.permissions ?? [];
    const isWildcard = perms.includes('*');
    const canViewAdminUsers =
      isWildcard ||
      hasAnyPermission(perms, [PERMISSIONS.USER_VIEW, PERMISSIONS.ADMIN_MANAGE_USERS]);
    const canViewAuditLogs =
      isWildcard || hasAnyPermission(perms, [PERMISSIONS.AUDIT_VIEW]);

    const needsAdminResolution =
      history.some(
        (h) =>
          String(h.type).toUpperCase() !== 'CREATED' &&
          Boolean(h.actorUserId) &&
          (!h.actorRole || !pickNonGenericName(h.actorName))
      ) ||
      messages.some(
        (m) =>
          (m.internal || m.from === 'ADMIN') &&
          Boolean(m.authorUserId) &&
          (!m.authorRole || !pickNonGenericName(m.authorName))
      ) ||
      Boolean(ticket.assignedToStaffId && !pickNonGenericName(ticket.assignedToStaffName)) ||
      Boolean(
        ticket.escalationDetails?.escalatedByUserId &&
          (!ticket.escalationDetails.escalatedByRole ||
            !pickNonGenericName(ticket.escalationDetails.escalatedByName))
      );

    if (!needsAdminResolution || (!canViewAdminUsers && !canViewAuditLogs)) {
      return ticket;
    }

    const actorMap = new Map<string, { name?: string; role?: string }>();
    if (canViewAdminUsers) {
      const dirActors = await this.loadAuthoritativeAdminActors();
      dirActors.forEach((v, k) => actorMap.set(k, { name: v.name, role: v.role }));
    }

    const stillMissingRole = history.some(
      (h) =>
        String(h.type).toUpperCase() !== 'CREATED' &&
        Boolean(h.actorUserId) &&
        !h.actorRole &&
        !actorMap.get(String(h.actorUserId))?.role
    );

    const auditByEventKey = new Map<string, { role?: string; name?: string }>();
    if (stillMissingRole && canViewAuditLogs) {
      try {
        const auditRes = await httpClient.get<{ data?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
          '/admin/audit-logs',
          { params: { entityId: ticket.id, limit: 100 } }
        );
        const logs = Array.isArray(auditRes.data)
          ? auditRes.data
          : Array.isArray(auditRes.data?.data)
            ? auditRes.data.data
            : [];

        logs.forEach((log) => {
          const aid = typeof log.actorId === 'string' ? log.actorId.trim() : '';
          const aRole = extractActorRoleCode(log);
          const aName = extractActorPersonalName(log);
          const aTime = typeof log.createdAt === 'string' ? log.createdAt.trim() : '';
          if (aid && (aRole || aName)) {
            const existing = actorMap.get(aid) || {};
            const mergedRole = existing.role || aRole;
            const mergedName = existing.name || aName;
            actorMap.set(aid, { name: mergedName, role: mergedRole });

            const formatted = formatResolvedStaffActor(mergedName, mergedRole);
            dynamicAdminAccountsCache.set(aid, {
              name: mergedName || formatted.name,
              email: '',
              role: mergedRole || '',
            });
          }
          if (aid && aTime) {
            auditByEventKey.set(`${aid}|${aTime.slice(0, 19)}`, { role: aRole, name: aName });
          }
        });
      } catch {
        // Non-blocking fallback
      }
    }

    if (actorMap.size === 0 && auditByEventKey.size === 0) {
      return ticket;
    }

    const enrichedHistory = history.map((h) => {
      if (String(h.type).toUpperCase() === 'CREATED' || !h.actorUserId) {
        return h;
      }
      const keyMatch = h.createdAt
        ? auditByEventKey.get(`${h.actorUserId}|${String(h.createdAt).slice(0, 19)}`)
        : undefined;
      const fromMap = actorMap.get(h.actorUserId);
      const nextRole = h.actorRole || keyMatch?.role || fromMap?.role || null;
      const nextName = pickNonGenericName(h.actorName) || keyMatch?.name || fromMap?.name || null;
      return {
        ...h,
        actorRole: nextRole,
        actorName: nextName,
      };
    });

    const enrichedMessages = messages.map((m) => {
      if ((!m.internal && m.from !== 'ADMIN') || !m.authorUserId) {
        return m;
      }
      const fromMap = actorMap.get(m.authorUserId);
      if (!fromMap) return m;
      return {
        ...m,
        authorRole: m.authorRole || fromMap.role || null,
        authorName: pickNonGenericName(m.authorName) || fromMap.name || null,
      };
    });

    const assigneeMeta = ticket.assignedToStaffId ? actorMap.get(ticket.assignedToStaffId) : undefined;
    const assignedToStaffName =
      pickNonGenericName(ticket.assignedToStaffName) ||
      (assigneeMeta ? formatResolvedStaffActor(assigneeMeta.name, assigneeMeta.role).name : undefined) ||
      ticket.assignedToStaffName;

    let escalationDetails = ticket.escalationDetails;
    if (escalationDetails) {
      const escActorId = escalationDetails.escalatedByUserId || undefined;
      const escMeta = escActorId ? actorMap.get(escActorId) : undefined;
      escalationDetails = {
        ...escalationDetails,
        escalatedByRole:
          escalationDetails.escalatedByRole || escMeta?.role || undefined,
        escalatedByName:
          pickNonGenericName(escalationDetails.escalatedByName) || escMeta?.name || undefined,
      };
    }

    return {
      ...ticket,
      assignedToStaffName,
      history: enrichedHistory,
      messages: enrichedMessages,
      escalationDetails,
    };
  }

  async getTickets(filter?: SupportFilterCriteria): Promise<PaginatedSupportTickets> {
    try {
      const nowMs = Date.now();
      if (nowMs - this.lastPhonePreloadAt > 60_000) {
        this.lastPhonePreloadAt = nowMs;
        preloadCustomerPhones().catch(() => { });
        preloadWorkerPhones().catch(() => { });
      }
      const parsedPage = Number(filter?.page);
      const parsedPageSize = Number(filter?.pageSize);
      const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;
      const pageSize = Number.isFinite(parsedPageSize) && parsedPageSize >= 1 ? Math.floor(parsedPageSize) : 10;
      const params: Record<string, unknown> = {
        page,
        limit: pageSize,
      };

      if (filter?.status && filter.status !== 'ALL') {
        if (filter.status === 'CREATED' || filter.status === 'UNASSIGNED') {
          params.unassigned = true;
        } else if (filter.status === 'INVESTIGATION_PENDING') {
          params.status = 'IN_PROGRESS';
        } else if (filter.status === 'RESOLVED') {
          params.status = 'CLOSED';
        } else {
          params.status = filter.status;
        }
      }
      if (filter?.priority && filter.priority !== 'ALL') {
        const upperPriority = filter.priority.toUpperCase();
        // OpenAPI /admin/support/tickets only accepts LOW | MEDIUM | HIGH (CRITICAL returns 400).
        if (upperPriority === 'LOW' || upperPriority === 'MEDIUM' || upperPriority === 'HIGH') {
          params.priority = upperPriority;
        }
      }
      if (filter?.assignedToUserId) {
        params.assignedToUserId = filter.assignedToUserId;
      }
      if (filter?.complainantType && filter.complainantType !== 'ALL') {
        params.creatorKind = filter.complainantType;
      }

      const res = await httpClient.get<{
        success: boolean;
        data: Record<string, unknown>[];
        meta?: { totalItems?: number; currentPage?: number; itemsPerPage?: number; totalPages?: number; total?: number; page?: number; limit?: number };
      }>('/admin/support/tickets', { params });

      const payload = res.data;
      const items = Array.isArray(payload.data) ? payload.data : [];

      // Authoritative population-level fetch: align KPI cards and tab/search counts across all tickets.
      let allRawTickets: Record<string, unknown>[] = items;
      let hasFullPopulation = false;
      const hasSubFilters =
        Boolean(filter?.priority && filter.priority !== 'ALL') ||
        Boolean(filter?.complainantType && filter.complainantType !== 'ALL') ||
        Boolean(filter?.assignedToUserId) ||
        Boolean(filter?.searchTerm?.trim());
      const hasSlaFilter = Boolean(filter?.slaStatus && filter.slaStatus !== 'ALL');
      const isFilteredOrPaged =
        Boolean(filter?.status && filter.status !== 'ALL') ||
        hasSlaFilter ||
        hasSubFilters ||
        pageSize < 100;

      if (isFilteredOrPaged) {
        if (
          this.fullPopulationCache &&
          nowMs - this.fullPopulationCache.fetchedAt < 30_000
        ) {
          allRawTickets = this.fullPopulationCache.rawTickets;
          hasFullPopulation = true;
        } else {
          const fetchFullPopulation = async (): Promise<Record<string, unknown>[] | null> => {
            const summaryRes = await httpClient.get<{
              success: boolean;
              data: Record<string, unknown>[];
              meta?: { total?: number; totalItems?: number };
            }>('/admin/support/tickets', { params: { limit: 100 } });
            if (!Array.isArray(summaryRes.data?.data)) {
              return null;
            }
            const collected = [...summaryRes.data.data];
            const summaryTotal = Number(summaryRes.data.meta?.total ?? summaryRes.data.meta?.totalItems ?? collected.length);
            if (Number.isFinite(summaryTotal) && summaryTotal > collected.length) {
              const totalSummaryPages = Math.ceil(summaryTotal / 100);
              for (let p = 2; p <= totalSummaryPages; p++) {
                const nextRes = await httpClient.get<{ data: Record<string, unknown>[] }>('/admin/support/tickets', {
                  params: { limit: 100, page: p },
                }).catch(() => null);
                if (Array.isArray(nextRes?.data?.data) && nextRes.data.data.length > 0) {
                  collected.push(...nextRes.data.data);
                } else {
                  break;
                }
              }
            }
            return collected;
          };

          try {
            let collected = await fetchFullPopulation();
            if (!collected && hasSlaFilter) {
              collected = await fetchFullPopulation();
            }
            if (collected) {
              allRawTickets = collected;
              hasFullPopulation = true;
              this.fullPopulationCache = {
                rawTickets: allRawTickets,
                fetchedAt: Date.now(),
              };
            } else if (hasSlaFilter && this.fullPopulationCache) {
              allRawTickets = this.fullPopulationCache.rawTickets;
              hasFullPopulation = true;
            }
          } catch (err) {
            if (hasSlaFilter) {
              try {
                const retryCollected = await fetchFullPopulation();
                if (retryCollected) {
                  allRawTickets = retryCollected;
                  hasFullPopulation = true;
                  this.fullPopulationCache = {
                    rawTickets: allRawTickets,
                    fetchedAt: Date.now(),
                  };
                }
              } catch {
                if (this.fullPopulationCache) {
                  allRawTickets = this.fullPopulationCache.rawTickets;
                  hasFullPopulation = true;
                } else {
                  throw mapHttpErrorToDomainError(err);
                }
              }
            } else {
              allRawTickets = items;
              hasFullPopulation = false;
            }
          }
        }
      } else {
        const primaryTotal = Number(payload.meta?.total ?? payload.meta?.totalItems ?? allRawTickets.length);
        if (Number.isFinite(primaryTotal) && primaryTotal > allRawTickets.length) {
          const totalPopulationPages = Math.ceil(primaryTotal / pageSize);
          for (let p = 2; p <= totalPopulationPages; p++) {
            const nextRes = await httpClient.get<{ data: Record<string, unknown>[] }>('/admin/support/tickets', {
              params: { limit: pageSize, page: p },
            }).catch(() => null);
            if (Array.isArray(nextRes?.data?.data) && nextRes.data.data.length > 0) {
              allRawTickets.push(...nextRes.data.data);
            } else {
              break;
            }
          }
        }
        hasFullPopulation = allRawTickets.length >= items.length;
      }

      const rawToDomain = new Map<Record<string, unknown>, SupportTicketDetail>();
      const getMapped = (raw: Record<string, unknown>): SupportTicketDetail => {
        let domain = rawToDomain.get(raw);
        if (!domain) {
          domain = mapBackendSupportTicketToDomain(raw);
          rawToDomain.set(raw, domain);
        }
        return domain;
      };

      const searchLower = filter?.searchTerm?.trim().toLowerCase() || '';
      const matchesActiveSubFilters = (raw: Record<string, unknown>): boolean => {
        const domain = getMapped(raw);
        if (
          filter?.priority &&
          filter.priority !== 'ALL' &&
          (!domain.priority || String(domain.priority).toUpperCase() !== filter.priority.toUpperCase())
        ) {
          return false;
        }
        if (filter?.complainantType && filter.complainantType !== 'ALL' && domain.complainantType !== filter.complainantType) {
          return false;
        }
        if (filter?.assignedToUserId) {
          const assignee = String(raw.assignedToUserId || raw.assignedToStaffId || raw.assigneeUserId || '');
          if (assignee !== filter.assignedToUserId) return false;
        }
        if (searchLower && !matchesTicketSearch(domain, searchLower)) {
          return false;
        }
        return true;
      };

      const kpiPopulation = hasFullPopulation && hasSubFilters
        ? allRawTickets.filter(matchesActiveSubFilters)
        : allRawTickets;

      const now = Date.now();
      const slaAtRiskCount = kpiPopulation.filter((t) => isSlaAtRiskRawTicket(t, now)).length;
      const unassignedCount = kpiPopulation.filter(isOpenInquiryRawTicket).length;
      const escalatedCount = kpiPopulation.filter(isEscalatedRawTicket).length;
      const resolvedTodayCount = kpiPopulation.filter(isResolvedRawTicket).length;

      const escalatedItemsFull = kpiPopulation.filter(isEscalatedRawTicket).map(getMapped);
      const resolvedItemsFull = kpiPopulation.filter(isResolvedRawTicket).map(getMapped);

      const matchesStatusFilter = (raw: Record<string, unknown>, statusFilter?: string): boolean => {
        if (!statusFilter || statusFilter === 'ALL') return true;
        if (statusFilter === 'CREATED' || statusFilter === 'UNASSIGNED') return isOpenInquiryRawTicket(raw);
        if (statusFilter === 'INVESTIGATION_PENDING') return isInInvestigationRawTicket(raw);
        if (statusFilter === 'ESCALATED') return isEscalatedRawTicket(raw);
        if (statusFilter === 'RESOLVED' || statusFilter === 'CLOSED') return isResolvedRawTicket(raw);
        if (statusFilter === 'REPLACEMENT_INITIATED') return String(raw.status || '').toUpperCase() === 'REPLACEMENT_INITIATED';
        return String(raw.status || '').toUpperCase() === statusFilter.toUpperCase();
      };

      const matchesSlaFilter = (raw: Record<string, unknown>, slaFilter?: string): boolean => {
        if (!slaFilter || slaFilter === 'ALL') return true;
        if (slaFilter === 'AT_RISK_OR_BREACHED') {
          return isSlaAtRiskRawTicket(raw, now);
        }
        const domain = getMapped(raw);
        if (slaFilter === 'AT_RISK' || slaFilter === 'BREACHED') {
          return !isResolvedRawTicket(raw) && domain.slaStatus === slaFilter;
        }
        return domain.slaStatus === slaFilter;
      };

      let mapped: SupportTicketDetail[];
      let totalCount: number;
      const metaPage = Number(payload.meta?.page ?? payload.meta?.currentPage);
      let resolvedPage = Number.isFinite(metaPage) && metaPage >= 1 ? Math.floor(metaPage) : page;

      if (hasFullPopulation && ((filter?.status && filter.status !== 'ALL') || hasSlaFilter || hasSubFilters)) {
        const filteredRaw = kpiPopulation.filter(
          (raw) => matchesStatusFilter(raw, filter?.status) && matchesSlaFilter(raw, filter?.slaStatus)
        );
        totalCount = filteredRaw.length;
        const maxPages = Math.max(1, Math.ceil(totalCount / pageSize));
        resolvedPage = Math.min(page, maxPages);
        const startIdx = (resolvedPage - 1) * pageSize;
        mapped = filteredRaw.slice(startIdx, startIdx + pageSize).map(getMapped);
      } else {
        mapped = items.map(getMapped);
        if (filter?.status === 'CREATED' || filter?.status === 'UNASSIGNED') {
          mapped = mapped.filter(
            (t) =>
              !t.assignedToStaffId &&
              !t.assignedToStaffName &&
              t.status !== 'CLOSED' &&
              t.status !== 'RESOLVED' &&
              t.status !== 'ESCALATED' &&
              t.status !== 'REPLACEMENT_INITIATED'
          );
        }
        if (hasSlaFilter) {
          mapped = mapped.filter((t) => {
            if (filter?.slaStatus === 'AT_RISK_OR_BREACHED') {
              return (t.slaStatus === 'AT_RISK' || t.slaStatus === 'BREACHED') && t.status !== 'RESOLVED' && t.status !== 'CLOSED';
            }
            return t.slaStatus === filter?.slaStatus;
          });
        }
        if (searchLower) {
          mapped = mapped.filter((t) => matchesTicketSearch(t, searchLower));
        }
        const metaTotal = Number(payload.meta?.total ?? payload.meta?.totalItems);
        const authoritativeTotal = hasFullPopulation ? kpiPopulation.length : undefined;
        const rawTotalCount =
          authoritativeTotal !== undefined
            ? authoritativeTotal
            : Number.isFinite(metaTotal) && metaTotal >= 0
              ? metaTotal
              : items.length;
        const isUnassignedFilter = filter?.status === 'CREATED' || filter?.status === 'UNASSIGNED';
        totalCount =
          isUnassignedFilter && !hasSlaFilter && !hasSubFilters
            ? unassignedCount
            : (isUnassignedFilter || hasSlaFilter || Boolean(searchLower)) && mapped.length < items.length
              ? mapped.length
              : rawTotalCount;
      }

      const metaLimit = Number(payload.meta?.limit ?? payload.meta?.itemsPerPage);
      const resolvedPageSize = Number.isFinite(metaLimit) && metaLimit >= 1 ? Math.floor(metaLimit) : pageSize;
      const totalPages = Math.max(1, Math.ceil(totalCount / resolvedPageSize));

      return {
        items: mapped,
        totalCount,
        page: resolvedPage,
        pageSize: resolvedPageSize,
        totalPages,
        slaAtRiskCount,
        unassignedCount,
        escalatedCount,
        resolvedTodayCount,
        escalatedBreakdown: {
          replacementHandoffs: escalatedItemsFull.filter((t) => t.status === 'REPLACEMENT_INITIATED').length,
          criticalEscalations: escalatedItemsFull.filter((t) => t.priority === 'CRITICAL').length,
          resolvedEscalations: allRawTickets
            .filter((t) => {
              if (!isResolvedRawTicket(t)) return false;
              const mapped = getMapped(t);
              return (
                Boolean(t.escalatedAt) ||
                Boolean(mapped.escalationDetails?.isEscalated) ||
                Boolean(mapped.history?.some((h) => String(h.type).toUpperCase() === 'ESCALATED')) ||
                mapped.caseNotes.some((n) => n.noteType === 'ESCALATION_SUMMARY')
              );
            })
            .length,
        },
        resolvedBreakdown: {
          customerSettlements: resolvedItemsFull.filter((t) => t.complainantType === 'CUSTOMER').length,
          workerInquiriesClosed: resolvedItemsFull.filter((t) => t.complainantType === 'WORKER').length,
          slaCompliantMediations: resolvedItemsFull.filter((t) => t.slaStatus === 'NORMAL').length,
        },
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getTicketById(id: string): Promise<SupportTicketDetail | null> {
    try {
      const res = await httpClient.get<Record<string, unknown>>(`/admin/support/tickets/${id}`);
      const payload = res.data;
      const raw =
        payload &&
          typeof payload === 'object' &&
          'data' in payload &&
          payload.data &&
          typeof payload.data === 'object' &&
          !Array.isArray(payload.data)
          ? (payload.data as Record<string, unknown>)
          : payload;
      if (!raw || typeof raw !== 'object' || (!raw.id && !raw.ticketId)) return null;

      const etagHeader = (res.headers?.['etag'] || res.headers?.etag) as string | undefined;

      // also fetch messages
      try {
        const msgRes = await httpClient.get<unknown>(`/admin/support/tickets/${id}/messages`);
        const msgPayload = msgRes.data as Record<string, unknown> | Record<string, unknown>[] | undefined;
        raw.messages = Array.isArray(msgPayload)
          ? msgPayload
          : Array.isArray(msgPayload?.data)
            ? (msgPayload.data as Record<string, unknown>[])
            : ((msgPayload?.data as { data?: Record<string, unknown>[] } | undefined)?.data);
      } catch {
        // preserve existing if messages fetch errors
      }

      const mapped = mapBackendSupportTicketToDomain(raw, etagHeader);
      return await this.enrichTicketWithAuthoritativeActors(mapped);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async claimTicket(
    ticketId: string,
    staffName?: string,
    etag?: string,
    options?: { assigneeUserId?: string; note?: string }
  ): Promise<void> {
    await this.assignTicket(ticketId, {
      assigneeUserId: options?.assigneeUserId,
      note: options?.note || (staffName ? `Assigned to ${staffName}` : undefined),
      etag,
    });
  }

  async assignTicket(
    ticketId: string,
    options: { assigneeUserId?: string; note?: string; etag?: string }
  ): Promise<void> {
    try {
      const body: Record<string, unknown> = {};
      if (options.assigneeUserId) {
        body.assigneeUserId = options.assigneeUserId;
      }
      if (options.note) {
        body.note = options.note;
      }
      if (options.etag) {
        await httpClient.post(`/admin/support/tickets/${ticketId}/assign`, body, {
          headers: { 'If-Match': options.etag },
        });
      } else {
        await httpClient.post(`/admin/support/tickets/${ticketId}/assign`, body);
      }
      this.invalidateCache();
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async setPriority(ticketId: string, priority: 'LOW' | 'MEDIUM' | 'HIGH', etag?: string): Promise<void> {
    try {
      if (etag) {
        await httpClient.post(
          `/admin/support/tickets/${ticketId}/priority`,
          { priority },
          { headers: { 'If-Match': etag } }
        );
      } else {
        await httpClient.post(`/admin/support/tickets/${ticketId}/priority`, { priority });
      }
      this.invalidateCache();
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getTicketMessages(ticketId: string): Promise<SupportMessage[]> {
    try {
      const res = await httpClient.get<{
        success?: boolean;
        data?: Record<string, unknown>[] | { data?: Record<string, unknown>[] };
      }>(`/admin/support/tickets/${ticketId}/messages`);

      const rawData = res.data;
      const items: Record<string, unknown>[] = Array.isArray(rawData)
        ? rawData
        : Array.isArray(rawData?.data)
          ? rawData.data
          : Array.isArray((rawData?.data as { data?: Record<string, unknown>[] })?.data)
            ? (rawData?.data as { data?: Record<string, unknown>[] }).data!
            : [];

      return items.map((m) => ({
        id: String(m.id || `msg-${Math.random()}`),
        ticketId,
        from: (m.from as SupportMessage['from']) || (m.internal ? 'ADMIN' : 'CUSTOMER'),
        body: String(m.body || ''),
        createdAt: String(m.createdAt || new Date().toISOString()),
        authorUserId: String(m.authorUserId || ''),
        internal: Boolean(m.internal),
      }));
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async sendTicketMessage(
    ticketId: string,
    body: string,
    isInternal: boolean = false
  ): Promise<SupportMessage> {
    try {
      const idempotencyKey = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `idem_msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/support/tickets/${ticketId}/messages`,
        {
          body,
          internal: isInternal,
        },
        {
          headers: {
            'Idempotency-Key': idempotencyKey,
          },
        }
      );

      const m = res.data && typeof res.data === 'object' && 'data' in res.data
        ? (res.data as { data: Record<string, unknown> }).data
        : (res.data as Record<string, unknown>);
      this.invalidateCache();

      return {
        id: String(m?.id || `msg-${Date.now()}`),
        ticketId,
        from: (m?.from as SupportMessage['from']) || 'ADMIN',
        body: String(m?.body || body),
        createdAt: String(m?.createdAt || new Date().toISOString()),
        authorUserId: String(m?.authorUserId || 'staff-current'),
        internal: Boolean(m?.internal ?? isInternal),
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async addCaseNote(
    ticketId: string,
    noteText: string,
    _noteType: TicketCaseNote['noteType'],
    _authorName: string
  ): Promise<void> {
    await this.sendTicketMessage(ticketId, noteText, true);
  }

  async resolveTicket(ticketId: string, resolutionSummary: string, etag?: string): Promise<void> {
    try {
      if (etag) {
        await httpClient.post(
          `/admin/support/tickets/${ticketId}/close`,
          { resolution: resolutionSummary },
          { headers: { 'If-Match': etag } }
        );
      } else {
        await httpClient.post(`/admin/support/tickets/${ticketId}/close`, { resolution: resolutionSummary });
      }
      this.invalidateCache();
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async escalateToOperations(ticketId: string, rationale: string, etag?: string): Promise<void> {
    try {
      if (etag) {
        await httpClient.post(
          `/admin/support/tickets/${ticketId}/escalate`,
          { reason: rationale },
          { headers: { 'If-Match': etag } }
        );
      } else {
        await httpClient.post(`/admin/support/tickets/${ticketId}/escalate`, { reason: rationale });
      }
      this.invalidateCache();
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async initiateReplacementHandoff(ticketId: string, remarks: string, etag?: string): Promise<void> {
    try {
      if (etag) {
        await httpClient.post(
          `/admin/support/tickets/${ticketId}/escalate`,
          { reason: `Replacement handoff: ${remarks}` },
          { headers: { 'If-Match': etag } }
        );
      } else {
        await httpClient.post(`/admin/support/tickets/${ticketId}/escalate`, {
          reason: `Replacement handoff: ${remarks}`,
        });
      }
      this.invalidateCache();
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getAllTickets(): Promise<{ items: SupportTicketDetail[]; totalCount: number }> {
    try {
      const nowMs = Date.now();
      if (nowMs - this.lastPhonePreloadAt > 60_000) {
        this.lastPhonePreloadAt = nowMs;
        preloadCustomerPhones().catch(() => { });
        preloadWorkerPhones().catch(() => { });
      }

      if (this.fullPopulationCache && nowMs - this.fullPopulationCache.fetchedAt < 30_000) {
        const cachedItems = this.fullPopulationCache.rawTickets.map((raw) => mapBackendSupportTicketToDomain(raw));
        return { items: cachedItems, totalCount: cachedItems.length };
      }

      const firstRes = await httpClient.get<{
        success?: boolean;
        data?: Record<string, unknown>[];
        meta?: { total?: number; totalItems?: number; totalPages?: number; limit?: number };
      }>('/admin/support/tickets', { params: { page: 1, limit: 100 } });

      const firstItems = Array.isArray(firstRes.data?.data) ? firstRes.data.data : [];
      const allRawTickets: Record<string, unknown>[] = [...firstItems];
      const metaTotal = Number(firstRes.data?.meta?.total ?? firstRes.data?.meta?.totalItems ?? firstItems.length);
      const totalPages = Number.isFinite(firstRes.data?.meta?.totalPages) && (firstRes.data?.meta?.totalPages ?? 1) > 1
        ? Number(firstRes.data?.meta?.totalPages)
        : Number.isFinite(metaTotal) && metaTotal > firstItems.length
          ? Math.ceil(metaTotal / 100)
          : 1;

      if (totalPages > 1) {
        const seenIds = new Set(firstItems.map((t) => String(t.id || t.ticketId || '')));
        for (let p = 2; p <= totalPages; p += 1) {
          const nextRes = await httpClient.get<{ data?: Record<string, unknown>[] }>('/admin/support/tickets', {
            params: { page: p, limit: 100 },
          });
          const nextItems = Array.isArray(nextRes?.data?.data) ? nextRes.data.data : [];
          if (nextItems.length === 0) break;
          for (const item of nextItems) {
            const key = String(item.id || item.ticketId || '');
            if (!key || !seenIds.has(key)) {
              if (key) seenIds.add(key);
              allRawTickets.push(item);
            }
          }
        }
      }

      this.fullPopulationCache = {
        rawTickets: allRawTickets,
        fetchedAt: Date.now(),
      };

      const mapped = allRawTickets.map((raw) => mapBackendSupportTicketToDomain(raw));
      return {
        items: mapped,
        totalCount: Number.isFinite(metaTotal) && metaTotal >= mapped.length ? metaTotal : mapped.length,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export { RealSupportRepository as SupportRepositoryImpl };

export const createSupportRepository = (
  useMock: boolean = env.VITE_USE_MOCK_AUTH
): ISupportRepository => {
  return useMock ? new MockSupportRepository() : new RealSupportRepository();
};

export const supportRepository = createSupportRepository();
