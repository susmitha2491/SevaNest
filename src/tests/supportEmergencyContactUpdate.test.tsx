import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import {
  extractRequestedEmergencyPhone,
  isEmergencyContactUpdateTicket,
} from '../features/support/domain/emergencyContactSupport';
import { SupportTicketDetail } from '../features/support/domain/types';
import { RealSupportRepository, supportRepository } from '../features/support/data/supportRepository';
import { RealWorkerRepository, workerRepository } from '../features/workers/data/workerRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function buildEmergencyTicket(overrides: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  return {
    id: '01a2544d-b6cc-701b-a982-0eeda1b6b9af',
    complainantId: '01a21b3d-b307-7057-8669-cdfc81dbc2e7',
    complainantName: 'Raju',
    complainantType: 'WORKER',
    complainantPhoneMasked: '+91 91822 75672',
    serviceCategory: 'Other',
    disputeCategory: 'OTHER',
    subject: 'Emergency contact update',
    description: 'need to update emergency contact number to 9052101488',
    priority: 'HIGH',
    slaStatus: 'NORMAL',
    status: 'IN_PROGRESS',
    createdAt: '2026-12-08T06:18:00.000Z',
    caseNotes: [],
    messages: [],
    ...overrides,
  };
}

function buildUnrelatedWorkerTicket(): SupportTicketDetail {
  return {
    id: '01a16205-c864-736d-a3c1-d7e9570d5fac',
    complainantId: '01a21b3d-b307-7057-8669-cdfc81dbc2e7',
    complainantName: 'Raju',
    complainantType: 'WORKER',
    complainantPhoneMasked: '+91 91822 75672',
    serviceCategory: 'App problem',
    disputeCategory: 'OTHER',
    subject: 'App sync issue',
    description: 'Unable to see new booking assignments in app',
    priority: 'MEDIUM',
    slaStatus: 'NORMAL',
    status: 'CREATED',
    createdAt: '2026-12-08T06:00:00.000Z',
    caseNotes: [],
    messages: [],
  };
}

function setupWorkerBackendMocks(options: { failPatchWithError?: { status: number; code: string; message: string } } = {}) {
  const workerState = {
    id: '01a21b3d-b817-77c8-aaa0-40c1b7c4a0ec',
    userId: '01a21b3d-b307-7057-8669-cdfc81dbc2e7',
    name: 'Raju',
    mobile: '+919182275672',
    applicationReference: 'SEVA00000087',
    onboardingStatus: 'SUBMITTED',
    applicationStatus: 'ACTIVE',
    verificationLevel: 'VERIFIED',
    isFullyVerified: true,
    accountStatus: 'ACTIVE',
    hasEmergencyContact: true,
    emergencyContact: null as null | { name: string; mobile: string },
    revealedEmergencyContact: { name: 'M raju', mobile: '+919182275673', relationship: 'Brother' },
    etag: 'W/"1796709916537"',
    address: { line: 'Road 4', area: 'Madhapur', city: 'Hyderabad', pincode: '500081' },
    categories: [{ id: 'cat-1', code: 'COOK', name: 'Cook', isEnabled: true }],
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-08T08:00:00.000Z',
  };

  const sentNotes: Array<{ body: string; internal: boolean }> = [];

  const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
    if (url === `/admin/support/tickets/01a2544d-b6cc-701b-a982-0eeda1b6b9af/messages`) {
      return { data: { data: [] } } as never;
    }
    if (url.startsWith('/admin/workers/') && url.endsWith('/references')) {
      return { data: [] } as never;
    }
    if (url.startsWith('/admin/workers/') && url.endsWith('/availability')) {
      return { data: {} } as never;
    }
    if (url === `/admin/workers/${workerState.userId}`) {
      const err = new Error('Not found') as Error & { response?: { status: number } };
      err.response = { status: 404 };
      throw err;
    }
    if (url === '/admin/workers') {
      return {
        data: {
          data: [
            {
              id: workerState.id,
              userId: workerState.userId,
              name: workerState.name,
              mobile: workerState.mobile,
              applicationReference: workerState.applicationReference,
              applicationStatus: workerState.applicationStatus,
              accountStatus: workerState.accountStatus,
              categories: workerState.categories,
            },
          ],
          meta: { total: 1, page: 1, limit: 100 },
        },
      } as never;
    }
    if (url === `/admin/workers/${workerState.id}`) {
      return {
        data: { ...workerState },
        headers: { etag: workerState.etag },
      } as never;
    }
    return { data: { data: [] } } as never;
  });

  const postSpy = vi.spyOn(httpClient, 'post').mockImplementation(async (url: string, body?: unknown) => {
    if (url === `/admin/workers/${workerState.id}/emergency-contact/reveal`) {
      const perms = useAuthStore.getState().user?.permissions || [];
      if (!perms.includes('*') && !perms.includes(PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT)) {
        const err = new Error('Forbidden: missing worker.reveal_emergency_contact') as Error & {
          response?: { status: number; data?: { code: string; message: string } };
        };
        err.response = {
          status: 403,
          data: { code: 'FORBIDDEN', message: 'Forbidden: missing worker.reveal_emergency_contact' },
        };
        throw err;
      }
      return { data: { ...workerState.revealedEmergencyContact } } as never;
    }
    if (url.endsWith('/messages')) {
      const payload = (body || {}) as { body?: string; internal?: boolean };
      sentNotes.push({ body: String(payload.body || ''), internal: Boolean(payload.internal) });
      return {
        data: {
          id: `msg-${sentNotes.length}`,
          body: payload.body,
          internal: Boolean(payload.internal),
          createdAt: '2026-12-11T04:00:00.000Z',
        },
      } as never;
    }
    return { data: {} } as never;
  });

  const patchSpy = vi.spyOn(httpClient, 'patch').mockImplementation(async (url: string, body?: unknown, config?: unknown) => {
    if (url === `/admin/workers/${workerState.id}/emergency-contact`) {
      if (options.failPatchWithError) {
        const err = new Error(options.failPatchWithError.message) as Error & {
          isAxiosError?: boolean;
          response?: { status: number; data: { code: string; message: string } };
        };
        err.isAxiosError = true;
        err.response = {
          status: options.failPatchWithError.status,
          data: {
            code: options.failPatchWithError.code,
            message: options.failPatchWithError.message,
          },
        };
        throw err;
      }
      const headers = (config as { headers?: Record<string, string> } | undefined)?.headers || {};
      expect(headers['If-Match']).toBe(workerState.etag);
      const payload = body as { name: string; mobile: string; supportTicketId?: string };
      workerState.revealedEmergencyContact = {
        ...workerState.revealedEmergencyContact,
        name: payload.name,
        mobile: `+91${payload.mobile}`,
      };
      workerState.etag = 'W/"1796709999999"';
      workerState.updatedAt = '2026-12-11T04:10:00.000Z';
      return {
        data: { ...workerState },
        headers: { etag: workerState.etag },
      } as never;
    }
    throw new Error(`Unexpected PATCH ${url}`);
  });

  const realWorkerRepo = new RealWorkerRepository();
  const typedWorkerRepo = workerRepository as RealWorkerRepository;
  vi.spyOn(typedWorkerRepo, 'getWorkerById').mockImplementation((id) => realWorkerRepo.getWorkerById(id));
  vi.spyOn(typedWorkerRepo, 'revealEmergencyContact').mockImplementation((id, reason) =>
    realWorkerRepo.revealEmergencyContact(id, reason)
  );
  vi.spyOn(typedWorkerRepo, 'updateEmergencyContact').mockImplementation((id, payload, etag) =>
    realWorkerRepo.updateEmergencyContact(id, payload, etag)
  );

  const realSupportRepo = new RealSupportRepository();
  vi.spyOn(supportRepository, 'getTicketMessages').mockImplementation((id) => realSupportRepo.getTicketMessages(id));
  vi.spyOn(supportRepository, 'addCaseNote').mockImplementation((id, text, type, author) =>
    realSupportRepo.addCaseNote(id, text, type, author)
  );

  return { workerState, sentNotes, getSpy, postSpy, patchSpy };
}

function renderTicketModal(
  ticket: SupportTicketDetail,
  handlers: { onOpenResolve?: () => void; onOpenEscalate?: () => void } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/support']}>
        <TicketDetailModal
          ticket={ticket}
          isOpen={true}
          onClose={vi.fn()}
          onOpenResolve={handlers.onOpenResolve}
          onOpenEscalate={handlers.onOpenEscalate}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );

  return { queryClient, ...rendered };
}

describe('Worker Emergency Contact Updates Through Support Desk', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('1. identifies emergency contact update requests accurately and excludes unrelated tickets', () => {
    const emergencyByDesc = buildEmergencyTicket({ subject: undefined, description: 'need to update emergency contact number' });
    const emergencyBySubject = buildEmergencyTicket({ subject: 'Emergency contact', description: 'please help change this' });
    const emergencyWithPhone = buildEmergencyTicket({ description: 'update my emergency contact to 9052101488' });
    const unrelatedWorkerTicket = buildUnrelatedWorkerTicket();
    const customerTicket = buildEmergencyTicket({
      complainantType: 'CUSTOMER',
      subjectWorkerId: undefined,
      description: 'Customer grievance',
    });

    expect(isEmergencyContactUpdateTicket(emergencyByDesc)).toBe(true);
    expect(isEmergencyContactUpdateTicket(emergencyBySubject)).toBe(true);
    expect(isEmergencyContactUpdateTicket(emergencyWithPhone)).toBe(true);
    expect(extractRequestedEmergencyPhone(emergencyWithPhone)).toBe('9052101488');
    expect(isEmergencyContactUpdateTicket(unrelatedWorkerTicket)).toBe(false);
    expect(isEmergencyContactUpdateTicket(customerTicket)).toBe(false);
  });

  it('2 & 5 & 6 & 9 & 11 & 12 & 13 & 14. allows Support Executive to update emergency contact, sends PATCH with If-Match without calling /reveal, refreshes worker cache, logs sanitized note, and keeps ticket open', async () => {
    useAuthStore.setState({
      user: {
        id: '01a12fa2-37c7-7531-ad8a-da94787eb8d3',
        name: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
        ],
      },
      accessToken: 'se-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });

    const { workerState, sentNotes, postSpy, patchSpy } = setupWorkerBackendMocks();
    const onOpenResolve = vi.fn();
    const onOpenEscalate = vi.fn();
    const ticket = buildEmergencyTicket();
    const user = userEvent.setup();

    const { queryClient } = renderTicketModal(ticket, { onOpenResolve, onOpenEscalate });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    // Action button visible alongside existing Resolve & Escalate buttons
    const updateBtn = await screen.findByTestId('open-update-emergency-contact-btn');
    expect(screen.getByRole('button', { name: /Mark Resolved/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Escalate Ops/i })).toBeInTheDocument();

    await user.click(updateBtn);
    expect(await screen.findByTestId('update-emergency-contact-modal')).toBeInTheDocument();
    expect(await screen.findByText(/SEVA00000087/)).toBeInTheDocument();

    // Support Executive does not trigger forbidden /reveal call
    expect(screen.getByTestId('existing-emergency-contact-info')).toHaveTextContent(
      /On file \(masked for privacy under your role\)/i
    );
    expect(postSpy).not.toHaveBeenCalledWith(expect.stringContaining('/emergency-contact/reveal'), expect.anything());

    // Quick-fill hint from ticket description works, plus custom contact name
    await user.type(screen.getByLabelText(/Emergency Contact Name/i), 'Lakshmi Devi');
    await user.click(screen.getByRole('button', { name: /Use Number/i }));
    expect(screen.getByLabelText(/New Emergency Contact Number/i)).toHaveValue('9052101488');

    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    // Only expected UpdateEmergencyContactDto fields are sent; unrelated fields remain untouched
    expect(patchSpy).toHaveBeenCalledWith(
      `/admin/workers/${workerState.id}/emergency-contact`,
      {
        name: 'Lakshmi Devi',
        mobile: '9052101488',
        supportTicketId: ticket.id,
      },
      expect.objectContaining({ headers: { 'If-Match': 'W/"1796709916537"' } })
    );
    expect(workerState.name).toBe('Raju');
    expect(workerState.mobile).toBe('+919182275672');
    expect(workerState.categories[0].code).toBe('COOK');

    // Success feedback shown, modal closes, and worker/support caches invalidated without auto-closing ticket
    expect(await screen.findByTestId('emergency-contact-update-banner')).toHaveTextContent(
      'Emergency contact updated for Raju.'
    );
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['workers'] }));
    expect(onOpenResolve).not.toHaveBeenCalled();
    expect(ticket.status).toBe('IN_PROGRESS');

    // Sanitized internal note recorded without exposing raw phone number
    await waitFor(() => {
      expect(sentNotes.some((n) => n.internal && n.body.includes('Emergency contact updated'))).toBe(true);
    });
    expect(sentNotes.some((n) => n.body.includes('9052101488'))).toBe(false);
  });

  it('3 & 5 & 7 & 8. allows Super Admin to inspect existing revealed contact, enforces empty/invalid/unchanged validation, and saves valid update', async () => {
    useAuthStore.setState({
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      accessToken: 'sa-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });

    const { workerState, patchSpy } = setupWorkerBackendMocks();
    const user = userEvent.setup();
    renderTicketModal(buildEmergencyTicket({ status: 'ESCALATED' }));

    await user.click(await screen.findByTestId('open-update-emergency-contact-btn'));
    expect(await screen.findByTestId('existing-emergency-contact-info')).toHaveTextContent('M raju');
    expect(screen.getByTestId('existing-emergency-contact-info')).toHaveTextContent('+91 91822 75673');

    const nameInput = screen.getByLabelText(/Emergency Contact Name/i);
    const mobileInput = screen.getByLabelText(/New Emergency Contact Number/i);
    expect(nameInput).toHaveValue('M raju');

    // Empty number rejected
    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));
    expect(await screen.findByText(/New emergency contact number is required/i)).toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();

    // Invalid number rejected
    await user.type(mobileInput, '12345');
    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));
    expect(await screen.findByText(/Enter a valid 10-digit Indian mobile number/i)).toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();

    // Unchanged existing emergency number rejected
    await user.clear(mobileInput);
    await user.type(mobileInput, '9182275673');
    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));
    expect(await screen.findByText(/must differ from the existing number/i)).toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();

    // Invalid empty name rejected
    await user.clear(nameInput);
    await user.clear(mobileInput);
    await user.type(mobileInput, '+91 98490 11223');
    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));
    expect(await screen.findByText(/Emergency contact name is required/i)).toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();

    // Valid name + formatted mobile succeeds and updates backend
    await user.type(nameInput, 'Suresh Kumar');
    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    expect(workerState.revealedEmergencyContact.mobile).toBe('+919849011223');
    expect(workerState.revealedEmergencyContact.name).toBe('Suresh Kumar');

    // Subsequent profile/reveal fetch reflects persisted updated emergency contact
    const revealedAfter = await workerRepository.revealEmergencyContact!(workerState.id, 'Verify persistence');
    expect(revealedAfter).toEqual({
      name: 'Suresh Kumar',
      mobile: '+919849011223',
      relationship: 'Brother',
    });
  });

  it('4 & 13. hides update action for unauthorized roles and unrelated tickets', async () => {
    // Verification Executive without worker.emergency_contact.update
    useAuthStore.setState({
      user: {
        id: 've-1',
        name: 'Verification Executive',
        email: 've@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
      },
      accessToken: 've-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });
    setupWorkerBackendMocks();

    const { unmount } = renderTicketModal(buildEmergencyTicket());
    expect(await screen.findByRole('heading', { name: 'Raju' })).toBeInTheDocument();
    expect(screen.queryByTestId('open-update-emergency-contact-btn')).not.toBeInTheDocument();
    unmount();

    // Support Executive viewing unrelated ticket also does not see emergency update button
    useAuthStore.setState({
      user: {
        id: 'se-1',
        name: 'Support Executive',
        email: 'se@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
        ],
      },
      isAuthenticated: true,
    });
    renderTicketModal(buildUnrelatedWorkerTicket(), { onOpenResolve: vi.fn() });
    expect(await screen.findByRole('button', { name: /Mark Resolved/i })).toBeInTheDocument();
    expect(screen.queryByTestId('open-update-emergency-contact-btn')).not.toBeInTheDocument();
  });

  it('10. displays backend failure error clearly without false success or modal dismissal', async () => {
    useAuthStore.setState({
      user: {
        id: 'se-1',
        name: 'Support Executive',
        email: 'se@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
        ],
      },
      accessToken: 'se-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });

    setupWorkerBackendMocks({
      failPatchWithError: {
        status: 412,
        code: 'STALE_VERSION',
        message: 'Record changed since loaded. Please refresh and retry.',
      },
    });
    const user = userEvent.setup();
    renderTicketModal(buildEmergencyTicket());

    await user.click(await screen.findByTestId('open-update-emergency-contact-btn'));
    await user.type(await screen.findByLabelText(/Emergency Contact Name/i), 'Lakshmi Devi');
    await user.type(screen.getByLabelText(/New Emergency Contact Number/i), '9876543210');
    await user.click(screen.getByRole('button', { name: /Save Emergency Contact/i }));

    expect(await screen.findByText(/Record changed since loaded\. Please refresh and retry\./i)).toBeInTheDocument();
    expect(screen.getByTestId('update-emergency-contact-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('emergency-contact-update-banner')).not.toBeInTheDocument();
  });
});
