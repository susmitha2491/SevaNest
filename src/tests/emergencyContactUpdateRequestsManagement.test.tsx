import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { EmergencyContactRequestsPage } from '../features/support/presentation/EmergencyContactRequestsPage';
import {
  EndpointUnavailableError,
  RealEmergencyContactRequestRepository,
  emergencyContactRequestRepository,
} from '../features/support/data/emergencyContactRequestRepository';
import { EmergencyContactUpdateRequest } from '../features/support/domain/emergencyContactRequests';
import { workerRepository } from '../features/workers/data/workerRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { DEMO_ADMIN_ACCOUNTS, getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { ConcurrencyConflictError, ForbiddenError } from '../core/errors/DomainError';

function createClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

function setRoleSession(
  role: 'SUPPORT_EXECUTIVE' | 'SUPER_ADMIN' | 'VERIFICATION_EXECUTIVE' | 'OPERATIONS_ADMIN',
  overridePerms?: string[]
) {
  const resolvedPermissions =
    overridePerms ??
    (role === 'SUPPORT_EXECUTIVE'
      ? DEMO_ADMIN_ACCOUNTS['support.executive@sevanest.example.com'].permissions
      : getDefaultPermissionsForRole(role));
  useAuthStore.getState().setSession(
    {
      id: role === 'SUPER_ADMIN' ? 'sa-001' : role === 'SUPPORT_EXECUTIVE' ? 'se-001' : 'usr-001',
      name: role === 'SUPER_ADMIN' ? 'Super Admin' : role === 'SUPPORT_EXECUTIVE' ? 'Support Exec' : 'Staff User',
      email: `${role.toLowerCase()}@sevanest.in`,
      role,
      permissions: resolvedPermissions,
    },
    'test-token',
    'test-refresh'
  );
}

function buildSampleRequest(
  overrides: Partial<EmergencyContactUpdateRequest> = {}
): EmergencyContactUpdateRequest {
  return {
    id: 'ec-req-001',
    etag: 'W/"1"',
    workerId: 'wrk-001',
    workerApplicationReference: 'SEVA00000088',
    workerName: 'Raju',
    workerMobileMasked: '+91 91822 *****',
    currentEmergencyContact: {
      hasEmergencyContact: true,
      name: 'M raju',
      mobileMasked: '+91 91822 *****',
      relationship: 'Father',
    },
    requestedEmergencyContact: {
      name: 'Suresh',
      mobile: '+919052101488',
      mobileMasked: '+91 90521 01488',
      relationship: 'Brother',
    },
    relationship: 'Brother',
    reason: 'Previous emergency phone lost',
    status: 'SUBMITTED',
    escalated: false,
    submittedAt: '2026-12-21T06:00:00.000Z',
    remarksList: [],
    history: [
      {
        id: 'h-1',
        action: 'REQUEST_SUBMITTED',
        fromStatus: null,
        toStatus: 'SUBMITTED',
        actorName: 'Raju',
        actorRole: 'WORKER',
        createdAt: '2026-12-21T06:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

function renderRequestsPage(scope: 'support' | 'super-admin' = 'support') {
  const client = createClient();
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[scope === 'super-admin' ? '/emergency-contact-requests' : '/support/emergency-contact-requests']}>
          <Routes>
            <Route
              path="/support/emergency-contact-requests"
              element={<EmergencyContactRequestsPage scope="support" />}
            />
            <Route
              path="/emergency-contact-requests"
              element={<EmergencyContactRequestsPage scope="super-admin" />}
            />
            <Route path="/support" element={<div>Support Tickets Route</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

describe('Emergency Contact Update Request Management', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setRoleSession('SUPPORT_EXECUTIVE');
  });

  it('lists requests, supports status/search filtering, and enforces isolated row View button without revealing existing PII to Support Executive', async () => {
    const user = userEvent.setup();
    const pendingReq = buildSampleRequest();
    const approvedReq = buildSampleRequest({
      id: 'ec-req-002',
      workerId: 'wrk-002',
      workerName: 'Lakshmi',
      status: 'COMPLETED',
      assignedAdminId: 'se-001',
      assignedAdminName: 'Support Exec',
    });

    const getSpy = vi.spyOn(emergencyContactRequestRepository, 'getRequests').mockImplementation(async (criteria) => {
      const pool = [pendingReq, approvedReq];
      const filtered = pool.filter((item) => {
        if (criteria?.status && criteria.status !== 'ALL' && item.status !== criteria.status) return false;
        if (criteria?.searchTerm) {
          const q = criteria.searchTerm.toLowerCase();
          return (
            item.id.toLowerCase().includes(q) ||
            item.workerId.toLowerCase().includes(q) ||
            item.workerName.toLowerCase().includes(q)
          );
        }
        return true;
      });
      return {
        items: filtered,
        totalCount: filtered.length,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        counts: {
          total: 2,
          submitted: 1,
          inReview: 0,
          approved: 0,
          rejected: 0,
          completed: 1,
          escalated: 0,
        },
      };
    });
    vi.spyOn(emergencyContactRequestRepository, 'getRequestById').mockResolvedValue(pendingReq);

    renderRequestsPage('support');

    expect(await screen.findByTestId('ec-request-row-ec-req-001')).toBeInTheDocument();
    expect(screen.getByTestId('ec-request-row-ec-req-002')).toBeInTheDocument();

    // Filter by Pending
    await user.click(screen.getByRole('tab', { name: 'Pending' }));
    await waitFor(() => {
      expect(getSpy).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'SUBMITTED' }));
    });
    expect(screen.queryByTestId('ec-request-row-ec-req-002')).not.toBeInTheDocument();

    // Search by worker ID
    const searchInput = screen.getByLabelText('Search emergency contact requests');
    await user.type(searchInput, 'wrk-001');
    await waitFor(() => {
      expect(getSpy).toHaveBeenLastCalledWith(expect.objectContaining({ searchTerm: 'wrk-001' }));
    });

    // Clicking View opens details modal; existing emergency contact reveal & Super Admin override stay hidden for Support Executive
    await user.click(screen.getByTestId('row-view-request-ec-req-001'));
    const modal = await screen.findByTestId('emergency-contact-request-detail-modal');
    expect(within(modal).getByText('Brother')).toBeInTheDocument();
    expect(within(modal).queryByTestId('reveal-existing-contact-btn')).not.toBeInTheDocument();
    expect(within(modal).queryByTestId('request-override-approve-btn')).not.toBeInTheDocument();
  });

  it('executes SUBMITTED -> IN_REVIEW -> APPROVED -> COMPLETED lifecycle, adds remarks, and invalidates worker queries only after backend approval', async () => {
    const user = userEvent.setup();
    let current = buildSampleRequest();

    vi.spyOn(emergencyContactRequestRepository, 'getRequests').mockImplementation(async () => ({
      items: [current],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      counts: {
        total: 1,
        submitted: current.status === 'SUBMITTED' ? 1 : 0,
        inReview: current.status === 'IN_REVIEW' ? 1 : 0,
        approved: 0,
        rejected: 0,
        completed: current.status === 'COMPLETED' ? 1 : 0,
        escalated: 0,
      },
    }));
    vi.spyOn(emergencyContactRequestRepository, 'getRequestById').mockImplementation(async () => current);

    const startSpy = vi.spyOn(emergencyContactRequestRepository, 'startReview').mockImplementation(async () => {
      current = {
        ...current,
        status: 'IN_REVIEW',
        etag: 'W/"2"',
        assignedAdminId: 'se-001',
        assignedAdminName: 'Support Exec',
        history: [
          ...(current.history || []),
          {
            id: 'h-2',
            action: 'START_REVIEW',
            fromStatus: 'SUBMITTED',
            toStatus: 'IN_REVIEW',
            actorName: 'Support Exec',
            actorRole: 'SUPPORT_EXECUTIVE',
            createdAt: '2026-12-21T06:10:00.000Z',
          },
        ],
      };
      return current;
    });

    const remarkSpy = vi.spyOn(emergencyContactRequestRepository, 'addRemark').mockImplementation(async (_id, body) => {
      current = {
        ...current,
        etag: 'W/"3"',
        remarksList: [
          {
            id: 'rem-1',
            body,
            authorName: 'Support Exec',
            authorRole: 'SUPPORT_EXECUTIVE',
            createdAt: '2026-12-21T06:12:00.000Z',
          },
        ],
      };
      return current;
    });

    const approveSpy = vi.spyOn(emergencyContactRequestRepository, 'approveRequest').mockImplementation(async () => {
      current = {
        ...current,
        status: 'COMPLETED',
        etag: 'W/"4"',
        completedAt: '2026-12-21T06:15:00.000Z',
        history: [
          ...(current.history || []),
          {
            id: 'h-3',
            action: 'APPROVED_AND_COMPLETED',
            fromStatus: 'IN_REVIEW',
            toStatus: 'COMPLETED',
            actorName: 'Support Exec',
            actorRole: 'SUPPORT_EXECUTIVE',
            remarks: 'Verified with worker',
            createdAt: '2026-12-21T06:15:00.000Z',
          },
        ],
      };
      return current;
    });

    const { client } = renderRequestsPage('support');
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    await user.click(await screen.findByTestId('row-view-request-ec-req-001'));
    const modal = await screen.findByTestId('emergency-contact-request-detail-modal');

    // Start Review
    await user.click(within(modal).getByTestId('request-start-review-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledWith('ec-req-001', 'W/"1"'));

    // Add remark without mutating worker profile
    await user.type(within(modal).getByLabelText('Review remark'), 'Called worker to confirm relation');
    await user.click(within(modal).getByTestId('add-request-remark-btn'));
    await waitFor(() => expect(remarkSpy).toHaveBeenCalledWith('ec-req-001', 'Called worker to confirm relation', 'W/"2"'));
    expect(await within(modal).findByText('Called worker to confirm relation')).toBeInTheDocument();

    // Approve & Confirm
    await user.click(within(modal).getByTestId('request-approve-btn'));
    await user.click(await screen.findByRole('button', { name: /Confirm & Approve/i }));
    await waitFor(() => expect(approveSpy).toHaveBeenCalled());
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workers'] });
    expect(await within(modal).findByText('APPROVED_AND_COMPLETED')).toBeInTheDocument();
  });

  it('requires mandatory rejection reason and preserves worker contact on rejection', async () => {
    const user = userEvent.setup();
    let inReview = buildSampleRequest({
      status: 'IN_REVIEW',
      assignedAdminId: 'se-001',
      assignedAdminName: 'Support Exec',
    });

    vi.spyOn(emergencyContactRequestRepository, 'getRequests').mockResolvedValue({
      items: [inReview],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      counts: { total: 1, submitted: 0, inReview: 1, approved: 0, rejected: 0, completed: 0, escalated: 0 },
    });
    vi.spyOn(emergencyContactRequestRepository, 'getRequestById').mockImplementation(async () => inReview);
    const rejectSpy = vi.spyOn(emergencyContactRequestRepository, 'rejectRequest').mockImplementation(async (_id, reason) => {
      inReview = { ...inReview, status: 'REJECTED', rejectionReason: reason };
      return inReview;
    });

    renderRequestsPage('support');
    await user.click(await screen.findByTestId('row-view-request-ec-req-001'));
    const modal = await screen.findByTestId('emergency-contact-request-detail-modal');

    await user.click(within(modal).getByTestId('request-reject-btn'));
    const confirmRejectBtn = await screen.findByRole('button', { name: /Confirm Rejection/i });
    expect(confirmRejectBtn).toBeDisabled();

    const remarksInput = screen.getByPlaceholderText(/Explain why the requested emergency contact update is rejected/i);
    await user.type(remarksInput, 'abc');
    expect(await screen.findByText(/at least 5 characters/i)).toBeInTheDocument();
    expect(confirmRejectBtn).toBeDisabled();
    expect(rejectSpy).not.toHaveBeenCalled();

    await user.clear(remarksInput);
    await user.type(remarksInput, 'Submitted number belongs to worker themselves');
    await user.click(screen.getByTestId('confirm-destructive-checkbox'));
    await user.click(confirmRejectBtn);
    await waitFor(() =>
      expect(rejectSpy).toHaveBeenCalledWith(
        'ec-req-001',
        'Submitted number belongs to worker themselves',
        undefined,
        'W/"1"'
      )
    );
    expect(await within(modal).findByTestId('request-rejection-reason-box')).toHaveTextContent(
      'Submitted number belongs to worker themselves'
    );
  });

  it('enables Super Admin audited reveal, escalated intervention filter, and executive override with mandatory rationale', async () => {
    const user = userEvent.setup();
    setRoleSession('SUPER_ADMIN');
    let escalatedReq = buildSampleRequest({
      id: 'ec-req-esc',
      status: 'IN_REVIEW',
      escalated: true,
      assignedAdminId: 'se-001',
      assignedAdminName: 'Support Exec',
    });

    const getSpy = vi.spyOn(emergencyContactRequestRepository, 'getRequests').mockResolvedValue({
      items: [escalatedReq],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      counts: { total: 1, submitted: 0, inReview: 1, approved: 0, rejected: 0, completed: 0, escalated: 1 },
    });
    vi.spyOn(emergencyContactRequestRepository, 'getRequestById').mockImplementation(async () => escalatedReq);
    const revealSpy = vi
      .spyOn(workerRepository as Required<typeof workerRepository>, 'revealEmergencyContact')
      .mockResolvedValue({ name: 'M raju', mobile: '+919182275673', relationship: 'Brother' });
    const overrideSpy = vi
      .spyOn(emergencyContactRequestRepository, 'overrideRequest')
      .mockImplementation(async (_id, decision) => {
        escalatedReq = { ...escalatedReq, status: decision === 'APPROVED' ? 'COMPLETED' : 'REJECTED' };
        return escalatedReq;
      });

    renderRequestsPage('super-admin');
    expect(await screen.findByText(/Emergency Contact Update Governance/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('toggle-escalated-filter-btn'));
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(expect.objectContaining({ escalatedOnly: true }))
    );

    await user.click(screen.getByTestId('row-view-request-ec-req-esc'));
    const modal = await screen.findByTestId('emergency-contact-request-detail-modal');

    // Audited reveal works for Super Admin
    await user.click(within(modal).getByTestId('reveal-existing-contact-btn'));
    await waitFor(() => expect(revealSpy).toHaveBeenCalled());
    expect(await within(modal).findByText(/\+91 91822 75673/)).toBeInTheDocument();

    // Executive Override Approve
    await user.click(within(modal).getByTestId('request-override-approve-btn'));
    const overrideReasonInput = await screen.findByPlaceholderText(/Enter mandatory executive rationale/i);
    await user.type(overrideReasonInput, 'Verified escalated identity docs and family confirmation');
    await user.click(screen.getByRole('button', { name: /Confirm Override \(APPROVED\)/i }));

    await waitFor(() =>
      expect(overrideSpy).toHaveBeenCalledWith(
        'ec-req-esc',
        'APPROVED',
        'Verified escalated identity docs and family confirmation',
        'W/"1"'
      )
    );
  });

  it('handles concurrent review conflicts, duplicate/Idempotency-Key forwarding, missing backend 404 retry, and unauthorized RBAC guards', async () => {
    const user = userEvent.setup();

    // 1. Unauthorized role (Verification Executive) is blocked without calling API
    setRoleSession('VERIFICATION_EXECUTIVE');
    const getSpy = vi.spyOn(emergencyContactRequestRepository, 'getRequests');
    const unauthView = renderRequestsPage('support');
    expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
    unauthView.unmount();

    // 2. Operations Admin without worker.emergency_contact.update is blocked from Super Admin route
    setRoleSession('OPERATIONS_ADMIN');
    const opsView = renderRequestsPage('super-admin');
    expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
    opsView.unmount();

    // 3. Support Executive cannot invoke overrideRequest repository guard directly
    setRoleSession('SUPPORT_EXECUTIVE');
    const repo = new RealEmergencyContactRequestRepository();
    await expect(repo.overrideRequest('ec-req-001', 'APPROVED', 'Attempted bypass')).rejects.toBeInstanceOf(
      ForbiddenError
    );

    // 4. Repository forwards Idempotency-Key and If-Match cleanly and maps 404 to EndpointUnavailableError
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({
      data: { id: 'ec-req-001', status: 'COMPLETED', workerId: 'wrk-001', workerName: 'Raju', submittedAt: '2026-12-21T06:00:00Z' },
      headers: { etag: 'W/"5"' },
    } as never);
    await repo.approveRequest('ec-req-001', 'Verified', 'W/"4"');
    expect(postSpy).toHaveBeenCalledWith(
      '/admin/emergency-contact-requests/ec-req-001/approve',
      { remarks: 'Verified' },
      expect.objectContaining({
        headers: expect.objectContaining({
          'If-Match': 'W/"4"',
          'Idempotency-Key': expect.stringMatching(/^ec_req_approve_/),
        }),
      })
    );

    // 5. Missing backend 404 state + Retry recovery + Concurrent reviewer conflict
    let failFirst = true;
    const conflictReq = buildSampleRequest({
      status: 'IN_REVIEW',
      assignedAdminId: 'se-other',
      assignedAdminName: 'Other Admin',
    });
    vi.spyOn(emergencyContactRequestRepository, 'getRequests').mockImplementation(async () => {
      if (failFirst) {
        failFirst = false;
        throw new EndpointUnavailableError('/api/v1/admin/emergency-contact-requests');
      }
      return {
        items: [conflictReq],
        totalCount: 1,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        counts: { total: 1, submitted: 0, inReview: 1, approved: 0, rejected: 0, completed: 0, escalated: 0 },
      };
    });
    vi.spyOn(emergencyContactRequestRepository, 'getRequestById').mockResolvedValue(conflictReq);
    vi.spyOn(emergencyContactRequestRepository, 'startReview').mockRejectedValue(
      new ConcurrencyConflictError('Already claimed by Other Admin', undefined, 409, 'CHECK_ALREADY_ASSIGNED')
    );

    renderRequestsPage('support');
    expect(await screen.findByTestId('emergency-requests-backend-gap-notice')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Retry Connection/i }));
    await user.click(await screen.findByTestId('row-view-request-ec-req-001'));
    const modal = await screen.findByTestId('emergency-contact-request-detail-modal');
    expect(within(modal).getByTestId('concurrent-reviewer-notice')).toHaveTextContent('Other Admin');
  });
});
