import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { ForbiddenError } from '../core/errors/DomainError';
import { VerificationDossier } from '../features/verification/domain/types';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';

function buildStep3Dossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'w-step3-1',
    workerId: 'w-step3-1',
    workerName: 'Shruti',
    applicationId: 'SEVA00000088',
    category: 'Driver',
    categories: ['Driver'],
    locality: 'Banjara Hills',
    experienceYears: 4,
    phoneMasked: '+91 98765 43210',
    submissionTime: '2026-12-07T05:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    preCheckOtpVerifiedAt: '2026-12-07T05:12:00Z', // 07 Dec 2026, 10:42 AM IST
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE', 'LICENSE'],
    checks: {
      IDENTITY: {
        id: 'chk-id-3',
        checkId: 'chk-id-3',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        verifiedAt: '2026-12-07T05:30:00Z', // 11:00 AM IST
        documents: [
          {
            id: 'doc-id-3',
            documentId: 'doc-id-3',
            documentTypeName: 'Aadhaar Card',
            checkType: 'IDENTITY',
            checkId: 'chk-id-3',
            docNumberMasked: 'XXXX-XXXX-4411',
            status: 'APPROVED',
            reviewable: true,
            available: true,
          },
        ],
      },
      ADDRESS: {
        id: 'chk-addr-3',
        checkId: 'chk-addr-3',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        verifiedAt: '2026-12-07T05:38:00Z', // 11:08 AM IST
        documents: [
          {
            id: 'doc-addr-3',
            documentId: 'doc-addr-3',
            documentTypeName: 'Electricity Bill',
            checkType: 'ADDRESS',
            checkId: 'chk-addr-3',
            status: 'APPROVED',
            reviewable: true,
            available: true,
          },
        ],
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-3',
        checkId: 'chk-ec-3',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
        verifiedAt: '2026-12-07T06:15:00Z', // 11:45 AM IST
        contactDetails: {
          contactName: 'Ramesh Rao',
          relationshipOrRole: 'Spouse',
          phoneMasked: '+91 98480 11223',
          callNotes: 'Confirmed worker identity and residential address.',
        },
      },
      REFERENCE: {
        id: 'chk-ref-3',
        checkId: 'chk-ref-3',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'IN_REVIEW',
        reviewerUserId: 'verif-exec-1',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
        updatedAt: '2026-12-07T07:00:00Z', // 12:30 PM IST
        contactDetails: {
          contactName: 'Mrs. Kapoor',
          relationshipOrRole: 'Previous Employer',
          phoneMasked: '+91 99001 22334',
        },
        notes: ['Call scheduled for verification.'],
      },
      POLICE_CLEARANCE: {
        id: 'chk-pol-3',
        checkId: 'chk-pol-3',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'CERTIFICATE_TRACKING',
        verifiedAt: '2026-12-07T08:00:00Z', // 01:30 PM IST
        referenceNumber: 'PCC-HYD-2026-7788',
        expiresOn: '2028-12-31',
      },
      SKILL_CERTIFICATE: {
        id: 'chk-skill-3',
        checkId: 'chk-skill-3',
        type: 'SKILL_CERTIFICATE',
        title: 'Skill Certificate Verification',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        verifiedAt: '2026-12-07T08:20:00Z',
        documents: [
          {
            id: 'doc-skill-3',
            documentId: 'doc-skill-3',
            documentTypeName: 'Defensive Driving Certificate',
            checkType: 'SKILL_CERTIFICATE',
            checkId: 'chk-skill-3',
            status: 'APPROVED',
            reviewable: true,
            available: true,
          },
        ],
      },
      LICENSE: {
        id: 'chk-lic-3',
        checkId: 'chk-lic-3',
        type: 'LICENSE',
        title: 'Commercial / Driving License Verification',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        verifiedAt: '2026-12-07T08:40:00Z',
        documents: [
          {
            id: 'doc-lic-3',
            documentId: 'doc-lic-3',
            documentTypeName: 'Commercial Driving Licence',
            checkType: 'LICENSE',
            checkId: 'chk-lic-3',
            status: 'APPROVED',
            reviewable: true,
            available: true,
          },
        ],
      },
    },
    submittedDocuments: [
      {
        id: 'doc-id-3',
        documentId: 'doc-id-3',
        documentTypeName: 'Aadhaar Card',
        checkType: 'IDENTITY',
        checkId: 'chk-id-3',
        status: 'APPROVED',
        reviewable: true,
        available: true,
      },
      {
        id: 'doc-addr-3',
        documentId: 'doc-addr-3',
        documentTypeName: 'Electricity Bill',
        checkType: 'ADDRESS',
        checkId: 'chk-addr-3',
        status: 'APPROVED',
        reviewable: true,
        available: true,
      },
      {
        id: 'doc-skill-3',
        documentId: 'doc-skill-3',
        documentTypeName: 'Defensive Driving Certificate',
        checkType: 'SKILL_CERTIFICATE',
        checkId: 'chk-skill-3',
        status: 'APPROVED',
        reviewable: true,
        available: true,
      },
      {
        id: 'doc-lic-3',
        documentId: 'doc-lic-3',
        documentTypeName: 'Commercial Driving Licence',
        checkType: 'LICENSE',
        checkId: 'chk-lic-3',
        status: 'APPROVED',
        reviewable: true,
        available: true,
      },
    ],
    ...overrides,
  };
}

function renderModal(dossier: VerificationDossier) {
  vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkerVerificationReviewModal dossierId={dossier.workerId} initialDossier={dossier} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Step 3 KYC & Background Verification UI Improvement', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'verif-exec-1',
        name: 'Verification Executive',
        email: 'verif@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      'jwt-token'
    );
  });

  it('removes (Required)/(Optional) tags, keeps Mobile OTP read-only without View, and displays authentic IST timestamps', async () => {
    const user = userEvent.setup();
    renderModal(buildStep3Dossier());

    await user.click(await screen.findByTestId('step-bubble-3'));
    const step3 = await screen.findByTestId('simplified-kyc-verification-page');

    expect(within(step3).getByText(/6 of 7 Checks Approved/i)).toBeInTheDocument();
    expect(within(step3).queryByText(/\(Required\)|\(Optional\)|Mandatory|Automated SMS OTP/i)).not.toBeInTheDocument();

    const otpCard = within(step3).getByTestId('check-card-PHONE_OTP');
    expect(within(otpCard).getByText('Mobile OTP Verification')).toBeInTheDocument();
    expect(within(otpCard).getByTestId('step3-timestamp-PHONE_OTP')).toHaveTextContent(/Verified on 07 Dec 2026.*10:42/i);
    expect(within(otpCard).getByTestId('step3-otp-status')).toHaveTextContent('Verified');
    expect(within(otpCard).queryByRole('button', { name: /View/i })).not.toBeInTheDocument();

    expect(within(step3).getByTestId('step3-timestamp-IDENTITY')).toHaveTextContent(/Approved on 07 Dec 2026.*11:00/i);
    expect(within(step3).getByTestId('step3-timestamp-ADDRESS')).toHaveTextContent(/Approved on 07 Dec 2026.*11:08/i);
    expect(within(step3).getByTestId('step3-timestamp-EMERGENCY_CONTACT')).toHaveTextContent(/Verified on 07 Dec 2026.*11:45/i);
    expect(within(step3).getByTestId('step3-timestamp-REFERENCE')).toHaveTextContent(/Updated on 07 Dec 2026.*12:30/i);
    expect(within(step3).getByTestId('step3-timestamp-POLICE_CLEARANCE')).toHaveTextContent(/Approved on 07 Dec 2026.*01:30/i);
  });

  it('never invents timestamps when backend fields are absent and displays Awaiting verification or unavailable message', async () => {
    const user = userEvent.setup();
    const base = buildStep3Dossier({
      category: 'House Maid',
      categories: ['House Maid'],
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
      preCheckOtpVerified: false,
      preCheckOtpVerifiedAt: undefined,
      checks: {
        IDENTITY: { ...buildStep3Dossier().checks.IDENTITY, verifiedAt: undefined, decidedAt: undefined },
        ADDRESS: { ...buildStep3Dossier().checks.ADDRESS, verifiedAt: undefined, decidedAt: undefined },
        EMERGENCY_CONTACT: {
          id: 'chk-ec-wait',
          checkId: 'chk-ec-wait',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact',
          status: 'PENDING',
          required: true,
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
        REFERENCE: {
          id: 'chk-ref-wait',
          checkId: 'chk-ref-wait',
          type: 'REFERENCE',
          title: 'Employer Reference',
          status: 'NOT_SUBMITTED',
          required: true,
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
      },
    });
    renderModal(base);

    await user.click(await screen.findByTestId('step-bubble-3'));
    const step3 = await screen.findByTestId('simplified-kyc-verification-page');

    expect(within(step3).getByTestId('step3-timestamp-PHONE_OTP')).toHaveTextContent('Awaiting verification');
    expect(within(step3).getByTestId('step3-timestamp-IDENTITY')).toHaveTextContent('Approved (timestamp unavailable)');
    expect(within(step3).getByTestId('step3-timestamp-EMERGENCY_CONTACT')).toHaveTextContent('Awaiting verification');
    expect(within(step3).getByTestId('step3-timestamp-REFERENCE')).toHaveTextContent('Awaiting submission');
  });

  it('uses "View" buttons to open associated signed document previews cleanly for document checks without Step 2 approval controls', async () => {
    const user = userEvent.setup();
    const signedSpy = vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://example.com/aadhaar.jpg',
      mimeType: 'image/jpeg',
      expiresAt: '2026-12-08T12:00:00Z',
    });

    renderModal(buildStep3Dossier());
    await user.click(await screen.findByTestId('step-bubble-3'));

    for (const [checkType, docId] of [
      ['IDENTITY', 'doc-id-3'],
      ['ADDRESS', 'doc-addr-3'],
      ['SKILL_CERTIFICATE', 'doc-skill-3'],
      ['LICENSE', 'doc-lic-3'],
    ] as const) {
      const btn = screen.getByTestId(`step3-view-btn-${checkType}`);
      expect(btn).toHaveTextContent(/^View$/);
      await user.click(btn);

      await waitFor(() => expect(signedSpy).toHaveBeenCalledWith('w-step3-1', checkType, docId));
      const previewDialog = await screen.findByRole('dialog', { name: 'Document Preview Overlay' });
      expect(within(previewDialog).getByTestId('kyc-document-image')).toBeInTheDocument();
      // Step 3 preview stays inspection-only without Step 2 decision buttons
      expect(within(previewDialog).queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
      expect(within(previewDialog).queryByRole('button', { name: /Reject/i })).not.toBeInTheDocument();
      await user.click(within(previewDialog).getByTestId('close-document-preview-overlay'));
    }
  });

  it('opens compact details panels for Emergency Contact, Employer Reference, and certificate-tracked Police Certificate', async () => {
    const user = userEvent.setup();
    renderModal(buildStep3Dossier());
    await user.click(await screen.findByTestId('step-bubble-3'));

    await user.click(screen.getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    const ecPanel = await screen.findByTestId('step3-details-panel-EMERGENCY_CONTACT');
    expect(within(ecPanel).getByText('Ramesh Rao')).toBeInTheDocument();
    expect(within(ecPanel).getByText('Spouse')).toBeInTheDocument();
    expect(within(ecPanel).getByText(/\+91 98480 11223/)).toBeInTheDocument();
    expect(within(ecPanel).getByText(/Confirmed worker identity/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('step3-view-btn-REFERENCE'));
    const refPanel = await screen.findByTestId('step3-details-panel-REFERENCE');
    expect(within(refPanel).getByText('Mrs. Kapoor')).toBeInTheDocument();
    expect(within(refPanel).getByText('Previous Employer')).toBeInTheDocument();
    expect(within(refPanel).getByText(/\+91 99001 22334/)).toBeInTheDocument();

    await user.click(screen.getByTestId('step3-view-btn-POLICE_CLEARANCE'));
    const polPanel = await screen.findByTestId('step3-details-panel-POLICE_CLEARANCE');
    expect(within(polPanel).getByText('PCC-HYD-2026-7788')).toBeInTheDocument();
    expect(within(polPanel).getByText('2028-12-31')).toBeInTheDocument();
  });

  it('blocks unauthorized users from fetching restricted documents or viewing protected emergency contact info', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setSession(
      {
        id: 'ops-limited',
        name: 'Ops Admin',
        email: 'ops@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
      },
      'jwt-token'
    );
    const signedSpy = vi.spyOn(verificationRepository, 'getSignedDocumentUrl');
    renderModal(buildStep3Dossier());
    await user.click(await screen.findByTestId('step-bubble-3'));

    await user.click(screen.getByTestId('step3-view-btn-IDENTITY'));
    const idPanel = await screen.findByTestId('step3-details-panel-IDENTITY');
    expect(within(idPanel).getByText(/Restricted Personal Document/i)).toBeInTheDocument();
    expect(signedSpy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    const ecPanel = await screen.findByTestId('step3-details-panel-EMERGENCY_CONTACT');
    expect(within(ecPanel).getByText(/Emergency contact details are restricted/i)).toBeInTheDocument();
    expect(screen.queryByText('Ramesh Rao')).not.toBeInTheDocument();
  });

  it('preserves Employer Reference call-notes approval workflow directly in Step 3', async () => {
    const user = userEvent.setup();
    vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue(undefined);
    const addNoteSpy = vi.spyOn(verificationRepository, 'addCheckNote').mockResolvedValue(undefined);
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
      workerId: 'w-step3-1',
      status: 'APPROVED',
      applicationStatus: 'UNDER_REVIEW',
      checks: [],
    } as never);

    renderModal(buildStep3Dossier());
    await user.click(await screen.findByTestId('step-bubble-3'));

    const refCard = await screen.findByTestId('check-card-REFERENCE');
    await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));

    const callNotesInput = await screen.findByTestId('verification-call-notes-input');
    await user.type(callNotesInput, 'Spoke with Mrs. Kapoor; confirmed 2 years reliable service.');
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() =>
      expect(approveSpy).toHaveBeenCalledWith(
        'chk-ref-3',
        'REFERENCE',
        'Spoke with Mrs. Kapoor; confirmed 2 years reliable service.'
      )
    );
    expect(addNoteSpy).toHaveBeenCalledWith(
      'chk-ref-3',
      'Spoke with Mrs. Kapoor; confirmed 2 years reliable service.',
      'CALL'
    );
  });

  it('Step 1 removes Verification Status & Document Overview and displays EMERGENCY CONTACT DETAILS including alternate phone', async () => {
    const dossier = buildStep3Dossier({
      hasEmergencyContact: true,
      emergencyContact: {
        name: 'Lakshmi Devi',
        mobile: '+919848011224',
        relationship: 'Mother',
        alternatePhone: '+919848099887',
      },
      checks: {
        ...buildStep3Dossier().checks,
        EMERGENCY_CONTACT: {
          id: 'chk-ec-3',
          checkId: 'chk-ec-3',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact',
          status: 'PENDING',
          required: true,
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
      },
    });

    renderModal(dossier);

    const ecSection = await screen.findByTestId('step1-emergency-contact-section');
    expect(within(ecSection).getByText('EMERGENCY CONTACT DETAILS')).toBeInTheDocument();
    expect(within(ecSection).getByText('Lakshmi Devi')).toBeInTheDocument();
    expect(within(ecSection).getByText('Mother')).toBeInTheDocument();
    expect(within(ecSection).getByText(/\+91 98480 11224/)).toBeInTheDocument();
    expect(within(ecSection).getByText(/\+91 98480 99887/)).toBeInTheDocument();

    // Removed section & tracked criteria table must not render
    expect(screen.queryByText(/Verification Status & Document Overview/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Criteria Tracked/i)).not.toBeInTheDocument();

    // Existing Step 1 sections remain intact
    expect(screen.getByText(/Professional & Contact Profile/i)).toBeInTheDocument();
    expect(screen.getByText(/Availability Schedule/i)).toBeInTheDocument();
  });

  it('shares a single revealEmergencyContact call across Step 1 and Step 3 View for live DEC-09 dossiers', async () => {
    const user = userEvent.setup();
    const revealSpy = vi
      .spyOn(workerRepository as Required<typeof workerRepository>, 'revealEmergencyContact')
      .mockResolvedValue({
        name: 'Suresh Babu',
        mobile: '+919876501234',
        relationship: 'Brother',
      });

    const base = buildStep3Dossier();
    const dec09Dossier = buildStep3Dossier({
      hasEmergencyContact: true,
      emergencyContact: undefined,
      checks: {
        ...base.checks,
        EMERGENCY_CONTACT: {
          ...base.checks.EMERGENCY_CONTACT,
          contactDetails: undefined,
          status: 'PENDING',
        },
      },
    });

    renderModal(dec09Dossier);

    const step1Section = await screen.findByTestId('step1-emergency-contact-section');
    expect(await within(step1Section).findByText('Suresh Babu')).toBeInTheDocument();
    expect(within(step1Section).getByText(/\+91 98765 01234/)).toBeInTheDocument();
    expect(within(step1Section).getByText('Brother')).toBeInTheDocument();

    // Switch to Step 3 and open Emergency Contact View: same authoritative data, no duplicate reveal call
    await user.click(screen.getByTestId('step-bubble-3'));
    const ecCard = await screen.findByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByTestId('step3-view-btn-EMERGENCY_CONTACT'));

    const step3Panel = await screen.findByTestId('step3-details-panel-EMERGENCY_CONTACT');
    expect(within(step3Panel).getByText('Suresh Babu')).toBeInTheDocument();
    expect(within(step3Panel).getByText(/\+91 98765 01234/)).toBeInTheDocument();
    expect(within(step3Panel).getByText('Brother')).toBeInTheDocument();

    expect(revealSpy).toHaveBeenCalledTimes(1);
    expect(revealSpy).toHaveBeenCalledWith(
      'w-step3-1',
      'KYC verification dossier emergency contact review'
    );
  });

  it('blocks Emergency Contact PII and avoids calling revealEmergencyContact when permission is missing or server returns 403', async () => {
    const user = userEvent.setup();
    const revealSpy = vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'revealEmergencyContact'
    );

    useAuthStore.getState().setSession(
      {
        id: 'verif-no-reveal',
        name: 'Restricted Reviewer',
        email: 'restricted.verif@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      'jwt-token'
    );

    renderModal(buildStep3Dossier({ hasEmergencyContact: true }));

    const step1Section = await screen.findByTestId('step1-emergency-contact-section');
    expect(within(step1Section).getByTestId('step1-emergency-contact-restricted')).toHaveTextContent(
      /requires contact access permission/i
    );
    expect(within(step1Section).queryByText('Ramesh Rao')).not.toBeInTheDocument();
    expect(within(step1Section).queryByText(/98480 11223/)).not.toBeInTheDocument();

    await user.click(screen.getByTestId('step-bubble-3'));
    const ecCard = await screen.findByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    expect(within(ecCard).getByTestId('step3-emergency-contact-restricted')).toBeInTheDocument();
    expect(within(ecCard).queryByText('Ramesh Rao')).not.toBeInTheDocument();
    expect(revealSpy).not.toHaveBeenCalled();

    // Even when permission flag exists locally, backend 403 must keep PII restricted cleanly
    useAuthStore.getState().setSession(
      {
        id: 'verif-with-flag',
        name: 'Verification Executive',
        email: 'verif@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT,
        ],
      },
      'jwt-token'
    );
    revealSpy.mockRejectedValueOnce(new ForbiddenError('Insufficient permission to reveal emergency contact'));

    const base = buildStep3Dossier();
    renderModal(
      buildStep3Dossier({
        hasEmergencyContact: true,
        emergencyContact: undefined,
        checks: {
          ...base.checks,
          EMERGENCY_CONTACT: { ...base.checks.EMERGENCY_CONTACT, contactDetails: undefined },
        },
      })
    );

    const restrictedEls = await screen.findAllByTestId('step1-emergency-contact-restricted');
    expect(restrictedEls.length).toBeGreaterThan(0);
  });

  it('shows unavailable state without fabricated values when worker has no submitted emergency contact', async () => {
    const user = userEvent.setup();
    const revealSpy = vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'revealEmergencyContact'
    );

    const base = buildStep3Dossier();
    renderModal(
      buildStep3Dossier({
        hasEmergencyContact: false,
        emergencyContact: undefined,
        checks: {
          ...base.checks,
          EMERGENCY_CONTACT: { ...base.checks.EMERGENCY_CONTACT, contactDetails: undefined },
        },
      })
    );

    const ecSection = await screen.findByTestId('step1-emergency-contact-section');
    expect(within(ecSection).getByTestId('step1-emergency-contact-unavailable')).toHaveTextContent(
      /not provided by the worker/i
    );

    await user.click(screen.getByTestId('step-bubble-3'));
    const ecCard = await screen.findByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    expect(within(ecCard).getByTestId('step3-emergency-contact-unavailable')).toHaveTextContent(
      /not available yet/i
    );
    expect(revealSpy).not.toHaveBeenCalled();
  });

  it('preserves Step 3 Emergency Contact telephone verification Approve workflow and call findings remarks', async () => {
    const user = userEvent.setup();
    vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue(undefined);
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
      workerId: 'w-step3-1',
      status: 'APPROVED',
      applicationStatus: 'UNDER_REVIEW',
      checks: [],
    } as never);

    const base = buildStep3Dossier();
    renderModal(
      buildStep3Dossier({
        hasEmergencyContact: true,
        checks: {
          ...base.checks,
          EMERGENCY_CONTACT: {
            ...base.checks.EMERGENCY_CONTACT,
            status: 'IN_REVIEW',
            reviewerUserId: 'verif-exec-1',
            verifiedAt: undefined,
          },
          REFERENCE: {
            ...base.checks.REFERENCE,
            status: 'PENDING',
          },
        },
      })
    );

    await user.click(await screen.findByTestId('step-bubble-3'));
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    const ecCard = await screen.findByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    expect(within(ecCard).getByText('Ramesh Rao')).toBeInTheDocument();

    await user.click(within(ecCard).getByRole('button', { name: /Approve Check/i }));
    const remarksInput = await screen.findByPlaceholderText(/Enter notes on verification findings/i);
    await user.type(remarksInput, 'Called spouse +91 98480 11223; identity confirmed.');
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() =>
      expect(approveSpy).toHaveBeenCalledWith(
        'chk-ec-3',
        'EMERGENCY_CONTACT',
        'Called spouse +91 98480 11223; identity confirmed.'
      )
    );
  });

  describe('Optional Employer Reference Alignment in Step 3', () => {
    it('displays Employer Reference (Optional), excludes NOT_SUBMITTED Employer Reference from progress count, and enables Step 3 Next when mandatory checks are approved', async () => {
      const user = userEvent.setup();
      const base = buildStep3Dossier({
        category: 'House Maid',
        categories: ['House Maid'],
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
      });
      const dossier = buildStep3Dossier({
        category: 'House Maid',
        categories: ['House Maid'],
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
        checks: {
          IDENTITY: base.checks.IDENTITY,
          ADDRESS: base.checks.ADDRESS,
          EMERGENCY_CONTACT: base.checks.EMERGENCY_CONTACT,
          REFERENCE: {
            id: '',
            type: 'REFERENCE',
            title: 'Employer Reference',
            status: 'NOT_SUBMITTED',
            required: false,
            evaluationMethod: 'TELEPHONIC_VETTING',
          },
          POLICE_CLEARANCE: base.checks.POLICE_CLEARANCE,
        },
      });

      renderModal(dossier);
      await user.click(await screen.findByTestId('step-bubble-3'));
      const step3 = await screen.findByTestId('simplified-kyc-verification-page');

      // Progress excludes unsubmitted optional Employer Reference (OTP + 4 mandatory checks = 5 of 5)
      expect(within(step3).getByText(/5 of 5 Checks Approved/i)).toBeInTheDocument();

      const refCard = within(step3).getByTestId('check-card-REFERENCE');
      expect(within(refCard).getByTestId('step3-optional-tag-REFERENCE')).toHaveTextContent('(Optional)');
      expect(within(refCard).getByText('Not Required')).toBeInTheDocument();
      expect(within(refCard).getByTestId('step3-timestamp-REFERENCE')).toHaveTextContent('Awaiting submission');
      expect(within(refCard).getByTestId('step3-view-btn-REFERENCE')).toBeEnabled();

      // View remains clickable cleanly even when unsubmitted
      await user.click(within(refCard).getByTestId('step3-view-btn-REFERENCE'));
      expect(await screen.findByTestId('step3-details-panel-REFERENCE')).toHaveTextContent(
        /Employer reference details are not available yet/i
      );

      // Optional Skill Certificate does not get added or block Step 3 when unsubmitted
      expect(within(step3).queryByTestId('check-card-SKILL_CERTIFICATE')).not.toBeInTheDocument();

      // Step 3 Next is enabled and navigates cleanly to Step 4
      const nextBtn = screen.getByRole('button', { name: /^Next$/i });
      expect(nextBtn).toBeEnabled();
      await user.click(nextBtn);
      expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    it('still blocks Step 3 Next when any mandatory check is incomplete even with Employer Reference optional', async () => {
      const user = userEvent.setup();
      const base = buildStep3Dossier({
        category: 'House Maid',
        categories: ['House Maid'],
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
      });
      const incompleteMandatoryDossier = buildStep3Dossier({
        category: 'House Maid',
        categories: ['House Maid'],
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
        checks: {
          IDENTITY: base.checks.IDENTITY,
          ADDRESS: base.checks.ADDRESS,
          EMERGENCY_CONTACT: base.checks.EMERGENCY_CONTACT,
          REFERENCE: {
            id: '',
            type: 'REFERENCE',
            title: 'Employer Reference',
            status: 'NOT_SUBMITTED',
            required: false,
            evaluationMethod: 'TELEPHONIC_VETTING',
          },
          POLICE_CLEARANCE: {
            ...base.checks.POLICE_CLEARANCE,
            status: 'PENDING',
            verifiedAt: undefined,
          },
        },
      });

      renderModal(incompleteMandatoryDossier);
      await user.click(await screen.findByTestId('step-bubble-3'));
      const step3 = await screen.findByTestId('simplified-kyc-verification-page');

      expect(within(step3).getByText(/4 of 5 Checks Approved/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Next$/i })).toHaveAttribute('aria-disabled', 'true');
    });

    it('allows reviewing & approving a submitted optional Employer Reference and enforces missing call notes validation', async () => {
      const user = userEvent.setup();
      vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue(undefined);
      const addNoteSpy = vi.spyOn(verificationRepository, 'addCheckNote').mockResolvedValue(undefined);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
        workerId: 'w-step3-1',
        status: 'APPROVED',
        applicationStatus: 'UNDER_REVIEW',
        checks: [],
      } as never);

      const base = buildStep3Dossier({
        category: 'House Maid',
        categories: ['House Maid'],
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
      });
      const submittedOptionalRef = buildStep3Dossier({
        category: 'House Maid',
        categories: ['House Maid'],
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
        checks: {
          IDENTITY: base.checks.IDENTITY,
          ADDRESS: base.checks.ADDRESS,
          EMERGENCY_CONTACT: base.checks.EMERGENCY_CONTACT,
          REFERENCE: {
            ...base.checks.REFERENCE,
            status: 'IN_REVIEW',
            required: false,
          },
          POLICE_CLEARANCE: base.checks.POLICE_CLEARANCE,
          SKILL_CERTIFICATE: {
            ...base.checks.SKILL_CERTIFICATE,
            status: 'SUBMITTED',
            required: false,
          },
        },
      });

      renderModal(submittedOptionalRef);
      await user.click(await screen.findByTestId('step-bubble-3'));
      const step3 = await screen.findByTestId('simplified-kyc-verification-page');

      // Progress counts only 5 mandatory checks (excludes submitted optional REFERENCE & SKILL_CERTIFICATE)
      expect(within(step3).getByText(/5 of 5 Checks Approved/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Next$/i })).toBeEnabled();

      // Submitted optional Skill Certificate keeps existing display without (Required)/(Optional) badge on it
      const skillCard = within(step3).getByTestId('check-card-SKILL_CERTIFICATE');
      expect(within(skillCard).queryByText(/\(Optional\)/i)).not.toBeInTheDocument();

      // Submitted Employer Reference can be inspected and approved with mandatory call notes
      const refCard = within(step3).getByTestId('check-card-REFERENCE');
      expect(within(refCard).getByTestId('step3-optional-tag-REFERENCE')).toHaveTextContent('(Optional)');
      await user.click(within(refCard).getByTestId('step3-view-btn-REFERENCE'));
      expect(within(refCard).getByText('Mrs. Kapoor')).toBeInTheDocument();

      await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));
      const confirmBtn = screen.getByRole('button', { name: /Confirm Approval/i });
      // Empty call notes keep Confirm Approval disabled
      expect(confirmBtn).toBeDisabled();

      const callNotesInput = await screen.findByTestId('verification-call-notes-input');
      await user.type(callNotesInput, 'Spoke with Mrs. Kapoor; confirmed 3 years attendance.');
      expect(confirmBtn).toBeEnabled();
      await user.click(confirmBtn);

      await waitFor(() =>
        expect(approveSpy).toHaveBeenCalledWith(
          'chk-ref-3',
          'REFERENCE',
          'Spoke with Mrs. Kapoor; confirmed 3 years attendance.'
        )
      );
      expect(addNoteSpy).toHaveBeenCalledWith(
        'chk-ref-3',
        'Spoke with Mrs. Kapoor; confirmed 3 years attendance.',
        'CALL'
      );
    });
  });
});
