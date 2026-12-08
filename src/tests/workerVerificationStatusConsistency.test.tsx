import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { type ReactElement } from 'react';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  RealWorkerRepository,
  clearWorkerSummaryCache,
} from '../features/workers/data/workerRepository';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';

const DOLL_ID = '01a23c66-3fcd-7254-8890-17ae45c8b416';
const DOLL_USER_ID = '01a23c66-3b09-739c-bdba-d2a1e39a78ca';

interface MockWorkerFixture {
  summary: Record<string, unknown>;
  detail: Record<string, unknown>;
  verification?: Record<string, unknown>;
}

function makeDollFixture(): MockWorkerFixture {
  return {
    summary: {
      id: DOLL_ID,
      userId: DOLL_USER_ID,
      name: 'Doll',
      mobile: '+918888888885',
      onboardingStatus: 'SUBMITTED',
      applicationReference: 'SEVA00000077',
      applicationStatus: 'ACTIVE',
      verificationLevel: 'VERIFIED',
      isFullyVerified: true,
      signedOffAt: '2026-12-04T07:32:08.685Z',
      activatedAt: '2026-12-04T07:32:09.176Z',
      matchingEligible: true,
      accountStatus: 'ACTIVE',
      experienceYears: 6,
      locality: 'Hyderabad',
      categories: [
        {
          id: '01a11eec-fcdb-72b3-9c37-891513fcab2c',
          code: 'CLEANING_HELPER',
          name: 'Cleaning Helper',
          isEnabled: true,
        },
      ],
    },
    // Mirrors real AdminWorkerDetail response: omits applicationStatus, verificationLevel,
    // isFullyVerified, signedOffAt, activatedAt, matchingEligible.
    detail: {
      id: DOLL_ID,
      userId: DOLL_USER_ID,
      name: 'Doll',
      mobile: '+918888888885',
      onboardingStatus: 'SUBMITTED',
      applicationReference: 'SEVA00000077',
      accountStatus: 'ACTIVE',
      experienceYears: 6,
      locality: 'Hyderabad',
      categories: [
        {
          id: '01a11eec-fcdb-72b3-9c37-891513fcab2c',
          code: 'CLEANING_HELPER',
          name: 'Cleaning Helper',
          isEnabled: true,
        },
      ],
    },
    verification: {
      workerId: DOLL_ID,
      applicationStatus: 'ACTIVE',
      signedOffAt: '2026-12-04T07:32:08.685Z',
      activatedAt: '2026-12-04T07:32:09.176Z',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      checks: [
        { id: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true, applicability: 'MANDATORY' },
        { id: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false, applicability: 'OPTIONAL' },
        { id: 'chk-emg', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false, applicability: 'OPTIONAL' },
        { id: 'chk-emp', checkType: 'PREVIOUS_EMPLOYMENT', status: 'APPROVED', required: false, applicability: 'OPTIONAL' },
        { id: 'chk-pol', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false, applicability: 'OPTIONAL' },
        { id: 'chk-skill', checkType: 'SKILL_CERTIFICATE', status: 'APPROVED', required: false, applicability: 'OPTIONAL' },
        { id: 'chk-lic', checkType: 'LICENSE', status: 'SUBMITTED', required: false, applicability: 'NOT_APPLICABLE' },
      ],
    },
  };
}

function setRoleUser(role: 'SUPPORT_EXECUTIVE' | 'OPERATIONS_ADMIN' | 'VERIFICATION_EXECUTIVE' | 'SUPER_ADMIN') {
  const permsByRole: Record<typeof role, string[]> = {
    SUPPORT_EXECUTIVE: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.CUSTOMER_VIEW],
    OPERATIONS_ADMIN: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_MANAGE, PERMISSIONS.BOOKING_VIEW],
    VERIFICATION_EXECUTIVE: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
    SUPER_ADMIN: ['*'],
  };
  useAuthStore.setState({
    user: {
      id: `user-${role.toLowerCase()}`,
      email: `${role.toLowerCase()}@sevanest.example.com`,
      name: role,
      role,
      permissions: permsByRole[role],
    },
    isAuthenticated: true,
    isLoading: false,
  });
}

function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/workers']}>{ui}</MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

function installHttpMock(fixtures: MockWorkerFixture[]) {
  return vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
    const params = ((config as { params?: Record<string, unknown> } | undefined)?.params) || {};
    if (url === '/admin/workers') {
      let rows = fixtures.map((f) => f.summary);
      if (params.verified === true) {
        rows = rows.filter((w) => w.isFullyVerified === true || w.verified === true);
      } else if (params.verified === false) {
        rows = rows.filter((w) => w.isFullyVerified === false);
      }
      return {
        data: {
          data: rows,
          meta: { total: rows.length, page: 1, limit: 100, totalPages: 1 },
        },
      } as never;
    }

    for (const fixture of fixtures) {
      const id = String(fixture.detail.id);
      if (url === `/admin/workers/${id}`) {
        return { data: { data: fixture.detail } } as never;
      }
      if (url === `/admin/workers/${id}/verification`) {
        if (!fixture.verification) {
          throw { response: { status: 403, data: { message: 'Forbidden' } } };
        }
        return { data: { data: fixture.verification } } as never;
      }
      if (url === `/admin/workers/${id}/references`) {
        return { data: { data: [] } } as never;
      }
      if (url === `/admin/workers/${id}/availability`) {
        return { data: { data: { schedule: [] } } } as never;
      }
      if (url === `/admin/workers/${id}/emergency-contact` || url === `/admin/workers/${id}/documents`) {
        return { data: { data: [] } } as never;
      }
    }

    return { data: { data: [] } } as never;
  });
}

describe('Worker Verification Status Consistency Across Directory and Profile', () => {
  const repo = new RealWorkerRepository();

  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerSummaryCache();
  });

  afterEach(() => {
    clearWorkerSummaryCache();
  });

  it('reconciles Doll (01a23c66..., SEVA00000077) identically across all roles despite AdminWorkerDetail omitting lifecycle fields', async () => {
    const doll = makeDollFixture();
    installHttpMock([doll]);

    for (const role of [
      'SUPPORT_EXECUTIVE',
      'OPERATIONS_ADMIN',
      'VERIFICATION_EXECUTIVE',
      'SUPER_ADMIN',
    ] as const) {
      setRoleUser(role);
      clearWorkerSummaryCache();

      const page = await repo.getWorkersPage({ status: 'ALL', category: 'ALL', locality: 'ALL', page: 1, limit: 20 });
      const listWorker = page.items.find((w) => w.id === DOLL_ID);
      const profileWorker = await repo.getWorkerById(DOLL_ID);

      expect(listWorker).toBeDefined();
      expect(profileWorker).not.toBeNull();
      expect(listWorker?.verificationStatus).toBe('VERIFIED');
      expect(profileWorker?.verificationStatus).toBe('VERIFIED');
      expect(profileWorker?.applicationStatus).toBe('ACTIVE');
      expect(profileWorker?.isFullyVerified).toBe(true);
      expect(profileWorker?.matchingEligible).toBe(true);
      expect(profileWorker?.canonicalStatus).toBe('APPROVED');
      expect(profileWorker?.status).toBe('ACTIVE');
    }
  });

  it('renders identical Verified and Active state in WorkersListPage row and opened WorkerDetailModal for Doll as Support Executive', async () => {
    setRoleUser('SUPPORT_EXECUTIVE');
    const doll = makeDollFixture();
    installHttpMock([doll]);

    // Spy on RealWorkerRepository singleton? WorkersListPage imports workerRepository singleton.
    // Let's ensure singleton uses RealWorkerRepository methods or test WorkersListPage -> click View Profile directly if Real,
    // otherwise verify WorkerDetailModal directly with RealWorkerRepository data + WorkersListPage badge parity.
    const listPage = await repo.getWorkersPage({ status: 'ALL', category: 'ALL', locality: 'ALL', page: 1, limit: 20 });
    const detail = await repo.getWorkerById(DOLL_ID);
    expect(detail).not.toBeNull();

    // Render WorkersListPage backed by repository spies returning real repository output
    const { workerRepository } = await import('../features/workers/data/workerRepository');
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue(listPage);
    vi.spyOn(workerRepository, 'getWorkerById').mockImplementation((id) => repo.getWorkerById(id));

    renderWithProviders(<WorkersListPage />);

    const dollRow = await screen.findByRole('button', { name: new RegExp(`View profile for Doll \\(${DOLL_ID}\\)`, 'i') });
    expect(within(dollRow).getByText('Verified')).toBeInTheDocument();
    expect(within(dollRow).getByText('Active')).toBeInTheDocument();

    fireEvent.click(within(dollRow).getByRole('button', { name: /View Profile/i }));

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByRole('heading', { name: 'Doll' })).toBeInTheDocument();
    });
    expect(dialog.querySelector('.verification-badge.fully-verified')).toHaveTextContent('Verified');
    expect(within(dialog).getByText('Active')).toBeInTheDocument();
    expect(within(dialog).getByText(/App:\s*ACTIVE/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Matching:\s*ELIGIBLE/i)).toBeInTheDocument();
    expect(within(dialog).queryByText('Pending KYC')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/App:\s*SUBMITTED/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Matching:\s*INELIGIBLE/i)).not.toBeInTheDocument();
  });

  it('keeps Verified, Submitted+Verified, Pending, In Review, Rejected, and Re-check Due consistent between Directory and Profile when /verification is restricted', async () => {
    setRoleUser('OPERATIONS_ADMIN');

    const fixtures: MockWorkerFixture[] = [
      makeDollFixture(),
      {
        summary: {
          id: 'w-submitted-verified',
          name: 'Independently Verified',
          onboardingStatus: 'SUBMITTED',
          applicationStatus: 'SUBMITTED',
          verificationLevel: 'VERIFIED',
          isFullyVerified: true,
          signedOffAt: '2026-12-05T10:00:00Z',
          activatedAt: null,
          matchingEligible: false,
          accountStatus: 'ACTIVE',
        },
        detail: {
          id: 'w-submitted-verified',
          name: 'Independently Verified',
          onboardingStatus: 'SUBMITTED',
          accountStatus: 'ACTIVE',
        },
      },
      {
        summary: {
          id: 'w-pending',
          name: 'Pending Worker',
          onboardingStatus: 'SUBMITTED',
          applicationStatus: 'SUBMITTED',
          verificationLevel: 'UNVERIFIED',
          isFullyVerified: false,
          signedOffAt: null,
          activatedAt: null,
          matchingEligible: false,
          // Deliberately test that accountStatus: ACTIVE alone must NOT make verificationStatus VERIFIED
          accountStatus: 'ACTIVE',
        },
        detail: {
          id: 'w-pending',
          name: 'Pending Worker',
          onboardingStatus: 'SUBMITTED',
          accountStatus: 'ACTIVE',
        },
      },
      {
        summary: {
          id: 'w-in-review',
          name: 'Review Worker',
          onboardingStatus: 'SUBMITTED',
          applicationStatus: 'UNDER_REVIEW',
          verificationLevel: 'IN_PROGRESS',
          isFullyVerified: false,
          signedOffAt: null,
          activatedAt: null,
          matchingEligible: false,
          accountStatus: 'ACTIVE',
        },
        detail: {
          id: 'w-in-review',
          name: 'Review Worker',
          onboardingStatus: 'SUBMITTED',
          accountStatus: 'ACTIVE',
        },
      },
      {
        summary: {
          id: 'w-rejected',
          name: 'Rejected Worker',
          onboardingStatus: 'SUBMITTED',
          applicationStatus: 'REJECTED',
          verificationStatus: 'REJECTED',
          isFullyVerified: false,
          accountStatus: 'SUSPENDED',
        },
        detail: {
          id: 'w-rejected',
          name: 'Rejected Worker',
          onboardingStatus: 'SUBMITTED',
          accountStatus: 'SUSPENDED',
        },
      },
      {
        summary: {
          id: 'w-recheck',
          name: 'Recheck Worker',
          onboardingStatus: 'SUBMITTED',
          applicationStatus: 'RECHECK_DUE',
          verificationStatus: 'RECHECK_DUE',
          hasPendingDocumentRecheck: true,
          isFullyVerified: false,
          accountStatus: 'ACTIVE',
        },
        detail: {
          id: 'w-recheck',
          name: 'Recheck Worker',
          onboardingStatus: 'SUBMITTED',
          accountStatus: 'ACTIVE',
        },
      },
    ];

    installHttpMock(fixtures);

    const page = await repo.getWorkersPage({ status: 'ALL', category: 'ALL', locality: 'ALL', page: 1, limit: 20 });
    const byId = Object.fromEntries(page.items.map((w) => [w.id, w]));

    const dSubmittedVerified = await repo.getWorkerById('w-submitted-verified');
    expect(byId['w-submitted-verified'].verificationStatus).toBe('VERIFIED');
    expect(dSubmittedVerified?.verificationStatus).toBe('VERIFIED');
    expect(dSubmittedVerified?.isFullyVerified).toBe(true);

    const dPending = await repo.getWorkerById('w-pending');
    expect(byId['w-pending'].verificationStatus).toBe('PENDING');
    expect(dPending?.verificationStatus).toBe('PENDING');
    expect(dPending?.isFullyVerified).toBe(false);
    expect(dPending?.matchingEligible).toBe(false);

    const dInReview = await repo.getWorkerById('w-in-review');
    expect(byId['w-in-review'].verificationStatus).toBe('IN_REVIEW');
    expect(dInReview?.verificationStatus).toBe('IN_REVIEW');
    expect(dInReview?.canonicalStatus).toBe('IN_REVIEW');

    const dRejected = await repo.getWorkerById('w-rejected');
    expect(byId['w-rejected'].verificationStatus).toBe('REJECTED');
    expect(dRejected?.verificationStatus).toBe('REJECTED');
    expect(dRejected?.canonicalStatus).toBe('REJECTED');

    const dRecheck = await repo.getWorkerById('w-recheck');
    expect(byId['w-recheck'].verificationStatus).toBe('RECHECK_DUE');
    expect(dRecheck?.verificationStatus).toBe('RECHECK_DUE');
    expect(dRecheck?.canonicalStatus).toBe('RECHECK_DUE');
  });

  it('handles category-specific optional and NOT_APPLICABLE checks accurately without regressing mandatory checks', async () => {
    setRoleUser('VERIFICATION_EXECUTIVE');

    const cookVerified: MockWorkerFixture = {
      summary: {
        id: 'w-cook',
        name: 'Cook Optional',
        onboardingStatus: 'SUBMITTED',
        applicationStatus: 'ACTIVE',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: '2026-12-01T10:00:00Z',
        activatedAt: '2026-12-01T10:05:00Z',
        accountStatus: 'ACTIVE',
        categories: [{ id: 'cat-cook', code: 'COOK', name: 'Cook', isEnabled: true }],
      },
      detail: {
        id: 'w-cook',
        name: 'Cook Optional',
        onboardingStatus: 'SUBMITTED',
        accountStatus: 'ACTIVE',
      },
      verification: {
        workerId: 'w-cook',
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        signedOffAt: '2026-12-01T10:00:00Z',
        activatedAt: '2026-12-01T10:05:00Z',
        checks: [
          { id: 'c1', checkType: 'IDENTITY', status: 'APPROVED', required: true, applicability: 'MANDATORY' },
          { id: 'c2', checkType: 'PREVIOUS_EMPLOYMENT', status: 'PENDING', required: false, applicability: 'OPTIONAL' },
          { id: 'c3', checkType: 'LICENSE', status: 'SUBMITTED', required: false, applicability: 'NOT_APPLICABLE' },
        ],
      },
    };

    const driverIncomplete: MockWorkerFixture = {
      summary: {
        id: 'w-driver',
        name: 'Driver License Pending',
        onboardingStatus: 'SUBMITTED',
        applicationStatus: 'UNDER_REVIEW',
        verificationLevel: 'IN_PROGRESS',
        isFullyVerified: false,
        accountStatus: 'ACTIVE',
        categories: [{ id: 'cat-drv', code: 'DRIVER', name: 'Driver', isEnabled: true }],
      },
      detail: {
        id: 'w-driver',
        name: 'Driver License Pending',
        onboardingStatus: 'SUBMITTED',
        accountStatus: 'ACTIVE',
      },
      verification: {
        workerId: 'w-driver',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        checks: [
          { id: 'd1', checkType: 'IDENTITY', status: 'APPROVED', required: true, applicability: 'MANDATORY' },
          { id: 'd2', checkType: 'LICENSE', status: 'SUBMITTED', required: true, applicability: 'MANDATORY' },
        ],
      },
    };

    installHttpMock([cookVerified, driverIncomplete]);

    const cookDetail = await repo.getWorkerById('w-cook');
    expect(cookDetail?.isFullyVerified).toBe(true);
    expect(cookDetail?.verificationStatus).toBe('VERIFIED');
    expect(cookDetail?.canonicalStatus).toBe('APPROVED');

    const driverDetail = await repo.getWorkerById('w-driver');
    expect(driverDetail?.isFullyVerified).toBe(false);
    expect(driverDetail?.verificationStatus).toBe('IN_REVIEW');
  });

  it('reflects status updates after approval and reconsideration when refreshing or reopening WorkerDetailModal', async () => {
    setRoleUser('SUPPORT_EXECUTIVE');

    let currentSummary: Record<string, unknown> = {
      id: 'w-transition',
      name: 'Transition Worker',
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'REJECTED',
      verificationStatus: 'REJECTED',
      isFullyVerified: false,
      matchingEligible: false,
      accountStatus: 'INACTIVE',
    };
    let currentDetail: Record<string, unknown> = {
      id: 'w-transition',
      name: 'Transition Worker',
      onboardingStatus: 'SUBMITTED',
      accountStatus: 'INACTIVE',
    };

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      const params = ((config as { params?: Record<string, unknown> } | undefined)?.params) || {};
      if (url === '/admin/workers') {
        const rows =
          params.verified === true
            ? (currentSummary.isFullyVerified === true ? [currentSummary] : [])
            : [currentSummary];
        return { data: { data: rows, meta: { total: rows.length, page: 1, limit: 100, totalPages: 1 } } } as never;
      }
      if (url === '/admin/workers/w-transition') {
        return { data: { data: currentDetail } } as never;
      }
      if (url === '/admin/workers/w-transition/references' || url === '/admin/workers/w-transition/emergency-contact' || url === '/admin/workers/w-transition/documents') {
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/workers/w-transition/availability') {
        return { data: { data: { schedule: [] } } } as never;
      }
      return { data: { data: [] } } as never;
    });

    const { workerRepository } = await import('../features/workers/data/workerRepository');
    vi.spyOn(workerRepository, 'getWorkerById').mockImplementation((id) => repo.getWorkerById(id));

    const firstMount = renderWithProviders(
      <WorkerDetailModal workerId="w-transition" onClose={vi.fn()} readOnly={true} />
    );

    await waitFor(() => {
      expect(screen.getByTestId('verification-badge-rejected')).toBeInTheDocument();
      expect(screen.getByText(/App:\s*REJECTED/i)).toBeInTheDocument();
    });
    firstMount.unmount();

    // Backend reconsiders, verifies, and activates the worker; AdminWorkerDetail still has onboardingStatus: SUBMITTED
    currentSummary = {
      id: 'w-transition',
      name: 'Transition Worker',
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'ACTIVE',
      verificationLevel: 'VERIFIED',
      isFullyVerified: true,
      signedOffAt: '2026-12-08T10:00:00Z',
      activatedAt: '2026-12-08T10:02:00Z',
      matchingEligible: true,
      accountStatus: 'ACTIVE',
    };
    currentDetail = {
      id: 'w-transition',
      name: 'Transition Worker',
      onboardingStatus: 'SUBMITTED',
      accountStatus: 'ACTIVE',
    };

    renderWithProviders(
      <WorkerDetailModal workerId="w-transition" onClose={vi.fn()} readOnly={true} />
    );

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog.querySelector('.verification-badge.fully-verified')).toHaveTextContent('Verified');
      expect(within(dialog).getByText('Active')).toBeInTheDocument();
      expect(within(dialog).getByText(/App:\s*ACTIVE/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/Matching:\s*ELIGIBLE/i)).toBeInTheDocument();
    });
  });
});
