import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CandidateMatchingModal } from '../features/bookings/presentation/CandidateMatchingModal';
import {
  bookingRepository,
  RealBookingRepository,
} from '../features/bookings/data/bookingRepository';
import { BookingDetail, CandidateMatch, IBookingRepository } from '../features/bookings/domain/types';
import { httpClient } from '../core/api/httpClient';
import { ValidationError } from '../core/errors/DomainError';
import { useAuthStore } from '../core/auth/authStore';

const TARGET_BOOKING_ID = '0a492273-5faa-4035-bb70-0b43269b6e42';

function renderMatchingModal(booking: BookingDetail, onTrialScheduled = vi.fn()) {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter>
        <CandidateMatchingModal
          booking={booking}
          isOpen={true}
          onClose={vi.fn()}
          onTrialScheduled={onTrialScheduled}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function makeTargetBooking(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return {
    id: TARGET_BOOKING_ID,
    customerId: '01a1ab4e-b7fb-72a0-a33c-5d193ff95603',
    customerName: 'Ramesh Rao',
    customerPhoneMasked: '+91 98*** **111',
    customerLocality: 'Madhapur',
    areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
    serviceCategory: 'House Maid',
    categoryCode: 'HOUSE_MAID',
    engagementType: 'PART_TIME',
    engagement: 'PART_TIME',
    timingShift: '16:30 - 17:30',
    availableFrom: '16:30',
    availableTo: '17:30',
    salaryBudgetMax: 12000,
    status: 'REQUESTED',
    createdAt: '2026-11-05T11:07:00.832Z',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
    ...overrides,
  };
}

const SAMPLE_CANDIDATES: CandidateMatch[] = [
  {
    workerId: '01a11ef1-66c8-7703-a9b6-4e54bd93cafc',
    workerName: 'Sarojini Kolla',
    category: 'House Maid',
    locality: 'Madhapur',
    experienceMonths: 60,
    experienceYears: 5,
    isFullyVerified: true,
    languages: ['hi', 'te'],
  },
  {
    workerId: '01a11ef1-f281-77ef-8f1a-3befc7930a59',
    workerName: 'Zainab Sultana',
    category: 'House Maid',
    locality: 'Madhapur',
    experienceMonths: 30,
    experienceYears: 2,
    isFullyVerified: true,
    languages: ['hi', 'te', 'ur'],
  },
  {
    workerId: 'w-exact-25',
    workerName: 'Anita Verma',
    category: 'House Maid',
    locality: 'Madhapur',
    experienceMonths: 25,
    experienceYears: 2,
    isFullyVerified: true,
    languages: ['hi'],
  },
  {
    workerId: '01a11ef2-1f9d-765e-aad0-74a7f26e7424',
    workerName: 'Mercy Dsouza',
    category: 'House Maid',
    locality: 'Madhapur',
    experienceMonths: 18,
    experienceYears: 1,
    isFullyVerified: true,
    languages: ['en', 'hi', 'te'],
  },
];

describe('Candidate Worker Matching Wizard — Min Experience Filtering & Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it('filters candidates at 25 months (excludes <25m, keeps =25m and >25m), supports 61 months, and restores on blank', async () => {
    const user = userEvent.setup();
    vi.spyOn(bookingRepository, 'getCandidateSuggestions').mockResolvedValue(SAMPLE_CANDIDATES);
    const matchSpy = vi
      .spyOn(bookingRepository as Required<IBookingRepository>, 'matchCandidates')
      .mockImplementation(async (req) => {
        const minM = req.minExperienceMonths ?? 0;
        return SAMPLE_CANDIDATES.filter((c) => (c.experienceMonths ?? 0) >= minM);
      });

    renderMatchingModal(makeTargetBooking());

    // Blank optional filter -> all 4 candidates shown
    expect(await screen.findByText('Mercy Dsouza')).toBeInTheDocument();
    expect(screen.getByText('Sarojini Kolla')).toBeInTheDocument();
    expect(screen.getByText('Zainab Sultana')).toBeInTheDocument();
    expect(screen.getByText('Anita Verma')).toBeInTheDocument();
    expect(screen.getByText(/Available Verified Candidate Matches \(4\)/i)).toBeInTheDocument();

    const expInput = screen.getByLabelText(/Min Experience \(Months\)/i);

    // 25 months -> keeps 60m, 30m, 25m; excludes 18m
    await user.type(expInput, '25');
    await waitFor(() => {
      expect(matchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'HOUSE_MAID',
          areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
          engagement: 'PART_TIME',
          availableFrom: '16:30',
          availableTo: '17:30',
          minExperienceMonths: 25,
        })
      );
      expect(screen.getByText(/Available Verified Candidate Matches \(3\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Sarojini Kolla')).toBeInTheDocument();
    expect(screen.getByText('Zainab Sultana')).toBeInTheDocument();
    expect(screen.getByText('Anita Verma')).toBeInTheDocument();
    expect(screen.queryByText('Mercy Dsouza')).not.toBeInTheDocument();

    // 61 months -> accepted without resetting/capping; returns 0 candidates
    await user.clear(expInput);
    await user.type(expInput, '61');
    await waitFor(() => {
      expect(matchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ minExperienceMonths: 61 })
      );
      expect(screen.getByText(/No Available Verified Candidates Found/i)).toBeInTheDocument();
    });
    expect(expInput).toHaveValue(61);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Clearing back to blank -> restores optional-filter behaviour with all 4 candidates
    await user.clear(expInput);
    await waitFor(() => {
      expect(screen.getByText(/Available Verified Candidate Matches \(4\)/i)).toBeInTheDocument();
      expect(screen.getByText('Mercy Dsouza')).toBeInTheDocument();
    });
  });

  it('rejects negative, zero, and decimal values inline without calling matching APIs or allowing assignment mutations', async () => {
    const user = userEvent.setup();
    vi.spyOn(bookingRepository, 'getCandidateSuggestions').mockResolvedValue(SAMPLE_CANDIDATES);
    const matchSpy = vi
      .spyOn(bookingRepository as Required<IBookingRepository>, 'matchCandidates')
      .mockResolvedValue(SAMPLE_CANDIDATES);
    const assignSpy = vi
      .spyOn(bookingRepository as Required<IBookingRepository>, 'assignMatchedWorker')
      .mockResolvedValue();
    const scheduleSpy = vi.spyOn(bookingRepository, 'scheduleTrial').mockResolvedValue();

    renderMatchingModal(makeTargetBooking());

    // Select an 18-month candidate first, then enter invalid inputs
    await user.click(await screen.findByText('Mercy Dsouza'));
    const assignBtn = screen.getByRole('button', { name: /Assign Matched Worker/i });
    const scheduleBtn = screen.getByRole('button', { name: /Confirm Trial Schedule/i });
    expect(assignBtn).toBeEnabled();
    expect(scheduleBtn).toBeEnabled();

    const expInput = screen.getByLabelText(/Min Experience \(Months\)/i);

    // Negative value (-1)
    fireEvent.change(expInput, { target: { value: '-1' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Minimum experience must be at least 1 month/i);
    expect(matchSpy).not.toHaveBeenCalled();
    expect(assignBtn).toBeDisabled();
    expect(scheduleBtn).toBeDisabled();

    // Zero (0)
    fireEvent.change(expInput, { target: { value: '0' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Minimum experience must be at least 1 month/i);
    expect(matchSpy).not.toHaveBeenCalled();
    expect(assignBtn).toBeDisabled();
    expect(scheduleBtn).toBeDisabled();

    // Decimal (25.5)
    fireEvent.change(expInput, { target: { value: '25.5' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/whole number of months/i);
    expect(matchSpy).not.toHaveBeenCalled();
    expect(assignBtn).toBeDisabled();
    expect(scheduleBtn).toBeDisabled();

    await user.click(assignBtn);
    await user.click(scheduleBtn);
    expect(assignSpy).not.toHaveBeenCalled();
    expect(scheduleSpy).not.toHaveBeenCalled();
  });

  it('clears an already-selected candidate when raising Min Experience excludes them, and allows assigning eligible candidates', async () => {
    const user = userEvent.setup();
    vi.spyOn(bookingRepository, 'getCandidateSuggestions').mockResolvedValue(SAMPLE_CANDIDATES);
    vi.spyOn(bookingRepository as Required<IBookingRepository>, 'matchCandidates').mockImplementation(
      async (req) => SAMPLE_CANDIDATES.filter((c) => (c.experienceMonths ?? 0) >= (req.minExperienceMonths ?? 0))
    );
    const assignSpy = vi
      .spyOn(bookingRepository as Required<IBookingRepository>, 'assignMatchedWorker')
      .mockResolvedValue();

    renderMatchingModal(makeTargetBooking());

    // Select 18-month candidate Mercy Dsouza
    await user.click(await screen.findByText('Mercy Dsouza'));
    expect(screen.getByText(/Coordinate Interview \/ Trial with Mercy Dsouza/i)).toBeInTheDocument();

    // Raise threshold to 25 -> Mercy Dsouza excluded, stale selection cleared
    const expInput = screen.getByLabelText(/Min Experience \(Months\)/i);
    await user.type(expInput, '25');

    await waitFor(() => {
      expect(screen.queryByText('Mercy Dsouza')).not.toBeInTheDocument();
      expect(screen.queryByText(/Coordinate Interview \/ Trial/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Assign Matched Worker/i })).toBeDisabled();
    });

    // Select eligible 60-month candidate Sarojini Kolla and assign successfully
    await user.click(screen.getByText('Sarojini Kolla'));
    await user.click(screen.getByRole('button', { name: /Assign Matched Worker/i }));
    await waitFor(() => {
      expect(assignSpy).toHaveBeenCalledWith(TARGET_BOOKING_ID, '01a11ef1-66c8-7703-a9b6-4e54bd93cafc', undefined);
    });
  });

  it('forwards valid minExperienceMonths in RealBookingRepository.matchCandidates, preserves ranking order, and blocks invalid values before API call', async () => {
    const repo = new RealBookingRepository();
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({
      data: {
        data: [
          {
            workerId: '01a11ef1-66c8-7703-a9b6-4e54bd93cafc',
            userId: 'u-1',
            name: 'Sarojini Kolla',
            experienceMonths: 60,
            categories: [{ code: 'HOUSE_MAID', name: 'House Maid' }],
            languages: ['hi', 'te'],
            serviceAreas: [{ id: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca', name: 'Madhapur' }],
            engagementPreference: 'PART_TIME',
          },
          {
            workerId: '01a11ef1-f281-77ef-8f1a-3befc7930a59',
            userId: 'u-2',
            name: 'Zainab Sultana',
            experienceMonths: 30,
            categories: [{ code: 'HOUSE_MAID', name: 'House Maid' }],
            languages: ['hi', 'te', 'ur'],
            serviceAreas: [{ id: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca', name: 'Madhapur' }],
            engagementPreference: 'PART_TIME',
          },
          {
            workerId: '01a11ef2-1f9d-765e-aad0-74a7f26e7424',
            userId: 'u-3',
            name: 'Mercy Dsouza',
            experienceMonths: 18,
            categories: [{ code: 'HOUSE_MAID', name: 'House Maid' }],
            languages: ['en', 'hi', 'te'],
            serviceAreas: [{ id: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca', name: 'Madhapur' }],
            engagementPreference: 'PART_TIME',
          },
        ],
        meta: { page: 1, limit: 20, total: 3 },
      },
    } as never);

    // Invalid inputs throw ValidationError without calling httpClient.post
    await expect(
      repo.matchCandidates({
        category: 'HOUSE_MAID',
        areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
        engagement: 'PART_TIME',
        availableFrom: '16:30',
        availableTo: '17:30',
        minExperienceMonths: 0,
      })
    ).rejects.toThrow(ValidationError);
    await expect(
      repo.matchCandidates({
        category: 'HOUSE_MAID',
        areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
        engagement: 'PART_TIME',
        availableFrom: '16:30',
        availableTo: '17:30',
        minExperienceMonths: -2,
      })
    ).rejects.toThrow(ValidationError);
    await expect(
      repo.matchCandidates({
        category: 'HOUSE_MAID',
        areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
        engagement: 'PART_TIME',
        availableFrom: '16:30',
        availableTo: '17:30',
        minExperienceMonths: 25.5,
      })
    ).rejects.toThrow(ValidationError);
    expect(postSpy).not.toHaveBeenCalled();

    // Valid minExperienceMonths (25) forwards to API and strictly filters <= 24m while preserving order
    const matches = await repo.matchCandidates({
      category: 'HOUSE_MAID',
      areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
      engagement: 'PART_TIME',
      availableFrom: '16:30',
      availableTo: '17:30',
      language: 'Telugu',
      minExperienceMonths: 25,
    });

    expect(postSpy).toHaveBeenCalledWith(
      '/admin/matching/candidates',
      expect.objectContaining({
        category: 'HOUSE_MAID',
        areaId: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
        engagement: 'PART_TIME',
        availableFrom: '16:30',
        availableTo: '17:30',
        minExperienceMonths: 25,
      })
    );
    expect(matches.map((m) => m.workerName)).toEqual(['Sarojini Kolla', 'Zainab Sultana']);
  });
});
