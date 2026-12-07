import { describe, it, expect, vi, beforeEach } from 'vitest';
import { httpClient } from '../core/api/httpClient';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { RealVerificationRepository, clearWorkerEnrichmentCache } from '../features/verification/data/verificationRepository';
import { RealWorkerRepository } from '../features/workers/data/workerRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';

describe('SevaNest Three-Screen Verification Data Consistency (Dashboard, Verification Queue, Workers Management)', () => {
  let dashRepo: RealDashboardRepository;
  let verifRepo: RealVerificationRepository;
  let workerRepo: RealWorkerRepository;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
    dashRepo = new RealDashboardRepository();
    verifRepo = new RealVerificationRepository();
    workerRepo = new RealWorkerRepository();
  });

  it('reconciles Pending, In Review, Corrections/Rejected, Re-Check Due, Approved, Active, and excludes unsubmitted SUBMITTED profiles (mee) across all 3 screens', async () => {
    const workersFixture = [
      // 1 & 2: Genuine Pending Review with NOT_SUBMITTED checks
      {
        id: 'w-vaish',
        name: 'vaish',
        applicationReference: 'SEVA00000012',
        applicationStatus: 'SUBMITTED',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      {
        id: 'w-nissy',
        name: 'Nissy',
        applicationReference: 'SEVA00000046',
        applicationStatus: 'SUBMITTED',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      // 3: Submitted profile with 0 queue checks and 0 docs -> MUST be excluded from Pending Review
      {
        id: 'w-mee',
        name: 'mee',
        applicationReference: 'SEVA00000013',
        applicationStatus: 'SUBMITTED',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      // 4: Incomplete DRAFT profile -> excluded from all operational queues
      {
        id: 'w-draft',
        name: 'Draft User',
        applicationReference: 'SEVA00000090',
        applicationStatus: 'DRAFT',
        onboardingStatus: 'DRAFT',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
      },
      // 5 & 6: IN_REVIEW (including isFullyVerified=true awaiting final sign-off)
      {
        id: 'w-charan-rev',
        name: 'Charan',
        applicationReference: 'SEVA00000039',
        applicationStatus: 'UNDER_REVIEW',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: null,
        activatedAt: null,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      {
        id: 'w-kabir',
        name: 'Kabir',
        applicationReference: 'SEVA00000062',
        applicationStatus: 'UNDER_REVIEW',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: null,
        activatedAt: null,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      // 7: ACTION_REQUIRED (Correction Requested, non-terminal)
      {
        id: 'w-pigeon',
        name: 'Pigeon',
        applicationReference: 'SEVA00000058',
        applicationStatus: 'ACTION_REQUIRED',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'IN_PROGRESS',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      // 8: Terminal REJECTED
      {
        id: 'w-term-rej',
        name: 'Terminal Disqualified',
        applicationReference: 'SEVA00000077',
        applicationStatus: 'REJECTED',
        onboardingStatus: 'REJECTED',
        verificationLevel: 'REJECTED',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'SUSPENDED',
      },
      // 9: RECHECK_DUE
      {
        id: 'w-recheck',
        name: 'Recheck Due Worker',
        applicationReference: 'SEVA00000088',
        applicationStatus: 'UNDER_REVIEW',
        onboardingStatus: 'VERIFIED',
        verificationLevel: 'RECHECK_DUE',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      // 10: Signed off (VERIFIED) but not activated yet -> Approved=yes, Active=no
      {
        id: 'w-charan-app',
        name: 'Charan SignedOff',
        applicationReference: 'SEVA00000037',
        applicationStatus: 'VERIFIED',
        onboardingStatus: 'VERIFIED',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: '2026-11-06T12:06:09Z',
        activatedAt: null,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      // 11: Signed off AND Activated -> Approved=yes, Active=yes
      {
        id: 'w-active',
        name: 'Sarojini Kolla',
        applicationReference: 'SEVA00000001',
        applicationStatus: 'ACTIVE',
        onboardingStatus: 'VERIFIED',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: '2026-10-29T09:02:44Z',
        activatedAt: '2026-10-29T09:03:06Z',
        matchingEligible: true,
        accountStatus: 'ACTIVE',
      },
    ];

    const queueChecksFixture = [
      // Vaish: 2 NOT_SUBMITTED checks -> must count as 1 Pending Review
      { checkId: 'chk-v1', workerId: 'w-vaish', workerName: 'vaish', applicationReference: 'SEVA00000012', checkType: 'IDENTITY', status: 'NOT_SUBMITTED', uploadedDocuments: 2, applicationSubmittedAt: '2026-10-12T11:32:22Z' },
      { checkId: 'chk-v2', workerId: 'w-vaish', workerName: 'vaish', applicationReference: 'SEVA00000012', checkType: 'ADDRESS', status: 'NOT_SUBMITTED', uploadedDocuments: 1, applicationSubmittedAt: '2026-10-12T11:32:22Z' },
      // Nissy: 4 NOT_SUBMITTED checks -> must count as 1 Pending Review
      { checkId: 'chk-n1', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'IDENTITY', status: 'NOT_SUBMITTED', uploadedDocuments: 2, applicationSubmittedAt: '2026-11-11T08:49:49Z' },
      { checkId: 'chk-n2', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'ADDRESS', status: 'NOT_SUBMITTED', uploadedDocuments: 1, applicationSubmittedAt: '2026-11-11T08:49:49Z' },
      { checkId: 'chk-n3', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'POLICE_VERIFICATION', status: 'NOT_SUBMITTED', uploadedDocuments: 1, applicationSubmittedAt: '2026-11-11T08:49:49Z' },
      { checkId: 'chk-n4', workerId: 'w-nissy', workerName: 'Nissy', applicationReference: 'SEVA00000046', checkType: 'SKILL_CERTIFICATE', status: 'NOT_SUBMITTED', uploadedDocuments: 1, applicationSubmittedAt: '2026-11-11T08:49:49Z' },
      // Notice: w-mee intentionally has 0 queue checks!
      // Charan SEVA00000039: mixed SUBMITTED, NOT_SUBMITTED, APPROVED -> IN_REVIEW
      { checkId: 'chk-c1', workerId: 'w-charan-rev', workerName: 'Charan', applicationReference: 'SEVA00000039', checkType: 'IDENTITY', status: 'APPROVED' },
      { checkId: 'chk-c2', workerId: 'w-charan-rev', workerName: 'Charan', applicationReference: 'SEVA00000039', checkType: 'POLICE_VERIFICATION', status: 'SUBMITTED' },
      { checkId: 'chk-c3', workerId: 'w-charan-rev', workerName: 'Charan', applicationReference: 'SEVA00000039', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED' },
      // Kabir: all 4 APPROVED checks awaiting sign-off -> IN_REVIEW
      { checkId: 'chk-k1', workerId: 'w-kabir', workerName: 'Kabir', applicationReference: 'SEVA00000062', checkType: 'IDENTITY', status: 'APPROVED' },
      { checkId: 'chk-k2', workerId: 'w-kabir', workerName: 'Kabir', applicationReference: 'SEVA00000062', checkType: 'ADDRESS', status: 'APPROVED' },
      { checkId: 'chk-k3', workerId: 'w-kabir', workerName: 'Kabir', applicationReference: 'SEVA00000062', checkType: 'POLICE_VERIFICATION', status: 'APPROVED' },
      { checkId: 'chk-k4', workerId: 'w-kabir', workerName: 'Kabir', applicationReference: 'SEVA00000062', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED' },
      // Pigeon: non-terminal REJECTED -> ACTION_REQUIRED
      { checkId: 'chk-p1', workerId: 'w-pigeon', workerName: 'Pigeon', applicationReference: 'SEVA00000058', checkType: 'IDENTITY', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE' },
      // Terminal Disqualified -> REJECTED
      { checkId: 'chk-t1', workerId: 'w-term-rej', workerName: 'Terminal Disqualified', applicationReference: 'SEVA00000077', checkType: 'POLICE_VERIFICATION', status: 'REJECTED', terminal: true, rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED' },
      // Recheck due
      { checkId: 'chk-r1', workerId: 'w-recheck', workerName: 'Recheck Due Worker', applicationReference: 'SEVA00000088', checkType: 'POLICE_VERIFICATION', status: 'IN_REVIEW', isRecheck: true },
      // Charan SignedOff (Approved only)
      { checkId: 'chk-cs1', workerId: 'w-charan-app', workerName: 'Charan SignedOff', applicationReference: 'SEVA00000037', checkType: 'IDENTITY', status: 'APPROVED', signedOffAt: '2026-11-06T12:06:09Z' },
      // Sarojini Kolla (Approved + Active)
      { checkId: 'chk-s1', workerId: 'w-active', workerName: 'Sarojini Kolla', applicationReference: 'SEVA00000001', checkType: 'IDENTITY', status: 'APPROVED', signedOffAt: '2026-10-29T09:02:44Z', activatedAt: '2026-10-29T09:03:06Z' },
    ];

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> })?.params || {};
      if (url === '/admin/dashboard') {
        return {
          data: {
            sections: {
              workers: { registered: workersFixture.length, verifiedAndActive: 1 },
            },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        let resList = [...workersFixture];
        if (params.verified === true) {
          resList = resList.filter((w) => w.isFullyVerified === true);
        } else if (params.verified === false) {
          resList = resList.filter((w) => w.isFullyVerified === false);
        }
        return { data: { data: resList, meta: { total: resList.length, page: 1, limit: 100 } } } as never;
      }
      if (url === '/admin/verification/queue') {
        const st = params.status as string | undefined;
        const filtered = !st
          ? queueChecksFixture.filter((c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW')
          : queueChecksFixture.filter((c) => c.status === st);
        return { data: { data: filtered, meta: { total: filtered.length, page: 1, limit: 100 } } } as never;
      }
      return { data: {} } as never;
    });

    // Execute across all 3 screens
    const [
      dashboard,
      qPending,
      qInReview,
      qRecheck,
      qRejected,
      qCorrections,
      qApproved,
      qAll,
      wmPending,
      wmInReview,
      wmRejected,
      wmRecheck,
      wmActive,
      wmAll,
    ] = await Promise.all([
      dashRepo.getVerificationExecutiveDashboard(),
      verifRepo.getVerificationQueue({ status: 'PENDING_REVIEW', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'RECHECK_DUE', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'REJECTED', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'ACTION_REQUIRED' as unknown as 'REJECTED', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'APPROVED', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'ALL', pageSize: 50 }),
      workerRepo.getWorkersPage({ verificationStatus: 'PENDING', verified: false }, 1, 20),
      workerRepo.getWorkersPage({ verificationStatus: 'IN_REVIEW' }, 1, 20),
      workerRepo.getWorkersPage({ verificationStatus: 'REJECTED' }, 1, 20),
      workerRepo.getWorkersPage({ verificationStatus: 'RECHECK_DUE' }, 1, 20),
      workerRepo.getWorkersPage({ verificationStatus: 'VERIFIED', verified: true }, 1, 20),
      workerRepo.getWorkersPage({ verificationStatus: 'ALL' }, 1, 20),
    ]);

    // 1. PENDING_REVIEW consistency across all 3 screens (exactly vaish & Nissy, excluding mee)
    expect(dashboard.overview?.pendingApplications).toBe(2);
    expect(qPending.totalCount).toBe(2);
    expect(wmPending.total).toBe(2);
    expect(wmPending.items).toHaveLength(2);

    const qPendingIds = qPending.items.map((i) => i.workerId).sort();
    const wmPendingIds = wmPending.items.map((w) => w.id).sort();
    const dashPendingIds = (dashboard.queues.PENDING_REVIEW || []).map((q) => q.workerId).sort();
    expect(qPendingIds).toEqual(['w-nissy', 'w-vaish']);
    expect(wmPendingIds).toEqual(['w-nissy', 'w-vaish']);
    expect(dashPendingIds).toEqual(['w-nissy', 'w-vaish']);

    // Mee is excluded from Pending across all 3 screens, but remains accessible in All Workers
    expect(wmPendingIds).not.toContain('w-mee');
    expect(wmAll.items.map((w) => w.id)).toContain('w-mee');
    const meeInAll = wmAll.items.find((w) => w.id === 'w-mee');
    expect(meeInAll?.canonicalStatus).toBe('UNSUBMITTED');

    // 2. IN_REVIEW consistency across all 3 screens (Charan SEVA00000039 & Kabir)
    expect(dashboard.overview?.inReview).toBe(2);
    expect(qInReview.totalCount).toBe(2);
    expect(wmInReview.total).toBe(2);
    expect(qInReview.items.map((i) => i.workerId).sort()).toEqual(['w-charan-rev', 'w-kabir']);
    expect(wmInReview.items.map((w) => w.id).sort()).toEqual(['w-charan-rev', 'w-kabir']);

    // 3. Separation between Corrections Required (w-pigeon) and Rejected (w-term-rej) on Dashboard & Verification Queue (BUG-039)
    expect(dashboard.overview?.correctionsRequired).toBe(1);
    expect(qCorrections.items.map((i) => i.workerId)).toEqual(['w-pigeon']);
    expect(qRejected.totalCount).toBe(1);
    expect(qRejected.items.map((i) => i.workerId)).toEqual(['w-term-rej']);
    expect(wmRejected.total).toBe(2);
    expect(wmRejected.items.map((w) => w.id).sort()).toEqual(['w-pigeon', 'w-term-rej']);

    // 4. RECHECK_DUE consistency
    expect(dashboard.overview?.recheckDue).toBe(1);
    expect(qRecheck.totalCount).toBe(1);
    expect(wmRecheck.total).toBe(1);
    expect(wmRecheck.items.map((w) => w.id)).toEqual(['w-recheck']);

    // 5. APPROVED (2) vs VERIFIED & ACTIVE (1)
    expect(qApproved.totalCount).toBe(2);
    expect(qApproved.items.map((i) => i.workerId).sort()).toEqual(['w-active', 'w-charan-app']);
    expect(wmActive.total).toBe(1);
    expect(wmActive.items.map((w) => w.id)).toEqual(['w-active']);

    // 6. Mutual exclusivity across the 9 unique queue applications
    expect(qAll.totalCount).toBe(9); // 2 + 2 + 1 + 1 + 1 + 2 = 9

    // 7. Registered Workers matches total count in Application Status Distribution (including w-mee as Not Submitted)
    const distTotal = (dashboard.statusDistribution || []).reduce((acc, item) => acc + item.count, 0);
    expect(dashboard.kpis.registeredWorkers).toBe(10);
    expect(distTotal).toBe(dashboard.kpis.registeredWorkers);
    expect(dashboard.statusDistribution?.find((d) => d.status === 'UNSUBMITTED')?.count).toBe(1);
  });

  it('paginates beyond 100 workers on /admin/workers without missing Pending Verification records', async () => {
    const page1Workers = Array.from({ length: 100 }, (_, i) => ({
      id: `w-draft-${i}`,
      name: `Draft ${i}`,
      applicationStatus: 'DRAFT',
      onboardingStatus: 'DRAFT',
      isFullyVerified: false,
    }));
    const page2Workers = [
      {
        id: 'w-late-pending',
        name: 'Late Pending Worker',
        applicationReference: 'SEVA00009999',
        applicationStatus: 'SUBMITTED',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
      },
      {
        id: 'w-late-mee',
        name: 'Late Empty Submitted',
        applicationReference: 'SEVA00009998',
        applicationStatus: 'SUBMITTED',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
      },
    ];

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> })?.params || {};
      if (url === '/admin/workers') {
        const page = Number(params.page || 1);
        return {
          data: {
            data: page === 1 ? page1Workers : page2Workers,
            meta: { total: 102, page, limit: 100 },
          },
        } as never;
      }
      if (url === '/admin/verification/queue') {
        const st = params.status as string | undefined;
        if (st === 'NOT_SUBMITTED') {
          return {
            data: {
              data: [
                {
                  checkId: 'chk-late-1',
                  workerId: 'w-late-pending',
                  workerName: 'Late Pending Worker',
                  applicationReference: 'SEVA00009999',
                  checkType: 'IDENTITY',
                  status: 'NOT_SUBMITTED',
                  uploadedDocuments: 1,
                },
              ],
              meta: { total: 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: {} } as never;
    });

    const wmPending = await workerRepo.getWorkersPage({ verificationStatus: 'PENDING', verified: false }, 1, 20);
    expect(wmPending.total).toBe(1);
    expect(wmPending.items.map((w) => w.id)).toEqual(['w-late-pending']);
  });

  it('handles empty backend responses and backend errors honestly across all 3 screens', async () => {
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: { data: [], meta: { total: 0 } },
    } as never);

    const [emptyDash, emptyQueue, emptyWm] = await Promise.all([
      dashRepo.getVerificationExecutiveDashboard(),
      verifRepo.getVerificationQueue({ status: 'PENDING_REVIEW' }),
      workerRepo.getWorkersPage({ verificationStatus: 'PENDING', verified: false }, 1, 20),
    ]);

    expect(emptyDash.overview?.pendingApplications ?? 0).toBe(0);
    expect(emptyQueue.totalCount).toBe(0);
    expect(emptyWm.total).toBe(0);

    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();

    vi.spyOn(httpClient, 'get').mockRejectedValue(new Error('503 Service Unavailable'));
    await expect(workerRepo.getWorkersPage({ verificationStatus: 'PENDING', verified: false }, 1, 20)).rejects.toThrow();
  });

  it('reconciles RECHECK_DUE count and records across Dashboard, Verification Queue, and Workers Management via dossier history enrichment', async () => {
    const workersList = [
      {
        id: 'w-john-rc',
        name: 'John',
        applicationReference: 'SEVA00000065',
        applicationStatus: 'UNDER_REVIEW',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'IN_PROGRESS',
        isFullyVerified: false,
      },
      {
        id: 'w-vtw-rc',
        name: 'Verification Test Worker',
        applicationReference: 'SEVA00000014',
        applicationStatus: 'UNDER_REVIEW',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'IN_PROGRESS',
        isFullyVerified: false,
      },
      {
        id: 'w-std-rev',
        name: 'Standard In Review Worker',
        applicationReference: 'SEVA00000090',
        applicationStatus: 'UNDER_REVIEW',
        onboardingStatus: 'SUBMITTED',
        verificationLevel: 'IN_PROGRESS',
        isFullyVerified: false,
      },
    ];

    // Backend /admin/verification/queue omits history/recheckAt/isRecheck fields
    const queueInReviewRows = [
      { checkId: 'chk-j-id', workerId: 'w-john-rc', workerName: 'John', checkType: 'IDENTITY', status: 'IN_REVIEW' },
      { checkId: 'chk-j-addr', workerId: 'w-john-rc', workerName: 'John', checkType: 'ADDRESS', status: 'IN_REVIEW' },
      { checkId: 'chk-vtw-skill', workerId: 'w-vtw-rc', workerName: 'Verification Test Worker', checkType: 'SKILL_CERTIFICATE', status: 'IN_REVIEW' },
      { checkId: 'chk-std-id', workerId: 'w-std-rev', workerName: 'Standard In Review Worker', checkType: 'IDENTITY', status: 'IN_REVIEW' },
    ];

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> })?.params || {};
      if (url === '/admin/dashboard') {
        return { data: { sections: { workers: { registered: 3, verifiedAndActive: 0 } } } } as never;
      }
      if (url === '/admin/workers') {
        return { data: { data: workersList, meta: { total: 3, page: 1, limit: 100 } } } as never;
      }
      if (url === '/admin/verification/queue') {
        const st = params.status as string | undefined;
        if (!st || st === 'IN_REVIEW') {
          return { data: { data: queueInReviewRows, meta: { total: queueInReviewRows.length, page: 1, limit: 100 } } } as never;
        }
        return { data: { data: [], meta: { total: 0, page: 1, limit: 100 } } } as never;
      }
      if (url === '/admin/workers/w-john-rc/verification') {
        return {
          data: {
            workerId: 'w-john-rc',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            checks: [
              {
                checkId: 'chk-j-id',
                checkType: 'IDENTITY',
                status: 'IN_REVIEW',
                history: [{ fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-02T04:34:33Z' }],
              },
              {
                checkId: 'chk-j-addr',
                checkType: 'ADDRESS',
                status: 'IN_REVIEW',
                history: [{ fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-02T04:34:38Z' }],
              },
            ],
          },
        } as never;
      }
      if (url === '/admin/workers/w-vtw-rc/verification') {
        return {
          data: {
            workerId: 'w-vtw-rc',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            checks: [
              {
                checkId: 'chk-vtw-skill',
                checkType: 'SKILL_CERTIFICATE',
                status: 'IN_REVIEW',
                history: [{ fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-02T10:05:07Z' }],
              },
            ],
          },
        } as never;
      }
      if (url === '/admin/workers/w-std-rev/verification') {
        return {
          data: {
            workerId: 'w-std-rev',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            checks: [
              {
                checkId: 'chk-std-id',
                checkType: 'IDENTITY',
                status: 'IN_REVIEW',
                claimedAt: '2026-12-02T11:00:00Z',
                history: [{ fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-02T11:00:00Z' }],
              },
            ],
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const [dashboard, qRecheck, qInReview, wmRecheck, wmInReview] = await Promise.all([
      dashRepo.getVerificationExecutiveDashboard(),
      verifRepo.getVerificationQueue({ status: 'RECHECK_DUE', pageSize: 50 }),
      verifRepo.getVerificationQueue({ status: 'IN_REVIEW', pageSize: 50 }),
      workerRepo.getWorkersPage({ verificationStatus: 'RECHECK_DUE' }, 1, 20),
      workerRepo.getWorkersPage({ verificationStatus: 'IN_REVIEW' }, 1, 20),
    ]);

    expect(dashboard.overview?.recheckDue).toBe(2);
    expect(dashboard.kpis.reCheckDue).toBe(2);
    expect(dashboard.statusDistribution?.find((d) => d.status === 'RECHECK_DUE')?.count).toBe(2);
    expect(dashboard.queues.RECHECK_DUE?.map((q) => q.workerId).sort()).toEqual(['w-john-rc', 'w-vtw-rc']);
    expect(dashboard.overview?.inReview).toBe(1);
    expect(dashboard.statusDistribution?.find((d) => d.status === 'IN_REVIEW')?.count).toBe(1);

    expect(qRecheck.totalCount).toBe(2);
    expect(qRecheck.items.map((i) => i.workerId).sort()).toEqual(['w-john-rc', 'w-vtw-rc']);
    expect(qInReview.totalCount).toBe(1);
    expect(qInReview.items.map((i) => i.workerId)).toEqual(['w-std-rev']);

    expect(wmRecheck.total).toBe(2);
    expect(wmRecheck.items.map((w) => w.id).sort()).toEqual(['w-john-rc', 'w-vtw-rc']);
    expect(wmInReview.total).toBe(1);
    expect(wmInReview.items.map((w) => w.id)).toEqual(['w-std-rev']);
  });
});
