import { SupportTicketDetail } from './types';
import { formatPriorityLabel, formatSupportStatusLabel } from './supportTimeline';
import { formatDateTimeIST, formatExportDateTimeIST } from '../../../shared/formatters/dateTime';
import { getTodayISTDateString } from '../../reports/data/reportRepository';
import type { ReportItem } from '../../reports/domain/types';

export type SupportReportSectionId =
  | 'overview'
  | 'status'
  | 'resolution'
  | 'escalation'
  | 'sla'
  | 'activity';

export type SupportReportPeriodPreset =
  | 'ALL_TIME'
  | 'LAST_7_DAYS'
  | 'LAST_30_DAYS'
  | 'LAST_90_DAYS'
  | 'YEAR_TO_DATE'
  | 'CUSTOM';

export interface SupportReportFilters {
  period: SupportReportPeriodPreset;
  from: string;
  to: string;
  category: string;
  complainantType: string;
  priority: string;
}

export interface SupportReportMetric {
  label: string;
  value: string | number;
  subtitle?: string;
}

export interface SupportReportTableSection {
  id: SupportReportSectionId;
  title: string;
  subtitle: string;
  description: string;
  sheetName: string;
  metrics: SupportReportMetric[];
  columns: string[];
  rows: Array<Record<string, string | number>>;
  detailTitle?: string;
  detailColumns?: string[];
  detailRows?: Array<Record<string, string | number>>;
  unavailableNote?: string;
}

export interface SupportActivityEventRow {
  id: string;
  ticketId: string;
  activityType: 'CREATED' | 'ASSIGNED' | 'UPDATED' | 'ESCALATED' | 'RESOLVED';
  activityLabel: string;
  complainantName: string;
  complainantType: string;
  category: string;
  statusLabel: string;
  timestampIso: string;
  timestampIst: string;
  sortMs: number;
}

export interface SupportReportsBundle {
  filteredTickets: SupportTicketDetail[];
  overview: SupportReportTableSection;
  statusReport: SupportReportTableSection & {
    distributionSegments: Array<{ id: string; label: string; value: number; color: string }>;
  };
  resolutionReport: SupportReportTableSection;
  escalationReport: SupportReportTableSection;
  slaReport: SupportReportTableSection & {
    slaBars: Array<{
      id: string;
      title: string;
      subtitle: string;
      value: number;
      formattedValue: string;
      color: string;
    }>;
  };
  activityReport: SupportReportTableSection & {
    recentEvents: SupportActivityEventRow[];
  };
  sections: SupportReportTableSection[];
}

export interface BackendEndpointCoverageItem {
  area: string;
  endpoint: string;
  status: 'ACTIVE' | 'PERMISSION_GATED' | 'MISSING';
  details: string;
}

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function parseValidTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getDateKeyIST(value?: string | null): string | null {
  const ms = parseValidTimestampMs(value);
  if (ms === null) return null;
  try {
    return istDateFormatter.format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export function resolveSupportReportDateRange(
  filters: Pick<SupportReportFilters, 'period' | 'from' | 'to'>,
  now: Date = new Date()
): { from: string; to: string } | null {
  if (filters.period === 'ALL_TIME') {
    return null;
  }
  const todayIST = getTodayISTDateString(now);
  const offsetIST = (days: number) =>
    getTodayISTDateString(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));

  switch (filters.period) {
    case 'LAST_7_DAYS':
      return { from: offsetIST(7), to: todayIST };
    case 'LAST_30_DAYS':
      return { from: offsetIST(30), to: todayIST };
    case 'LAST_90_DAYS':
      return { from: offsetIST(90), to: todayIST };
    case 'YEAR_TO_DATE':
      return { from: `${todayIST.slice(0, 4)}-01-01`, to: todayIST };
    case 'CUSTOM': {
      const from = filters.from?.trim() || '';
      const to = filters.to?.trim() || todayIST;
      if (!from && !filters.to?.trim()) return null;
      return { from: from || '1970-01-01', to };
    }
    default:
      return null;
  }
}

export function isTicketResolved(ticket: SupportTicketDetail): boolean {
  const upper = String(ticket.status || '').toUpperCase();
  return upper === 'CLOSED' || upper === 'RESOLVED' || Boolean(ticket.closedAt);
}

export function isTicketEscalated(ticket: SupportTicketDetail): boolean {
  if (isTicketResolved(ticket)) return false;
  const upper = String(ticket.status || '').toUpperCase();
  if (upper === 'ESCALATED' || upper === 'REPLACEMENT_INITIATED') return true;
  if (
    upper === 'OPEN' ||
    upper === 'CREATED' ||
    upper === 'IN_PROGRESS' ||
    upper === 'ASSIGNED' ||
    upper === 'INVESTIGATION_PENDING'
  ) {
    return false;
  }
  return Boolean(ticket.escalatedAt);
}

export function isTicketOpenInquiry(ticket: SupportTicketDetail): boolean {
  if (isTicketResolved(ticket) || isTicketEscalated(ticket)) return false;
  const upper = String(ticket.status || '').toUpperCase();
  if (upper === 'IN_PROGRESS' || upper === 'ASSIGNED' || upper === 'INVESTIGATION_PENDING') {
    return false;
  }
  return !ticket.assignedToStaffId && !ticket.assignedToStaffName && !ticket.assignedAt;
}

export function isTicketInInvestigation(ticket: SupportTicketDetail): boolean {
  return !isTicketResolved(ticket) && !isTicketEscalated(ticket) && !isTicketOpenInquiry(ticket);
}

export function isTicketEverEscalated(ticket: SupportTicketDetail): boolean {
  return (
    isTicketEscalated(ticket) ||
    Boolean(ticket.escalatedAt) ||
    Boolean(ticket.escalationDetails?.isEscalated) ||
    Boolean(ticket.history?.some((h) => String(h.type).toUpperCase() === 'ESCALATED')) ||
    Boolean(ticket.caseNotes?.some((n) => n.noteType === 'ESCALATION_SUMMARY'))
  );
}

export function isReplacementHandoffTicket(ticket: SupportTicketDetail): boolean {
  if (String(ticket.status || '').toUpperCase() === 'REPLACEMENT_INITIATED') return true;
  if (ticket.escalationDetails?.reason?.toLowerCase().includes('replacement')) return true;
  return Boolean(
    ticket.caseNotes?.some(
      (n) =>
        n.noteType === 'ESCALATION_SUMMARY' &&
        n.noteText.toLowerCase().includes('replacement')
    )
  );
}

export function classifySupportSlaTier(
  ticket: SupportTicketDetail,
  nowMs: number = Date.now()
): 'NORMAL' | 'AT_RISK' | 'BREACHED' {
  if (Boolean(ticket.slaBreachedAt) || ticket.slaStatus === 'BREACHED') {
    return 'BREACHED';
  }
  if (isTicketResolved(ticket)) {
    return 'NORMAL';
  }
  if (ticket.slaStatus === 'AT_RISK') {
    return 'AT_RISK';
  }
  const dueMs = parseValidTimestampMs(ticket.dueAt);
  if (dueMs !== null) {
    if (dueMs <= nowMs) return 'BREACHED';
    if (dueMs - nowMs <= 24 * 3600 * 1000) return 'AT_RISK';
  }
  return 'NORMAL';
}

function formatDurationHours(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return 'Unavailable';
  if (hours < 1) {
    const mins = Math.round(hours * 60);
    return `${mins} min${mins === 1 ? '' : 's'}`;
  }
  return `${hours.toFixed(1)} hrs`;
}

function formatPercent(part: number, total: number): string {
  if (!total || total <= 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

function computeMedian(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function filterSupportTicketsForReports(
  tickets: SupportTicketDetail[],
  filters: SupportReportFilters,
  now: Date = new Date()
): SupportTicketDetail[] {
  const dateRange = resolveSupportReportDateRange(filters, now);
  return tickets.filter((ticket) => {
    if (filters.category && filters.category !== 'ALL') {
      if ((ticket.serviceCategory || 'General Support') !== filters.category) {
        return false;
      }
    }
    if (filters.complainantType && filters.complainantType !== 'ALL') {
      if (ticket.complainantType !== filters.complainantType) {
        return false;
      }
    }
    if (filters.priority && filters.priority !== 'ALL') {
      if (String(ticket.priority || '').toUpperCase() !== filters.priority.toUpperCase()) {
        return false;
      }
    }
    if (dateRange) {
      const dateKey = getDateKeyIST(ticket.createdAt);
      if (!dateKey) return false;
      if (dateRange.from && dateKey < dateRange.from) return false;
      if (dateRange.to && dateKey > dateRange.to) return false;
    }
    return true;
  });
}

export function buildSupportReportsBundle(
  allTickets: SupportTicketDetail[],
  filters: SupportReportFilters,
  options?: {
    backendReport11?: ReportItem | null;
    now?: Date;
  }
): SupportReportsBundle {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const filteredTickets = filterSupportTicketsForReports(allTickets, filters, now);
  const total = filteredTickets.length;

  const openTickets = filteredTickets.filter(isTicketOpenInquiry);
  const inProgressTickets = filteredTickets.filter(isTicketInInvestigation);
  const activeEscalatedTickets = filteredTickets.filter(isTicketEscalated);
  const resolvedTickets = filteredTickets.filter(isTicketResolved);
  const everEscalatedTickets = filteredTickets.filter(isTicketEverEscalated);

  const customerTickets = filteredTickets.filter((t) => t.complainantType === 'CUSTOMER');
  const workerTickets = filteredTickets.filter((t) => t.complainantType === 'WORKER');

  const slaNormal: SupportTicketDetail[] = [];
  const slaAtRisk: SupportTicketDetail[] = [];
  const slaBreached: SupportTicketDetail[] = [];
  for (const ticket of filteredTickets) {
    const tier = classifySupportSlaTier(ticket, nowMs);
    if (tier === 'BREACHED') slaBreached.push(ticket);
    else if (tier === 'AT_RISK') slaAtRisk.push(ticket);
    else slaNormal.push(ticket);
  }

  // 1. Support Overview
  const categoryStatsMap = new Map<
    string,
    { total: number; open: number; inInvestigation: number; escalated: number; resolved: number; slaAlert: number }
  >();
  for (const t of filteredTickets) {
    const cat = t.serviceCategory || 'General Support';
    const entry = categoryStatsMap.get(cat) ?? {
      total: 0,
      open: 0,
      inInvestigation: 0,
      escalated: 0,
      resolved: 0,
      slaAlert: 0,
    };
    entry.total += 1;
    if (isTicketOpenInquiry(t)) entry.open += 1;
    else if (isTicketInInvestigation(t)) entry.inInvestigation += 1;
    else if (isTicketEscalated(t)) entry.escalated += 1;
    else if (isTicketResolved(t)) entry.resolved += 1;
    if (classifySupportSlaTier(t, nowMs) !== 'NORMAL') entry.slaAlert += 1;
    categoryStatsMap.set(cat, entry);
  }

  const overviewRows = Array.from(categoryStatsMap.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .map(([category, stats]) => ({
      'Service Category': category,
      'Total Tickets': stats.total,
      'Open Inquiries': stats.open,
      'In Investigation': stats.inInvestigation,
      Escalated: stats.escalated,
      Resolved: stats.resolved,
      'SLA At Risk / Breached': stats.slaAlert,
      'Resolution Rate %': formatPercent(stats.resolved, stats.total),
    }));

  const backend11Turnaround = options?.backendReport11?.metricsSummary.find((m) =>
    m.label.toLowerCase().includes('turnaround')
  )?.value;

  const overview: SupportReportTableSection = {
    id: 'overview',
    title: 'Support Overview',
    subtitle: 'Overall grievance volume, queue stages, and category distribution',
    description: 'Summary of all recorded support tickets in the selected period.',
    sheetName: 'Support Overview',
    metrics: [
      { label: 'Total Tickets', value: total, subtitle: `${customerTickets.length} Customer · ${workerTickets.length} Worker` },
      { label: 'Open Inquiries', value: openTickets.length, subtitle: 'Unassigned intake' },
      { label: 'In Investigation', value: inProgressTickets.length, subtitle: 'Active handling' },
      { label: 'Escalated', value: activeEscalatedTickets.length, subtitle: 'Routed to Operations' },
      { label: 'Resolved Cases', value: resolvedTickets.length, subtitle: `${formatPercent(resolvedTickets.length, total)} resolution rate` },
      {
        label: 'SLA At Risk / Breached',
        value: slaAtRisk.length + slaBreached.length,
        subtitle: `${slaBreached.length} breached · ${slaAtRisk.length} at risk`,
      },
    ],
    columns: [
      'Service Category',
      'Total Tickets',
      'Open Inquiries',
      'In Investigation',
      'Escalated',
      'Resolved',
      'SLA At Risk / Breached',
      'Resolution Rate %',
    ],
    rows: overviewRows,
    unavailableNote: backend11Turnaround
      ? `Platform Average Resolution Time: ${backend11Turnaround}`
      : undefined,
  };

  // 2. Ticket Status Report
  const statusBuckets = [
    {
      id: 'OPEN',
      label: 'Open Inquiries',
      rawCode: 'OPEN / CREATED',
      color: '#3B82F6',
      list: openTickets,
    },
    {
      id: 'IN_PROGRESS',
      label: 'In Investigation',
      rawCode: 'IN_PROGRESS / ASSIGNED',
      color: '#D97706',
      list: inProgressTickets,
    },
    {
      id: 'ESCALATED',
      label: 'Escalated',
      rawCode: 'ESCALATED',
      color: '#DC2626',
      list: activeEscalatedTickets,
    },
    {
      id: 'RESOLVED',
      label: 'Resolved',
      rawCode: 'CLOSED / RESOLVED',
      color: '#16A34A',
      list: resolvedTickets,
    },
  ];

  const statusRows = statusBuckets.map((bucket) => ({
    'Workflow Stage': bucket.label,
    'Backend Status Codes': bucket.rawCode,
    'Ticket Count': bucket.list.length,
    'Share of Volume %': formatPercent(bucket.list.length, total),
    'Customer Tickets': bucket.list.filter((t) => t.complainantType === 'CUSTOMER').length,
    'Worker Tickets': bucket.list.filter((t) => t.complainantType === 'WORKER').length,
  }));

  const statusDetailRows = filteredTickets.map((t) => ({
    'Ticket ID': t.id,
    Complainant: t.complainantName,
    'User Type': t.complainantType === 'WORKER' ? 'Worker' : 'Customer',
    Category: t.serviceCategory,
    Priority: formatPriorityLabel(t.priority),
    Status: formatSupportStatusLabel(t.status),
    'Created Date (IST)': formatExportDateTimeIST(t.createdAt),
    'Booking Reference': t.bookingRef || '—',
  }));

  const statusReport: SupportReportsBundle['statusReport'] = {
    id: 'status',
    title: 'Ticket Status Report',
    subtitle: 'Workflow stage breakdown across all ticket statuses',
    description: 'Separates unassigned intake, active investigation, Operations escalation, and resolved tickets.',
    sheetName: 'Ticket Status Report',
    metrics: [
      { label: 'Open Inquiries', value: openTickets.length },
      { label: 'In Investigation', value: inProgressTickets.length },
      { label: 'Escalated', value: activeEscalatedTickets.length },
      { label: 'Resolved', value: resolvedTickets.length },
    ],
    columns: [
      'Workflow Stage',
      'Backend Status Codes',
      'Ticket Count',
      'Share of Volume %',
      'Customer Tickets',
      'Worker Tickets',
    ],
    rows: statusRows,
    detailTitle: 'Ticket Status Register',
    detailColumns: [
      'Ticket ID',
      'Complainant',
      'User Type',
      'Category',
      'Priority',
      'Status',
      'Created Date (IST)',
      'Booking Reference',
    ],
    detailRows: statusDetailRows,
    distributionSegments: statusBuckets.map((b) => ({
      id: b.id,
      label: b.label,
      value: b.list.length,
      color: b.color,
    })),
  };

  // 3. Resolution Report
  const turnaroundHoursList: number[] = [];
  let resolvedWithinSlaCount = 0;
  let resolvedAfterBreachCount = 0;

  const resolutionDetailRows = resolvedTickets.map((t) => {
    const createdMs = parseValidTimestampMs(t.createdAt);
    const closedMs = parseValidTimestampMs(t.closedAt);
    const hasDuration = createdMs !== null && closedMs !== null && closedMs >= createdMs;
    const hours = hasDuration ? (closedMs - createdMs) / 3_600_000 : null;
    if (hours !== null) {
      turnaroundHoursList.push(hours);
    }

    const breachedMs = parseValidTimestampMs(t.slaBreachedAt);
    const slaOutcome = breachedMs !== null ? 'Breached Prior to Closure' : 'Closed Within SLA';
    if (breachedMs !== null) resolvedAfterBreachCount += 1;
    else resolvedWithinSlaCount += 1;

    return {
      'Ticket ID': t.id,
      Complainant: t.complainantName,
      'User Type': t.complainantType === 'WORKER' ? 'Worker' : 'Customer',
      Category: t.serviceCategory,
      'Created Date (IST)': formatExportDateTimeIST(t.createdAt),
      'Resolved Date (IST)': formatExportDateTimeIST(t.closedAt),
      'Turnaround Time': hours !== null ? formatDurationHours(hours) : 'Unavailable',
      'SLA Outcome': slaOutcome,
      'Resolution Summary': t.resolution?.trim() || 'Not recorded',
      'Closed By User ID': t.closedByUserId || '—',
    };
  });

  const avgTurnaroundHours =
    turnaroundHoursList.length > 0
      ? turnaroundHoursList.reduce((acc, h) => acc + h, 0) / turnaroundHoursList.length
      : null;
  const medianTurnaroundHours = computeMedian(turnaroundHoursList);

  const resolutionByCategoryMap = new Map<
    string,
    { count: number; durations: number[]; withSummary: number }
  >();
  for (const t of resolvedTickets) {
    const cat = t.serviceCategory || 'General Support';
    const entry = resolutionByCategoryMap.get(cat) ?? { count: 0, durations: [], withSummary: 0 };
    entry.count += 1;
    const cMs = parseValidTimestampMs(t.createdAt);
    const rMs = parseValidTimestampMs(t.closedAt);
    if (cMs !== null && rMs !== null && rMs >= cMs) {
      entry.durations.push((rMs - cMs) / 3_600_000);
    }
    if (t.resolution && t.resolution.trim()) {
      entry.withSummary += 1;
    }
    resolutionByCategoryMap.set(cat, entry);
  }

  const resolutionSummaryRows = Array.from(resolutionByCategoryMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([category, info]) => {
      const catAvg =
        info.durations.length > 0
          ? info.durations.reduce((s, v) => s + v, 0) / info.durations.length
          : null;
      return {
        'Service Category': category,
        'Resolved Cases': info.count,
        'Avg Turnaround': catAvg !== null ? formatDurationHours(catAvg) : 'Unavailable',
        'With Resolution Summary': info.withSummary,
      };
    });

  const resolutionReport: SupportReportTableSection = {
    id: 'resolution',
    title: 'Resolution Report',
    subtitle: 'Closure performance, turnaround times, and documented outcomes',
    description: 'Turnaround times are calculated from ticket creation through resolution.',
    sheetName: 'Resolution Report',
    metrics: [
      { label: 'Resolved Cases', value: resolvedTickets.length },
      { label: 'Resolution Rate', value: formatPercent(resolvedTickets.length, total) },
      {
        label: 'Avg Resolution Time',
        value: avgTurnaroundHours !== null ? formatDurationHours(avgTurnaroundHours) : 'Unavailable',
        subtitle:
          turnaroundHoursList.length > 0
            ? `Across ${turnaroundHoursList.length} timestamped case${turnaroundHoursList.length === 1 ? '' : 's'}`
            : 'No resolved timestamps in scope',
      },
      {
        label: 'Median Resolution Time',
        value: medianTurnaroundHours !== null ? formatDurationHours(medianTurnaroundHours) : 'Unavailable',
      },
      {
        label: 'Closed Within SLA',
        value: resolvedWithinSlaCount,
        subtitle: `${resolvedAfterBreachCount} closed after SLA breach`,
      },
    ],
    columns: ['Service Category', 'Resolved Cases', 'Avg Turnaround', 'With Resolution Summary'],
    rows: resolutionSummaryRows,
    detailTitle: 'Resolved Tickets Register',
    detailColumns: [
      'Ticket ID',
      'Complainant',
      'User Type',
      'Category',
      'Created Date (IST)',
      'Resolved Date (IST)',
      'Turnaround Time',
      'SLA Outcome',
      'Resolution Summary',
      'Closed By User ID',
    ],
    detailRows: resolutionDetailRows,
    unavailableNote:
      resolvedTickets.length > 0 && turnaroundHoursList.length < resolvedTickets.length
        ? `${resolvedTickets.length - turnaroundHoursList.length} resolved ticket(s) are missing complete resolution timestamps and are excluded from turnaround averages.`
        : undefined,
  };

  // 4. Escalation Report
  const replacementHandoffs = everEscalatedTickets.filter(isReplacementHandoffTicket);
  const unassignedEscalations = activeEscalatedTickets.filter(
    (t) => !t.assignedToStaffId && !t.assignedToStaffName
  );
  const resolvedAfterEscalation = everEscalatedTickets.filter(isTicketResolved);

  const escalationByCategoryMap = new Map<
    string,
    { active: number; resolved: number; replacement: number; unassigned: number }
  >();
  for (const t of everEscalatedTickets) {
    const cat = t.serviceCategory || 'General Support';
    const entry = escalationByCategoryMap.get(cat) ?? {
      active: 0,
      resolved: 0,
      replacement: 0,
      unassigned: 0,
    };
    if (isTicketResolved(t)) {
      entry.resolved += 1;
    } else {
      entry.active += 1;
      if (!t.assignedToStaffId && !t.assignedToStaffName) entry.unassigned += 1;
    }
    if (isReplacementHandoffTicket(t)) entry.replacement += 1;
    escalationByCategoryMap.set(cat, entry);
  }

  const escalationSummaryRows = Array.from(escalationByCategoryMap.entries())
    .sort((a, b) => b[1].active + b[1].resolved - (a[1].active + a[1].resolved))
    .map(([category, info]) => ({
      'Service Category': category,
      'Total Escalated': info.active + info.resolved,
      'Active Escalated': info.active,
      'Resolved After Escalation': info.resolved,
      'Replacement Handoffs': info.replacement,
      'Unassigned Active': info.unassigned,
    }));

  const escalationDetailRows = everEscalatedTickets.map((t) => ({
    'Ticket ID': t.id,
    Complainant: t.complainantName,
    Category: t.serviceCategory,
    Priority: formatPriorityLabel(t.priority),
    Status: formatSupportStatusLabel(t.status),
    'Escalated Date (IST)': formatExportDateTimeIST(t.escalatedAt),
    'SLA Status': classifySupportSlaTier(t, nowMs),
    'Current Owner': t.assignedToStaffName || (t.assignedToStaffId ? `Staff (${t.assignedToStaffId})` : 'Unassigned'),
    'Booking Reference': t.bookingRef || '—',
  }));

  const escalationReport: SupportReportTableSection = {
    id: 'escalation',
    title: 'Escalation Report',
    subtitle: 'Operations handoffs, active escalations, and ownership visibility',
    description: 'Tracks active escalated tickets, replacement handoffs, and cases later resolved after escalation.',
    sheetName: 'Escalation Report',
    metrics: [
      { label: 'Active Escalated', value: activeEscalatedTickets.length },
      { label: 'Total Ever Escalated', value: everEscalatedTickets.length },
      { label: 'Escalation Rate', value: formatPercent(everEscalatedTickets.length, total) },
      { label: 'Replacement Handoffs', value: replacementHandoffs.length },
      { label: 'Unassigned Escalations', value: unassignedEscalations.length },
      { label: 'Resolved After Escalation', value: resolvedAfterEscalation.length },
    ],
    columns: [
      'Service Category',
      'Total Escalated',
      'Active Escalated',
      'Resolved After Escalation',
      'Replacement Handoffs',
      'Unassigned Active',
    ],
    rows: escalationSummaryRows,
    detailTitle: 'Escalated Tickets Register',
    detailColumns: [
      'Ticket ID',
      'Complainant',
      'Category',
      'Priority',
      'Status',
      'Escalated Date (IST)',
      'SLA Status',
      'Current Owner',
      'Booking Reference',
    ],
    detailRows: escalationDetailRows,
    unavailableNote:
      'Some escalation details, such as escalation reasons and initiator details, are currently unavailable.',
  };

  // 5. SLA Performance Report
  const priorityOrder = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNSET'];
  const slaByPriorityMap = new Map<
    string,
    { total: number; normal: number; atRisk: number; breached: number }
  >();
  for (const t of filteredTickets) {
    const prio = t.priority ? String(t.priority).toUpperCase() : 'UNSET';
    const entry = slaByPriorityMap.get(prio) ?? { total: 0, normal: 0, atRisk: 0, breached: 0 };
    entry.total += 1;
    const tier = classifySupportSlaTier(t, nowMs);
    if (tier === 'BREACHED') entry.breached += 1;
    else if (tier === 'AT_RISK') entry.atRisk += 1;
    else entry.normal += 1;
    slaByPriorityMap.set(prio, entry);
  }

  const slaPriorityRows = Array.from(slaByPriorityMap.entries())
    .sort((a, b) => priorityOrder.indexOf(a[0]) - priorityOrder.indexOf(b[0]))
    .map(([priority, stats]) => ({
      Priority: priority === 'UNSET' ? 'Unset' : formatPriorityLabel(priority),
      'Total Tickets': stats.total,
      'Within SLA': stats.normal,
      'At Risk': stats.atRisk,
      Breached: stats.breached,
      'Compliance %': formatPercent(stats.total - stats.breached, stats.total),
    }));

  const slaUrgentRegisterRows = filteredTickets
    .filter((t) => classifySupportSlaTier(t, nowMs) !== 'NORMAL')
    .map((t) => ({
      'Ticket ID': t.id,
      Complainant: t.complainantName,
      Category: t.serviceCategory,
      Priority: formatPriorityLabel(t.priority),
      Status: formatSupportStatusLabel(t.status),
      'SLA Tier': classifySupportSlaTier(t, nowMs),
      'Target Due Date (IST)': formatExportDateTimeIST(t.dueAt),
      'SLA Breached Date (IST)': formatExportDateTimeIST(t.slaBreachedAt),
    }));

  const slaComplianceRate = formatPercent(total - slaBreached.length, total);
  const slaReport: SupportReportsBundle['slaReport'] = {
    id: 'sla',
    title: 'SLA Performance Report',
    subtitle: 'Deadline adherence, impending risks, and breach tracking',
    description: 'Evaluated from active SLA deadlines (within 24 hours at risk), recorded breaches, and ticket closure state.',
    sheetName: 'SLA Performance Report',
    metrics: [
      { label: 'Within SLA', value: slaNormal.length },
      { label: 'SLA At Risk', value: slaAtRisk.length },
      { label: 'SLA Breached', value: slaBreached.length },
      { label: 'SLA Compliance Rate', value: slaComplianceRate },
      { label: 'Urgent Attention', value: slaAtRisk.length + slaBreached.length },
    ],
    columns: ['Priority', 'Total Tickets', 'Within SLA', 'At Risk', 'Breached', 'Compliance %'],
    rows: slaPriorityRows,
    detailTitle: 'SLA At-Risk & Breached Tickets',
    detailColumns: [
      'Ticket ID',
      'Complainant',
      'Category',
      'Priority',
      'Status',
      'SLA Tier',
      'Target Due Date (IST)',
      'SLA Breached Date (IST)',
    ],
    detailRows: slaUrgentRegisterRows,
    slaBars: [
      {
        id: 'NORMAL',
        title: 'Within SLA',
        subtitle: 'On-track or closed without breach',
        value: slaNormal.length,
        formattedValue: `${slaNormal.length} (${formatPercent(slaNormal.length, total)})`,
        color: 'var(--color-success)',
      },
      {
        id: 'AT_RISK',
        title: 'At Risk',
        subtitle: 'Active ticket within 24h of SLA deadline',
        value: slaAtRisk.length,
        formattedValue: `${slaAtRisk.length} (${formatPercent(slaAtRisk.length, total)})`,
        color: 'var(--color-warning)',
      },
      {
        id: 'BREACHED',
        title: 'Breached',
        subtitle: 'SLA deadline exceeded',
        value: slaBreached.length,
        formattedValue: `${slaBreached.length} (${formatPercent(slaBreached.length, total)})`,
        color: 'var(--color-error)',
      },
    ],
  };

  // 6. Support Activity Report
  const dailyMap = new Map<
    string,
    { created: number; escalated: number; resolved: number }
  >();
  const activityEvents: SupportActivityEventRow[] = [];

  for (const t of filteredTickets) {
    const createdDay = getDateKeyIST(t.createdAt);
    if (createdDay) {
      const entry = dailyMap.get(createdDay) ?? { created: 0, escalated: 0, resolved: 0 };
      entry.created += 1;
      dailyMap.set(createdDay, entry);
    }
    const escalatedDay = getDateKeyIST(t.escalatedAt);
    if (escalatedDay) {
      const entry = dailyMap.get(escalatedDay) ?? { created: 0, escalated: 0, resolved: 0 };
      entry.escalated += 1;
      dailyMap.set(escalatedDay, entry);
    }
    const closedDay = getDateKeyIST(t.closedAt);
    if (closedDay) {
      const entry = dailyMap.get(closedDay) ?? { created: 0, escalated: 0, resolved: 0 };
      entry.resolved += 1;
      dailyMap.set(closedDay, entry);
    }

    const pushEvent = (
      suffix: string,
      activityType: SupportActivityEventRow['activityType'],
      activityLabel: string,
      rawTs?: string | null
    ) => {
      const ms = parseValidTimestampMs(rawTs);
      if (ms === null || !rawTs) return;
      activityEvents.push({
        id: `${t.id}-${suffix}`,
        ticketId: t.id,
        activityType,
        activityLabel,
        complainantName: t.complainantName,
        complainantType: t.complainantType === 'WORKER' ? 'Worker' : 'Customer',
        category: t.serviceCategory,
        statusLabel: formatSupportStatusLabel(t.status),
        timestampIso: rawTs,
        timestampIst: formatDateTimeIST(rawTs),
        sortMs: ms,
      });
    };

    pushEvent('created', 'CREATED', 'Ticket Created', t.createdAt);
    if (t.assignedAt) {
      pushEvent('assigned', 'ASSIGNED', 'Ticket Assigned', t.assignedAt);
    }
    if (t.escalatedAt) {
      pushEvent('escalated', 'ESCALATED', 'Ticket Escalated', t.escalatedAt);
    }
    if (t.closedAt) {
      pushEvent('closed', 'RESOLVED', 'Ticket Resolved', t.closedAt);
    }
    if (
      t.updatedAt &&
      t.updatedAt !== t.createdAt &&
      t.updatedAt !== t.assignedAt &&
      t.updatedAt !== t.escalatedAt &&
      t.updatedAt !== t.closedAt
    ) {
      pushEvent('updated', 'UPDATED', 'Ticket Updated', t.updatedAt);
    }
  }

  activityEvents.sort((a, b) => b.sortMs - a.sortMs);

  const dailyTrendRows = Array.from(dailyMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([dateIst, counts]) => ({
      'Date (IST)': dateIst,
      'Tickets Created': counts.created,
      'Tickets Escalated': counts.escalated,
      'Tickets Resolved': counts.resolved,
    }));

  const activityDetailRows = activityEvents.map((ev) => ({
    'Ticket ID': ev.ticketId,
    'Activity Type': ev.activityLabel,
    Complainant: ev.complainantName,
    'User Type': ev.complainantType,
    Category: ev.category,
    'Current Status': ev.statusLabel,
    'Timestamp (IST)': formatExportDateTimeIST(ev.timestampIso),
  }));

  const createdEventsCount = activityEvents.filter((e) => e.activityType === 'CREATED').length;
  const assignedEventsCount = activityEvents.filter((e) => e.activityType === 'ASSIGNED').length;
  const escalatedEventsCount = activityEvents.filter((e) => e.activityType === 'ESCALATED').length;
  const resolvedEventsCount = activityEvents.filter((e) => e.activityType === 'RESOLVED').length;

  const activityReport: SupportReportsBundle['activityReport'] = {
    id: 'activity',
    title: 'Support Activity Report',
    subtitle: 'Daily IST intake/closure trend and chronological ticket lifecycle milestones',
    description: 'Derived from recorded ticket creation, assignment, escalation, update, and resolution timestamps.',
    sheetName: 'Support Activity Report',
    metrics: [
      { label: 'Lifecycle Events', value: activityEvents.length },
      { label: 'Created Events', value: createdEventsCount },
      { label: 'Assigned Events', value: assignedEventsCount },
      { label: 'Escalated Events', value: escalatedEventsCount },
      { label: 'Resolved Events', value: resolvedEventsCount },
      { label: 'Active IST Days', value: dailyMap.size },
    ],
    columns: ['Date (IST)', 'Tickets Created', 'Tickets Escalated', 'Tickets Resolved'],
    rows: dailyTrendRows,
    detailTitle: 'Chronological Support Activity Register',
    detailColumns: [
      'Ticket ID',
      'Activity Type',
      'Complainant',
      'User Type',
      'Category',
      'Current Status',
      'Timestamp (IST)',
    ],
    detailRows: activityDetailRows,
    recentEvents: activityEvents,
    unavailableNote:
      'Some activity details, such as reply counts and priority change logs, are currently unavailable.',
  };

  return {
    filteredTickets,
    overview,
    statusReport,
    resolutionReport,
    escalationReport,
    slaReport,
    activityReport,
    sections: [
      overview,
      statusReport,
      resolutionReport,
      escalationReport,
      slaReport,
      activityReport,
    ],
  };
}

export function getSupportBackendEndpointCoverage(options: {
  hasReportsViewPermission: boolean;
  hasDashboardViewPermission: boolean;
  backendReport11Status: 'USED' | 'SKIPPED_PERMISSION' | 'ERROR';
}): BackendEndpointCoverageItem[] {
  return [
    {
      area: 'Ticket Population & Lifecycle Fields',
      endpoint: 'GET /api/v1/admin/support/tickets',
      status: 'ACTIVE',
      details: 'Paginated authoritative source for ticket statuses, priorities, SLA deadlines, escalations, and closures.',
    },
    {
      area: 'FR-RPT-011 Support Ticket Volume & Resolution Time',
      endpoint: 'GET /api/v1/admin/reports/support-tickets',
      status: options.hasReportsViewPermission ? 'ACTIVE' : 'PERMISSION_GATED',
      details: options.hasReportsViewPermission
        ? options.backendReport11Status === 'ERROR'
          ? 'Permitted via report.view; fallback to ticket aggregation used after request error.'
          : 'Reused via reportRepository for server-aggregated volume and resolution turnaround.'
        : 'Existing FR-RPT-011 endpoint requires report.view, which is not issued to Support Executive on backend.',
    },
    {
      area: 'Dedicated Support Escalation & Reason Analytics',
      endpoint: 'GET /api/v1/admin/reports/support-escalations (Missing)',
      status: 'MISSING',
      details: 'Ticket list omits per-ticket escalation history (actorUserId, internalNote); single-ticket detail GET /admin/support/tickets/{id} holds it.',
    },
    {
      area: 'Dedicated Support Activity & Staff Action Feed',
      endpoint: 'GET /api/v1/admin/support/activity (Missing)',
      status: 'MISSING',
      details: 'Cross-ticket replies, internal notes, and priority-change history lack a dedicated support.view endpoint (/admin/audit-logs requires audit.view).',
    },
  ];
}
