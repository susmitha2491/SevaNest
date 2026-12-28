export type TicketStatus =
  | 'CREATED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'INVESTIGATION_PENDING'
  | 'ESCALATED'
  | 'REPLACEMENT_INITIATED'
  | 'RESOLVED'
  | 'CLOSED';

export type SLAStatus = 'NORMAL' | 'AT_RISK' | 'BREACHED';

export type TicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ComplainantRole = 'CUSTOMER' | 'WORKER';

export type DisputeCategory =
  | 'ATTENDANCE_BREACH'
  | 'SERVICE_QUALITY'
  | 'PAYMENT_QUERY'
  | 'BEHAVIORAL_DISPUTE'
  | 'REPLACEMENT_REQUEST'
  | 'OTHER';

export const DISPUTE_CATEGORIES: { key: DisputeCategory; label: string }[] = [
  { key: 'ATTENDANCE_BREACH', label: 'Worker Unannounced Absence / Attendance Breach' },
  { key: 'SERVICE_QUALITY', label: 'Service Quality / Cleaning / Cooking Discrepancy' },
  { key: 'PAYMENT_QUERY', label: 'Payment / Payout Clarification' },
  { key: 'BEHAVIORAL_DISPUTE', label: 'Behavioral / Conduct Dispute' },
  { key: 'REPLACEMENT_REQUEST', label: 'Replacement Request Escalation' },
  { key: 'OTHER', label: 'General Support Inquiry' },
];

export type TicketHistoryEventType =
  | 'CREATED'
  | 'ASSIGNED'
  | 'PRIORITY_SET'
  | 'PRIORITY_CHANGED'
  | 'ESCALATED'
  | 'CLOSED'
  | 'STATUS_UPDATE';

export interface TicketHistoryEvent {
  id: string;
  type: TicketHistoryEventType | string;
  fromStatus?: string | null;
  toStatus?: string | null;
  createdAt: string;
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  internalNote?: string | null;
}

export interface SupportEscalationDetails {
  isEscalated: boolean;
  escalatedAt?: string;
  escalatedByUserId?: string | null;
  escalatedByName?: string | null;
  escalatedByRole?: string | null;
  isAutomaticSlaEscalation?: boolean;
  reason?: string | null;
}

export interface TicketCaseNote {
  id: string;
  authorName: string;
  authorRole: string;
  timestamp: string;
  noteText: string;
  noteType: 'INTERNAL_NOTE' | 'TELEPHONIC_LOG' | 'ESCALATION_SUMMARY' | 'RESOLUTION_SUMMARY';
}

export interface SupportMessage {
  id: string;
  ticketId?: string;
  from: 'CUSTOMER' | 'WORKER' | 'ADMIN';
  body: string;
  createdAt: string;
  authorUserId: string;
  authorName?: string | null;
  authorRole?: string | null;
  internal: boolean;
}

export interface SupportTicketDetail {
  id: string;
  etag?: string;
  complainantId: string;
  complainantName: string;
  complainantType: ComplainantRole;
  complainantPhoneMasked: string;
  subjectWorkerId?: string;
  subjectWorkerName?: string;
  serviceCategory: string;
  disputeCategory: DisputeCategory;
  subject?: string;
  description: string;
  bookingRef?: string;
  priority: TicketPriority | null;
  slaStatus: SLAStatus;
  slaRemainingText?: string;
  assignedToStaffId?: string;
  assignedToStaffName?: string;
  status: TicketStatus;
  createdAt: string;
  assignedAt?: string;
  updatedAt?: string;
  escalatedAt?: string;
  closedAt?: string;
  closedByUserId?: string;
  resolution?: string;
  slaBreachedAt?: string;
  dueAt?: string;
  caseNotes: TicketCaseNote[];
  messages?: SupportMessage[];
  history?: TicketHistoryEvent[];
  escalationDetails?: SupportEscalationDetails;
}

export interface SupportFilterCriteria {
  searchTerm?: string;
  status?: string;
  slaStatus?: string;
  priority?: string;
  complainantType?: string;
  assignedToUserId?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'priority' | 'slaStatus';
  sortOrder?: 'asc' | 'desc';
}

export interface PaginatedSupportTickets {
  items: SupportTicketDetail[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  slaAtRiskCount: number;
  unassignedCount: number;
  escalatedCount: number;
  resolvedTodayCount: number;
  escalatedBreakdown?: {
    replacementHandoffs: number;
    criticalEscalations: number;
    resolvedEscalations: number;
  };
  resolvedBreakdown?: {
    customerSettlements: number;
    workerInquiriesClosed: number;
    slaCompliantMediations: number;
  };
}

export interface ISupportRepository {
  getTickets(filter?: SupportFilterCriteria): Promise<PaginatedSupportTickets>;
  getAllTickets?(): Promise<{ items: SupportTicketDetail[]; totalCount: number }>;
  getTicketById(id: string): Promise<SupportTicketDetail | null>;
  getTicketMessages(ticketId: string): Promise<SupportMessage[]>;
  sendTicketMessage(ticketId: string, body: string, isInternal?: boolean): Promise<SupportMessage>;
  claimTicket(ticketId: string, staffName?: string, etag?: string, options?: { assigneeUserId?: string; note?: string }): Promise<void>;
  assignTicket(ticketId: string, options: { assigneeUserId?: string; note?: string; etag?: string }): Promise<void>;
  setPriority(ticketId: string, priority: 'LOW' | 'MEDIUM' | 'HIGH', etag?: string): Promise<void>;
  addCaseNote(
    ticketId: string,
    noteText: string,
    noteType: TicketCaseNote['noteType'],
    authorName: string
  ): Promise<void>;
  resolveTicket(ticketId: string, resolutionSummary: string, etag?: string): Promise<void>;
  escalateToOperations(ticketId: string, rationale: string, etag?: string): Promise<void>;
  initiateReplacementHandoff(ticketId: string, remarks: string, etag?: string): Promise<void>;
}
