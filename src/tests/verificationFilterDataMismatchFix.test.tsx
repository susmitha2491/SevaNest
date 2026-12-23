import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deriveCanonicalApplicationStatus } from '../features/verification/domain/statusDerivation';
import { RealVerificationRepository } from '../features/verification/data/verificationRepository';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { httpClient } from '../core/api/httpClient';

describe('Verification Filter Data Mismatch & Dashboard Counts Fix', () => {
  describe('deriveCanonicalApplicationStatus', () => {
    it('derives IN_REVIEW for Kabir, Naruto, Shruti (all KYC checks passed, applicationStatus UNDER_REVIEW, signedOffAt null)', () => {
      const kabirChecks = [
        { checkId: 'chk-1', type: 'IDENTITY', status: 'APPROVED' },
        { checkId: 'chk-2', type: 'ADDRESS', status: 'APPROVED' },
        { checkId: 'chk-3', type: 'POLICE_VERIFICATION', status: 'APPROVED' },
        { checkId: 'chk-4', type: 'SKILL_CERTIFICATE', status: 'APPROVED' },
      ];
      const kabirWorker = {
        verificationLevel: 'VERIFIED',
        applicationStatus: 'UNDER_REVIEW',
        isFullyVerified: true,
        signedOffAt: null,
        activatedAt: null,
      };

      const status = deriveCanonicalApplicationStatus({
        rawChecks: kabirChecks,
        worker: kabirWorker,
        applicationStatus: 'UNDER_REVIEW',
        level: 'VERIFIED',
        isFullyVerified: true,
      });

      expect(status).toBe('IN_REVIEW');
    });

    it('derives APPROVED only when authoritative sign-off or active activation exists', () => {
      const checks = [
        { checkId: 'chk-1', type: 'IDENTITY', status: 'APPROVED' },
        { checkId: 'chk-2', type: 'ADDRESS', status: 'APPROVED' },
      ];
      const approvedWorker = {
        verificationLevel: 'VERIFIED',
        applicationStatus: 'ACTIVE',
        isFullyVerified: true,
        signedOffAt: '2026-11-20T10:00:00Z',
        activatedAt: '2026-11-20T10:05:00Z',
      };

      const status = deriveCanonicalApplicationStatus({
        rawChecks: checks,
        worker: approvedWorker,
        applicationStatus: 'ACTIVE',
        signedOffAt: '2026-11-20T10:00:00Z',
      });

      expect(status).toBe('APPROVED');
    });

    it('derives REJECTED for terminal criminal record rejection', () => {
      const checks = [
        {
          checkId: 'chk-pv',
          type: 'POLICE_VERIFICATION',
          status: 'REJECTED',
          terminal: true,
          rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
        },
      ];
      const status = deriveCanonicalApplicationStatus({
        rawChecks: checks,
        applicationStatus: 'REJECTED',
      });
      expect(status).toBe('REJECTED');
    });

    it('derives ACTION_REQUIRED for non-terminal correction requirements', () => {
      const checks = [
        {
          checkId: 'chk-id',
          type: 'IDENTITY',
          status: 'REJECTED',
          terminal: false,
          rejectionCode: 'BLURRY_IMAGE',
        },
      ];
      const status = deriveCanonicalApplicationStatus({
        rawChecks: checks,
        applicationStatus: 'ACTION_REQUIRED',
      });
      expect(status).toBe('ACTION_REQUIRED');
    });

    it('derives RECHECK_DUE for explicit recheck flags', () => {
      const checks = [
        {
          checkId: 'chk-id',
          type: 'IDENTITY',
          status: 'RECHECK_DUE',
          isRecheck: true,
        },
      ];
      const status = deriveCanonicalApplicationStatus({
        rawChecks: checks,
      });
      expect(status).toBe('RECHECK_DUE');
    });

    it('derives PENDING_REVIEW for unreviewed / submitted applications', () => {
      const checks = [
        { checkId: 'chk-1', type: 'IDENTITY', status: 'SUBMITTED' },
        { checkId: 'chk-2', type: 'ADDRESS', status: 'NOT_SUBMITTED' },
      ];
      const status = deriveCanonicalApplicationStatus({
        rawChecks: checks,
        applicationStatus: 'SUBMITTED',
      });
      expect(status).toBe('PENDING_REVIEW');
    });
  });

  describe('Repository & Dashboard Count Alignment across 11 In Review applications', () => {
    let verifRepo: RealVerificationRepository;
    let dashRepo: RealDashboardRepository;

    // Build mock dataset of 11 in-review workers + 1 pending + 1 approved + 1 action-required
    const inReviewWorkers = [
      { id: 'w-01', fullName: 'Charan', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-02', fullName: 'Nene', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-03', fullName: 'Babysitter Test Worker', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-04', fullName: 'Elderly Care Test Worker', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-05', fullName: 'Driver Test Worker', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-06', fullName: 'Cook Test Worker', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-07', fullName: 'House Maid Test Worker', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-08', fullName: 'Suresh Kumar', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-09', fullName: 'Naruto', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-10', fullName: 'Shruti', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
      { id: 'w-11', fullName: 'Kabir', level: 'VERIFIED', appStatus: 'UNDER_REVIEW' },
    ];

    const allMockWorkers = [
      ...inReviewWorkers.map((w) => ({
        id: w.id,
        fullName: w.fullName,
        category: 'Home Service',
        locality: 'Bengaluru',
        verificationLevel: w.level,
        applicationStatus: w.appStatus,
        isFullyVerified: true,
        signedOffAt: null,
        activatedAt: null,
      })),
      {
        id: 'w-12',
        fullName: 'Pending Applicant',
        category: 'Electrician',
        locality: 'Hyderabad',
        verificationLevel: 'PENDING',
        applicationStatus: 'SUBMITTED',
        isFullyVerified: false,
        signedOffAt: null,
        activatedAt: null,
      },
      {
        id: 'w-13',
        fullName: 'Fully Approved Worker',
        category: 'Driver',
        locality: 'Bengaluru',
        verificationLevel: 'APPROVED',
        applicationStatus: 'ACTIVE',
        isFullyVerified: true,
        signedOffAt: '2026-11-20T10:00:00Z',
        activatedAt: '2026-11-20T10:05:00Z',
      },
      {
        id: 'w-14',
        fullName: 'Correction Required Worker',
        category: 'Plumber',
        locality: 'Bengaluru',
        verificationLevel: 'IN_PROGRESS',
        applicationStatus: 'ACTION_REQUIRED',
        isFullyVerified: false,
        signedOffAt: null,
        activatedAt: null,
      },
    ];

    // Build checks: Page 1 has checks for w-01..w-08 and w-13 (100 checks), Page 2 has checks for w-09, w-10, w-11
    const approvedChecksPage1 = inReviewWorkers.slice(0, 8).flatMap((w, idx) => [
      { id: `chk-app-1-${idx}-1`, workerId: w.id, workerName: w.fullName, checkType: 'IDENTITY', status: 'APPROVED' },
      { id: `chk-app-1-${idx}-2`, workerId: w.id, workerName: w.fullName, checkType: 'ADDRESS', status: 'APPROVED' },
      { id: `chk-app-1-${idx}-3`, workerId: w.id, workerName: w.fullName, checkType: 'POLICE_VERIFICATION', status: 'APPROVED' },
      { id: `chk-app-1-${idx}-4`, workerId: w.id, workerName: w.fullName, checkType: 'SKILL_CERTIFICATE', status: 'APPROVED' },
    ]);
    approvedChecksPage1.push(
      { id: 'chk-app-w13-1', workerId: 'w-13', workerName: 'Fully Approved Worker', checkType: 'IDENTITY', status: 'APPROVED' },
      { id: 'chk-app-w13-2', workerId: 'w-13', workerName: 'Fully Approved Worker', checkType: 'ADDRESS', status: 'APPROVED' }
    );
    // Pad page 1 to 100 checks to simulate full first page
    while (approvedChecksPage1.length < 100) {
      approvedChecksPage1.push({
        id: `chk-pad-${approvedChecksPage1.length}`,
        workerId: 'w-13',
        workerName: 'Fully Approved Worker',
        checkType: 'SKILL_CERTIFICATE',
        status: 'APPROVED',
      });
    }

    const approvedChecksPage2 = inReviewWorkers.slice(8).flatMap((w, idx) => [
      { id: `chk-app-2-${idx}-1`, workerId: w.id, workerName: w.fullName, checkType: 'IDENTITY', status: 'APPROVED' },
      { id: `chk-app-2-${idx}-2`, workerId: w.id, workerName: w.fullName, checkType: 'ADDRESS', status: 'APPROVED' },
      { id: `chk-app-2-${idx}-3`, workerId: w.id, workerName: w.fullName, checkType: 'POLICE_VERIFICATION', status: 'APPROVED' },
      { id: `chk-app-2-${idx}-4`, workerId: w.id, workerName: w.fullName, checkType: 'SKILL_CERTIFICATE', status: 'APPROVED' },
    ]);

    const submittedChecks = [
      { id: 'chk-sub-w12', workerId: 'w-12', workerName: 'Pending Applicant', checkType: 'IDENTITY', status: 'SUBMITTED' },
    ];

    const rejectedChecks = [
      { id: 'chk-rej-w14', workerId: 'w-14', workerName: 'Correction Required Worker', checkType: 'IDENTITY', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE' },
    ];

    beforeEach(() => {
      vi.restoreAllMocks();
      verifRepo = new RealVerificationRepository();
      dashRepo = new RealDashboardRepository();

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
        const conf = config as { params?: Record<string, unknown> } | undefined;
        const page = (conf?.params?.page as number) || 1;
        const st = conf?.params?.status as string | undefined;

        if (url === '/admin/dashboard') {
          return {
            data: {
              sections: {
                workers: { registered: 14, verifiedAndActive: 1 },
                pendingKyc: { submitted: 1, inReview: 0 },
              },
            },
          };
        }

        if (url === '/admin/workers') {
          return {
            data: {
              data: allMockWorkers,
              meta: { total: allMockWorkers.length, page: 1, limit: 100 },
            },
          };
        }

        if (url === '/admin/verification/queue') {
          if (st === 'APPROVED') {
            if (page === 1) {
              return {
                data: {
                  data: approvedChecksPage1,
                  meta: { total: approvedChecksPage1.length + approvedChecksPage2.length, page: 1, limit: 100 },
                },
              };
            }
            return {
              data: {
                data: approvedChecksPage2,
                meta: { total: approvedChecksPage1.length + approvedChecksPage2.length, page: 2, limit: 100 },
              },
            };
          }
          if (st === 'SUBMITTED') {
            return {
              data: {
                data: submittedChecks,
                meta: { total: submittedChecks.length },
              },
            };
          }
          if (st === 'REJECTED') {
            return {
              data: {
                data: rejectedChecks,
                meta: { total: rejectedChecks.length },
              },
            };
          }
          if (st === undefined) {
            return {
              data: {
                data: [...submittedChecks],
                meta: { total: submittedChecks.length },
              },
            };
          }
          return {
            data: {
              data: [],
              meta: { total: 0 },
            },
          };
        }

        return { data: {} };
      });
    });

    it('proves exactly 11 unique In Review applications in Verification Queue filter', async () => {
      const inReviewQueue = await verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 });
      expect(inReviewQueue.totalCount).toBe(11);
      expect(inReviewQueue.items).toHaveLength(11);

      const workerIds = inReviewQueue.items.map((i) => i.workerId);
      expect(workerIds).toContain('w-09'); // Naruto
      expect(workerIds).toContain('w-10'); // Shruti
      expect(workerIds).toContain('w-11'); // Kabir

      // Fully approved and correction-required workers must be excluded
      expect(workerIds).not.toContain('w-13');
      expect(workerIds).not.toContain('w-14');
    });

    it('proves exactly 11 In Review applications on Dashboard matching Verification Queue', async () => {
      const dash = await dashRepo.getVerificationExecutiveDashboard();

      // 1. Overview card count
      expect(dash.overview?.inReview).toBe(11);
      expect(dash.overview?.pendingApplications).toBe(1);
      expect(dash.overview?.correctionsRequired).toBe(1);
      expect(dash.overview?.recheckDue).toBe(0);

      // 2. Status distribution chart count
      const inReviewDist = dash.statusDistribution?.find((d) => d.status === 'IN_REVIEW');
      expect(inReviewDist).toBeDefined();
      expect(inReviewDist?.count).toBe(11);

      // 3. Queue list count
      expect(dash.queues.IN_REVIEW).toHaveLength(11);
      const dashWorkerIds = dash.queues.IN_REVIEW.map((i) => i.workerId);
      expect(dashWorkerIds).toContain('w-09'); // Naruto
      expect(dashWorkerIds).toContain('w-10'); // Shruti
      expect(dashWorkerIds).toContain('w-11'); // Kabir

      // 4. Duplicate checks do not inflate count (multiple checks exist per worker)
      const uniqueDashIds = new Set(dashWorkerIds);
      expect(uniqueDashIds.size).toBe(11);

      // 5. Comparison: Queue count equals Dashboard count
      const inReviewQueue = await verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 });
      expect(dash.overview?.inReview).toBe(inReviewQueue.totalCount);
      expect(dash.overview?.inReview).toBe(inReviewQueue.items.length);
      expect(dash.queues.IN_REVIEW.length).toBe(inReviewQueue.totalCount);
      expect(inReviewDist?.count).toBe(inReviewQueue.totalCount);
    });

    it('verifies that all six Verification filters continue working correctly', async () => {
      const allRes = await verifRepo.getVerificationQueue({ status: 'ALL', pageSize: 50 });
      expect(allRes.totalCount).toBe(14); // 11 in-review + 1 pending + 1 approved + 1 correction
      expect(allRes.items).toHaveLength(14);

      const pendingRes = await verifRepo.getVerificationQueue({ status: 'PENDING_REVIEW', pageSize: 50 });
      expect(pendingRes.totalCount).toBe(1);
      expect(pendingRes.items[0].workerId).toBe('w-12');

      const inReviewRes = await verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 });
      expect(inReviewRes.totalCount).toBe(11);
      expect(inReviewRes.items).toHaveLength(11);

      const recheckRes = await verifRepo.getVerificationQueue({ status: 'RECHECK_DUE', pageSize: 50 });
      expect(recheckRes.totalCount).toBe(0);
      expect(recheckRes.items).toHaveLength(0);

      const approvedRes = await verifRepo.getVerificationQueue({ status: 'APPROVED', pageSize: 50 });
      expect(approvedRes.totalCount).toBe(1);
      expect(approvedRes.items[0].workerId).toBe('w-13');

      const rejectedRes = await verifRepo.getVerificationQueue({ status: 'REJECTED', pageSize: 50 });
      // w-14 has applicationStatus: 'ACTION_REQUIRED' (non-terminal) -> Corrections Required, not Rejected
      expect(rejectedRes.totalCount).toBe(0);
      expect(rejectedRes.items).toHaveLength(0);

      const correctionsRes = await verifRepo.getVerificationQueue({ status: 'CORRECTIONS' as never, pageSize: 50 });
      expect(correctionsRes.totalCount).toBe(1);
      expect(correctionsRes.items).toHaveLength(1);
      expect(correctionsRes.items[0].workerId).toBe('w-14');
    });
  });
});
