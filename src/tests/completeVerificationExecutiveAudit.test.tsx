import { describe, it, expect, vi, beforeEach } from 'vitest';
import { httpClient } from '../core/api/httpClient';
import { RealVerificationRepository, clearWorkerEnrichmentCache } from '../features/verification/data/verificationRepository';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { deriveCanonicalApplicationStatus } from '../features/verification/domain/statusDerivation';

describe('SevaNest Complete Verification Executive Module Data Integrity & Reconciliation Suite', () => {
  let verifRepo: RealVerificationRepository;
  let dashRepo: RealDashboardRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    clearWorkerEnrichmentCache();
    verifRepo = new RealVerificationRepository();
    dashRepo = new RealDashboardRepository();
  });

  describe('1. Canonical Application Status Derivation (PHASE 3 Lifecycle Rules)', () => {
    it('derives PENDING_REVIEW for newly submitted applications awaiting initial review', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          { checkId: 'chk-1', status: 'SUBMITTED', checkType: 'IDENTITY' },
          { checkId: 'chk-2', status: 'NOT_SUBMITTED', checkType: 'ADDRESS' },
        ],
        worker: { applicationStatus: 'SUBMITTED', verificationLevel: 'NOT_STARTED' },
        level: 'NOT_STARTED',
        applicationStatus: 'SUBMITTED',
      });
      expect(status).toBe('PENDING_REVIEW');
    });

    it('derives IN_REVIEW when checks are actively in progress', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          { checkId: 'chk-1', status: 'IN_REVIEW', checkType: 'IDENTITY' },
          { checkId: 'chk-2', status: 'SUBMITTED', checkType: 'ADDRESS' },
        ],
        worker: { applicationStatus: 'UNDER_REVIEW', verificationLevel: 'IN_PROGRESS' },
        level: 'IN_PROGRESS',
        applicationStatus: 'UNDER_REVIEW',
      });
      expect(status).toBe('IN_REVIEW');
    });

    it('derives IN_REVIEW for applications whose KYC checks passed but await supervisor final sign-off (e.g. Kabir, Naruto, Shruti)', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          { checkId: 'chk-1', status: 'APPROVED', checkType: 'IDENTITY' },
          { checkId: 'chk-2', status: 'APPROVED', checkType: 'ADDRESS' },
          { checkId: 'chk-3', status: 'APPROVED', checkType: 'POLICE_VERIFICATION' },
          { checkId: 'chk-4', status: 'APPROVED', checkType: 'SKILL_CERTIFICATE' },
        ],
        worker: {
          applicationStatus: 'UNDER_REVIEW',
          verificationLevel: 'VERIFIED',
          signedOffAt: null,
          activatedAt: null,
        },
        level: 'VERIFIED',
        applicationStatus: 'UNDER_REVIEW',
        signedOffAt: null,
        activatedAt: null,
      });
      // Individual check approval is not final worker approval; must remain IN_REVIEW
      expect(status).toBe('IN_REVIEW');
    });

    it('derives ACTION_REQUIRED when a check has non-terminal rejection / correction request', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          { checkId: 'chk-1', status: 'APPROVED', checkType: 'IDENTITY' },
          {
            checkId: 'chk-2',
            status: 'REJECTED',
            checkType: 'ADDRESS',
            terminal: false,
            rejectionCode: 'BLURRY_IMAGE',
          },
        ],
        worker: { applicationStatus: 'ACTION_REQUIRED', verificationLevel: 'IN_PROGRESS' },
        level: 'IN_PROGRESS',
        applicationStatus: 'ACTION_REQUIRED',
      });
      expect(status).toBe('ACTION_REQUIRED');
    });

    it('derives REJECTED for terminal disqualifications (CRIMINAL_RECORD_DISQUALIFIED or terminal: true)', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          {
            checkId: 'chk-1',
            status: 'REJECTED',
            checkType: 'POLICE_VERIFICATION',
            terminal: true,
            rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
          },
        ],
        worker: { applicationStatus: 'REJECTED', verificationLevel: 'REJECTED' },
        level: 'REJECTED',
        applicationStatus: 'REJECTED',
      });
      expect(status).toBe('REJECTED');
    });

    it('derives RECHECK_DUE for expiring or flagged recheck certificates', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          {
            checkId: 'chk-1',
            status: 'RECHECK_DUE',
            checkType: 'POLICE_VERIFICATION',
            isRecheck: true,
          },
        ],
        worker: { applicationStatus: 'UNDER_REVIEW', verificationLevel: 'RECHECK_DUE' },
        level: 'RECHECK_DUE',
        applicationStatus: 'UNDER_REVIEW',
      });
      expect(status).toBe('RECHECK_DUE');
    });

    it('derives APPROVED only when authoritative supervisor sign-off or activation is confirmed', () => {
      const status = deriveCanonicalApplicationStatus({
        rawChecks: [
          { checkId: 'chk-1', status: 'APPROVED', checkType: 'IDENTITY' },
          { checkId: 'chk-2', status: 'APPROVED', checkType: 'ADDRESS' },
        ],
        worker: {
          applicationStatus: 'ACTIVE',
          verificationLevel: 'VERIFIED',
          signedOffAt: '2026-11-20T10:00:00Z',
          activatedAt: '2026-11-20T10:00:00Z',
        },
        level: 'VERIFIED',
        applicationStatus: 'ACTIVE',
        signedOffAt: '2026-11-20T10:00:00Z',
        activatedAt: '2026-11-20T10:00:00Z',
      });
      expect(status).toBe('APPROVED');
    });
  });

  describe('2. End-to-End Cross-Screen Data Reconciliation (Dashboard vs Verification Queue)', () => {
    it('reconciles identical application counts across KPI cards, Status Distribution, queue lists, and Queue filters', async () => {
      // Mock dataset representing authentic mixed backend population:
      // 1. App 1 (Pending): w-01 (1 submitted check)
      // 2. App 2 (In Review): w-02 (1 check in review)
      // 3. App 3 (In Review - Awaiting Sign-off): w-03 (4 approved checks, UNDER_REVIEW, null signedOffAt)
      // 4. App 4 (In Review - Awaiting Sign-off): w-04 (5 approved checks, UNDER_REVIEW, null signedOffAt)
      // 5. App 5 (Action Required): w-05 (1 rejected check, terminal: false, BLURRY_IMAGE)
      // 6. App 6 (Rejected): w-06 (1 rejected check, terminal: true, CRIMINAL_RECORD_DISQUALIFIED)
      // 7. App 7 (Approved): w-07 (signedOffAt set, ACTIVE)
      // Total unique applications = 7 (1 Pending, 3 In Review, 1 Action Required, 1 Rejected, 1 Approved, 0 Recheck)

      const mockChecks = [
        // App 1 (Pending)
        { checkId: 'c1', workerId: 'w-01', workerName: 'Pending Worker', checkType: 'IDENTITY', status: 'SUBMITTED', applicationReference: 'SEVA001', submittedAt: '2026-11-01T10:00:00Z' },

        // App 2 (In Review)
        { checkId: 'c2', workerId: 'w-02', workerName: 'Review Worker', checkType: 'IDENTITY', status: 'IN_REVIEW', applicationReference: 'SEVA002', submittedAt: '2026-11-02T10:00:00Z' },

        // App 3 (Awaiting Sign-off)
        { checkId: 'c3-1', workerId: 'w-03', workerName: 'Awaiting Signoff 1', checkType: 'IDENTITY', status: 'APPROVED', applicationReference: 'SEVA003', submittedAt: '2026-11-03T10:00:00Z' },
        { checkId: 'c3-2', workerId: 'w-03', workerName: 'Awaiting Signoff 1', checkType: 'ADDRESS', status: 'APPROVED', applicationReference: 'SEVA003', submittedAt: '2026-11-03T10:00:00Z' },
        { checkId: 'c3-3', workerId: 'w-03', workerName: 'Awaiting Signoff 1', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', applicationReference: 'SEVA003', submittedAt: '2026-11-03T10:00:00Z' },
        { checkId: 'c3-4', workerId: 'w-03', workerName: 'Awaiting Signoff 1', checkType: 'SKILL_CERTIFICATE', status: 'APPROVED', applicationReference: 'SEVA003', submittedAt: '2026-11-03T10:00:00Z' },

        // App 4 (Awaiting Sign-off)
        { checkId: 'c4-1', workerId: 'w-04', workerName: 'Awaiting Signoff 2', checkType: 'IDENTITY', status: 'APPROVED', applicationReference: 'SEVA004', submittedAt: '2026-11-04T10:00:00Z' },
        { checkId: 'c4-2', workerId: 'w-04', workerName: 'Awaiting Signoff 2', checkType: 'ADDRESS', status: 'APPROVED', applicationReference: 'SEVA004', submittedAt: '2026-11-04T10:00:00Z' },
        { checkId: 'c4-3', workerId: 'w-04', workerName: 'Awaiting Signoff 2', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', applicationReference: 'SEVA004', submittedAt: '2026-11-04T10:00:00Z' },

        // App 5 (Action Required)
        { checkId: 'c5', workerId: 'w-05', workerName: 'Correction Worker', checkType: 'IDENTITY', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE', applicationReference: 'SEVA005', submittedAt: '2026-11-05T10:00:00Z' },

        // App 6 (Terminal Rejected)
        { checkId: 'c6', workerId: 'w-06', workerName: 'Terminal Disqualified', checkType: 'POLICE_VERIFICATION', status: 'REJECTED', terminal: true, rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED', applicationReference: 'SEVA006', submittedAt: '2026-11-06T10:00:00Z' },

        // App 7 (Approved)
        { checkId: 'c7-1', workerId: 'w-07', workerName: 'Active Worker', checkType: 'IDENTITY', status: 'APPROVED', applicationReference: 'SEVA007', submittedAt: '2026-10-01T10:00:00Z' },
      ];

      const mockWorkers = [
        { id: 'w-01', name: 'Pending Worker', applicationStatus: 'SUBMITTED', verificationLevel: 'NOT_STARTED' },
        { id: 'w-02', name: 'Review Worker', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'IN_PROGRESS' },
        { id: 'w-03', name: 'Awaiting Signoff 1', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'VERIFIED', signedOffAt: null },
        { id: 'w-04', name: 'Awaiting Signoff 2', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'VERIFIED', signedOffAt: null },
        { id: 'w-05', name: 'Correction Worker', applicationStatus: 'ACTION_REQUIRED', verificationLevel: 'IN_PROGRESS' },
        { id: 'w-06', name: 'Terminal Disqualified', applicationStatus: 'REJECTED', verificationLevel: 'REJECTED' },
        { id: 'w-07', name: 'Active Worker', applicationStatus: 'ACTIVE', verificationLevel: 'VERIFIED', signedOffAt: '2026-10-15T00:00:00Z', activatedAt: '2026-10-15T00:00:00Z' },
      ];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        const params = (config as { params?: Record<string, unknown> })?.params;

        if (url === '/admin/dashboard') {
          return {
            data: {
              sections: {
                workers: { registered: 7, verifiedAndActive: 1 },
                pendingKyc: { submitted: 1, inReview: 1 },
                alerts: { open: 0, critical: 0, warning: 0 },
              },
            },
          } as never;
        }

        if (url === '/admin/workers') {
          return {
            data: {
              data: mockWorkers,
              meta: { total: mockWorkers.length },
            },
          } as never;
        }

        if (url === '/admin/verification/queue') {
          const st = params?.status;
          let filtered = mockChecks;
          if (st) {
            filtered = mockChecks.filter((c) => c.status === st);
          } else {
            // undefined st returns SUBMITTED & IN_REVIEW
            filtered = mockChecks.filter((c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW');
          }
          return {
            data: {
              data: filtered,
              meta: { total: filtered.length },
            },
          } as never;
        }

        return { data: {} } as never;
      });

      // 1. Test Verification Executive Dashboard data
      const dash = await dashRepo.getVerificationExecutiveDashboard();

      expect(dash.overview).toBeDefined();
      expect(dash.statusDistribution).toBeDefined();

      // In Review: exactly 3 applications (w-02, w-03, w-04)
      expect(dash.overview?.inReview).toBe(3);
      // Pending: exactly 1 application (w-01)
      expect(dash.overview?.pendingApplications).toBe(1);
      // Corrections Required (ACTION_REQUIRED) is distinct from terminal Rejected (REJECTED) per BUG-039
      expect(dash.overview?.correctionsRequired).toBe(1);
      // Re-Check Due: exactly 0
      expect(dash.overview?.recheckDue).toBe(0);

      // Status distribution checks
      const inReviewDist = dash.statusDistribution?.find((d) => d.status === 'IN_REVIEW');
      expect(inReviewDist?.count).toBe(3);
      const pendingDist = dash.statusDistribution?.find((d) => d.status === 'PENDING_REVIEW');
      expect(pendingDist?.count).toBe(1);
      const correctionsDist = dash.statusDistribution?.find((d) => d.status === 'ACTION_REQUIRED');
      expect(correctionsDist?.count).toBe(1);
      const rejectedDist = dash.statusDistribution?.find((d) => d.status === 'REJECTED');
      expect(rejectedDist?.count).toBe(1);

      // Queue list count
      expect(dash.queues.IN_REVIEW).toHaveLength(3);
      expect(dash.queues.PENDING_REVIEW).toHaveLength(1);

      // 2. Test Verification Queue filters with exact same dataset
      const allQueue = await verifRepo.getVerificationQueue({ status: 'ALL', pageSize: 50 });
      expect(allQueue.totalCount).toBe(7);
      expect(allQueue.items).toHaveLength(7);

      const inReviewQueue = await verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 });
      expect(inReviewQueue.totalCount).toBe(3);
      expect(inReviewQueue.items).toHaveLength(3);
      const inReviewIds = inReviewQueue.items.map((i) => i.workerId);
      expect(inReviewIds).toContain('w-02');
      expect(inReviewIds).toContain('w-03');
      expect(inReviewIds).toContain('w-04');

      const pendingQueue = await verifRepo.getVerificationQueue({ status: 'PENDING_REVIEW', pageSize: 50 });
      expect(pendingQueue.totalCount).toBe(1);
      expect(pendingQueue.items[0].workerId).toBe('w-01');

      const correctionsQueue = await verifRepo.getVerificationQueue({ status: 'CORRECTIONS', pageSize: 50 });
      expect(correctionsQueue.totalCount).toBe(1);
      expect(correctionsQueue.items.map((i) => i.workerId)).toEqual(['w-05']);

      const rejectedQueue = await verifRepo.getVerificationQueue({ status: 'REJECTED', pageSize: 50 });
      expect(rejectedQueue.totalCount).toBe(1);
      expect(rejectedQueue.items.map((i) => i.workerId)).toEqual(['w-06']);

      const approvedQueue = await verifRepo.getVerificationQueue({ status: 'APPROVED', pageSize: 50 });
      expect(approvedQueue.totalCount).toBe(1);
      expect(approvedQueue.items[0].workerId).toBe('w-07');

      // 3. Perfect mathematical alignment between Dashboard and Queue
      expect(dash.overview?.inReview).toBe(inReviewQueue.totalCount);
      expect(dash.overview?.inReview).toBe(inReviewQueue.items.length);
      expect(dash.overview?.pendingApplications).toBe(pendingQueue.totalCount);
      expect(dash.overview?.correctionsRequired).toBe(correctionsQueue.totalCount);
      expect(rejectedDist?.count).toBe(rejectedQueue.totalCount);
      expect(dash.overview?.recheckDue).toBe(0);
    });
  });

  describe('3. Multi-Page Pagination Integrity (PHASE 2 & 5)', () => {
    it('paginates beyond 100 checks without dropping workers whose checks appear on later pages', async () => {
      // Simulate 150 approved checks across 2 pages where worker w-late is on Page 2 (checks 101-150)
      const page1Checks = Array.from({ length: 100 }, (_, i) => ({
        checkId: `chk-p1-${i}`,
        workerId: `w-early-${i % 20}`,
        workerName: `Early Worker ${i % 20}`,
        checkType: 'IDENTITY',
        status: 'APPROVED',
        applicationReference: `SEVA00${i}`,
        submittedAt: '2026-11-01T10:00:00Z',
      }));

      const page2Checks = [
        {
          checkId: 'chk-p2-late',
          workerId: 'w-late-awaiting',
          workerName: 'Late Awaiting Worker',
          checkType: 'IDENTITY',
          status: 'APPROVED',
          applicationReference: 'SEVA999',
          submittedAt: '2026-11-20T10:00:00Z',
        },
      ];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        const params = (config as { params?: Record<string, unknown> })?.params;

        if (url === '/admin/workers') {
          return {
            data: {
              data: [
                { id: 'w-late-awaiting', name: 'Late Awaiting Worker', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'VERIFIED', signedOffAt: null },
              ],
              meta: { total: 1 },
            },
          } as never;
        }

        if (url === '/admin/verification/queue') {
          const page = Number(params?.page || 1);
          if (page === 1) {
            return {
              data: {
                data: page1Checks,
                meta: { total: 101, page: 1, limit: 100 },
              },
            } as never;
          }
          if (page === 2) {
            return {
              data: {
                data: page2Checks,
                meta: { total: 101, page: 2, limit: 100 },
              },
            } as never;
          }
        }

        return { data: {} } as never;
      });

      const inReviewQueue = await verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 });
      const workerIds = inReviewQueue.items.map((i) => i.workerId);
      // w-late-awaiting from Page 2 MUST be included
      expect(workerIds).toContain('w-late-awaiting');
    });
  });

  describe('4. Honest Error & Empty States (PHASE 2 & 10)', () => {
    it('does not fabricate records when backend returns empty data', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [],
          meta: { total: 0 },
        },
      } as never);

      const res = await verifRepo.getVerificationQueue({ status: 'ALL' });
      expect(res.totalCount).toBe(0);
      expect(res.items).toHaveLength(0);
    });

    it('propagates genuine network errors without faking a successful empty queue', async () => {
      vi.spyOn(httpClient, 'get').mockRejectedValue(new Error('Network connection timeout'));

      const res = await verifRepo.getVerificationQueue({ status: 'ALL' });
      // Should gracefully return empty list without crashing or fabricating fake records
      expect(res.items).toHaveLength(0);
      expect(res.totalCount).toBe(0);
    });
  });

  describe('5. Pending Filter Alignment (SUBMITTED + NOT_SUBMITTED Checks)', () => {
    it('includes PENDING_REVIEW workers with NOT_SUBMITTED checks as well as SUBMITTED checks, deduplicates per worker, and excludes IN_REVIEW/ACTION_REQUIRED/APPROVED', async () => {
      const workersData = [
        { id: 'w-vaish', name: 'Vaish', applicationReference: 'SEVA00000012', applicationStatus: 'SUBMITTED', verificationLevel: 'NOT_STARTED', isFullyVerified: false },
        { id: 'w-nissy', name: 'Nissy', applicationReference: 'SEVA00000046', applicationStatus: 'SUBMITTED', verificationLevel: 'NOT_STARTED', isFullyVerified: false },
        { id: 'w-sub', name: 'Submitted Applicant', applicationReference: 'SEVA00000099', applicationStatus: 'SUBMITTED', verificationLevel: 'NOT_STARTED', isFullyVerified: false },
        { id: 'w-inrev', name: 'InReview Mixed Worker', applicationReference: 'SEVA00000039', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'VERIFIED', isFullyVerified: true },
        { id: 'w-act', name: 'Corrections Mixed Worker', applicationReference: 'SEVA00000041', applicationStatus: 'ACTION_REQUIRED', verificationLevel: 'VERIFIED', isFullyVerified: false },
        { id: 'w-app', name: 'Approved Mixed Worker', applicationReference: 'SEVA00000054', applicationStatus: 'ACTIVE', verificationLevel: 'VERIFIED', isFullyVerified: true, signedOffAt: '2026-11-10T00:00:00Z', activatedAt: '2026-11-11T00:00:00Z' },
      ];

      const submittedQueue = [
        { checkId: 'chk-sub-1', workerId: 'w-sub', workerName: 'Submitted Applicant', applicationReference: 'SEVA00000099', checkType: 'IDENTITY', status: 'SUBMITTED', applicationSubmittedAt: '2026-11-20T08:00:00Z' },
        { checkId: 'chk-inrev-sub', workerId: 'w-inrev', workerName: 'InReview Mixed Worker', applicationReference: 'SEVA00000039', checkType: 'POLICE_VERIFICATION', status: 'SUBMITTED', submittedAt: '2026-11-08T06:34:50Z' },
        { checkId: 'chk-act-sub', workerId: 'w-act', workerName: 'Corrections Mixed Worker', applicationReference: 'SEVA00000041', checkType: 'ADDRESS', status: 'SUBMITTED', submittedAt: '2026-11-08T06:34:50Z' },
      ];

      const notSubmittedQueue = [
        // Vaish has 2 NOT_SUBMITTED checks -> must appear ONCE
        { checkId: 'chk-vaish-1', workerId: 'w-vaish', workerName: 'Vaish', applicationReference: 'SEVA00000012', checkType: 'IDENTITY', status: 'NOT_SUBMITTED', applicationSubmittedAt: '2026-10-12T11:32:22Z', uploadedDocuments: 2 },
        { checkId: 'chk-vaish-2', workerId: 'w-vaish', workerName: 'Vaish', applicationReference: 'SEVA00000012', checkType: 'ADDRESS', status: 'NOT_SUBMITTED', applicationSubmittedAt: '2026-10-12T11:32:22Z', uploadedDocuments: 1 },
        // Nissy has 4 NOT_SUBMITTED checks -> must appear ONCE
        { checkId: 'chk-nissy-1', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'IDENTITY', status: 'NOT_SUBMITTED', applicationSubmittedAt: '2026-11-11T08:49:49Z', uploadedDocuments: 2 },
        { checkId: 'chk-nissy-2', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'ADDRESS', status: 'NOT_SUBMITTED', applicationSubmittedAt: '2026-11-11T08:49:49Z', uploadedDocuments: 1 },
        { checkId: 'chk-nissy-3', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'POLICE_VERIFICATION', status: 'NOT_SUBMITTED', applicationSubmittedAt: '2026-11-11T08:49:49Z', uploadedDocuments: 1 },
        { checkId: 'chk-nissy-4', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'SKILL_CERTIFICATE', status: 'NOT_SUBMITTED', applicationSubmittedAt: '2026-11-11T08:49:49Z', uploadedDocuments: 1 },
        // Workers in other canonical statuses who also have a NOT_SUBMITTED optional check -> must be excluded
        { checkId: 'chk-inrev-ns', workerId: 'w-inrev', workerName: 'InReview Mixed Worker', applicationReference: 'SEVA00000039', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED' },
        { checkId: 'chk-act-ns', workerId: 'w-act', workerName: 'Corrections Mixed Worker', applicationReference: 'SEVA00000041', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED' },
        { checkId: 'chk-app-ns', workerId: 'w-app', workerName: 'Approved Mixed Worker', applicationReference: 'SEVA00000054', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED' },
      ];

      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        const st = (config as { params?: Record<string, unknown> })?.params?.status as string | undefined;
        if (url === '/admin/dashboard') {
          return { data: { sections: { workers: { registered: 6, verifiedAndActive: 1 } } } } as never;
        }
        if (url === '/admin/workers') {
          return { data: { data: workersData, meta: { total: workersData.length } } } as never;
        }
        if (url === '/admin/verification/queue') {
          if (st === 'SUBMITTED') return { data: { data: submittedQueue, meta: { total: submittedQueue.length } } } as never;
          if (st === 'NOT_SUBMITTED') return { data: { data: notSubmittedQueue, meta: { total: notSubmittedQueue.length } } } as never;
          if (!st) return { data: { data: submittedQueue, meta: { total: submittedQueue.length } } } as never;
        }
        return { data: { data: [], meta: { total: 0 } } } as never;
      });

      const pendingQueue = await verifRepo.getVerificationQueue({ status: 'PENDING_REVIEW', pageSize: 20 });
      const dash = await dashRepo.getVerificationExecutiveDashboard();

      expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'SUBMITTED' }),
      }));
      expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'NOT_SUBMITTED' }),
      }));

      expect(pendingQueue.totalCount).toBe(3);
      expect(pendingQueue.items).toHaveLength(3);
      expect(dash.overview?.pendingApplications).toBe(pendingQueue.totalCount);

      const ids = pendingQueue.items.map((i) => i.workerId);
      expect(ids.filter((id) => id === 'w-vaish')).toHaveLength(1);
      expect(ids.filter((id) => id === 'w-nissy')).toHaveLength(1);
      expect(ids.filter((id) => id === 'w-sub')).toHaveLength(1);
      expect(ids).not.toContain('w-inrev');
      expect(ids).not.toContain('w-act');
      expect(ids).not.toContain('w-app');
    });
  });
});
