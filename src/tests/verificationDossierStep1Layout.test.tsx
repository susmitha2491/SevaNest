import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  RealVerificationRepository,
} from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

const DEMO_WORKER_ID = '01a253d3-70aa-77d0-a700-f94c25f3dd0d';
const DEMO_APP_REF = 'SEVA00000085';

describe('Verification Dossier Step 1 — UI Alignment & Spacing', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    });

    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'super-admin-token',
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
    });

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes(`/admin/workers/${DEMO_WORKER_ID}/verification`)) {
        return {
          data: {
            workerId: DEMO_WORKER_ID,
            applicationReference: DEMO_APP_REF,
            applicationStatus: 'SUBMITTED',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
            checks: [
              { checkId: 'chk-otp', checkType: 'MOBILE_OTP', status: 'APPROVED', required: false },
              { checkId: 'chk-id', checkType: 'IDENTITY', status: 'SUBMITTED', required: true },
              { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'SUBMITTED', required: true },
            ],
            signedOffAt: null,
            activatedAt: null,
          },
        } as never;
      }

      if (url.includes(`/admin/workers/${DEMO_WORKER_ID}/availability`)) {
        return {
          data: {
            engagementPreference: 'ONE_TIME',
            areas: [
              { id: 'area-1', name: 'Banjara Hills', city: 'Hyderabad', isEnabled: true },
              { id: 'area-2', name: 'Gachibowli', city: 'Hyderabad', isEnabled: true },
              { id: 'area-3', name: 'HITEC City', city: 'Hyderabad', isEnabled: true },
              { id: 'area-4', name: 'Jubilee Hills', city: 'Hyderabad', isEnabled: true },
              { id: 'area-5', name: 'konda', city: 'Hyderabad', isEnabled: true },
              { id: 'area-6', name: 'Kondapur', city: 'Hyderabad', isEnabled: true },
              { id: 'area-7', name: 'Kukatpally', city: 'Hyderabad', isEnabled: true },
              { id: 'area-8', name: 'Madhapur', city: 'Hyderabad', isEnabled: true },
              { id: 'area-9', name: 'Miyapur', city: 'Hyderabad', isEnabled: true },
            ],
            timeWindows: [{ start: '08:00', end: '20:00' }],
          },
        } as never;
      }

      if (url.includes(`/admin/workers/${DEMO_WORKER_ID}`)) {
        return {
          data: {
            id: DEMO_WORKER_ID,
            name: 'Demo',
            mobile: '+919767846431',
            dateOfBirth: '1995-12-08',
            gender: 'MALE',
            onboardingStatus: 'SUBMITTED',
            applicationReference: DEMO_APP_REF,
            submittedAt: '2026-12-08T04:07:55.183Z',
            experienceMonths: 72,
            expectedSalary: 30000,
            languages: ['en', 'hi', 'kn', 'ta', 'te'],
            address: {
              line: 'Flat 403',
              area: 'Gachibowli',
              city: 'Hyderabad',
              pincode: '500045',
            },
            categories: [
              {
                id: 'cat-1',
                code: 'ELDERLY_CARE_HELPER',
                name: 'Elderly Care Helper',
                isEnabled: true,
              },
            ],
          },
        } as never;
      }

      return { data: [] } as never;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const renderModal = async () => {
    const repo = new RealVerificationRepository();
    const dossier = await repo.getDossierById(DEMO_WORKER_ID);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal dossierId={DEMO_WORKER_ID} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  it('aligns Worker ID and App ID pills cleanly without a leading bullet before App ID', async () => {
    await renderModal();

    const pillsRow = await screen.findByTestId('step1-identity-pills');
    const workerIdPill = screen.getByTestId('step1-worker-id');
    const appIdPill = screen.getByTestId('step1-application-id');

    expect(pillsRow).toHaveStyle({
      display: 'flex',
      justifyContent: 'flex-start',
      flexWrap: 'wrap',
    });

    expect(workerIdPill).toHaveStyle({
      display: 'inline-flex',
      alignItems: 'center',
    });
    expect(appIdPill).toHaveStyle({
      display: 'inline-flex',
      alignItems: 'center',
    });

    expect(workerIdPill).toHaveTextContent(`Worker ID: ${DEMO_WORKER_ID}`);
    expect(appIdPill.textContent?.trim()).toMatch(/^App ID:\s+\S+/);
    expect(appIdPill.textContent).not.toContain('•');
  });

  it('places Areas label on its own line above aligned wrapping locality tags with spacing before Expected Compensation', async () => {
    await renderModal();

    const areasSection = await screen.findByTestId('step1-areas-section');
    const areasLabel = within(areasSection).getByTestId('step1-areas-label');
    const areasTags = within(areasSection).getByTestId('step1-areas-tags');
    const expectedComp = screen.getByTestId('step1-expected-compensation');

    expect(areasSection).toHaveStyle({
      display: 'flex',
      flexDirection: 'column',
    });
    expect(areasLabel).toHaveTextContent('Areas:');
    expect(areasLabel).toHaveStyle({ display: 'block' });
    expect(within(areasTags).queryByText('Areas:')).not.toBeInTheDocument();

    expect(areasTags).toHaveStyle({
      display: 'flex',
      flexWrap: 'wrap',
    });
    expect(within(areasTags).getByText('Banjara Hills (Hyderabad)')).toBeInTheDocument();
    expect(within(areasTags).getByText('Gachibowli (Hyderabad)')).toBeInTheDocument();
    expect(within(areasTags).getByText('Miyapur (Hyderabad)')).toBeInTheDocument();
    expect(areasTags.children).toHaveLength(9);

    expect(expectedComp).toHaveTextContent(/Expected Compensation:/i);
    expect(expectedComp).toHaveStyle({
      marginTop: '10px',
      paddingTop: '8px',
    });
  });

  it('prevents orphaned characters in Mobile Number helper text while preserving wording and other Step 1 sections', async () => {
    await renderModal();

    const helperText = await screen.findByTestId('step1-mobile-helper-text');
    expect(helperText).toHaveTextContent(
      'OTP confirms phone ownership only; identity & document review occur in Steps 2–3'
    );
    expect(helperText).toHaveStyle({
      width: '100%',
      lineHeight: '1.45',
    });

    const unbreakableStepsSpan = within(helperText).getByText('Steps 2–3');
    expect(unbreakableStepsSpan).toHaveStyle({ whiteSpace: 'nowrap' });

    // Other Step 1 sections remain intact
    expect(screen.getByTestId('dossier-demographics-section')).toBeInTheDocument();
    expect(screen.getByTestId('dossier-skills-card')).toBeInTheDocument();
    expect(screen.getByTestId('step1-emergency-contact-section')).toBeInTheDocument();
  });
});
