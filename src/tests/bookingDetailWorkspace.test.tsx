import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import { BookingDetail } from '../features/bookings/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { customerRepository } from '../features/customers/data/customerRepository';
import { workerRepository } from '../features/workers/data/workerRepository';

function renderWithProviders(ui: React.ReactElement) {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

const mockFullBooking: BookingDetail = {
  id: 'B-90210',
  customerId: 'C-7701',
  customerUserId: 'USR-CUST-7701',
  customerName: 'Kavitha Ramachandran',
  customerPhoneMasked: '+91 98480 12345',
  customerPhone: '+91 98480 12345',
  customerEmail: 'kavitha.ram@example.com',
  customerLocality: 'Banjara Hills',
  serviceCategory: 'Elderly Care Helper',
  engagementType: 'FULL_TIME_LIVE_IN',
  timingShift: '24x7 Assistance',
  salaryBudgetMax: 25000,
  specialRequirements: 'Assistance for senior citizen with mobility support and medication reminders.',
  assignedWorkerId: 'W-20491',
  assignedWorkerName: 'Sujatha Kumari',
  assignedWorkerPhoneMasked: '+91 99881 54321',
  assignedWorkerPhone: '+91 99881 54321',
  status: 'SERVICE_ACTIVE',
  createdAt: '2026-10-15T09:30:00.000Z',
  serviceStartDate: '2026-10-18',
  contractPeriod: '12 Months Placement',
  platformFeePaid: true,
  platformFeeAmount: 1999,
  internalNotes: ['Verified candidate medical background check before deployment.'],
  trial: {
    scheduledDate: '2026-10-16T10:00:00.000Z',
    timeSlot: '10:00 AM - 01:00 PM',
    durationHours: 3,
    customerAddress: 'Road No 12, Banjara Hills, Hyderabad',
    contactPerson: 'Kavitha Ramachandran',
    contactPhone: '+91 98480 12345',
    trialFeeAmount: 350,
    notes: 'Elderly gentleman will interact with candidate.',
  },
  trialOutcome: {
    outcome: 'SUCCEEDED',
    feedbackRemarks: 'Candidate showed gentle care and great patience.',
    customerConfirmed: true,
  },
  replacement: {
    id: 'REP-90210',
    bookingId: 'B-90210',
    requestedAt: '2026-10-25T14:20:00.000Z',
    reasonCategory: 'Schedule & Relocation',
    reason: 'Family relocated to another floor; schedule adjustment required.',
    customerExplanation: 'Family relocated to another floor; schedule adjustment required.',
    eligibleUnderPolicy: true,
    coveragePlanName: '30-Day Placement Guarantee',
    priorWorkerId: 'W-20491',
    priorWorkerName: 'Sujatha Kumari',
    status: 'REQUESTED',
    operationalRemarks: 'Eligible for complimentary rematch within 30-day window.',
  },
};

const mockUnassignedBooking: BookingDetail = {
  id: 'B-90211',
  customerId: 'C-7702',
  customerName: 'Deepak Verma',
  customerPhoneMasked: '+91 97110 99887',
  customerLocality: 'Jubilee Hills',
  serviceCategory: 'Cook',
  engagementType: 'PART_TIME',
  timingShift: 'Evening (05:00 PM - 08:00 PM)',
  salaryBudgetMax: 10000,
  specialRequirements: 'North Indian vegetarian cuisine, low oil.',
  status: 'REQUESTED',
  createdAt: '2026-10-16T08:15:00.000Z',
  platformFeePaid: false,
  platformFeeAmount: 499,
  internalNotes: [],
};

describe('Booking Details & Activity Workspace Specification Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'STAFF-OPS-01',
        name: 'Operations Officer',
        email: 'ops@sevanest.in',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.BOOKINGS_VIEW, PERMISSIONS.BOOKINGS_MANAGE],
      },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  describe('Section 1 & Header: Booking Overview & Executive Snapshot', () => {
    it('renders modal header with booking ID, service category, and canonical status badge', () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} />
      );

      expect(screen.getByRole('heading', { name: /Booking Details: B-90210/i })).toBeInTheDocument();
      expect(screen.getByText('Elderly Care Helper')).toBeInTheDocument();
      expect(screen.getAllByText(/FULL TIME LIVE IN/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Banjara Hills/i).length).toBeGreaterThan(0);
    });

    it('renders 4 executive snapshot cards with cluster, allocation, shift and financial summary', () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} />
      );

      expect(screen.getByText(/Client Demographics/i)).toBeInTheDocument();
      expect(screen.getByText(/Staff Allocation/i)).toBeInTheDocument();
      expect(screen.getByText(/24x7 Assistance/i)).toBeInTheDocument();
      expect(screen.getAllByText(/₹1,999/i).length).toBeGreaterThan(0);
    });
  });

  describe('Section 2: Customer Details Dossier', () => {
    it('renders complete customer dossier with masked phone and email for authorized Operations Admin', async () => {
      const user = userEvent.setup();
      vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue({
        id: 'C-7701',
        name: 'Kavitha Ramachandran',
        maskedPhone: '+91 98480 12345',
        unmaskedPhone: '+91 98480 12345',
        maskedEmail: 'kavitha.ram@example.com',
        unmaskedEmail: 'kavitha.ram@example.com',
        locality: 'Banjara Hills',
        fullAddress: 'Road No 12, Banjara Hills, Hyderabad',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 2,
        registeredDate: '2026-10-01T09:00:00.000Z',
        activeBookings: 1,
        totalSpendINR: 1999,
        openGrievances: 0,
        bookings: [],
        notes: [],
      });

      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="CUSTOMER" />
      );

      expect(screen.getByRole('heading', { name: /Customer Profile/i })).toBeInTheDocument();
      expect(screen.getByText('Kavitha Ramachandran')).toBeInTheDocument();
      expect(screen.getByText('+91 ******2345')).toBeInTheDocument();
      expect(screen.queryByText('+91 98480 12345')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 98480 12345')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******2345')).toBeInTheDocument();
      expect(screen.getByText('kavitha.ram@example.com')).toBeInTheDocument();
      expect(await screen.findByText(/KYC VERIFIED/i)).toBeInTheDocument();
    });

    it('renders clear fallback when customer identity details are missing', () => {
      const missingCustBooking: BookingDetail = {
        ...mockUnassignedBooking,
        customerName: 'Customer Details Unavailable',
      };

      renderWithProviders(
        <BookingDetailModal booking={missingCustBooking} isOpen={true} onClose={vi.fn()} initialSection="CUSTOMER" />
      );

      expect(screen.getByText('Customer Details Unavailable')).toBeInTheDocument();
    });
  });

  describe('Section 3: Assigned Domestic Worker Details', () => {
    it('renders assigned worker dossier with masked phone, experience, and verification badges', async () => {
      const user = userEvent.setup();
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        id: 'W-20491',
        name: 'Sujatha Kumari',
        category: 'Elderly Care Helper',
        experienceYears: 5,
        experienceMonths: 60,
        ratingAverage: 4.9,
        totalReviews: 14,
        locality: 'Banjara Hills',
        isFullyVerified: true,
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE',
        phone: '+91 99881 54321',
        serviceRadiusKm: 10,
        languages: ['Telugu'],
        bio: 'Senior care',
        verification: {
          phoneOtpVerified: true,
          identityProofStatus: 'VERIFIED',
          addressProofStatus: 'VERIFIED',
          criminalRecordStatus: 'VERIFIED',
          skillProofStatus: 'NOT_APPLICABLE',
          referenceCheckStatus: 'VERIFIED',
        },
        activeEngagementsCount: 1,
        completedBookingsCount: 4,
        replacementsIncurred: 0,
        recentEngagements: [],
        internalNotes: [],
      });

      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="WORKER" />
      );

      expect(screen.getByRole('heading', { name: /Assigned Domestic Worker Allocation/i })).toBeInTheDocument();
      expect(screen.getByText('Sujatha Kumari')).toBeInTheDocument();
      expect(screen.getByText('+91 ******4321')).toBeInTheDocument();
      expect(screen.queryByText('+91 99881 54321')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 99881 54321')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******4321')).toBeInTheDocument();
      expect((await screen.findAllByText(/Fully Verified Candidate/i)).length).toBeGreaterThan(0);
      expect(await screen.findByText(/✓ Aadhaar/i)).toBeInTheDocument();
      expect(screen.getByText(/✓ Police Verification/i)).toBeInTheDocument();
      expect(screen.getByText(/✓ Address Check/i)).toBeInTheDocument();
    });

    it('renders informative unassigned state with candidate match trigger when no worker is allocated', () => {
      const matchSpy = vi.fn();
      renderWithProviders(
        <BookingDetailModal
          booking={mockUnassignedBooking}
          isOpen={true}
          onClose={vi.fn()}
          onOpenMatchWizard={matchSpy}
          initialSection="WORKER"
        />
      );

      expect(screen.getByText(/No Worker Assigned \(Awaiting Candidate Matching\)/i)).toBeInTheDocument();
      const matchBtns = screen.getAllByRole('button', { name: /Match Candidates/i });
      expect(matchBtns.length).toBeGreaterThan(0);
    });
  });

  describe('Section 4: Interview & Trial Coordination Details', () => {
    it('renders scheduled trial details, duration, fee, and recorded outcome notes', async () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="INTERVIEWS" />
      );

      expect(screen.getByRole('heading', { name: /Interview & Trial Details/i })).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByText(/10:00 AM - 01:00 PM/)).toBeInTheDocument();
        expect(screen.getByText(/3 Hours/i)).toBeInTheDocument();
        expect(screen.getByText(/Candidate showed gentle care and great patience./i)).toBeInTheDocument();
      });
    });
  });

  describe('Section 5: Customer and Worker Communication History', () => {
    it('displays fallback message when no communication history exists and never shows technical notices', () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="COMMUNICATIONS" />
      );

      expect(screen.getByRole('heading', { name: /Customer and Worker Communication History/i })).toBeInTheDocument();
      expect(screen.getByText(/No communication history available for this booking\./i)).toBeInTheDocument();
      expect(screen.queryByText(/Authoritative Backend Data & Telephony Contract Notice/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/GET \/api\/v1\/admin\/bookings\/\{bookingId\}\/communications/)).not.toBeInTheDocument();
    });

    it('displays genuine communication records with IST timestamps when returned by backend', () => {
      const bookingWithComms: BookingDetail = {
        ...mockFullBooking,
        communications: [
          {
            id: 'comm-genuine-1',
            timestamp: '2026-11-07T11:00:00.000Z',
            channel: 'CUSTOMER_PORTAL',
            senderRole: 'CUSTOMER',
            title: 'Schedule Change Request',
            outcome: 'Logged',
            remarks: 'Customer requested 30-minute shift delay.',
          },
        ],
      };

      renderWithProviders(
        <BookingDetailModal booking={bookingWithComms} isOpen={true} onClose={vi.fn()} initialSection="COMMUNICATIONS" />
      );

      expect(screen.getByText('Schedule Change Request')).toBeInTheDocument();
      expect(screen.getByText('Customer requested 30-minute shift delay.')).toBeInTheDocument();
      expect(screen.getByText(/07 Nov 2026, 04:30 PM IST/i)).toBeInTheDocument();
      expect(screen.queryByText(/No communication history available for this booking\./i)).not.toBeInTheDocument();
      expect(screen.queryByText(/GET \/api\/v1\/admin/)).not.toBeInTheDocument();
    });
  });

  describe('Section 6: Complete Booking Lifecycle Timeline', () => {
    it('renders full chronological timeline with status progression header and actor badges', async () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="TIMELINE" />
      );

      expect(screen.getByRole('heading', { name: /Booking Lifecycle History & Timeline/i })).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByText(/STATUS PROGRESSION & AUDIT TRAIL/i)).toBeInTheDocument();
      });
    });
  });

  describe('Section 7: Payment & Platform Fee Details', () => {
    it('renders platform fee breakdown (net, GST, total) and gateway transaction record', () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="PAYMENTS" />
      );

      expect(screen.getByRole('heading', { name: /Payment & Platform Fee Details/i })).toBeInTheDocument();
      expect(screen.getByText(/PLATFORM BASE FEE/i)).toBeInTheDocument();
      expect(screen.getByText(/GST \(18% COMPONENT\)/i)).toBeInTheDocument();
      expect(screen.getByText(/TOTAL PLATFORM CHARGE/i)).toBeInTheDocument();
      expect(screen.getByText(/Gateway Payment Transactions/i)).toBeInTheDocument();
    });
  });

  describe('Section 8: Replacement History & Active Case', () => {
    it('renders active replacement request case with stated reason, explanation, and eligibility', () => {
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="REPLACEMENT" />
      );

      expect(screen.getByRole('heading', { name: /Placement Replacement History/i })).toBeInTheDocument();
      expect(screen.getByText(/REP-90210/i)).toBeInTheDocument();
      expect(screen.getByText(/Schedule & Relocation/i)).toBeInTheDocument();
      expect(screen.getByText(/Family relocated to another floor; schedule adjustment required./i)).toBeInTheDocument();
    });
  });

  describe('Navigation & Action Triggers', () => {
    it('allows clicking quick navigation tabs to filter sections and closes cleanly', async () => {
      const user = userEvent.setup();
      const closeSpy = vi.fn();

      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={closeSpy} />
      );

      // Default section is Overview
      expect(screen.getByRole('heading', { name: /Booking Overview & Service Engagement/i })).toBeInTheDocument();
      // Customer profile should NOT be visible when in Overview section
      expect(screen.queryByRole('heading', { name: /Customer Profile/i })).not.toBeInTheDocument();

      // Click Customer Details tab
      const customerTab = screen.getByRole('tab', { name: /Customer Details/i });
      await user.click(customerTab);

      // Verify that Customer Profile is now visible and Overview is hidden
      expect(screen.getByRole('heading', { name: /Customer Profile/i })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Booking Overview & Service Engagement/i })).not.toBeInTheDocument();

      // Click Payments & Fees tab
      const paymentsTab = screen.getByRole('tab', { name: /Payments & Fees/i });
      await user.click(paymentsTab);

      // Verify that payments heading is now visible
      expect(screen.getByRole('heading', { name: /Payment & Platform Fee Details/i })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Customer Profile/i })).not.toBeInTheDocument();

      // Click Close button in footer
      const closeBtn = screen.getByRole('button', { name: /^Close$/i });
      await user.click(closeBtn);
      expect(closeSpy).toHaveBeenCalled();
    });

    it('renders all 9 section tabs in left navigation and supports Attendance tab navigation', async () => {
      const user = userEvent.setup();

      useAuthStore.setState({
        user: {
          id: 'STAFF-OPS-01',
          name: 'Operations Officer',
          email: 'ops@sevanest.in',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.BOOKINGS_VIEW,
            PERMISSIONS.BOOKINGS_MANAGE,
            PERMISSIONS.ATTENDANCE_VIEW,
            PERMISSIONS.ATTENDANCE_MANAGE,
          ],
        },
        isAuthenticated: true,
        isLoading: false,
      });

      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} />
      );

      expect(screen.getByTestId('workspace-tab-overview')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-customer')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-worker')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-interviews')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-timeline')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-payments')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-replacements')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-communications')).toBeInTheDocument();
      expect(screen.getByTestId('workspace-tab-attendance')).toBeInTheDocument();

      // Click Attendance tab
      await user.click(screen.getByTestId('workspace-tab-attendance'));

      // Verify Attendance section is displayed with 6 summary cards
      expect(screen.getByRole('heading', { name: /Service Attendance & Daily Logs/i })).toBeInTheDocument();
      expect(screen.getByText('Recorded')).toBeInTheDocument();
      expect(screen.getByText('Present')).toBeInTheDocument();
      expect(screen.getByText('Absent')).toBeInTheDocument();
      expect(screen.getByText('Late')).toBeInTheDocument();
      expect(screen.getByText('Leave')).toBeInTheDocument();
      expect(screen.getByText('Exceptions')).toBeInTheDocument();
    });

    it('renders customer and worker contact details clearly in overview tab with genuine backend data', async () => {
      const user = userEvent.setup();
      renderWithProviders(
        <BookingDetailModal booking={mockFullBooking} isOpen={true} onClose={vi.fn()} initialSection="OVERVIEW" />
      );

      // Customer contact details (masked by default with eye toggle)
      expect(screen.getByText(/Customer \/ Booker Details/i)).toBeInTheDocument();
      expect(screen.getByText('Customer: Kavitha Ramachandran')).toBeInTheDocument();
      expect(screen.getByText('+91 ******2345')).toBeInTheDocument();
      expect(screen.getByText('Road No 12, Banjara Hills, Hyderabad')).toBeInTheDocument();

      // Assigned worker contact details (masked by default with eye toggle)
      expect(screen.getByText(/Assigned Worker Details/i)).toBeInTheDocument();
      expect(screen.getByText('Worker: Sujatha Kumari')).toBeInTheDocument();
      expect(screen.getByText('+91 ******4321')).toBeInTheDocument();
      expect(screen.getAllByText(/Verified Candidate/i).length).toBeGreaterThan(0);

      const showButtons = screen.getAllByRole('button', { name: 'Show mobile number' });
      await user.click(showButtons[0]);
      expect(screen.getByText('+91 98480 12345')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******2345')).toBeInTheDocument();

      await user.click(screen.getAllByRole('button', { name: 'Show mobile number' })[1]);
      expect(screen.getByText('+91 99881 54321')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******4321')).toBeInTheDocument();
    });

    it('displays "Unassigned / Needs Match" clearly for bookings without an assigned worker', async () => {
      const user = userEvent.setup();
      renderWithProviders(
        <BookingDetailModal booking={mockUnassignedBooking} isOpen={true} onClose={vi.fn()} initialSection="OVERVIEW" />
      );

      // Customer details still present (masked by default)
      expect(screen.getByText('Customer: Deepak Verma')).toBeInTheDocument();
      expect(screen.getByText('+91 ******9887')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 97110 99887')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******9887')).toBeInTheDocument();

      // Worker shows Unassigned / Needs Match
      const unassignedMatches = screen.getAllByText(/Unassigned \/ Needs Match/i);
      expect(unassignedMatches.length).toBeGreaterThan(0);
      expect(screen.getByText(/Awaiting Candidate Match/i)).toBeInTheDocument();
    });
  });
});
