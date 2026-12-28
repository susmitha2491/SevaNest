import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { httpClient } from '../core/api/httpClient';
import { mapHttpErrorToDomainError } from '../core/errors/errorMapper';
import {
  RateLimitExceededError,
  ServerFailureError,
  TimeoutError,
} from '../core/errors/DomainError';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  requestTokenRefresh,
  resetRefreshCoordinator,
} from '../core/auth/tokenRefreshCoordinator';
import {
  clearWorkerEnrichmentCache,
  RealVerificationRepository,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { VerificationDossier } from '../features/verification/domain/types';

function setVerificationExecutiveSession() {
  useAuthStore.setState({
    user: {
      id: 'exec-ve-rel',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: [
        PERMISSIONS.DASHBOARD_VIEW,
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.WORKER_REJECT,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.VERIFICATION_SIGNOFF,
      ],
    },
    isAuthenticated: true,
    accessToken: 'jwt-access-initial',
    refreshToken: 'jwt-refresh-initial',
  });
}

function buildDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'w-rel-01',
    workerId: 'w-rel-01',
    workerName: 'Anita Sharma',
    category: 'Cook',
    locality: 'Madhapur, Hyderabad',
    experienceYears: 4,
    phoneMasked: '+91 98***11223',
    submissionTime: '2026-12-01T10:00:00.000Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: [
      'IDENTITY',
      'ADDRESS',
      'EMERGENCY_CONTACT',
      'PREVIOUS_EMPLOYMENT',
      'POLICE_VERIFICATION',
    ],
    previousEmployer: {
      name: 'Reddy Household',
      phoneMasked: '+91 91***44556',
      feedback: 'Worked sincerely for 3 years.',
    },
    checks: {
      IDENTITY: {
        id: 'chk-id-rel',
        checkId: 'chk-id-rel',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      ADDRESS: {
        id: 'chk-addr-rel',
        checkId: 'chk-addr-rel',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-rel',
        checkId: 'chk-ec-rel',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'IN_REVIEW',
        claimedAt: '2026-12-05T10:00:00.000Z',
        reviewerUserId: 'exec-ve-rel',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
        contactDetails: {
          contactName: 'Suresh Sharma',
          relationshipOrRole: 'Brother',
          phoneMasked: '+91 98***77889',
        },
      },
      REFERENCE: {
        id: 'chk-ref-rel',
        checkId: 'chk-ref-rel',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'IN_REVIEW',
        claimedAt: '2026-12-05T10:00:00.000Z',
        reviewerUserId: 'exec-ve-rel',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
        contactDetails: {
          contactName: 'Reddy Household',
          relationshipOrRole: 'Employer',
          phoneMasked: '+91 91***44556',
        },
      },
      POLICE_CLEARANCE: {
        id: 'chk-pcc-rel',
        checkId: 'chk-pcc-rel',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'IN_REVIEW',
        claimedAt: '2026-12-05T10:00:00.000Z',
        reviewerUserId: 'exec-ve-rel',
        required: true,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
    },
    ...overrides,
  };
}

function renderDossierModal(dossier: VerificationDossier) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const utils = render(
    <QueryClientProvider client={qc}>
      <WorkerVerificationReviewModal
        dossierId={dossier.workerId || dossier.id}
        initialDossier={dossier}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  );
  return { ...utils, qc };
}

describe('KYC Approval Reliability and Error Handling', () => {
  const originalAdapter = httpClient.defaults.adapter;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    resetRefreshCoordinator();
    httpClient.defaults.adapter = originalAdapter;
    setVerificationExecutiveSession();
  });

  afterEach(() => {
    httpClient.defaults.adapter = originalAdapter;
    cleanup();
  });

  it('1 & 2 & 8 & 9. Approves multiple Step 3 checks sequentially with single dossier refetch per approval and green success banner', async () => {
    const user = userEvent.setup();
    let ecStatus: 'IN_REVIEW' | 'APPROVED' = 'IN_REVIEW';
    let refStatus: 'IN_REVIEW' | 'APPROVED' = 'IN_REVIEW';
    let pccStatus: 'IN_REVIEW' | 'APPROVED' = 'IN_REVIEW';

    const getDossierSpy = vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
      const base = buildDossier();
      base.checks.EMERGENCY_CONTACT.status = ecStatus;
      base.checks.REFERENCE.status = refStatus;
      base.checks.POLICE_CLEARANCE.status = pccStatus;
      return base;
    });

    vi.spyOn(verificationRepository, 'addCheckNote').mockResolvedValue(undefined);
    vi.spyOn(verificationRepository, 'updateDocumentDetails').mockResolvedValue(undefined);
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async (checkId) => {
      if (checkId === 'chk-ec-rel') ecStatus = 'APPROVED';
      if (checkId === 'chk-ref-rel') refStatus = 'APPROVED';
      if (checkId === 'chk-pcc-rel') pccStatus = 'APPROVED';
      return {
        workerId: 'w-rel-01',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
        checks: [
          { checkId: 'chk-ec-rel', checkType: 'EMERGENCY_CONTACT', status: ecStatus, required: true },
          { checkId: 'chk-ref-rel', checkType: 'PREVIOUS_EMPLOYMENT', status: refStatus, required: true },
          { checkId: 'chk-pcc-rel', checkType: 'POLICE_VERIFICATION', status: pccStatus, required: true },
        ],
      };
    });

    renderDossierModal(buildDossier());
    await user.click(await screen.findByTestId('step-bubble-3'));
    const callsAfterOpen = getDossierSpy.mock.calls.length;

    // Sequential check 1: EMERGENCY_CONTACT unlocks PREVIOUS_EMPLOYMENT
    await user.click(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(1);
    });
    const successBanner = await screen.findByTestId('dossier-feedback-banner');
    expect(successBanner).toHaveAttribute('data-tone', 'success');
    expect(successBanner.style.backgroundColor).toBe('var(--color-status-success-bg, #f0fdf4)');
    expect(getDossierSpy.mock.calls.length - callsAfterOpen).toBe(1);

    // Sequential check 2: REFERENCE (now unlocked)
    const refBtn = within(screen.getByTestId('check-card-REFERENCE')).getByRole('button', { name: /Approve Check/i });
    expect(refBtn).toBeEnabled();
    await user.click(refBtn);
    await user.type(
      await screen.findByTestId('verification-call-notes-input'),
      'Spoke directly with Mrs. Reddy; confirmed Anita worked reliably from 2022 to 2025.'
    );
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(2);
    });
    expect(getDossierSpy.mock.calls.length - callsAfterOpen).toBe(2);
    expect(within(screen.getByTestId('check-card-REFERENCE')).getByText('Approved')).toBeInTheDocument();

    // Sequential check 3: POLICE_CLEARANCE
    await user.click(within(screen.getByTestId('check-card-POLICE_CLEARANCE')).getByRole('button', { name: /Approve Check/i }));
    await user.type(await screen.findByTestId('police-ref-number-input'), 'PCC-HYD-2026-8891');
    await user.type(screen.getByLabelText(/Certificate Expiration Date/i), '2027-12-31');
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(3);
    });
    expect(getDossierSpy.mock.calls.length - callsAfterOpen).toBe(3);
    expect(within(screen.getByTestId('check-card-POLICE_CLEARANCE')).getByText('Approved')).toBeInTheDocument();
  });

  it('3 & 8. Handles HTTP 502 with non-auth wording, red danger styling (never green), and keeps check unapproved', async () => {
    const user = userEvent.setup();
    const err502 = new AxiosError('Bad Gateway', 'ERR_BAD_RESPONSE', {
      url: '/admin/verification/checks/chk-ec-rel/approve',
      method: 'post',
      headers: new AxiosHeaders(),
    }, undefined, {
      status: 502,
      statusText: 'Bad Gateway',
      headers: new AxiosHeaders({ 'rndr-id': 'rndr-502-kyc' }),
      config: { headers: new AxiosHeaders(), url: '/admin/verification/checks/chk-ec-rel/approve' },
      data: '<html><body>502 Bad Gateway</body></html>',
    });

    const mapped = mapHttpErrorToDomainError(err502);
    expect(mapped).toBeInstanceOf(ServerFailureError);
    expect((mapped as ServerFailureError).errorCode).toBe('HTTP_502');
    expect(mapped.message).toMatch(/Backend service is temporarily unavailable \(HTTP 502\)/i);
    expect(mapped.message).not.toMatch(/Authentication service/i);

    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    vi.spyOn(verificationRepository, 'approveCheck').mockRejectedValueOnce(mapped);

    renderDossierModal(dossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    await user.click(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    const feedbackBanner = await screen.findByTestId('dossier-feedback-banner');
    expect(feedbackBanner).toHaveAttribute('role', 'alert');
    expect(feedbackBanner).toHaveAttribute('data-tone', 'error');
    expect(feedbackBanner.style.backgroundColor).toBe('var(--color-status-danger-bg)');
    expect(feedbackBanner).toHaveTextContent(/Approval failed:/i);
    expect(feedbackBanner).not.toHaveTextContent(/Authentication service/i);
    // Check card must remain IN_REVIEW (never optimistically set to APPROVED)
    expect(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).queryByText('Approved')).not.toBeInTheDocument();
  });

  it('4. Handles Cloudflare challenges cleanly without raw HTML, renders red alert styling, and preserves auth session on token refresh 403 challenge', async () => {
    const user = userEvent.setup();
    const cfHtmlErr = new AxiosError('Forbidden', 'ERR_BAD_RESPONSE', {
      url: '/admin/verification/checks/chk-ec-rel/approve',
      method: 'post',
      headers: new AxiosHeaders(),
    }, undefined, {
      status: 403,
      statusText: 'Forbidden',
      headers: new AxiosHeaders({ 'cf-ray': '90aa11bb22cc-BOM' }),
      config: { headers: new AxiosHeaders(), url: '/admin/verification/checks/chk-ec-rel/approve' },
      data: '<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body>Sorry, you have been blocked</body></html>',
    });

    const mappedCf = mapHttpErrorToDomainError(cfHtmlErr);
    expect(mappedCf).toBeInstanceOf(RateLimitExceededError);
    expect(mappedCf.errorCode).toBe('CLOUDFLARE_CHALLENGE');
    expect(mappedCf.message).toContain('Blocked by gateway security challenge');
    expect(mappedCf.message).not.toMatch(/cloudflare/i);
    expect(mappedCf.message).not.toContain('<html>');

    // Verify Cloudflare 403 on /auth/token/refresh does NOT wipe out the valid session
    vi.spyOn(httpClient, 'post').mockRejectedValueOnce(cfHtmlErr);
    await expect(requestTokenRefresh('jwt-refresh-initial')).rejects.toBeInstanceOf(RateLimitExceededError);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe('jwt-access-initial');

    vi.restoreAllMocks();
    setVerificationExecutiveSession();

    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    vi.spyOn(verificationRepository, 'approveCheck').mockRejectedValueOnce(mappedCf);

    renderDossierModal(dossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    await user.click(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    const feedbackBanner = await screen.findByTestId('dossier-feedback-banner');
    expect(feedbackBanner).toHaveAttribute('data-tone', 'error');
    expect(feedbackBanner.style.backgroundColor).toBe('var(--color-status-danger-bg)');
    expect(feedbackBanner).toHaveTextContent(/Blocked by gateway security challenge/i);
  });

  it('5. Refreshes expired access token on HTTP 401 and completes check approval seamlessly with refreshed bearer token', async () => {
    const adapterCalls: Array<{ url: string; auth?: string }> = [];
    let approveAttempt = 0;

    httpClient.defaults.adapter = async (config) => {
      const url = String(config.url || '');
      const rawAuth =
        typeof config.headers?.get === 'function'
          ? config.headers.get('Authorization')
          : config.headers?.Authorization;
      const auth = typeof rawAuth === 'string' ? rawAuth : undefined;
      adapterCalls.push({ url, auth });

      if (url.includes('/approve')) {
        approveAttempt++;
        if (approveAttempt === 1) {
          throw new AxiosError('Unauthorized', 'ERR_BAD_RESPONSE', config, undefined, {
            status: 401,
            statusText: 'Unauthorized',
            headers: new AxiosHeaders(),
            config,
            data: { message: 'Access token expired' },
          });
        }
        return {
          status: 200,
          statusText: 'OK',
          headers: new AxiosHeaders(),
          config,
          data: {
            workerId: 'w-rel-01',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            checks: [{ checkId: 'chk-ec-rel', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true }],
          },
        } as AxiosResponse;
      }

      if (url.includes('/auth/token/refresh')) {
        return {
          status: 200,
          statusText: 'OK',
          headers: new AxiosHeaders(),
          config,
          data: {
            accessToken: 'jwt-access-rotated',
            refreshToken: 'jwt-refresh-rotated',
          },
        } as AxiosResponse;
      }

      throw new Error(`Unexpected HTTP call in adapter: ${url}`);
    };

    const repo = new RealVerificationRepository();
    const res = await repo.approveCheck('chk-ec-rel', 'EMERGENCY_CONTACT', 'Verified by call');

    expect(res.checks?.[0]?.status).toBe('APPROVED');
    expect(adapterCalls).toEqual([
      { url: '/admin/verification/checks/chk-ec-rel/approve', auth: 'Bearer jwt-access-initial' },
      { url: '/auth/token/refresh', auth: 'Bearer jwt-access-initial' },
      { url: '/admin/verification/checks/chk-ec-rel/approve', auth: 'Bearer jwt-access-rotated' },
    ]);
    expect(useAuthStore.getState().accessToken).toBe('jwt-access-rotated');
  });

  it('6. Blocks duplicate approval submissions on rapid clicks while request is active', async () => {
    const user = userEvent.setup();
    let resolveApprove!: (value: { workerId: string; checks: Array<{ checkId: string; checkType: string; status: string }> }) => void;
    const approvePromise = new Promise<{ workerId: string; checks: Array<{ checkId: string; checkType: string; status: string }> }>(
      (resolve) => {
        resolveApprove = resolve;
      }
    );

    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockReturnValueOnce(approvePromise as never);

    renderDossierModal(dossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    await user.click(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByRole('button', { name: /Approve Check/i }));

    const confirmBtn = await screen.findByRole('button', { name: /Confirm Approval/i });
    await user.click(confirmBtn);
    // Attempt rapid duplicate click while mutation is pending
    await user.click(screen.getByRole('button', { name: /Processing\.\.\.|Approving\.\.\./i }));

    expect(approveSpy).toHaveBeenCalledTimes(1);

    resolveApprove({
      workerId: 'w-rel-01',
      checks: [{ checkId: 'chk-ec-rel', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED' }],
    });

    await waitFor(() => {
      expect(screen.getByTestId('dossier-feedback-banner')).toHaveAttribute('data-tone', 'success');
    });
  });

  it('7a. Reconciles uncertain timeout / 502 outcome by refreshing dossier and confirming APPROVED without duplicating POST', async () => {
    const user = userEvent.setup();
    let backendApproved = false;

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
      const d = buildDossier();
      if (backendApproved) {
        d.checks.EMERGENCY_CONTACT.status = 'APPROVED';
      }
      return d;
    });

    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockImplementationOnce(async () => {
      // Backend actually processed the approval before gateway timed out returning response
      backendApproved = true;
      throw new TimeoutError('Request timed out.', 'req-timeout-01');
    });

    renderDossierModal(buildDossier());
    await user.click(await screen.findByTestId('step-bubble-3'));
    await user.click(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    // Must not auto-retry non-idempotent POST /approve
    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(1);
    });
    const banner = await screen.findByTestId('dossier-feedback-banner');
    expect(banner).toHaveAttribute('data-tone', 'success');
    expect(banner).toHaveTextContent(/confirmed from the server/i);
    expect(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByText('Approved')).toBeInTheDocument();
  });

  it('7b. On timeout when backend check stays pending, refreshes dossier, shows red failure banner, and permits safe user retry', async () => {
    const user = userEvent.setup();
    let backendApproved = false;

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
      const d = buildDossier();
      if (backendApproved) {
        d.checks.EMERGENCY_CONTACT.status = 'APPROVED';
      }
      return d;
    });

    const approveSpy = vi
      .spyOn(verificationRepository, 'approveCheck')
      .mockRejectedValueOnce(new TimeoutError('Request timed out waiting for upstream server.'))
      .mockImplementationOnce(async () => {
        backendApproved = true;
        return {
          workerId: 'w-rel-01',
          applicationStatus: 'UNDER_REVIEW',
          level: 'IN_PROGRESS',
          requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
          checks: [{ checkId: 'chk-ec-rel', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true }],
        };
      });

    renderDossierModal(buildDossier());
    await user.click(await screen.findByTestId('step-bubble-3'));
    await user.click(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    const failBanner = await screen.findByTestId('dossier-feedback-banner');
    expect(failBanner).toHaveAttribute('data-tone', 'error');
    expect(failBanner.style.backgroundColor).toBe('var(--color-status-danger-bg)');
    expect(screen.getByText(/remains pending — you may safely retry/i)).toBeInTheDocument();
    expect(approveSpy).toHaveBeenCalledTimes(1);

    // User-initiated retry now succeeds cleanly
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));
    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('dossier-feedback-banner')).toHaveAttribute('data-tone', 'success');
    });
    expect(within(screen.getByTestId('check-card-EMERGENCY_CONTACT')).getByText('Approved')).toBeInTheDocument();
  });
});
