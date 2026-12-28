import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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

    // The status dropdown should default to ALL ("Verification: All") and old pill buttons should be absent
    const statusSelect = await screen.findByTestId('verification-status-filter');
    expect(statusSelect).toHaveValue('ALL');
    expect(screen.queryByRole('button', { name: /^All$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pending$/i })).not.toBeInTheDocument();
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

    const statusSelect = screen.getByTestId('verification-status-filter');
    await user.selectOptions(statusSelect, 'PENDING_REVIEW');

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
    expect(screen.getByTestId('verification-status-filter')).toHaveValue('PENDING_REVIEW');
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

    const statusSelect = screen.getByTestId('verification-status-filter');
    await user.selectOptions(statusSelect, 'IN_REVIEW');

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
    expect(screen.getByTestId('verification-status-filter')).toHaveValue('IN_REVIEW');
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

    const statusSelect = screen.getByTestId('verification-status-filter');
    await user.selectOptions(statusSelect, 'APPROVED');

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
    expect(screen.getByTestId('verification-status-filter')).toHaveValue('APPROVED');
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

    // Select Re-Check Due
    const statusSelect = screen.getByTestId('verification-status-filter');
    await user.selectOptions(statusSelect, 'RECHECK_DUE');

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'RECHECK_DUE' }));
    });
    expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
    expect(screen.queryByText('Sunita Devi')).not.toBeInTheDocument();
    expect(screen.getByTestId('verification-status-filter')).toHaveValue('RECHECK_DUE');

    // Select Rejected
    await user.selectOptions(statusSelect, 'REJECTED');

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'REJECTED' }));
    });
    expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();
    expect(screen.queryByText('Ramesh Yadav')).not.toBeInTheDocument();
    expect(screen.getByTestId('verification-status-filter')).toHaveValue('REJECTED');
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
    const statusSelect = screen.getByTestId('verification-status-filter');
    await user.selectOptions(statusSelect, 'PENDING_REVIEW');
    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING_REVIEW' }));
    });
    expect(screen.queryByText('Rajesh Kumar')).not.toBeInTheDocument();

    // Now select All to return to the full queue
    await user.selectOptions(statusSelect, 'ALL');

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'ALL' }));
    });

    expect(await screen.findByText('Rajesh Kumar')).toBeInTheDocument();
    expect(screen.getByText('Lakshmi Bai')).toBeInTheDocument();
    expect(screen.getByTestId('verification-status-filter')).toHaveValue('ALL');
  });

  it('8. Verification status dropdown displays Verification: All by default, prefixes selected status, preserves options, and restores Verification: All on reset', async () => {
    const user = userEvent.setup();
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
      if (criteria?.status && criteria.status !== 'ALL') {
        const items = mockDossiers.filter((d) => d.status === criteria.status);
        return { items, totalCount: items.length, page: 1, pageSize: 10, totalPages: 1 };
      }
      return { items: mockDossiers, totalCount: mockDossiers.length, page: 1, pageSize: 10, totalPages: 1 };
    });

    renderWithProviders('/verification');
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    const statusSelect = screen.getByTestId('verification-status-filter');
    const statusDropdownWrapper = statusSelect.parentElement!;
    const statusTrigger = statusDropdownWrapper.querySelector('button.custom-select-trigger')!;
    expect(statusTrigger).toBeTruthy();

    // Default trigger displays "Verification: All" while Service Categories stays untouched
    expect(statusTrigger).toHaveTextContent('Verification: All');
    const categoryTrigger = screen
      .getByLabelText('Filter by category', { selector: 'select' })
      .parentElement!.querySelector('button.custom-select-trigger')!;
    expect(categoryTrigger).toHaveTextContent('All Service Categories');

    // Selecting Pending filters queue and updates trigger display cleanly
    await user.selectOptions(statusSelect, 'PENDING_REVIEW');
    await waitFor(() => {
      expect(statusTrigger).toHaveTextContent('Verification: Pending');
      expect(screen.queryByText('Rajesh Kumar')).not.toBeInTheDocument();
    });

    // Clicking dropdown trigger preserves unmodified option labels inside listbox
    await user.click(statusTrigger);
    const listbox = await screen.findByRole('listbox', { name: /Filter by verification status/i });
    const optionTexts = within(listbox)
      .getAllByRole('option')
      .map((el) => el.textContent?.trim());
    expect(optionTexts).toEqual([
      'All',
      'Pending',
      'In Review',
      'Re-Check Due',
      'Corrections Required',
      'Rejected',
      'Approved',
    ]);

    // Selecting In Review from listbox updates filter & display label
    await user.click(within(listbox).getByRole('option', { name: 'In Review' }));
    await waitFor(() => {
      expect(statusSelect).toHaveValue('IN_REVIEW');
      expect(statusTrigger).toHaveTextContent('Verification: In Review');
    });

    // Resetting filters restores "Verification: All" and full queue
    await user.click(screen.getByTestId('verification-reset-filters'));
    await waitFor(() => {
      expect(statusSelect).toHaveValue('ALL');
      expect(statusTrigger).toHaveTextContent('Verification: All');
      expect(screen.getByText('Sunita Devi')).toBeInTheDocument();
    });
  });
});
