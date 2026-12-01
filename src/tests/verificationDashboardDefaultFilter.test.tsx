import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier } from '../features/verification/domain/types';

const mockDossiers: VerificationDossier[] = [
  {
    id: 'dossier-pending-1',
    workerId: 'wrk-001',
    applicationId: 'SEVA00000001',
    workerName: 'Sunita Devi',
    category: 'House Maid',
    locality: 'Kondapur',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-20T10:00:00Z',
    status: 'PENDING_REVIEW',
    preCheckOtpVerified: true,
    checks: {},
    submittedDocuments: [],
  },
  {
    id: 'dossier-in-review-1',
    workerId: 'wrk-002',
    applicationId: 'SEVA00000002',
    workerName: 'Rajesh Kumar',
    category: 'Driver',
    locality: 'Madhapur',
    experienceYears: 6,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-19T10:00:00Z',
    status: 'IN_REVIEW',
    preCheckOtpVerified: true,
    checks: {},
    submittedDocuments: [],
  },
  {
    id: 'dossier-approved-1',
    workerId: 'wrk-003',
    applicationId: 'SEVA00000003',
    workerName: 'Lakshmi Bai',
    category: 'Cook',
    locality: 'Gachibowli',
    experienceYears: 8,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-18T10:00:00Z',
    status: 'APPROVED',
    preCheckOtpVerified: true,
    checks: {},
    submittedDocuments: [],
  },
  {
    id: 'dossier-recheck-1',
    workerId: 'wrk-004',
    applicationId: 'SEVA00000004',
    workerName: 'Ramesh Yadav',
    category: 'Driver',
    locality: 'Banjara Hills',
    experienceYears: 5,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-17T10:00:00Z',
    status: 'RECHECK_DUE',
    preCheckOtpVerified: true,
    checks: {},
    submittedDocuments: [],
  },
  {
    id: 'dossier-rejected-1',
    workerId: 'wrk-005',
    applicationId: 'SEVA00000005',
    workerName: 'Anita Sharma',
    category: 'Babysitter',
    locality: 'Hitec City',
    experienceYears: 3,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-16T10:00:00Z',
    status: 'REJECTED',
    preCheckOtpVerified: true,
    checks: {},
    submittedDocuments: [],
  },
];

function renderWithProviders(initialRoute: string = '/verification') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <Routes>
          <Route path="/verification" element={<VerificationQueuePage viewMode="all" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Verification Dashboard Status Filter Defaults & Interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
        ],
      },
      accessToken: 'test-token',
      isAuthenticated: true,
    });
  });

  it('1. Opening /verification selects All filter by default', async () => {
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: mockDossiers,
      totalCount: 5,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders('/verification');

    // Verification queue request should be made with status: 'ALL'
    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'ALL',
        })
      );
    });

    // The All button should have the active background style (brand-600)
    const allButton = await screen.findByRole('button', { name: /^All$/i });
    expect(allButton).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });

    // The Pending button should NOT have the active background style
    const pendingButton = screen.getByRole('button', { name: /^Pending$/i });
    expect(pendingButton).not.toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
  });

  it('2. All records are displayed initially on /verification load', async () => {
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: mockDossiers,
      totalCount: 5,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders('/verification');

    // All 5 worker records across different statuses should be present
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    expect(screen.getByText('Rajesh Kumar')).toBeInTheDocument();
    expect(screen.getByText('Lakshmi Bai')).toBeInTheDocument();
    expect(screen.getByText('Ramesh Yadav')).toBeInTheDocument();
    expect(screen.getByText('Anita Sharma')).toBeInTheDocument();

    // Table header displays total count of all records
    expect(screen.getByText(/Worker Verification Queue \(5\)/i)).toBeInTheDocument();
  });

  it('3. Selecting Pending displays only pending records', async () => {
    const user = userEvent.setup();
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
      if (criteria?.status === 'PENDING_REVIEW') {
        const pendingItems = mockDossiers.filter((d) => d.status === 'PENDING_REVIEW');
        return {
          items: pendingItems,
          totalCount: pendingItems.length,
          page: 1,
          pageSize: 10,
          totalPages: 1,
        };
      }
      return {
        items: mockDossiers,
        totalCount: mockDossiers.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      };
    });

    renderWithProviders('/verification');
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    const pendingButton = screen.getByRole('button', { name: /^Pending$/i });
    await user.click(pendingButton);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'PENDING_REVIEW',
        })
      );
    });

    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    expect(screen.queryByText('Rajesh Kumar')).not.toBeInTheDocument();
    expect(screen.queryByText('Lakshmi Bai')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pending$/i })).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
  });

  it('4. Selecting In Review displays only in-review records', async () => {
    const user = userEvent.setup();
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
      if (criteria?.status === 'IN_REVIEW') {
        const inReviewItems = mockDossiers.filter((d) => d.status === 'IN_REVIEW');
        return {
          items: inReviewItems,
          totalCount: inReviewItems.length,
          page: 1,
          pageSize: 10,
          totalPages: 1,
        };
      }
      return {
        items: mockDossiers,
        totalCount: mockDossiers.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      };
    });

    renderWithProviders('/verification');
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    const inReviewButton = screen.getByRole('button', { name: /^In Review$/i });
    await user.click(inReviewButton);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'IN_REVIEW',
        })
      );
    });

    expect(await screen.findByText('Rajesh Kumar')).toBeInTheDocument();
    expect(screen.queryByText('Sunita Devi')).not.toBeInTheDocument();
    expect(screen.queryByText('Lakshmi Bai')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^In Review$/i })).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
  });

  it('5. Selecting Approved displays only approved records', async () => {
    const user = userEvent.setup();
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
      if (criteria?.status === 'APPROVED') {
        const approvedItems = mockDossiers.filter((d) => d.status === 'APPROVED');
        return {
          items: approvedItems,
          totalCount: approvedItems.length,
          page: 1,
          pageSize: 10,
          totalPages: 1,
        };
      }
      return {
        items: mockDossiers,
        totalCount: mockDossiers.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      };
    });

    renderWithProviders('/verification');
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    const approvedButton = screen.getByRole('button', { name: /^Approved$/i });
    await user.click(approvedButton);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'APPROVED',
        })
      );
    });

    expect(await screen.findByText('Lakshmi Bai')).toBeInTheDocument();
    expect(screen.queryByText('Sunita Devi')).not.toBeInTheDocument();
    expect(screen.queryByText('Rajesh Kumar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Approved$/i })).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
  });

  it('6. Re-Check Due and Rejected filters work correctly', async () => {
    const user = userEvent.setup();
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
      if (criteria?.status === 'RECHECK_DUE') {
        const items = mockDossiers.filter((d) => d.status === 'RECHECK_DUE');
        return { items, totalCount: items.length, page: 1, pageSize: 10, totalPages: 1 };
      }
      if (criteria?.status === 'REJECTED') {
        const items = mockDossiers.filter((d) => d.status === 'REJECTED');
        return { items, totalCount: items.length, page: 1, pageSize: 10, totalPages: 1 };
      }
      return { items: mockDossiers, totalCount: mockDossiers.length, page: 1, pageSize: 10, totalPages: 1 };
    });

    renderWithProviders('/verification');
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    // Click Re-Check Due
    const recheckBtn = screen.getByRole('button', { name: /^Re-Check Due$/i });
    await user.click(recheckBtn);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'RECHECK_DUE' }));
    });
    expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
    expect(screen.queryByText('Sunita Devi')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Re-Check Due$/i })).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });

    // Click Rejected
    const rejectedBtn = screen.getByRole('button', { name: /^Rejected$/i });
    await user.click(rejectedBtn);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'REJECTED' }));
    });
    expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();
    expect(screen.queryByText('Ramesh Yadav')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Rejected$/i })).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
  });

  it('7. Refreshing or switching back to All restores full queue without selecting Pending', async () => {
    const user = userEvent.setup();
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
      if (criteria?.status === 'PENDING_REVIEW') {
        const items = mockDossiers.filter((d) => d.status === 'PENDING_REVIEW');
        return { items, totalCount: items.length, page: 1, pageSize: 10, totalPages: 1 };
      }
      return { items: mockDossiers, totalCount: mockDossiers.length, page: 1, pageSize: 10, totalPages: 1 };
    });

    renderWithProviders('/verification');
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    // Select Pending first
    const pendingButton = screen.getByRole('button', { name: /^Pending$/i });
    await user.click(pendingButton);
    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING_REVIEW' }));
    });
    expect(screen.queryByText('Rajesh Kumar')).not.toBeInTheDocument();

    // Now click All to return to the full queue
    const allButton = screen.getByRole('button', { name: /^All$/i });
    await user.click(allButton);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'ALL' }));
    });

    expect(await screen.findByText('Rajesh Kumar')).toBeInTheDocument();
    expect(screen.getByText('Lakshmi Bai')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^All$/i })).toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
    expect(screen.getByRole('button', { name: /^Pending$/i })).not.toHaveStyle({ backgroundColor: 'var(--color-brand-600)' });
  });
});
