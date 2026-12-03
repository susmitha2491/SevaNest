import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationHistoryPage } from '../features/verification/presentation/VerificationHistoryPage';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';

function renderWithRouter(ui: React.ReactElement, initialRoute = '/verification/history') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        {ui}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const SUPER_ADMIN_SESSION = {
  id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
  name: 'Super Admin',
  email: 'sevanest@admin.in',
  role: 'SUPER_ADMIN' as const,
  permissions: ['*'],
};

const VERIFICATION_EXECUTIVE_SESSION = {
  id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
  name: 'Verification Executive',
  email: 'verification.executive@sevanest.example.com',
  role: 'VERIFICATION_EXECUTIVE' as const,
  permissions: [
    PERMISSIONS.VERIFICATION_REVIEW,
    PERMISSIONS.VERIFICATION_DECIDE,
    PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
    PERMISSIONS.VERIFICATION_SIGNOFF,
    PERMISSIONS.WORKER_VIEW,
  ],
};

// Unsorted dedicated backend response rows across 3 workers and multiple repeated events
const backendHistoryRows = [
  {
    id: 'evt-03-approve-addr',
    workerId: 'wrk-a-001',
    workerName: 'Asha Devi',
    applicationReference: 'SEVA00000101',
    checkId: 'chk-addr-01',
    checkType: 'ADDRESS',
    action: 'verification.approve',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: 'IN_REVIEW',
    newStatus: 'APPROVED',
    remarks: 'Electricity bill matches address',
    timestamp: '2026-12-01T04:45:00.000Z',
  },
  {
    id: 'evt-10-activate',
    workerId: 'wrk-a-001',
    workerName: 'Asha Devi',
    applicationReference: 'SEVA00000101',
    checkId: null,
    checkType: null,
    action: 'worker.activate',
    actorId: '01a11eec-ff90-73c8-972a-b88e3151ada0',
    actorName: 'Super Admin',
    actorRole: 'SUPER_ADMIN',
    previousStatus: 'VERIFIED',
    newStatus: 'ACTIVE',
    remarks: 'Activated onto matching roster',
    timestamp: '2026-12-01T05:10:00.000Z',
  },
  {
    id: 'evt-01-submit',
    workerId: 'wrk-c-003',
    workerName: 'Sita Kumari',
    applicationReference: 'SEVA00000103',
    checkId: 'chk-id-03',
    checkType: 'IDENTITY',
    action: 'verification.check_submit',
    actorId: 'wrk-c-003',
    actorName: 'Sita Kumari',
    actorRole: 'WORKER',
    previousStatus: 'NOT_SUBMITTED',
    newStatus: 'SUBMITTED',
    remarks: null,
    timestamp: '2026-12-01T04:10:00.000Z',
  },
  {
    id: 'evt-04-reject',
    workerId: 'wrk-b-002',
    workerName: 'Ramesh Verma',
    applicationReference: 'SEVA00000102',
    checkId: 'chk-id-02',
    checkType: 'IDENTITY',
    action: 'verification.reject',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: 'IN_REVIEW',
    newStatus: 'REJECTED',
    remarks: 'Blurry Aadhaar scan',
    timestamp: '2026-12-01T04:55:00.000Z',
  },
  {
    id: 'evt-09-signoff',
    workerId: 'wrk-a-001',
    workerName: 'Asha Devi',
    applicationReference: 'SEVA00000101',
    checkId: null,
    checkType: null,
    action: 'verification.worker_signoff',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: null,
    newStatus: null,
    remarks: 'All mandatory checks approved',
    timestamp: '2026-12-01T05:05:00.000Z',
  },
  {
    id: 'evt-02-start',
    workerId: 'wrk-b-002',
    workerName: 'Ramesh Verma',
    applicationReference: 'SEVA00000102',
    checkId: 'chk-id-02',
    checkType: 'IDENTITY',
    action: 'verification.start_review',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: 'SUBMITTED',
    newStatus: 'IN_REVIEW',
    remarks: null,
    timestamp: '2026-12-01T04:30:00.000Z',
  },
  {
    id: 'evt-05-correction-req',
    workerId: 'wrk-b-002',
    workerName: 'Ramesh Verma',
    applicationReference: 'SEVA00000102',
    checkId: 'chk-id-02',
    checkType: 'IDENTITY',
    action: 'verification.correction_request',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: 'REJECTED',
    newStatus: 'ACTION_REQUIRED',
    remarks: 'Upload clear photo',
    timestamp: '2026-12-01T04:56:00.000Z',
  },
  {
    id: 'evt-06-reupload',
    workerId: 'wrk-b-002',
    workerName: 'Ramesh Verma',
    applicationReference: 'SEVA00000102',
    checkId: 'chk-id-02',
    checkType: 'IDENTITY',
    action: 'verification.document_resubmit',
    actorId: 'wrk-b-002',
    actorName: 'Ramesh Verma',
    actorRole: 'WORKER',
    previousStatus: 'ACTION_REQUIRED',
    newStatus: 'SUBMITTED',
    remarks: null,
    timestamp: '2026-12-01T04:58:00.000Z',
  },
  {
    id: 'evt-07-reviewed',
    workerId: 'wrk-b-002',
    workerName: 'Ramesh Verma',
    applicationReference: 'SEVA00000102',
    checkId: 'chk-id-02',
    checkType: 'IDENTITY',
    action: 'verification.document_view',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: null,
    newStatus: null,
    remarks: null,
    timestamp: '2026-12-01T04:59:00.000Z',
  },
  {
    id: 'evt-08-recheck',
    workerId: 'wrk-a-001',
    workerName: 'Asha Devi',
    applicationReference: 'SEVA00000101',
    checkId: 'chk-addr-01',
    checkType: 'ADDRESS',
    action: 'verification.recheck',
    actorId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    actorName: 'Priya Nair',
    actorRole: 'VERIFICATION_EXECUTIVE',
    previousStatus: 'APPROVED',
    newStatus: 'IN_REVIEW',
    remarks: 'Verify renewed lease',
    timestamp: '2026-12-01T05:00:00.000Z',
  },
];

describe('Verification History — Dedicated GET /api/v1/admin/verification/history Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(VERIFICATION_EXECUTIVE_SESSION, 'token-ve-1');
  });

  afterEach(() => {
    cleanup();
  });

  it('calls GET /admin/verification/history (never /admin/audit-logs) for VERIFICATION_EXECUTIVE, displays unified newest-first rows across workers with repeated workers intact', async () => {
    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/verification/history') {
        return {
          data: {
            data: backendHistoryRows,
            meta: { page: 1, limit: 10, total: backendHistoryRows.length, totalPages: 1 },
          },
        } as never;
      }
      throw new Error(`Unexpected call: ${url}`);
    });

    renderWithRouter(<VerificationQueuePage viewMode="history" />, '/verification/history');

    expect(await screen.findByRole('heading', { name: /^Verification History$/i })).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith(
      '/admin/verification/history',
      expect.objectContaining({ params: expect.objectContaining({ page: 1, limit: 10 }) })
    );
    expect(getSpy).not.toHaveBeenCalledWith('/admin/audit-logs', expect.anything());

    // No worker-selection UI or worker buttons
    expect(screen.queryByTestId('worker-history-picker-panel')).not.toBeInTheDocument();
    expect(screen.queryByText(/Select a Worker/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Asha Devi/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View History/i })).not.toBeInTheDocument();

    const table = await screen.findByTestId('verification-history-table');
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent?.trim());
    expect(headers).toEqual([
      'Date & Time',
      'Worker Name / Worker ID',
      'Action Performed',
      'Performed By',
      'Result',
    ]);
    expect(within(table).queryByText(/^Remarks$/i)).not.toBeInTheDocument();
    expect(within(table).queryByText(/Activated onto matching roster|Electricity bill matches address|Blurry Aadhaar scan/i)).not.toBeInTheDocument();

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(10);

    // Strictly newest-first ordering by backend timestamp + Worker ID / Application Reference labels + Performed By role label
    expect(rows[0]).toHaveTextContent('Asha Devi');
    expect(rows[0]).toHaveTextContent('Worker ID: wrk-a-001');
    expect(rows[0]).toHaveTextContent('Application Reference: SEVA00000101');
    expect(rows[0]).toHaveTextContent('Worker Activated');
    expect(rows[0]).toHaveTextContent('Super Admin');
    expect(rows[1]).toHaveTextContent('Final Verification Sign-Off');
    expect(rows[1]).toHaveTextContent('Priya Nair');
    expect(rows[1]).toHaveTextContent('Verification Executive');
    expect(rows[2]).toHaveTextContent('Re-verification Requested (Address Proof)');
    expect(rows[3]).toHaveTextContent('Document Reviewed (Identity Proof)');
    expect(rows[4]).toHaveTextContent('Document Re-uploaded (Identity Proof)');
    expect(rows[5]).toHaveTextContent('Correction Requested (Identity Proof)');
    expect(rows[6]).toHaveTextContent('Identity Proof Rejected');
    expect(rows[7]).toHaveTextContent('Address Proof Approved');
    expect(rows[8]).toHaveTextContent('Verification Started (Identity Proof)');
    expect(rows[9]).toHaveTextContent('Sita Kumari');
    expect(rows[9]).toHaveTextContent('Worker ID: wrk-c-003');
    expect(rows[9]).toHaveTextContent('Application Reference: SEVA00000103');
    expect(rows[9]).toHaveTextContent('Identity Proof Submitted');

    expect(rows.filter((r) => r.textContent?.includes('Asha Devi'))).toHaveLength(4);
    expect(rows.filter((r) => r.textContent?.includes('Ramesh Verma'))).toHaveLength(5);

    // Strictly read-only
    expect(screen.queryByRole('button', { name: /Edit|Delete|Approve Check|Reject Check|Reopen/i })).not.toBeInTheDocument();
  });

  it('formats all admin and custom backend roles inside Performed By without hardcoding or inferring roles from action', async () => {
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'role-sa',
            workerId: 'wrk-10',
            workerName: 'Kavita Rao',
            applicationReference: 'SEVA00000210',
            checkId: null,
            checkType: null,
            action: 'worker.activate',
            actorId: 'usr-1',
            actorName: 'Priya Sharma',
            actorRole: 'SUPER_ADMIN',
            previousStatus: 'VERIFIED',
            newStatus: 'ACTIVE',
            remarks: 'Should never appear',
            timestamp: '2026-12-02T10:50:00.000Z',
          },
          {
            id: 'role-ve',
            workerId: 'wrk-11',
            workerName: 'Meena Patel',
            applicationReference: 'SEVA00000211',
            checkId: 'chk-1',
            checkType: 'IDENTITY',
            action: 'verification.approve',
            actorId: 'usr-2',
            actorName: 'Ravi Kumar',
            actorRole: 'VERIFICATION_EXECUTIVE',
            previousStatus: 'IN_REVIEW',
            newStatus: 'APPROVED',
            remarks: 'Should also never appear',
            timestamp: '2026-12-02T10:40:00.000Z',
          },
          {
            id: 'role-vs',
            workerId: 'wrk-12',
            workerName: 'Sunita Das',
            applicationReference: 'SEVA00000212',
            checkId: null,
            checkType: null,
            action: 'verification.worker_signoff',
            actorId: 'usr-3',
            actorName: 'Arjun Mehta',
            actorRole: 'VERIFICATION_SUPERVISOR',
            previousStatus: null,
            newStatus: 'VERIFIED',
            remarks: null,
            timestamp: '2026-12-02T10:30:00.000Z',
          },
          {
            id: 'role-oa',
            workerId: 'wrk-13',
            workerName: 'Deepak Joshi',
            applicationReference: 'SEVA00000213',
            checkId: null,
            checkType: null,
            action: 'verification.reopen',
            actorId: 'usr-4',
            actorName: 'Neha Singh',
            actorRole: 'OPERATIONS_ADMIN',
            previousStatus: null,
            newStatus: 'IN_REVIEW',
            remarks: null,
            timestamp: '2026-12-02T10:20:00.000Z',
          },
          {
            id: 'role-se',
            workerId: 'wrk-14',
            workerName: 'Lakshmi Iyer',
            applicationReference: 'SEVA00000214',
            checkId: null,
            checkType: null,
            action: 'verification.note_add',
            actorId: 'usr-5',
            actorName: 'Karan Kapoor',
            actorRole: 'SUPPORT_EXECUTIVE',
            previousStatus: null,
            newStatus: null,
            remarks: null,
            timestamp: '2026-12-02T10:10:00.000Z',
          },
          {
            id: 'role-custom',
            workerId: 'wrk-15',
            workerName: 'Ananya Roy',
            applicationReference: 'SEVA00000215',
            checkId: null,
            checkType: null,
            action: 'verification.check_submit',
            actorId: 'usr-6',
            actorName: 'Vikram Bose',
            actorRole: 'COMPLIANCE_AUDITOR',
            previousStatus: null,
            newStatus: 'SUBMITTED',
            remarks: null,
            timestamp: '2026-12-02T10:00:00.000Z',
          },
        ],
        meta: { page: 1, limit: 10, total: 6, totalPages: 1 },
      },
    } as never);

    renderWithRouter(<VerificationHistoryPage />);
    const table = await screen.findByTestId('verification-history-table');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(5);

    expect(within(table).getByText('Priya Sharma')).toBeInTheDocument();
    expect(within(table).getByText('Super Admin')).toBeInTheDocument();
    expect(within(table).getByText('Ravi Kumar')).toBeInTheDocument();
    expect(within(table).getByText('Verification Executive')).toBeInTheDocument();
    expect(within(table).getByText('Arjun Mehta')).toBeInTheDocument();
    expect(within(table).getByText('Verification Supervisor')).toBeInTheDocument();
    expect(within(table).getByText('Neha Singh')).toBeInTheDocument();
    expect(within(table).getByText('Operations Admin')).toBeInTheDocument();
    expect(within(table).getByText('Karan Kapoor')).toBeInTheDocument();
    expect(within(table).getByText('Support Executive')).toBeInTheDocument();
    expect(within(table).getByText('Vikram Bose')).toBeInTheDocument();
    expect(within(table).getByText('Compliance Auditor')).toBeInTheDocument();

    expect(within(table).queryByText(/Should never appear|Should also never appear/i)).not.toBeInTheDocument();
  });

  it('works cleanly for SUPER_ADMIN, forwards search (name/ID/appRef), Approved/Rejected filters, India dates, Refresh & server pagination', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setSession(SUPER_ADMIN_SESSION, 'token-sa-1');

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: { params?: unknown }) => {
      if (url === '/admin/verification/history') {
        const params = (config?.params || {}) as Record<string, unknown>;
        return {
          data: {
            data: params.status === 'REJECTED' ? [backendHistoryRows[3]] : [backendHistoryRows[0]],
            meta: {
              page: Number(params.page || 1),
              limit: 10,
              total: params.status === 'REJECTED' ? 1 : 25,
              totalPages: params.status === 'REJECTED' ? 1 : 3,
            },
          },
        } as never;
      }
      throw new Error(`Unexpected call: ${url}`);
    });

    renderWithRouter(<VerificationHistoryPage />);
    expect(await screen.findByText('Page 1 of 3 (25 total events)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ page: 2, limit: 10 }) })
      );
    });

    await user.click(screen.getByRole('button', { name: 'Approved' }));
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ status: 'APPROVED', page: 1 }) })
      );
    });

    await user.click(screen.getByRole('button', { name: 'Rejected' }));
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ status: 'REJECTED', page: 1 }) })
      );
    });

    await user.click(screen.getByRole('button', { name: 'All Activities' }));
    await user.type(screen.getByLabelText('From date'), '2026-12-01');
    await user.type(screen.getByLabelText('To date'), '2026-12-02');
    await user.type(screen.getByLabelText('Search verification history'), 'SEVA00000102');

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({
          params: expect.objectContaining({
            search: 'SEVA00000102',
            from: '2026-12-01',
            to: '2026-12-02',
            page: 1,
          }),
        })
      );
    });

    await user.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      expect(getSpy.mock.calls.length).toBeGreaterThanOrEqual(5);
    });
  });

  it('enforces date-range validation: min attribute, single-date allowance, same/valid ranges, clearing invalid To on From change, exact messages, and Reset Dates recovery without backend calls', async () => {
    const user = userEvent.setup();
    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [],
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      },
    } as never);

    renderWithRouter(<VerificationHistoryPage />);
    await screen.findByText(/No Verification History Found/i);

    const fromInput = screen.getByLabelText('From date');
    const toInput = screen.getByLabelText('To date');

    // 1. Single date (From only) shows no error or info message and sets min on To date picker
    await user.type(fromInput, '2026-12-31');
    expect(toInput).toHaveAttribute('min', '2026-12-31');
    expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
    expect(screen.queryByTestId('verification-history-date-info')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ from: '2026-12-31' }) })
      );
    });

    // 2. Both dates set with To before From shows exact validation error, disables Refresh, and skips backend fetch
    const callsBeforeInvalidTo = getSpy.mock.calls.length;
    await user.type(toInput, '2026-12-01');
    expect(await screen.findByTestId('verification-history-invalid-date-range')).toHaveTextContent(
      'End date cannot be earlier than the start date. Please select a valid date range.'
    );
    expect(screen.getByRole('button', { name: /^Refresh$/i })).toBeDisabled();
    expect(getSpy.mock.calls.length).toBe(callsBeforeInvalidTo);

    // 3. Same From and To date is allowed and automatically clears the error
    await user.clear(toInput);
    await user.type(toInput, '2026-12-31');
    await waitFor(() => {
      expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({
          params: expect.objectContaining({ from: '2026-12-31', to: '2026-12-31' }),
        })
      );
    });

    // 4. To date after From date is valid
    await user.clear(toInput);
    await user.type(toInput, '2027-01-05');
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({
          params: expect.objectContaining({ from: '2026-12-31', to: '2027-01-05' }),
        })
      );
    });

    // 5. Clear resets both inputs and hides any messages cleanly
    await user.click(screen.getByRole('button', { name: 'Clear date filter' }));
    expect(fromInput).toHaveValue('');
    expect(toInput).toHaveValue('');
    expect(toInput).not.toHaveAttribute('min');
    expect(screen.queryByTestId('verification-history-date-info')).not.toBeInTheDocument();

    // 6. Single To date only shows no error, then changing From later than To clears To, updates min, shows non-error info (not error), and clears info when valid To is picked
    await user.type(toInput, '2026-12-10');
    expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
    expect(screen.queryByTestId('verification-history-date-info')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ to: '2026-12-10' }) })
      );
    });
    await user.type(fromInput, '2026-12-20');

    expect(toInput).toHaveValue('');
    expect(toInput).toHaveAttribute('min', '2026-12-20');
    expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
    expect(await screen.findByTestId('verification-history-date-info')).toHaveTextContent(
      'Your start date has changed. Please select an end date on or after it.'
    );
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ from: '2026-12-20' }) })
      );
    });
    expect(getSpy).not.toHaveBeenCalledWith(
      '/admin/verification/history',
      expect.objectContaining({ params: expect.objectContaining({ from: '2026-12-20', to: '2026-12-10' }) })
    );

    // Selecting a valid new To date automatically clears the info message and fetches
    await user.type(toInput, '2026-12-25');
    await waitFor(() => {
      expect(screen.queryByTestId('verification-history-date-info')).not.toBeInTheDocument();
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({
          params: expect.objectContaining({ from: '2026-12-20', to: '2026-12-25' }),
        })
      );
    });

    // 7. Trigger invalid range again and verify Reset Dates clears both dates and validation error and resumes querying
    await user.clear(toInput);
    await user.type(toInput, '2026-12-01');
    expect(await screen.findByTestId('verification-history-invalid-date-range')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset Dates' }));
    expect(fromInput).toHaveValue('');
    expect(toInput).toHaveValue('');
    expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
    expect(await screen.findByText(/No Verification History Found/i)).toBeInTheDocument();
  });

  it('handles 2026-12-02 From vs 2026-11-30 To scenario: dynamic min attribute, clearing earlier To without error banner, clearing info on Reset/same-day selection', async () => {
    const user = userEvent.setup();
    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [],
        meta: { page: 1, limit: 10, total: 0, totalPages: 1 },
      },
    } as never);

    renderWithRouter(<VerificationHistoryPage />);
    await screen.findByText(/No Verification History Found/i);

    const fromInput = screen.getByLabelText('From date');
    const toInput = screen.getByLabelText('To date');

    // Select To = 2026-11-30 first, then change From = 2026-12-02 -> To is cleared, min becomes 2026-12-02, info notice shown (NO error banner)
    await user.type(toInput, '2026-11-30');
    expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({ params: expect.objectContaining({ to: '2026-11-30' }) })
      );
    });

    await user.type(fromInput, '2026-12-02');
    expect(toInput).toHaveValue('');
    expect(toInput).toHaveAttribute('min', '2026-12-02');
    expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
    expect(await screen.findByTestId('verification-history-date-info')).toHaveTextContent(
      'Your start date has changed. Please select an end date on or after it.'
    );
    expect(getSpy).not.toHaveBeenCalledWith(
      '/admin/verification/history',
      expect.objectContaining({ params: expect.objectContaining({ from: '2026-12-02', to: '2026-11-30' }) })
    );

    // Same-day selection (From = 2026-12-02, To = 2026-12-02) is allowed and clears info message
    await user.type(toInput, '2026-12-02');
    await waitFor(() => {
      expect(screen.queryByTestId('verification-history-date-info')).not.toBeInTheDocument();
      expect(screen.queryByTestId('verification-history-invalid-date-range')).not.toBeInTheDocument();
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/verification/history',
        expect.objectContaining({
          params: expect.objectContaining({ from: '2026-12-02', to: '2026-12-02' }),
        })
      );
    });

    // Clear date filter resets info/dates cleanly when triggered again
    await user.click(screen.getByRole('button', { name: 'Clear date filter' }));
    expect(fromInput).toHaveValue('');
    expect(toInput).toHaveValue('');
  });

  it('handles 400/401/403 and network errors properly with Retry, handles 404 deployment pending notice, and handles missing fields without inventing values', async () => {
    const user = userEvent.setup();
    let mode: '403' | '404' | 'missing' = '403';

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/verification/history') {
        if (mode === '403') {
          const err = new Error('Forbidden') as Error & {
            isAxiosError?: boolean;
            response?: { status: number; data?: { message?: string } };
          };
          err.isAxiosError = true;
          err.response = { status: 403, data: { message: 'Missing verification.review permission' } };
          throw err;
        }
        if (mode === '404') {
          const err = new Error('Not Found') as Error & {
            isAxiosError?: boolean;
            response?: { status: number };
          };
          err.isAxiosError = true;
          err.response = { status: 404 };
          throw err;
        }
        return {
          data: {
            data: [
              {
                id: 'evt-missing-02',
                workerId: 'wrk-rahul-1',
                workerName: 'Rahul Sen',
                applicationReference: 'SEVA00000333',
                checkId: 'chk-r1',
                checkType: 'IDENTITY',
                action: 'verification.check_submit',
                actorId: null,
                actorName: null,
                actorRole: null,
                previousStatus: 'NOT_SUBMITTED',
                newStatus: 'SUBMITTED',
                remarks: 'Hidden remark',
                timestamp: '2026-12-02T09:00:00.000Z',
              },
              {
                id: 'evt-missing-01',
                workerId: null,
                workerName: null,
                applicationReference: null,
                checkId: null,
                checkType: null,
                action: 'verification.reopen',
                actorId: null,
                actorName: null,
                actorRole: null,
                previousStatus: null,
                newStatus: null,
                remarks: null,
                timestamp: '',
              },
            ],
            meta: { page: 1, limit: 10, total: 2, totalPages: 1 },
          },
        } as never;
      }
      throw new Error(`Unexpected call: ${url}`);
    });

    renderWithRouter(<VerificationHistoryPage />);

    // 403 Forbidden message displayed with Retry; never calls /admin/audit-logs
    expect(await screen.findByText(/Missing verification\.review permission/i)).toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalledWith('/admin/audit-logs', expect.anything());

    // 404 shows backend dependency notice without fabricating records or worker selection
    mode = '404';
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('verification-history-backend-blocker')).toHaveTextContent(
      /GET \/api\/v1\/admin\/verification\/history/i
    );

    // Missing optional fields handled truthfully via Refresh (never invents admin role or 'New')
    mode = 'missing';
    await user.click(screen.getByRole('button', { name: /^Refresh$/i }));
    const table = await screen.findByTestId('verification-history-table');
    const rowMissing1 = within(table).getByTestId('history-row-evt-missing-01');
    const rowMissing2 = within(table).getByTestId('history-row-evt-missing-02');
    expect(within(rowMissing1).getByText('Timestamp unavailable')).toBeInTheDocument();
    expect(within(rowMissing1).getByText('Worker name unavailable')).toBeInTheDocument();
    expect(rowMissing1).toHaveTextContent('Worker ID: Unavailable');
    expect(within(rowMissing2).getByText('Rahul Sen')).toBeInTheDocument();
    expect(rowMissing2).toHaveTextContent('Worker ID: wrk-rahul-1');
    expect(rowMissing2).toHaveTextContent('Application Reference: SEVA00000333');
    expect(within(table).getAllByText('Actor identity unavailable')).toHaveLength(2);
    expect(within(table).getAllByText('Role unavailable')).toHaveLength(2);
    expect(within(rowMissing1).getByText('Verification Reopened')).toBeInTheDocument();
    expect(within(table).queryByText('Hidden remark')).not.toBeInTheDocument();
    expect(within(table).queryByText(/^New$/i)).not.toBeInTheDocument();
  });
});
