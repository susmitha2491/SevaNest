import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { VerificationDossier } from '../features/verification/domain/types';

const LocationTracker: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location-tracker">{location.pathname}{location.search}</div>;
};

describe('BUG 004 — "View Worker Record" navigates in same tab', () => {
  let queryClient: QueryClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let windowOpenSpy: any;

  beforeEach(() => {
    vi.clearAllMocks();
    windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    });
  });

  afterEach(() => {
    windowOpenSpy.mockRestore();
  });

  const mockDossier: VerificationDossier = {
    id: 'dossier-001',
    workerId: 'worker-abc-123',
    workerName: 'Sunita Sharma',
    category: 'Cook',
    locality: 'Madhapur, Hyderabad',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    preCheckOtpVerified: true,
    submissionTime: '2026-03-20T10:00:00Z',
    status: 'IN_REVIEW',
    applicationId: 'SEVA00000042',
    checks: {},
    submittedDocuments: [],
  };

  it('navigates to /workers?workerId=... in the same tab when "View Worker Record" is clicked and never calls window.open', async () => {
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(mockDossier);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/verification?workerId=worker-abc-123']}>
          <LocationTracker />
          <Routes>
            <Route
              path="/verification"
              element={
                <WorkerVerificationReviewModal
                  dossierId={mockDossier.workerId}
                  initialDossier={mockDossier}
                  onClose={vi.fn()}
                />
              }
            />
            <Route path="/workers" element={<div data-testid="workers-page">Workers Management Page</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Initial state check
    expect(screen.getByTestId('location-tracker')).toHaveTextContent('/verification?workerId=worker-abc-123');

    // Locate "View Worker Record" button
    const viewRecordBtn = await screen.findByRole('button', {
      name: /Inspect Worker Profile — View Worker Record/i,
    });
    expect(viewRecordBtn).toBeInTheDocument();
    expect(viewRecordBtn.textContent?.trim()).toBe('View Worker Record');
    expect(viewRecordBtn).toHaveAttribute('title', 'Inspect Worker Profile');

    // Click "View Worker Record"
    fireEvent.click(viewRecordBtn);

    // 1. window.open MUST NOT be called (proves it does not open a new tab)
    expect(windowOpenSpy).not.toHaveBeenCalled();

    // 2. Navigation occurs in the same tab / current router context
    await waitFor(() => {
      expect(screen.getByTestId('location-tracker')).toHaveTextContent('/workers?workerId=worker-abc-123');
    });
    expect(screen.getByTestId('workers-page')).toBeInTheDocument();
  });

  it('renders gracefully with fallback when outside router context without throwing an error', async () => {
    const assignSpy = vi.fn();
    // Stub window.location.assign if configurable
    const originalLocation = window.location;
    try {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...originalLocation, assign: assignSpy },
      });

      render(
        <QueryClientProvider client={queryClient}>
          <WorkerVerificationReviewModal
            dossierId={mockDossier.workerId}
            initialDossier={mockDossier}
            onClose={vi.fn()}
          />
        </QueryClientProvider>
      );

      const viewRecordBtn = await screen.findByRole('button', {
        name: /Inspect Worker Profile — View Worker Record/i,
      });
      expect(viewRecordBtn).toBeInTheDocument();

      fireEvent.click(viewRecordBtn);

      expect(windowOpenSpy).not.toHaveBeenCalled();
      expect(assignSpy).toHaveBeenCalledWith('/workers?workerId=worker-abc-123');
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
