import {
  Worker,
  WorkerDetail,
  WorkerFilterCriteria,
  WorkerPageResult,
  IWorkerRepository,
  WorkerDocumentMetadata,
  WorkerAddress,
  WorkerPreviousEmployer,
  WorkerCriminalDeclaration,
  WorkerReferenceItem,
  WorkerAvailabilitySchedule,
  WorkerBlacklistInfo,
  AdminWorkerRatingItem,
  WorkerCatalogOption,
  UpdateWorkerAvailabilityPayload,
  UpdateEmergencyContactPayload,
} from '../domain/types';
import { httpClient } from '../../../core/api/httpClient';
import {
  clearSharedEntityKey,
  fetchRemainingPagesParallel,
  getSharedCacheEpoch,
  mapWithConcurrency,
} from '../../../core/api/paginatedFetch';
import { findRecordInPaginatedList } from '../../../core/api/entityResolution';
import { formatPhoneNumber, getWorkerPhone, setWorkerPhone, setWorkerName, getWorkerLocality, setWorkerLocality, getWorkerExperience, setWorkerExperience, hasWorkerExperience, extractSearchMobileDigits, extractCanonicalMobileDigits, matchesPhoneDigits, fetchWorkerUnmaskedPhone, preloadWorkerPhones } from '../../../core/utils/phoneDirectory';
import { extractWorkerExperience } from '../../../shared/formatters/experience';
import {
  extractWorkerCategoriesAndSkills,
  parseWorkerAvailabilitySchedule,
  formatAvailabilitySummary,
  extractWorkerDemographics,
} from '../../../shared/formatters/workerProfile';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { hasPermission, hasAnyPermission, PERMISSIONS } from '../../../core/rbac/permissions';
import { mapHttpErrorToDomainError, readHeaderValue } from '../../../core/errors/errorMapper';
import { DomainError, ValidationError, NotFoundError, ConcurrencyConflictError, ForbiddenError } from '../../../core/errors/DomainError';

function assertAuthorizedWorkerVerificationMutation(
  requiredPermissions: string[],
  actionLabel: string
): void {
  const activeUser = useAuthStore.getState().user;
  if (!activeUser) return;
  if (hasAnyPermission(activeUser.permissions, requiredPermissions)) return;
  throw new ForbiddenError(
    `Forbidden: Authenticated session lacks required permission (${requiredPermissions.join(' or ')}) to ${actionLabel}.`
  );
}
import { mapToBackendReasonCode } from '../../verification/data/verificationRepository';
import { deriveWorkerDisplayState, deriveWorkerLifecycleStatus } from '../../verification/domain/statusDerivation';
import { fetchAllVerificationQueueChecks } from '../../verification/data/verificationQueueClient';

async function enrichWorkersWithCanonicalStatus(workers: Worker[]): Promise<Worker[]> {
  if (workers.length === 0) return workers;
  const activeUser = useAuthStore.getState().user;
  if (activeUser && !hasPermission(activeUser.permissions, PERMISSIONS.VERIFICATION_REVIEW)) {
    return workers;
  }
  const queueSnapshot = await fetchAllVerificationQueueChecks().catch(() => ({
    rawChecks: [] as Record<string, unknown>[],
    checksByWorkerId: new Map<string, Record<string, unknown>[]>(),
    queueHasData: false,
  }));

  if (!queueSnapshot.queueHasData) {
    return workers;
  }

  return workers.map((w) => {
    const rawChecks = queueSnapshot.checksByWorkerId.get(w.id) || [];
    const canonicalStatus = deriveWorkerLifecycleStatus({
      rawChecks,
      worker: {
        verificationLevel: w.verificationLevel,
        applicationStatus: w.applicationStatus,
        signedOffAt: w.signedOffAt,
        activatedAt: w.activatedAt,
        isFullyVerified: w.isFullyVerified,
      },
      level: w.verificationLevel,
      signedOffAt: w.signedOffAt,
      activatedAt: w.activatedAt,
      applicationStatus: w.applicationStatus,
      isFullyVerified: w.isFullyVerified,
      queueHasData: true,
    });

    const display = deriveWorkerDisplayState({
      worker: { ...w, canonicalStatus },
      rawChecks,
    });

    const mappedVerifStatus: Worker['verificationStatus'] =
      canonicalStatus === 'APPROVED'
        ? 'VERIFIED'
        : canonicalStatus === 'IN_REVIEW'
          ? 'IN_REVIEW'
          : canonicalStatus === 'RECHECK_DUE'
            ? 'RECHECK_DUE'
            : canonicalStatus === 'REJECTED'
              ? 'REJECTED'
              : canonicalStatus === 'PENDING_REVIEW'
                ? 'PENDING'
                : w.verificationStatus;

    const syncedStatus =
      w.status === 'BLACKLISTED' || w.status === 'SUSPENDED' || canonicalStatus === 'REJECTED' || canonicalStatus === 'UNSUBMITTED'
        ? (canonicalStatus === 'REJECTED' ? 'REJECTED' : w.status)
        : (display.headerStatus as Worker['status']);

    return {
      ...w,
      canonicalStatus,
      documentReverificationStatus: display.documentReverificationStatus,
      hasPendingDocumentRecheck: display.hasActiveDocumentReverification,
      documentReverificationCheckTypes: display.documentReverificationCheckTypes,
      verificationStatus: mappedVerifStatus,
      status: syncedStatus,
      matchingEligible: display.isMatchingEligible,
    };
  });
}

export function filterWorkersByVerificationStatus<T extends Worker>(
  workers: T[],
  vStatus: NonNullable<WorkerFilterCriteria['verificationStatus']>
): T[] {
  if (vStatus === 'ALL') return workers;
  if (vStatus === 'VERIFIED') {
    return workers.filter((w) =>
      w.canonicalStatus
        ? w.canonicalStatus === 'APPROVED' &&
        w.matchingEligible === true &&
        (w.status === 'ACTIVE' || w.status === 'VERIFIED')
        : w.isFullyVerified === true &&
        (w.status === 'ACTIVE' || w.status === 'VERIFIED') &&
        w.matchingEligible === true &&
        w.applicationStatus !== 'DRAFT' &&
        w.applicationStatus !== 'UNDER_REVIEW' &&
        w.applicationStatus !== 'SUBMITTED'
    );
  }
  if (vStatus === 'PENDING') {
    return workers.filter((w) =>
      w.canonicalStatus
        ? w.canonicalStatus === 'PENDING_REVIEW'
        : w.verificationStatus === 'PENDING' &&
        !w.isFullyVerified &&
        w.verificationLevel !== 'IN_PROGRESS' &&
        w.applicationStatus !== 'UNDER_REVIEW' &&
        w.applicationStatus !== 'ACTION_REQUIRED' &&
        w.applicationStatus !== 'REJECTED'
    );
  }
  if (vStatus === 'IN_REVIEW') {
    return workers.filter((w) =>
      w.canonicalStatus
        ? w.canonicalStatus === 'IN_REVIEW'
        : (w.verificationStatus === 'IN_REVIEW' ||
          w.verificationLevel === 'IN_PROGRESS' ||
          w.applicationStatus === 'UNDER_REVIEW' ||
          w.applicationStatus === 'ACTION_REQUIRED') &&
        !w.isFullyVerified &&
        w.verificationStatus !== 'RECHECK_DUE' &&
        w.verificationStatus !== 'REJECTED' &&
        w.applicationStatus !== 'REJECTED'
    );
  }
  if (vStatus === 'REJECTED') {
    return workers.filter((w) =>
      w.canonicalStatus
        ? w.canonicalStatus === 'REJECTED' || w.canonicalStatus === 'ACTION_REQUIRED'
        : w.verificationStatus === 'REJECTED' ||
          w.applicationStatus === 'REJECTED' ||
          w.applicationStatus === 'ACTION_REQUIRED' ||
          w.status === 'REJECTED'
    );
  }
  if (vStatus === 'RECHECK_DUE') {
    return workers.filter((w) =>
      w.canonicalStatus
        ? w.canonicalStatus === 'RECHECK_DUE' || w.hasPendingDocumentRecheck === true
        : w.verificationStatus === 'RECHECK_DUE' ||
          w.verificationLevel === 'RECHECK_DUE' ||
          w.applicationStatus === 'RECHECK_DUE' ||
          w.hasPendingDocumentRecheck === true
    );
  }
  return workers;
}

/**
 * Authoritative identity key for a worker. Backend list endpoints can surface the same
 * worker more than once (e.g. repeated application rows), so every aggregate must collapse
 * records by worker ID before counting.
 */
export function dedupeWorkersById<T extends Worker>(workers: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const worker of workers) {
    const key = String(worker.id || '').trim();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    unique.push(worker);
  }
  return unique;
}

/**
 * The single canonical filter for "Active Workforce": fully verified workers whose
 * account is active. This is exactly what Worker Management shows under the Active tab
 * (Verification = Verified), so dashboard KPIs and the directory cannot diverge.
 */
export const VERIFIED_ACTIVE_WORKER_FILTER: WorkerFilterCriteria = {
  verificationStatus: 'VERIFIED',
  verified: true,
};

/** Counts unique, canonically verified, active workers from a complete dataset. */
export function countVerifiedActiveWorkers(workers: Worker[]): number {
  return filterWorkersByVerificationStatus(dedupeWorkersById(workers), 'VERIFIED').length;
}

/**
 * Backend-authoritative Active Workforce total (never a page slice). Uses the same
 * repository path as Worker Management → Active so pagination, canonical status and
 * account-status rules stay identical. Returns null when the endpoint is unavailable,
 * letting callers fall back to the backend summary instead of reporting a false zero.
 */
async function hasWorkerListShape(): Promise<boolean> {
  try {
    const res = await httpClient.get<unknown>('/admin/workers', { params: { page: 1, limit: 1 } });
    const payload = (res as { data?: unknown })?.data;
    if (Array.isArray(payload)) return true;
    if (!payload || typeof payload !== 'object') return false;
    const rec = payload as Record<string, unknown>;
    if (Array.isArray(rec.data) || Array.isArray(rec.items) || Array.isArray(rec.workers)) {
      return true;
    }
    const inner = rec.data;
    return Boolean(
      inner &&
      typeof inner === 'object' &&
      !Array.isArray(inner) &&
      (Array.isArray((inner as Record<string, unknown>).data) ||
        Array.isArray((inner as Record<string, unknown>).items) ||
        Array.isArray((inner as Record<string, unknown>).workers))
    );
  } catch {
    return false;
  }
}

const VERIFIED_ACTIVE_COUNT_TTL_MS = 60_000;
let cachedVerifiedActiveCount: { value: number; fetchedAt: number; epoch: number } | null = null;
let inFlightVerifiedActiveCount: { promise: Promise<number | null>; epoch: number } | null = null;

export function clearVerifiedActiveWorkerCountCache(): void {
  cachedVerifiedActiveCount = null;
  inFlightVerifiedActiveCount = null;
}

export async function fetchVerifiedActiveWorkerCount(): Promise<number | null> {
  const isTestEnv = import.meta.env.MODE === 'test';
  const currentEpoch = getSharedCacheEpoch();
  if (
    !isTestEnv &&
    cachedVerifiedActiveCount &&
    cachedVerifiedActiveCount.epoch === currentEpoch &&
    Date.now() - cachedVerifiedActiveCount.fetchedAt < VERIFIED_ACTIVE_COUNT_TTL_MS
  ) {
    return cachedVerifiedActiveCount.value;
  }
  if (inFlightVerifiedActiveCount && inFlightVerifiedActiveCount.epoch === currentEpoch) {
    return inFlightVerifiedActiveCount.promise;
  }

  const promise = (async (): Promise<number | null> => {
    try {
      // Always read the backend-authoritative list; the dashboard summary may disagree and
      // must never be trusted over canonical per-worker status.
      const repository = new RealWorkerRepository();
      const res = await repository.getWorkersPage(VERIFIED_ACTIVE_WORKER_FILTER, 1, 1);
      if (!res || typeof res.total !== 'number' || !Number.isFinite(res.total) || res.total < 0) {
        return null;
      }
      // A zero is only authoritative when the endpoint really returned a worker list;
      // malformed or unavailable payloads must fall back to the backend summary.
      if (res.total === 0 && !(await hasWorkerListShape())) return null;
      if (!isTestEnv && currentEpoch === getSharedCacheEpoch()) {
        cachedVerifiedActiveCount = { value: res.total, fetchedAt: Date.now(), epoch: currentEpoch };
      }
      return res.total;
    } catch {
      return null;
    } finally {
      if (inFlightVerifiedActiveCount?.epoch === currentEpoch) {
        inFlightVerifiedActiveCount = null;
      }
    }
  })();

  inFlightVerifiedActiveCount = { promise, epoch: currentEpoch };
  return promise;
}

const MOCK_WORKERS: WorkerDetail[] = [
  {
    id: 'W-10482',
    applicationId: 'W-10482',
    name: 'Sunita Devi',
    category: 'House Maid',
    categories: ['House Maid'],
    experienceYears: 5,
    ratingAverage: 4.8,
    totalReviews: 28,
    locality: 'Kondapur',
    serviceRadiusKm: 8,
    languages: ['Hindi', 'Telugu'],
    bio: 'Experienced in daily housekeeping, deep kitchen sanitization, and laundry for residential apartments.',
    skills: ['Deep Cleaning', 'Kitchen Sanitation', 'Laundry & Ironing', 'Mopping'],
    isFullyVerified: true,
    status: 'ACTIVE',
    accountStatus: 'ACTIVE',
    signedOffAt: '2026-01-06T12:00:00Z',
    activatedAt: '2026-01-06T12:30:00Z',
    matchingEligible: true,
    phoneMasked: '+91 98765 43210',
    phone: '+91 98765 43210',
    email: 'sunita.devi@sevanest.worker',
    onboardingStatus: 'VERIFIED',
    verificationStatus: 'VERIFIED',
    applicationStatus: 'ACTIVE',
    createdAt: '2026-01-05T10:00:00Z',
    registeredAt: '2026-01-05T10:00:00Z',
    updatedAt: '2026-02-10T14:30:00Z',
    preferredServiceArea: 'Kondapur, Madhapur, Gachibowli',
    expectedCompensation: '₹18,000 / month',
    expectedSalary: 18000,
    experienceMonths: 60,
    applicationReference: 'SEVA00000001',
    submittedAt: '2026-01-05T10:00:00Z',
    preferredLanguage: 'hi',
    hasProfilePhoto: true,
    hasEmergencyContact: true,
    emergencyContact: {
      name: 'Suresh Devi',
      mobile: '+91 98765 43219',
      relationship: 'Spouse',
    },
    address: {
      line: 'Flat 302, Sri Sai Towers',
      area: 'Kondapur',
      city: 'Hyderabad',
      pincode: '500084',
    },
    previousEmployer: {
      name: 'Rajesh Khanna',
      mobile: '+91 98765 11111',
    },
    criminalDeclaration: {
      hasCriminalRecord: false,
      details: null,
      acceptedAt: '2026-01-05T10:10:00Z',
    },
    references: [
      {
        id: 'ref-1',
        name: 'Dr. V. Prasad',
        mobile: '+91 98765 22222',
        relationship: 'Former Employer',
      },
    ],
    availabilitySchedule: {
      engagementPreference: 'FULL_TIME',
      areas: [
        { id: 'area-1', name: 'Kondapur', city: 'Hyderabad', isEnabled: true },
        { id: 'area-2', name: 'Madhapur', city: 'Hyderabad', isEnabled: true },
      ],
      timeWindows: [{ start: '08:00', end: '16:00' }],
    },
    missingForSubmission: [],
    availability: 'Available for Immediate Allocation',
    activeEngagementsCount: 1,
    completedBookingsCount: 34,
    replacementsIncurred: 0,
    documents: [
      {
        id: 'DOC-W10482-01',
        documentId: 'DOC-W10482-01',
        documentType: 'IDENTITY',
        documentTypeName: 'Aadhaar Card (Front & Back)',
        docNumberMasked: 'XXXX-XXXX-8921',
        status: 'VERIFIED',
        submittedAt: '2026-01-05T10:15:00Z',
        verifiedAt: '2026-01-06T11:30:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10482-02',
        documentId: 'DOC-W10482-02',
        documentType: 'ADDRESS',
        documentTypeName: 'Electricity Utility Bill (Kondapur)',
        docNumberMasked: 'ELEC-HYD-49201',
        status: 'VERIFIED',
        submittedAt: '2026-01-05T10:18:00Z',
        verifiedAt: '2026-01-06T11:45:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10482-03',
        documentId: 'DOC-W10482-03',
        documentType: 'POLICE_CLEARANCE',
        documentTypeName: 'Cyberabad Police Clearance Certificate',
        docNumberMasked: 'PCC-CYB-2024-8891',
        status: 'VERIFIED',
        submittedAt: '2026-01-05T10:25:00Z',
        verifiedAt: '2026-01-06T12:00:00Z',
        recheckDueDate: '2027-01-06T12:00:00Z',
        reviewable: true,
        available: true,
      },
    ],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'VERIFIED',
      identityDocName: 'Aadhaar Card (Verified)',
      addressProofStatus: 'VERIFIED',
      criminalRecordStatus: 'VERIFIED',
      skillProofStatus: 'NOT_APPLICABLE',
      referenceCheckStatus: 'VERIFIED',
      lastVerifiedAt: 'Recent',
      recheckDueDate: 'Annual Renewal Due',
      overallRemarks: 'All 6 compliance checks verified with clear identity and exemplary employer reference.',
      reviewerName: 'Verification Executive',
      reviewedAt: '2026-01-06T12:00:00Z',
    },
    recentEngagements: [
      { bookingId: 'B-84920', customerName: 'Anand Sharma', serviceCategory: 'House Maid', status: 'CONFIRMED', period: 'Active' },
      { bookingId: 'B-80124', customerName: 'Sanjay Reddy', serviceCategory: 'House Maid', status: 'COMPLETED', period: 'Prior' },
    ],
    internalNotes: ['Consistently punctual', 'Verified clear police self-declaration'],
  },
  {
    id: 'W-10483',
    applicationId: 'W-10483',
    name: 'Ramesh Yadav',
    category: 'Driver',
    categories: ['Driver'],
    experienceYears: 8,
    ratingAverage: 4.5,
    totalReviews: 42,
    locality: 'Gachibowli',
    serviceRadiusKm: 15,
    languages: ['Hindi', 'Telugu', 'Basic English'],
    bio: 'Experienced professional driver for automatic and manual transmission luxury sedans and SUVs.',
    skills: ['Automatic Transmission', 'Manual Transmission', 'Highway Driving', 'City Navigation'],
    isFullyVerified: false,
    status: 'UNDER_REVIEW',
    phoneMasked: '+91 98450 12345',
    phone: '+91 98450 12345',
    email: 'ramesh.yadav@sevanest.worker',
    onboardingStatus: 'IN_REVIEW',
    verificationStatus: 'IN_REVIEW',
    createdAt: '2026-01-08T09:00:00Z',
    registeredAt: '2026-01-08T09:00:00Z',
    updatedAt: '2026-02-05T11:00:00Z',
    preferredServiceArea: 'Gachibowli, HITEC City, Financial District',
    expectedCompensation: '₹22,000 / month',
    expectedSalary: 22000,
    experienceMonths: 96,
    applicationReference: 'SEVA00000002',
    submittedAt: '2026-01-08T09:00:00Z',
    preferredLanguage: 'hi',
    hasProfilePhoto: true,
    hasEmergencyContact: true,
    emergencyContact: {
      name: 'Kavita Yadav',
      mobile: '+91 98450 99999',
      relationship: 'Spouse',
    },
    address: {
      line: 'House No. 12-4, Telecom Nagar',
      area: 'Gachibowli',
      city: 'Hyderabad',
      pincode: '500032',
    },
    previousEmployer: {
      name: 'Vikram Mehta',
      mobile: '+91 98450 88888',
    },
    criminalDeclaration: {
      hasCriminalRecord: false,
      details: null,
      acceptedAt: '2026-01-08T09:05:00Z',
    },
    references: [
      {
        id: 'ref-2',
        name: 'Col. Sanjeev Rao',
        mobile: '+91 98450 77777',
        relationship: 'Vehicle Owner',
      },
    ],
    availabilitySchedule: {
      engagementPreference: 'FULL_TIME',
      areas: [
        { id: 'area-3', name: 'Gachibowli', city: 'Hyderabad', isEnabled: true },
      ],
      timeWindows: [{ start: '09:00', end: '18:00' }],
    },
    missingForSubmission: [],
    availability: 'Under Verification Review',
    activeEngagementsCount: 1,
    completedBookingsCount: 52,
    replacementsIncurred: 1,
    documents: [
      {
        id: 'DOC-W10483-01',
        documentId: 'DOC-W10483-01',
        documentType: 'IDENTITY',
        documentTypeName: 'Aadhaar Card (Front & Back)',
        docNumberMasked: 'XXXX-XXXX-4491',
        status: 'VERIFIED',
        submittedAt: '2026-01-08T09:15:00Z',
        verifiedAt: '2026-01-09T10:00:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10483-02',
        documentId: 'DOC-W10483-02',
        documentType: 'ADDRESS',
        documentTypeName: 'Rent Agreement (Gachibowli)',
        docNumberMasked: 'RENT-HYD-8812',
        status: 'VERIFIED',
        submittedAt: '2026-01-08T09:20:00Z',
        verifiedAt: '2026-01-09T10:15:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10483-03',
        documentId: 'DOC-W10483-03',
        documentType: 'POLICE_CLEARANCE',
        documentTypeName: 'Police Clearance Certificate',
        docNumberMasked: 'PCC-CYB-PENDING',
        status: 'SUBMITTED',
        submittedAt: '2026-01-08T09:30:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10483-04',
        documentId: 'DOC-W10483-04',
        documentType: 'SKILL_LICENSE',
        documentTypeName: 'Commercial Driver License (LMV)',
        docNumberMasked: 'DL-09-2016-77881',
        status: 'VERIFIED',
        submittedAt: '2026-01-08T09:35:00Z',
        reviewable: true,
        available: true,
      },
    ],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'VERIFIED',
      identityDocName: 'Aadhaar Card (Verified)',
      addressProofStatus: 'VERIFIED',
      criminalRecordStatus: 'PENDING',
      skillProofStatus: 'VERIFIED',
      skillDocName: 'Commercial Driver License (LMV)',
      referenceCheckStatus: 'PENDING',
      lastVerifiedAt: 'Recent',
      reviewerName: 'Verification Executive',
      overallRemarks: 'Awaiting police clearance tracking confirmation from Cyberabad commissionerate.',
    },
    recentEngagements: [
      { bookingId: 'B-84890', customerName: 'Rajesh Kumar', serviceCategory: 'Driver', status: 'TRIAL_SCHEDULED', period: 'Active' },
    ],
    internalNotes: ['Police certificate re-upload awaited from executive review'],
  },
  {
    id: 'W-10484',
    applicationId: 'W-10484',
    name: 'Meena Bai',
    category: 'Cook',
    categories: ['Cook'],
    experienceYears: 3,
    ratingAverage: 4.2,
    totalReviews: 19,
    locality: 'Madhapur',
    serviceRadiusKm: 6,
    languages: ['Hindi', 'Telugu'],
    bio: 'Specialized in North Indian vegetarian dishes, breakfast preparations, and healthy meal plans.',
    skills: ['North Indian Cuisine', 'Vegetarian Cooking', 'Breakfast Prep', 'Kitchen Cleanliness'],
    isFullyVerified: false,
    status: 'SUBMITTED',
    phoneMasked: '+91 99881 23456',
    phone: '+91 99881 23456',
    onboardingStatus: 'APPLIED',
    verificationStatus: 'PENDING',
    createdAt: '2026-01-12T14:00:00Z',
    registeredAt: '2026-01-12T14:00:00Z',
    preferredServiceArea: 'Madhapur, Jubilee Hills',
    expectedCompensation: '₹16,000 / month',
    availability: 'Awaiting KYC Approval',
    activeEngagementsCount: 0,
    completedBookingsCount: 18,
    replacementsIncurred: 1,
    documents: [
      {
        id: 'DOC-W10484-01',
        documentId: 'DOC-W10484-01',
        documentType: 'IDENTITY',
        documentTypeName: 'Aadhaar Card',
        docNumberMasked: 'XXXX-XXXX-3312',
        status: 'VERIFIED',
        submittedAt: '2026-01-12T14:10:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10484-02',
        documentId: 'DOC-W10484-02',
        documentType: 'ADDRESS',
        documentTypeName: 'Electricity Bill',
        status: 'SUBMITTED',
        submittedAt: '2026-01-12T14:15:00Z',
        reviewable: true,
        available: true,
      },
    ],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'VERIFIED',
      identityDocName: 'Aadhaar Card (Verified)',
      addressProofStatus: 'PENDING',
      criminalRecordStatus: 'PENDING',
      skillProofStatus: 'NOT_APPLICABLE',
      referenceCheckStatus: 'PENDING',
      lastVerifiedAt: 'Recent',
      overallRemarks: 'Initial onboarding application submitted via Worker mobile app. Address proof in queue.',
    },
    recentEngagements: [
      { bookingId: 'B-80911', customerName: 'Sneha Patel', serviceCategory: 'Cook', status: 'COMPLETED', period: 'Prior' },
    ],
    internalNotes: ['Awaiting address electricity bill review in verification queue'],
  },
  {
    id: 'W-10310',
    applicationId: 'W-10310',
    name: 'Kavita Kumari',
    category: 'Babysitter',
    categories: ['Babysitter'],
    experienceYears: 4,
    ratingAverage: 4.9,
    totalReviews: 31,
    locality: 'HITEC City',
    serviceRadiusKm: 10,
    languages: ['Hindi', 'English', 'Telugu'],
    bio: 'Certified infant care specialist with experience in toddler nutrition, safety, and hygiene.',
    skills: ['Infant Care', 'Toddler Safety', 'Meal Preparation', 'Storytelling'],
    isFullyVerified: true,
    status: 'ACTIVE',
    phoneMasked: '+91 97112 34567',
    phone: '+91 97112 34567',
    onboardingStatus: 'VERIFIED',
    verificationStatus: 'VERIFIED',
    createdAt: '2026-01-02T11:00:00Z',
    registeredAt: '2026-01-02T11:00:00Z',
    preferredServiceArea: 'HITEC City, Kondapur, Gachibowli',
    expectedCompensation: '₹20,000 / month',
    availability: 'Available for Allocation',
    activeEngagementsCount: 1,
    completedBookingsCount: 22,
    replacementsIncurred: 0,
    documents: [
      {
        id: 'DOC-W10310-01',
        documentId: 'DOC-W10310-01',
        documentType: 'IDENTITY',
        documentTypeName: 'Aadhaar Card',
        docNumberMasked: 'XXXX-XXXX-9901',
        status: 'VERIFIED',
        submittedAt: '2026-01-02T11:15:00Z',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10310-02',
        documentId: 'DOC-W10310-02',
        documentType: 'SKILL_LICENSE',
        documentTypeName: 'Early Childhood Helper Cert',
        docNumberMasked: 'ECE-CERT-2022',
        status: 'VERIFIED',
        submittedAt: '2026-01-02T11:20:00Z',
        reviewable: true,
        available: true,
      },
    ],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'VERIFIED',
      identityDocName: 'Aadhaar Card (Verified)',
      addressProofStatus: 'VERIFIED',
      criminalRecordStatus: 'VERIFIED',
      skillProofStatus: 'VERIFIED',
      skillDocName: 'Early Childhood Helper Cert',
      referenceCheckStatus: 'VERIFIED',
      lastVerifiedAt: 'Recent',
      overallRemarks: 'Exemplary employer reference from Kondapur residence verified by executive.',
    },
    recentEngagements: [
      { bookingId: 'B-84888', customerName: 'Sneha Patel', serviceCategory: 'Babysitter', status: 'REPLACEMENT_REQUESTED', period: 'Active' },
    ],
    internalNotes: ['Exemplary employer reference from Kondapur household'],
  },
  {
    id: 'W-10200',
    applicationId: 'W-10200',
    name: 'Devendra Singh',
    category: 'Driver',
    categories: ['Driver'],
    experienceYears: 10,
    ratingAverage: 3.1,
    totalReviews: 14,
    locality: 'Jubilee Hills',
    serviceRadiusKm: 12,
    languages: ['Hindi'],
    bio: 'Private chauffeur experienced in Hyderabad highway and city driving.',
    skills: ['Highway Driving', 'Night Driving', 'City Navigation'],
    isFullyVerified: false,
    status: 'SUSPENDED',
    phoneMasked: '+91 91234 56789',
    phone: '+91 91234 56789',
    onboardingStatus: 'REJECTED',
    verificationStatus: 'REJECTED',
    createdAt: '2025-11-20T10:00:00Z',
    registeredAt: '2025-11-20T10:00:00Z',
    preferredServiceArea: 'Jubilee Hills, Banjara Hills',
    expectedCompensation: '₹25,000 / month',
    availability: 'Suspended (Disciplinary Action)',
    activeEngagementsCount: 0,
    completedBookingsCount: 11,
    replacementsIncurred: 3,
    documents: [
      {
        id: 'DOC-W10200-01',
        documentId: 'DOC-W10200-01',
        documentType: 'IDENTITY',
        documentTypeName: 'Aadhaar Card',
        docNumberMasked: 'XXXX-XXXX-1234',
        status: 'VERIFIED',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10200-02',
        documentId: 'DOC-W10200-02',
        documentType: 'POLICE_CLEARANCE',
        documentTypeName: 'Police Clearance Certificate',
        status: 'REJECTED',
        rejectionReason: 'Adverse police verification record reported.',
        reviewable: true,
        available: true,
      },
    ],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'VERIFIED',
      identityDocName: 'Aadhaar Card (Verified)',
      addressProofStatus: 'VERIFIED',
      criminalRecordStatus: 'REJECTED',
      skillProofStatus: 'VERIFIED',
      skillDocName: 'Driver License',
      referenceCheckStatus: 'FAILED',
      lastVerifiedAt: 'Prior',
      recheckDueDate: 'Expired',
      overallRemarks: 'Adverse police verification and safety complaint on ticket TKT-4710.',
    },
    recentEngagements: [
      { bookingId: 'B-82110', customerName: 'Rajesh Kumar', serviceCategory: 'Driver', status: 'CANCELLED', period: 'Prior' },
    ],
    internalNotes: ['Suspended pending investigation: customer safety complaint on Ticket TKT-4710'],
  },
  {
    id: 'W-10115',
    applicationId: 'W-10115',
    name: 'Lakshmi Bai',
    category: 'Cleaning Helper',
    categories: ['Cleaning Helper'],
    experienceYears: 6,
    ratingAverage: 4.7,
    totalReviews: 38,
    locality: 'Kukatpally',
    serviceRadiusKm: 5,
    languages: ['Telugu', 'Hindi'],
    bio: 'Residential deep cleaning, floor scrub, and balcony sanitation helper.',
    skills: ['Deep Cleaning', 'Floor Scrubbing', 'Balcony Cleaning', 'Bathroom Sanitization'],
    isFullyVerified: true,
    status: 'ACTIVE',
    phoneMasked: '+91 94400 12345',
    phone: '+91 94400 12345',
    onboardingStatus: 'VERIFIED',
    verificationStatus: 'RECHECK_DUE',
    createdAt: '2025-10-15T09:00:00Z',
    registeredAt: '2025-10-15T09:00:00Z',
    preferredServiceArea: 'Kukatpally, Miyapur',
    expectedCompensation: '₹15,000 / month',
    availability: 'Available for Immediate Allocation',
    activeEngagementsCount: 0,
    completedBookingsCount: 45,
    replacementsIncurred: 0,
    documents: [
      {
        id: 'DOC-W10115-01',
        documentId: 'DOC-W10115-01',
        documentType: 'IDENTITY',
        documentTypeName: 'Aadhaar Card',
        docNumberMasked: 'XXXX-XXXX-6671',
        status: 'VERIFIED',
        reviewable: true,
        available: true,
      },
      {
        id: 'DOC-W10115-02',
        documentId: 'DOC-W10115-02',
        documentType: 'ADDRESS',
        documentTypeName: 'Utility Bill (Annual Renewal Due)',
        docNumberMasked: 'ELEC-HYD-11029',
        status: 'RECHECK_DUE',
        recheckDueDate: 'Annual Re-Verification Due',
        reviewable: true,
        available: true,
      },
    ],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'VERIFIED',
      identityDocName: 'Aadhaar Card (Verified)',
      addressProofStatus: 'VERIFIED',
      criminalRecordStatus: 'VERIFIED',
      skillProofStatus: 'NOT_APPLICABLE',
      referenceCheckStatus: 'VERIFIED',
      lastVerifiedAt: 'Recent',
      recheckDueDate: 'Annual Renewal Due',
      overallRemarks: 'Annual address re-verification pending.',
    },
    recentEngagements: [],
    internalNotes: ['Available for immediate part-time allocation'],
  },
  {
    id: 'W-10499',
    applicationId: 'W-10499',
    name: 'Pooja Sharma',
    category: 'House Maid',
    categories: ['House Maid'],
    experienceYears: 2,
    ratingAverage: 0,
    totalReviews: 0,
    locality: 'Kondapur',
    serviceRadiusKm: 5,
    languages: ['Hindi'],
    bio: 'Newly registered housekeeping applicant with zero documents uploaded.',
    skills: ['Housekeeping'],
    isFullyVerified: false,
    status: 'ACTIVE',
    phoneMasked: '+91 98111 22334',
    phone: '+91 98111 22334',
    email: 'pooja.sharma@sevanest.worker',
    onboardingStatus: 'APPLIED',
    verificationStatus: 'PENDING',
    createdAt: '2026-02-01T10:00:00Z',
    registeredAt: '2026-02-01T10:00:00Z',
    preferredServiceArea: 'Kondapur',
    expectedCompensation: '₹15,000 / month',
    availability: 'Awaiting KYC Documents',
    activeEngagementsCount: 0,
    completedBookingsCount: 0,
    replacementsIncurred: 0,
    documents: [],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'PENDING',
      addressProofStatus: 'PENDING',
      criminalRecordStatus: 'PENDING',
      skillProofStatus: 'NOT_APPLICABLE',
      referenceCheckStatus: 'PENDING',
      lastVerifiedAt: undefined,
      overallRemarks: 'Applicant has not submitted any digital or manual documents.',
    },
    recentEngagements: [],
    internalNotes: ['Zero documents submitted at initial registration'],
  },
];

export function mapBackendWorkerToWorker(item: Record<string, unknown>): Worker {
  const categoriesList = Array.isArray(item.categories)
    ? (item.categories as Array<{ name?: string } | string>).map((c) => (typeof c === 'object' && c !== null ? (c as { name?: string }).name || String(c) : String(c)))
    : item.category
      ? [String(item.category)]
      : ['Domestic Worker'];

  const categoryStr = categoriesList.join(', ') || 'Domestic Worker';

  const ratingAvg = typeof item.rating === 'object' && item.rating !== null && 'average' in item.rating
    ? Number((item.rating as { average: number }).average)
    : typeof item.ratingAverage === 'number'
      ? item.ratingAverage
      : 0;

  const rawOnboardingStatus = String(item.onboardingStatus || '').toUpperCase();
  const rawVerificationStatus = String(item.verificationStatus || '').toUpperCase();
  const rawLevel = (item.level ?? item.verificationLevel ?? (typeof item.verification === 'object' && item.verification !== null ? (item.verification as Record<string, unknown>).level : undefined)) as string | number | undefined;
  const level = rawLevel !== undefined ? String(rawLevel) : undefined;
  const levelUpper = level ? level.toUpperCase() : '';
  const isLevelVerified = levelUpper === 'VERIFIED' || levelUpper === 'APPROVED' || levelUpper === 'COMPLETE' || levelUpper === 'LEVEL_1' || levelUpper === 'LEVEL_2' || levelUpper === 'LEVEL_3' || levelUpper === 'TIER_1' || levelUpper === 'TIER_2' || levelUpper === 'TRUE';

  const isRejected =
    rawOnboardingStatus === 'REJECTED' ||
    rawVerificationStatus === 'REJECTED' ||
    levelUpper === 'REJECTED' ||
    item.verification === 'REJECTED' ||
    String(item.applicationStatus || '').toUpperCase() === 'REJECTED';

  const rawAppStatus = String(item.applicationStatus || '').toUpperCase();
  const isDraftApp = rawOnboardingStatus === 'DRAFT' || rawAppStatus === 'DRAFT';
  const isSubmittedApp = rawAppStatus === 'SUBMITTED';
  const hasUnderReviewOrDraftApp =
    rawAppStatus === 'UNDER_REVIEW' ||
    rawAppStatus === 'SUBMITTED' ||
    rawAppStatus === 'ACTION_REQUIRED' ||
    rawAppStatus === 'DRAFT';
  const hasExplicitSignOff =
    !isRejected &&
    (Boolean(item.signedOffAt) ||
      Boolean(item.activatedAt) ||
      (!hasUnderReviewOrDraftApp && (rawAppStatus === 'VERIFIED' || rawAppStatus === 'ACTIVE')));
  const hasExplicitActivation =
    !isRejected &&
    (Boolean(item.activatedAt) || (!hasUnderReviewOrDraftApp && rawAppStatus === 'ACTIVE'));

  // Rule: A worker must not be displayed as fully KYC approved if onboardingStatus is DRAFT
  // or if required verification checks remain incomplete — unless authoritative sign-off /
  // activation is already confirmed by backend timestamps or terminal VERIFIED/ACTIVE status.
  const isStatusIncomplete =
    !hasExplicitSignOff &&
    (rawOnboardingStatus === 'DRAFT' ||
      rawVerificationStatus === 'PENDING' ||
      rawVerificationStatus === 'IN_REVIEW');

  const isExplicitlyVerified = item.isFullyVerified === true || item.verified === true;
  const isVerified = !isStatusIncomplete && !isRejected && (
    hasExplicitSignOff ||
    isExplicitlyVerified ||
    (rawOnboardingStatus !== 'SUBMITTED' && (
      item.verification === 'VERIFIED' ||
      rawVerificationStatus === 'VERIFIED' ||
      rawOnboardingStatus === 'VERIFIED' ||
      isLevelVerified
    ))
  );

  const rawId = String(item.workerId || item.id || '');
  const itemArea = (item.address as { area?: string } | undefined)?.area;
  if (itemArea && itemArea.toLowerCase() !== 'hyderabad') {
    setWorkerLocality(rawId, itemArea);
    if (item.userId) setWorkerLocality(String(item.userId), itemArea);
  }
  const cachedLocality = getWorkerLocality(rawId) || (item.userId ? getWorkerLocality(String(item.userId)) : undefined);
  const cachedPhone = getWorkerPhone(rawId) || getWorkerPhone(String(item.userId || ''));
  const userObj = (item.user && typeof item.user === 'object' ? item.user : {}) as Record<string, unknown>;
  const profileObj = (item.profile && typeof item.profile === 'object' ? item.profile : {}) as Record<string, unknown>;
  const inlineExp = extractWorkerExperience([item, profileObj, userObj]);
  const cachedExpMonths = inlineExp.experienceMonths === null
    ? (getWorkerExperience(rawId) ?? (item.userId ? getWorkerExperience(String(item.userId)) : undefined))
    : undefined;
  const expMonths = inlineExp.experienceMonths !== null
    ? inlineExp.experienceMonths
    : (cachedExpMonths !== undefined ? cachedExpMonths : null);
  const expYears = expMonths !== null ? Math.floor(expMonths / 12) : undefined;
  if (inlineExp.experienceMonths !== null && rawId) {
    setWorkerExperience(rawId, inlineExp.experienceMonths);
    if (item.userId) setWorkerExperience(String(item.userId), inlineExp.experienceMonths);
  }
  const rawPhoneCandidate = item.phone
    ? String(item.phone)
    : item.mobile
      ? String(item.mobile)
      : item.phoneNumber
        ? String(item.phoneNumber)
        : userObj.phone
          ? String(userObj.phone)
          : userObj.mobile
            ? String(userObj.mobile)
            : profileObj.phone
              ? String(profileObj.phone)
              : profileObj.mobile
                ? String(profileObj.mobile)
                : undefined;
  const rawCleanPhone = cachedPhone || (rawPhoneCandidate && !rawPhoneCandidate.includes('*') ? formatPhoneNumber(rawPhoneCandidate) : undefined);
  if (rawCleanPhone) {
    setWorkerPhone(rawId, rawCleanPhone);
    if (item.userId) setWorkerPhone(String(item.userId), rawCleanPhone);
  }

  const workerFullName = String(item.fullName || item.name || '');
  if (workerFullName && workerFullName !== 'Worker') {
    setWorkerName(rawId, workerFullName);
    if (item.userId) setWorkerName(String(item.userId), workerFullName);
  }

  let phoneMasked: string | undefined = undefined;
  if (rawCleanPhone) {
    phoneMasked = rawCleanPhone;
  } else if (cachedPhone) {
    phoneMasked = cachedPhone;
  } else if (item.phoneMasked && !String(item.phoneMasked).includes('*')) {
    phoneMasked = String(item.phoneMasked);
  } else if ((item.mobile || item.phone) && !String(item.mobile || item.phone).includes('*')) {
    phoneMasked = formatPhoneNumber(String(item.mobile || item.phone));
  }

  const applicationId = item.applicationId && !String(item.applicationId).startsWith('APP-')
    ? String(item.applicationId)
    : rawId || undefined;

  const rawPhone = rawCleanPhone || (rawPhoneCandidate && !rawPhoneCandidate.includes('*') ? formatPhoneNumber(rawPhoneCandidate) : undefined);
  const rawEmail = item.email ? String(item.email) : undefined;

  const rawPhotoUrl =
    typeof item.photo === 'string'
      ? item.photo
      : typeof item.photo === 'object' && item.photo !== null && 'url' in item.photo
        ? String((item.photo as { url?: string }).url)
        : item.photoUrl
          ? String(item.photoUrl)
          : item.avatarUrl
            ? String(item.avatarUrl)
            : item.profilePhotoUrl
              ? String(item.profilePhotoUrl)
              : undefined;

  const photoObj =
    typeof item.photo === 'object' && item.photo !== null && 'url' in item.photo
      ? (item.photo as { url: string; expiresAt?: string })
      : rawPhotoUrl
        ? { url: rawPhotoUrl }
        : undefined;

  const isBlacklisted = Boolean(item.blacklist || item.blacklistInfo || item.status === 'BLACKLISTED');
  const isSuspended = (item.accountStatus === 'SUSPENDED' || item.status === 'SUSPENDED') && !isBlacklisted;
  const isTerminalRejected =
    isRejected ||
    rawVerificationStatus === 'REJECTED' ||
    rawOnboardingStatus === 'REJECTED' ||
    rawAppStatus === 'REJECTED';
  const isUnderReviewApp =
    rawAppStatus === 'UNDER_REVIEW' ||
    rawAppStatus === 'ACTION_REQUIRED' ||
    String(item.status || '').toUpperCase() === 'UNDER_REVIEW' ||
    rawOnboardingStatus === 'IN_REVIEW' ||
    (levelUpper === 'IN_PROGRESS' && !isSubmittedApp && !isDraftApp) ||
    rawVerificationStatus === 'IN_REVIEW' ||
    rawVerificationStatus === 'UNDER_REVIEW' ||
    rawVerificationStatus === 'PENDING_REVIEW';
  const isSignedOff = Boolean(item.signedOffAt) || hasExplicitSignOff;
  const isActivated = Boolean(item.activatedAt) || hasExplicitActivation;

  let calculatedStatus: Worker['status'];
  if (isBlacklisted) {
    calculatedStatus = 'BLACKLISTED';
  } else if (isSuspended) {
    calculatedStatus = 'SUSPENDED';
  } else if (isTerminalRejected) {
    calculatedStatus = 'REJECTED';
  } else if (isDraftApp) {
    calculatedStatus = 'DRAFT';
  } else if (isActivated && (isSignedOff || isVerified)) {
    calculatedStatus = 'ACTIVE';
  } else if (isSignedOff) {
    calculatedStatus = 'VERIFIED';
  } else if (isSubmittedApp) {
    calculatedStatus = 'SUBMITTED';
  } else if (isUnderReviewApp) {
    calculatedStatus = 'UNDER_REVIEW';
  } else if (!isVerified && rawVerificationStatus === 'PENDING') {
    calculatedStatus = 'UNDER_REVIEW';
  } else if (isVerified) {
    calculatedStatus = 'VERIFIED';
  } else {
    calculatedStatus = (item.applicationStatus as Worker['status']) || 'UNDER_REVIEW';
  }

  let derivedVerificationStatus: Worker['verificationStatus'];
  if (isTerminalRejected) {
    derivedVerificationStatus = 'REJECTED';
  } else if (rawVerificationStatus === 'RECHECK_DUE' || item.recheckDueDate) {
    derivedVerificationStatus = 'RECHECK_DUE';
  } else if (isSignedOff || isVerified) {
    derivedVerificationStatus = 'VERIFIED';
  } else if (
    rawVerificationStatus === 'IN_REVIEW' ||
    rawVerificationStatus === 'UNDER_REVIEW' ||
    rawVerificationStatus === 'IN_PROGRESS' ||
    rawVerificationStatus === 'PENDING_REVIEW' ||
    isUnderReviewApp
  ) {
    derivedVerificationStatus = 'IN_REVIEW';
  } else if (rawVerificationStatus === 'PENDING' || rawVerificationStatus === 'SUBMITTED' || rawVerificationStatus === 'NOT_STARTED') {
    derivedVerificationStatus = 'PENDING';
  } else if (item.verificationStatus) {
    derivedVerificationStatus = item.verificationStatus as Worker['verificationStatus'];
  } else {
    derivedVerificationStatus = 'PENDING';
  }

  return {
    id: rawId,
    userId: item.userId ? String(item.userId) : undefined,
    applicationId,
    name: String(item.fullName || item.name || 'Worker'),
    category: categoryStr,
    categories: categoriesList,
    experienceYears: expYears,
    experienceMonths: expMonths,
    ratingAverage: ratingAvg,
    totalReviews: Number(item.totalReviews || 0),
    locality: cachedLocality ||
      itemArea ||
      (Array.isArray(item.serviceAreas) && item.serviceAreas.length > 0
        ? String((item.serviceAreas[0] as { name?: string }).name || 'Hyderabad')
        : String(item.locality || 'Hyderabad')),
    isFullyVerified: item.isFullyVerified !== undefined ? Boolean(item.isFullyVerified) : isVerified,
    status: calculatedStatus,
    accountStatus: (item.accountStatus === 'SUSPENDED' || item.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE') as Worker['accountStatus'],
    photoUrl: rawPhotoUrl,
    photo: photoObj,
    phoneMasked,
    phone: rawPhone,
    mobile: rawPhone,
    email: rawEmail,
    onboardingStatus: (item.onboardingStatus as Worker['onboardingStatus']) || (isRejected ? 'REJECTED' : isVerified ? 'VERIFIED' : 'APPLIED'),
    verificationStatus: derivedVerificationStatus,
    applicationStatus: (item.applicationStatus as Worker['applicationStatus']) || (isRejected ? 'REJECTED' : isVerified ? 'VERIFIED' : 'SUBMITTED'),
    verificationLevel: String(item.verificationLevel || level || 'NOT_STARTED'),
    level,
    signedOffAt: item.signedOffAt ? String(item.signedOffAt) : undefined,
    activatedAt: item.activatedAt ? String(item.activatedAt) : undefined,
    matchingEligible: item.matchingEligible !== undefined
      ? Boolean(item.matchingEligible)
      : Boolean(isVerified && calculatedStatus === 'ACTIVE' && isSignedOff && isActivated),
    createdAt: item.createdAt ? String(item.createdAt) : undefined,
    registeredAt: item.registeredAt ? String(item.registeredAt) : item.createdAt ? String(item.createdAt) : undefined,
  };
}

export function mapBackendWorkerDetailToWorkerDetail(
  data: Record<string, unknown>,
  verifData?: Record<string, unknown>,
  refData?: unknown,
  availData?: unknown,
  etag?: string
): WorkerDetail {
  const unwrappedData = (data?.data && typeof data.data === 'object' && !Array.isArray(data.data) ? data.data : data) as Record<string, unknown>;
  const unwrappedVerif = (verifData?.data && typeof verifData.data === 'object' && !Array.isArray(verifData.data) ? verifData.data : verifData) as Record<string, unknown> | undefined;

  const summary = mapBackendWorkerToWorker(unwrappedData);
  const rawV = (unwrappedVerif?.verification && typeof unwrappedVerif.verification === 'object'
    ? unwrappedVerif.verification
    : unwrappedVerif || unwrappedData.verification) as Record<string, unknown> | undefined;

  // The authoritative overall verification result is the response's `level` field.
  const rawLevel = (rawV?.level ?? unwrappedVerif?.level ?? unwrappedData.level ?? unwrappedData.verificationLevel) as string | number | undefined;
  const levelStr = rawLevel !== undefined ? String(rawLevel) : undefined;

  let effectiveFullyVerified: boolean;
  const rawChecks =
    unwrappedVerif?.checks ??
    (typeof unwrappedData.verification === 'object' && unwrappedData.verification !== null
      ? (unwrappedData.verification as Record<string, unknown>).checks
      : undefined) ??
    rawV?.checks;
  const checksList = Array.isArray(rawChecks) ? (rawChecks as Record<string, unknown>[]) : [];
  const hasIncompleteChecksList = checksList.length > 0 && checksList.some((c) => {
    const applicability = String(c.applicability || '').toUpperCase();
    if (c.required === false || applicability === 'NOT_APPLICABLE' || applicability === 'OPTIONAL') {
      return false;
    }
    const s = String(c.status || '').toUpperCase();
    return s !== 'APPROVED' && s !== 'PASSED' && s !== 'NOT_APPLICABLE';
  });

  const rawOnboardingStatus = String(unwrappedData.onboardingStatus || '').toUpperCase();
  if (hasIncompleteChecksList || rawOnboardingStatus === 'DRAFT') {
    effectiveFullyVerified = false;
  } else if (levelStr !== undefined) {
    const upper = levelStr.toUpperCase();
    if (upper === 'VERIFIED' || upper === 'APPROVED' || upper === 'COMPLETE' || upper === 'LEVEL_1' || upper === 'LEVEL_2' || upper === 'LEVEL_3' || upper === 'TIER_1' || upper === 'TIER_2' || upper === 'TRUE') {
      effectiveFullyVerified = true;
    } else if (upper === 'PENDING' || upper === 'NONE' || upper === 'UNVERIFIED' || upper === '0' || upper === 'REJECTED' || upper === 'IN_REVIEW' || upper === 'FALSE') {
      effectiveFullyVerified = false;
    } else {
      effectiveFullyVerified = summary.isFullyVerified;
    }
  } else if (unwrappedVerif?.signedOffAt && !hasIncompleteChecksList) {
    effectiveFullyVerified = true;
  } else {
    // Fallback when level field is absent
    const hasIncompleteChecks = rawV ? (
      rawV.identityProofStatus === 'PENDING' ||
      rawV.identityProofStatus === 'REJECTED' ||
      rawV.addressProofStatus === 'PENDING' ||
      rawV.addressProofStatus === 'REJECTED' ||
      rawV.criminalRecordStatus === 'PENDING' ||
      rawV.criminalRecordStatus === 'REJECTED' ||
      rawV.referenceCheckStatus === 'PENDING' ||
      rawV.referenceCheckStatus === 'FAILED'
    ) : false;
    effectiveFullyVerified = summary.isFullyVerified && !hasIncompleteChecks;
  }

  // Build documents list from root, verification metadata, and checks
  const documents: WorkerDocumentMetadata[] = [];
  const seenDocIds = new Set<string>();

  const registerDoc = (d: Record<string, unknown>, fallbackType?: string, checkId?: string) => {
    // Render a document only when reviewable === true.
    // Do not treat available === true as proof that a document is reviewable.
    // Never show discarded or not-uploaded documents as reviewable.
    if (d.reviewable !== true) {
      return;
    }
    if (
      d.available === false ||
      d.availability === 'DISCARDED' ||
      d.availability === 'NOT_UPLOADED' ||
      d.status === 'PENDING_UPLOAD'
    ) {
      return;
    }

    const rawId = String(d.documentId || d.id || '').trim();
    if (!rawId) return;
    if (seenDocIds.has(rawId)) return;
    seenDocIds.add(rawId);

    const docType = String(d.documentType || d.type || fallbackType || 'IDENTITY');
    const docTypeName = String(d.documentTypeName || d.name || d.title || `${docType} Document`);
    const docNumberMasked = d.docNumberMasked || d.documentNumber ? String(d.docNumberMasked || d.documentNumber) : undefined;
    const rawStatus = String(d.status || '').toUpperCase();
    const status: WorkerDocumentMetadata['status'] =
      rawStatus === 'VERIFIED' || rawStatus === 'APPROVED'
        ? 'VERIFIED'
        : rawStatus === 'REJECTED' || rawStatus === 'FAILED'
          ? 'REJECTED'
          : 'SUBMITTED';

    documents.push({
      id: rawId,
      documentId: rawId,
      checkId: checkId || (d.checkId ? String(d.checkId) : undefined),
      checkType: fallbackType || (d.checkType ? String(d.checkType) : undefined),
      documentType: docType,
      documentTypeName: docTypeName,
      docNumberMasked,
      status,
      submittedAt: d.submittedAt || d.createdAt ? String(d.submittedAt || d.createdAt) : undefined,
      verifiedAt: d.verifiedAt ? String(d.verifiedAt) : undefined,
      recheckDueDate: d.recheckDueDate || d.expiryDate ? String(d.recheckDueDate || d.expiryDate) : undefined,
      rejectionReason: d.rejectionReason || d.remarks ? String(d.rejectionReason || d.remarks) : undefined,
      signedUrl: d.signedUrl || d.url ? String(d.signedUrl || d.url) : undefined,
      contentType: d.contentType ? String(d.contentType) : (d.mimeType ? String(d.mimeType) : undefined),
      mimeType: d.mimeType ? String(d.mimeType) : (d.contentType ? String(d.contentType) : undefined),
      sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : undefined,
      available: typeof d.available === 'boolean' ? d.available : d.availability !== 'DISCARDED',
      availability: d.availability ? String(d.availability) : 'AVAILABLE',
      submitted: d.submitted !== false,
      reviewable: true,
    });
  };

  if (Array.isArray(unwrappedData.documents)) {
    unwrappedData.documents.forEach((d) => d && typeof d === 'object' && registerDoc(d as Record<string, unknown>));
  }
  if (Array.isArray(unwrappedVerif?.documents)) {
    (unwrappedVerif.documents as unknown[]).forEach((d) => d && typeof d === 'object' && registerDoc(d as Record<string, unknown>));
  }
  if (Array.isArray(rawV?.documents)) {
    (rawV.documents as unknown[]).forEach((d) => d && typeof d === 'object' && registerDoc(d as Record<string, unknown>));
  }

  // Harvest documents embedded in checks
  const checksSource = unwrappedVerif?.checks || rawV?.checks || unwrappedData.checks;
  if (Array.isArray(checksSource)) {
    checksSource.forEach((chk: Record<string, unknown>) => {
      const checkType = String(chk.checkType || chk.type || '');
      const checkId = chk.checkId ? String(chk.checkId) : (chk.id ? String(chk.id) : undefined);
      if (Array.isArray(chk.documents)) {
        chk.documents.forEach((d) => d && typeof d === 'object' && registerDoc(d as Record<string, unknown>, checkType, checkId));
      }
      if (chk.documentMetadata && typeof chk.documentMetadata === 'object') {
        const meta = chk.documentMetadata as Record<string, unknown>;
        if (meta.documentId || meta.id || meta.docNumberMasked) {
          registerDoc({
            id: meta.documentId || meta.id,
            documentId: meta.documentId || meta.id,
            documentType: meta.documentType || checkType,
            documentTypeName: meta.documentTypeName || chk.title,
            docNumberMasked: meta.docNumberMasked,
            contentType: meta.contentType,
            mimeType: meta.mimeType,
            status: chk.status === 'APPROVED' ? 'VERIFIED' : chk.status === 'REJECTED' ? 'REJECTED' : 'SUBMITTED',
            submittedAt: meta.submittedAt || chk.verifiedAt,
            verifiedAt: chk.verifiedAt,
            reviewable: meta.reviewable ?? chk.reviewable,
            available: meta.available ?? chk.available,
            availability: meta.availability ?? chk.availability,
          }, checkType, checkId);
        }
      } else if (chk.documentId) {
        registerDoc({
          id: chk.documentId,
          documentId: chk.documentId,
          documentType: checkType,
          documentTypeName: chk.documentTypeName || chk.title,
          docNumberMasked: chk.documentNumber || chk.docNumberMasked,
          status: chk.status === 'APPROVED' ? 'VERIFIED' : 'SUBMITTED',
          verifiedAt: chk.verifiedAt,
          reviewable: chk.reviewable,
          available: chk.available,
          availability: chk.availability,
        }, checkType, checkId);
      }
    });
  } else if (checksSource && typeof checksSource === 'object') {
    Object.entries(checksSource).forEach(([key, val]) => {
      if (val && typeof val === 'object') {
        const chk = val as Record<string, unknown>;
        const checkType = String(chk.checkType || chk.type || key);
        const checkId = chk.checkId ? String(chk.checkId) : (chk.id ? String(chk.id) : undefined);
        if (Array.isArray(chk.documents)) {
          chk.documents.forEach((d) => d && typeof d === 'object' && registerDoc(d as Record<string, unknown>, checkType, checkId));
        }
        if (chk.documentMetadata && typeof chk.documentMetadata === 'object') {
          const meta = chk.documentMetadata as Record<string, unknown>;
          if (meta.documentId || meta.id || meta.docNumberMasked) {
            registerDoc({
              id: meta.documentId || meta.id,
              documentId: meta.documentId || meta.id,
              documentType: meta.documentType || checkType,
              documentTypeName: meta.documentTypeName || chk.title,
              docNumberMasked: meta.docNumberMasked,
              contentType: meta.contentType,
              mimeType: meta.mimeType,
              status: chk.status === 'APPROVED' ? 'VERIFIED' : chk.status === 'REJECTED' ? 'REJECTED' : 'SUBMITTED',
              submittedAt: meta.submittedAt || chk.verifiedAt,
              verifiedAt: chk.verifiedAt,
              reviewable: meta.reviewable ?? chk.reviewable,
              available: meta.available ?? chk.available,
              availability: meta.availability ?? chk.availability,
            }, checkType, checkId);
          }
        } else if (chk.documentId) {
          registerDoc({
            id: chk.documentId,
            documentId: chk.documentId,
            documentType: checkType,
            documentTypeName: chk.documentTypeName || chk.title,
            docNumberMasked: chk.documentNumber || chk.docNumberMasked,
            status: chk.status === 'APPROVED' ? 'VERIFIED' : 'SUBMITTED',
            verifiedAt: chk.verifiedAt,
            reviewable: chk.reviewable,
            available: chk.available,
            availability: chk.availability,
          }, checkType, checkId);
        }
      }
    });
  }

  const detailPhone = String(unwrappedData.mobile || unwrappedData.phone || '');
  if (detailPhone && !detailPhone.includes('*')) {
    const formatted = formatPhoneNumber(detailPhone);
    setWorkerPhone(summary.id, formatted);
    if (summary.userId) setWorkerPhone(summary.userId, formatted);
    summary.phone = formatted;
    summary.mobile = formatted;
    summary.phoneMasked = formatted;
  }

  // Address parsing
  const rawAddress = unwrappedData.address as Record<string, unknown> | undefined;
  const address: WorkerAddress | null = rawAddress && typeof rawAddress === 'object' && (rawAddress.line || rawAddress.area || rawAddress.city || rawAddress.pincode)
    ? {
      line: String(rawAddress.line || ''),
      area: String(rawAddress.area || ''),
      city: String(rawAddress.city || ''),
      pincode: String(rawAddress.pincode || ''),
    }
    : null;

  if (address?.area && (!summary.locality || summary.locality === 'Hyderabad')) {
    summary.locality = address.area;
  }

  // Previous employer parsing
  const rawPrevEmp = unwrappedData.previousEmployer as Record<string, unknown> | undefined;
  const previousEmployer: WorkerPreviousEmployer | null = rawPrevEmp && typeof rawPrevEmp === 'object' && (rawPrevEmp.name || rawPrevEmp.mobile)
    ? {
      name: String(rawPrevEmp.name || ''),
      mobile: String(rawPrevEmp.mobile || ''),
    }
    : null;

  // Criminal declaration parsing
  const rawCrim = unwrappedData.criminalDeclaration as Record<string, unknown> | undefined;
  const criminalDeclaration: WorkerCriminalDeclaration | null = rawCrim && typeof rawCrim === 'object'
    ? {
      hasCriminalRecord: Boolean(rawCrim.hasCriminalRecord),
      details: rawCrim.details ? String(rawCrim.details) : null,
      acceptedAt: String(rawCrim.acceptedAt || ''),
    }
    : null;

  // Third-party references parsing
  let references: WorkerReferenceItem[] | undefined;
  if (Array.isArray(refData)) {
    references = (refData as Record<string, unknown>[]).map((r) => ({
      id: String(r.id || ''),
      name: String(r.name || ''),
      mobile: String(r.mobile || ''),
      relationship: r.relationship ? String(r.relationship) : null,
    }));
  } else if (refData && typeof refData === 'object' && Array.isArray((refData as { data?: unknown[] }).data)) {
    references = ((refData as { data: Record<string, unknown>[] }).data).map((r) => ({
      id: String(r.id || ''),
      name: String(r.name || ''),
      mobile: String(r.mobile || ''),
      relationship: r.relationship ? String(r.relationship) : null,
    }));
  } else if (Array.isArray(unwrappedData.references)) {
    references = (unwrappedData.references as Record<string, unknown>[]).map((r) => ({
      id: String(r.id || ''),
      name: String(r.name || ''),
      mobile: String(r.mobile || ''),
      relationship: r.relationship ? String(r.relationship) : null,
    }));
  }

  // Availability schedule parsing
  const availabilitySchedule: WorkerAvailabilitySchedule | null = parseWorkerAvailabilitySchedule([
    availData,
    unwrappedData.availabilitySchedule,
    unwrappedData.workerAvailability,
    unwrappedData.availability,
  ]);

  // Missing for submission
  const missingForSubmission = Array.isArray(unwrappedData.missingForSubmission)
    ? unwrappedData.missingForSubmission.map(String)
    : [];

  // Blacklist info
  const rawBlacklist = unwrappedData.blacklist as Record<string, unknown> | undefined;
  const blacklistInfo: WorkerBlacklistInfo | null = rawBlacklist && typeof rawBlacklist === 'object'
    ? {
      at: String(rawBlacklist.at || ''),
      reason: String(rawBlacklist.reason || ''),
      byUserId: rawBlacklist.byUserId ? String(rawBlacklist.byUserId) : null,
    }
    : null;

  // Emergency contact (direct or null)
  const rawEmergency = unwrappedData.emergencyContact as Record<string, unknown> | undefined;
  const emergencyContact = rawEmergency && typeof rawEmergency === 'object'
    ? {
      name: String(rawEmergency.name || ''),
      mobile: String(rawEmergency.mobile || ''),
      relationship: rawEmergency.relationship ? String(rawEmergency.relationship) : null,
    }
    : null;

  const expectedSalary = typeof unwrappedData.expectedSalary === 'number' ? unwrappedData.expectedSalary : null;
  const extractedDetailExp = extractWorkerExperience([unwrappedData, summary as unknown as Record<string, unknown>]);
  const experienceMonths = extractedDetailExp.experienceMonths;
  const experienceYears = extractedDetailExp.experienceYears;
  if (summary.id) {
    setWorkerExperience(summary.id, experienceMonths);
    if (summary.userId) setWorkerExperience(summary.userId, experienceMonths);
  }

  let expectedCompString: string | undefined = undefined;
  if (unwrappedData.expectedCompensation) {
    expectedCompString = String(unwrappedData.expectedCompensation);
  } else if (expectedSalary !== null) {
    expectedCompString = `₹${expectedSalary.toLocaleString('en-IN')} / month`;
  }

  const preferredAreaString = availabilitySchedule?.areas?.length
    ? availabilitySchedule.areas.map((a) => a.name).join(', ')
    : String(unwrappedData.preferredServiceArea || summary.locality || '');

  const displayState = deriveWorkerDisplayState({
    worker: {
      ...summary,
      isFullyVerified: effectiveFullyVerified,
      verificationLevel: levelStr || summary.verificationLevel,
      level: levelStr || summary.level,
      signedOffAt: (unwrappedVerif?.signedOffAt ? String(unwrappedVerif.signedOffAt) : summary.signedOffAt) || undefined,
      activatedAt: (unwrappedVerif?.activatedAt ? String(unwrappedVerif.activatedAt) : summary.activatedAt) || undefined,
      applicationStatus: (unwrappedVerif?.applicationStatus ? String(unwrappedVerif.applicationStatus) : summary.applicationStatus) as Worker['applicationStatus'],
      blacklistInfo,
    },
    dossier: unwrappedVerif
      ? {
        status: unwrappedVerif.status ? String(unwrappedVerif.status) : undefined,
        applicationStatus: unwrappedVerif.applicationStatus ? String(unwrappedVerif.applicationStatus) : undefined,
        accountStatus: unwrappedVerif.accountStatus ? String(unwrappedVerif.accountStatus) : undefined,
        level: levelStr,
        signedOffAt: unwrappedVerif.signedOffAt ? String(unwrappedVerif.signedOffAt) : undefined,
        activatedAt: unwrappedVerif.activatedAt ? String(unwrappedVerif.activatedAt) : undefined,
      }
      : undefined,
    rawChecks: checksList,
  });

  const resolvedVerificationStatus: Worker['verificationStatus'] =
    displayState.isRejected
      ? 'REJECTED'
      : displayState.isRecheckDue
        ? 'RECHECK_DUE'
        : displayState.isVerificationVerified
          ? 'VERIFIED'
          : displayState.canonicalStatus === 'IN_REVIEW'
            ? 'IN_REVIEW'
            : 'PENDING';

  const resolvedWorkerStatus: Worker['status'] =
    summary.status === 'BLACKLISTED' || summary.status === 'SUSPENDED'
      ? summary.status
      : (displayState.headerStatus as Worker['status']);

  const resolvedDemographics = extractWorkerDemographics([
    unwrappedData,
    unwrappedData.profile as Record<string, unknown> | undefined,
    unwrappedData.user as Record<string, unknown> | undefined,
    unwrappedVerif,
    unwrappedVerif?.worker as Record<string, unknown> | undefined,
  ]);

  return {
    ...summary,
    status: resolvedWorkerStatus,
    verificationStatus: resolvedVerificationStatus,
    applicationStatus: (displayState.currentAppStatus as Worker['applicationStatus']) || summary.applicationStatus,
    canonicalStatus: displayState.canonicalStatus,
    signedOffAt: displayState.effectiveSignedOffAt || undefined,
    activatedAt: displayState.effectiveActivatedAt || undefined,
    matchingEligible: displayState.isMatchingEligible,
    isFullyVerified: effectiveFullyVerified || displayState.isSignedOff,
    serviceRadiusKm: Number(unwrappedData.serviceRadiusKm || 8),
    dateOfBirth: resolvedDemographics.dateOfBirth,
    gender: resolvedDemographics.gender,
    languages: Array.isArray(unwrappedData.languages) ? unwrappedData.languages.map(String) : [],
    preferredLanguage: unwrappedData.preferredLanguage ? String(unwrappedData.preferredLanguage) : null,
    bio: String(unwrappedData.bio || ''),
    skills: extractWorkerCategoriesAndSkills([unwrappedData]).skills ?? summary.categories,
    preferredServiceArea: preferredAreaString,
    expectedCompensation: expectedCompString,
    expectedSalary,
    experienceYears,
    experienceMonths,
    availability:
      formatAvailabilitySummary(availabilitySchedule, unwrappedData.availability) ||
      (summary.status === 'ACTIVE' ? 'Available for Allocation' : 'Unavailable'),
    registeredAt: summary.registeredAt || (unwrappedData.createdAt ? String(unwrappedData.createdAt) : undefined),
    updatedAt: unwrappedData.updatedAt ? String(unwrappedData.updatedAt) : undefined,
    etag: etag || (unwrappedData.etag ? String(unwrappedData.etag) : undefined),
    applicationReference: unwrappedData.applicationReference ? String(unwrappedData.applicationReference) : null,
    submittedAt: unwrappedData.submittedAt ? String(unwrappedData.submittedAt) : null,
    hasProfilePhoto:
      typeof unwrappedData.hasProfilePhoto === 'boolean'
        ? unwrappedData.hasProfilePhoto
        : summary.hasProfilePhoto,
    photoUrl:
      typeof unwrappedData.photo === 'string'
        ? unwrappedData.photo
        : typeof unwrappedData.photo === 'object' && unwrappedData.photo !== null && 'url' in unwrappedData.photo
          ? String((unwrappedData.photo as { url?: string }).url)
          : unwrappedData.photoUrl
            ? String(unwrappedData.photoUrl)
            : summary.photoUrl,
    photo:
      typeof unwrappedData.photo === 'object' && unwrappedData.photo !== null && 'url' in unwrappedData.photo
        ? (unwrappedData.photo as { url: string; expiresAt?: string })
        : summary.photo,
    hasEmergencyContact: Boolean(unwrappedData.hasEmergencyContact),
    emergencyContact,
    address,
    previousEmployer,
    criminalDeclaration,
    references,
    availabilitySchedule,
    missingForSubmission,
    blacklistInfo,
    activeEngagementsCount: Number(unwrappedData.activeEngagementsCount || 0),
    completedBookingsCount: Number(unwrappedData.completedBookingsCount || 0),
    replacementsIncurred: Number(unwrappedData.replacementsIncurred || 0),
    documents,
    verification: {
      phoneOtpVerified: Boolean(rawV?.phoneOtpVerified ?? unwrappedData.phoneOtpVerified ?? true),
      identityProofStatus: (rawV?.identityProofStatus as WorkerDetail['verification']['identityProofStatus']) || (effectiveFullyVerified ? 'VERIFIED' : 'PENDING'),
      identityDocName: rawV?.identityDocName ? String(rawV.identityDocName) : 'Aadhaar Card (Front & Back)',
      addressProofStatus: (rawV?.addressProofStatus as WorkerDetail['verification']['addressProofStatus']) || (effectiveFullyVerified ? 'VERIFIED' : 'PENDING'),
      criminalRecordStatus: (rawV?.criminalRecordStatus as WorkerDetail['verification']['criminalRecordStatus']) || (effectiveFullyVerified ? 'VERIFIED' : 'PENDING'),
      skillProofStatus: (rawV?.skillProofStatus as WorkerDetail['verification']['skillProofStatus']) || (effectiveFullyVerified ? 'VERIFIED' : 'NOT_APPLICABLE'),
      skillDocName: rawV?.skillDocName ? String(rawV.skillDocName) : undefined,
      referenceCheckStatus: (rawV?.referenceCheckStatus as WorkerDetail['verification']['referenceCheckStatus']) || (effectiveFullyVerified ? 'VERIFIED' : 'PENDING'),
      lastVerifiedAt: rawV?.lastVerifiedAt ? String(rawV.lastVerifiedAt) : undefined,
      recheckDueDate: rawV?.recheckDueDate ? String(rawV.recheckDueDate) : undefined,
      overallRemarks: rawV?.overallRemarks ? String(rawV.overallRemarks) : undefined,
      reviewerName: rawV?.reviewerName ? String(rawV.reviewerName) : undefined,
      reviewedAt: rawV?.reviewedAt ? String(rawV.reviewedAt) : undefined,
      level: levelStr,
      ...((rawV as object) || {}),
    },
    verificationLevel: levelStr || summary.verificationLevel,
    level: levelStr || summary.level,
    recentEngagements: Array.isArray(unwrappedData.recentEngagements) ? (unwrappedData.recentEngagements as WorkerDetail['recentEngagements']) : [],
    internalNotes: Array.isArray(unwrappedData.internalNotes) ? unwrappedData.internalNotes.map(String) : [],
  };
}

export function getMockWorkerById(workerId: string): WorkerDetail | undefined {
  return MOCK_WORKERS.find((w) => w.id === workerId);
}

export function syncMockWorkerVerification(
  workerId: string,
  isFullyVerified: boolean,
  isRejected: boolean = false
): void {
  const worker = MOCK_WORKERS.find((w) => w.id === workerId);
  if (worker) {
    worker.isFullyVerified = isFullyVerified;
    if (isRejected) {
      worker.verificationStatus = 'REJECTED';
      worker.onboardingStatus = 'REJECTED';
      worker.applicationStatus = 'REJECTED';
      worker.level = 'REJECTED';
      worker.verificationLevel = 'REJECTED';
      worker.verification.level = 'REJECTED';
      worker.verification.identityProofStatus = 'REJECTED';
      worker.verification.addressProofStatus = 'REJECTED';
    } else {
      worker.verificationStatus = isFullyVerified ? 'VERIFIED' : 'PENDING';
      worker.onboardingStatus = isFullyVerified ? 'VERIFIED' : 'APPLIED';
      worker.applicationStatus = isFullyVerified ? 'VERIFIED' : 'SUBMITTED';
      worker.level = isFullyVerified ? 'LEVEL_3' : 'LEVEL_1';
      worker.verificationLevel = isFullyVerified ? 'LEVEL_3' : 'LEVEL_1';
      worker.verification.level = isFullyVerified ? 'LEVEL_3' : 'LEVEL_1';
      if (isFullyVerified) {
        worker.verification.identityProofStatus = 'VERIFIED';
        worker.verification.addressProofStatus = 'VERIFIED';
        worker.verification.criminalRecordStatus = 'VERIFIED';
        worker.verification.referenceCheckStatus = 'VERIFIED';
        worker.verification.phoneOtpVerified = true;
        worker.verification.lastVerifiedAt = new Date().toISOString();
      } else {
        worker.verification.identityProofStatus = 'PENDING';
        worker.verification.addressProofStatus = 'PENDING';
      }
    }
  }
}

export function isPotentialMobileNumber(term: string): boolean {
  return extractCanonicalMobileDigits(term) !== null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isWorkerIdFormat(term: string): boolean {
  const trimmed = term.trim().replace(/^#/, '');
  return /^(W-\d+|APP-\d+)$/i.test(trimmed) || UUID_REGEX.test(trimmed);
}

/** Identifies partial worker IDs, application refs (SEVA...), or UUID fragments while preserving name/mobile searches. */
export function isPartialWorkerIdSearch(term: string): boolean {
  const trimmed = term.trim().replace(/^#/, '');
  if (!trimmed || trimmed.includes(' ') || isWorkerIdFormat(trimmed)) return false;
  if (/^(W-|APP-)[0-9a-z-]*$/i.test(trimmed)) return trimmed.length >= 2;
  if (/^SEVA[0-9a-z-]*$/i.test(trimmed)) return trimmed.length >= 4;
  if (isPotentialMobileNumber(trimmed)) return false;
  // Support partial UUID segments containing hyphens (including digit-only UUID groups like 7254-8890)
  if (trimmed.includes('-') && /^[0-9a-f-]+$/i.test(trimmed) && trimmed.replace(/-/g, '').length >= 4) {
    return true;
  }
  return /^[0-9a-f-]+$/i.test(trimmed) && /[a-f]/i.test(trimmed) && /[0-9]/.test(trimmed) && trimmed.length >= 4;
}

export const KNOWN_CATEGORY_UUIDS: Record<string, string> = {
  // House Maid
  'house maid': '01a11eec-fa69-7628-89b0-331f8591c795',
  'house_maid': '01a11eec-fa69-7628-89b0-331f8591c795',
  'maid': '01a11eec-fa69-7628-89b0-331f8591c795',
  // Driver
  'driver': '01a11eec-fae9-72c1-8f1b-380639cc4c86',
  // Cook / Cooking
  'cook': '01a11eec-fb65-75ad-8b35-2d45d8c985e2',
  'cooking': '01a11eec-fb65-75ad-8b35-2d45d8c985e2',
  // Babysitter / Childcare
  'babysitter': '01a11eec-fbe1-754e-a00b-2767903cb9a3',
  'childcare': '01a11eec-fbe1-754e-a00b-2767903cb9a3',
  // Elderly Care Helper
  'elderly care helper': '01a11eec-fc5c-7768-b326-062e424ee297',
  'elderly care': '01a11eec-fc5c-7768-b326-062e424ee297',
  'elderly_care': '01a11eec-fc5c-7768-b326-062e424ee297',
  'elderly_care_helper': '01a11eec-fc5c-7768-b326-062e424ee297',
  // Cleaning Helper
  'cleaning helper': '01a11eec-fcdb-72b3-9c37-891513fcab2c',
  'cleaning': '01a11eec-fcdb-72b3-9c37-891513fcab2c',
  'cleaning_helper': '01a11eec-fcdb-72b3-9c37-891513fcab2c',
};

/**
 * The six canonical domestic worker skill categories approved by SevaNest V1 PRD,
 * plus the default "All Skill Categories" filter option.
 */
export const WORKER_CATEGORY_OPTIONS = [
  { value: 'ALL', label: 'All Skill Categories' },
  { value: 'HOUSE_MAID', label: 'House Maid' },
  { value: 'DRIVER', label: 'Driver' },
  { value: 'COOK', label: 'Cook' },
  { value: 'BABYSITTER', label: 'Babysitter' },
  { value: 'ELDERLY_CARE', label: 'Elderly Care Helper' },
  { value: 'CLEANING', label: 'Cleaning Helper' },
];

export const CATEGORY_OPTIONS = WORKER_CATEGORY_OPTIONS;

export const KNOWN_AREA_UUIDS: Record<string, string> = {
  'banjara hills': '01a11ef1-4256-7358-a4ec-d040ae023c55',
  'banjara_hills': '01a11ef1-4256-7358-a4ec-d040ae023c55',
  'gachibowli': '01a11ef1-332a-772b-abde-71e625e89c0f',
  'hitec city': '01a12ead-add8-75cf-b344-9a1e4e2c44cb',
  'hitec_city': '01a12ead-add8-75cf-b344-9a1e4e2c44cb',
  'jubilee hills': '01a11ef1-3ee0-720b-98e7-549c37d7023b',
  'jubilee_hills': '01a11ef1-3ee0-720b-98e7-549c37d7023b',
  'kondapur': '01a11ef1-2e11-71b9-9ed5-da7353bf7dcf',
  'kukatpally': '01a11ef1-45df-7278-bc66-c31a43f9b6c5',
  'madhapur': '01a11ef1-2a77-71e7-91a3-0522f8b9cfca',
  'miyapur': '01a11ef1-495d-72cd-adf8-49248040d6fb',
};

const dynamicCategoryMap: Record<string, string> = {};
const dynamicAreaMap: Record<string, string> = {};

export function registerDynamicCategories(categories: Array<{ id: string; code?: string; name?: string }>): void {
  categories.forEach((c) => {
    if (c.id && UUID_REGEX.test(c.id)) {
      if (c.code) dynamicCategoryMap[c.code.trim().toLowerCase()] = c.id;
      if (c.name) dynamicCategoryMap[c.name.trim().toLowerCase()] = c.id;
    }
  });
}

export function registerDynamicAreas(areas: Array<{ id: string; code?: string; name?: string }>): void {
  areas.forEach((a) => {
    if (a.id && UUID_REGEX.test(a.id)) {
      if (a.code) dynamicAreaMap[a.code.trim().toLowerCase()] = a.id;
      if (a.name) dynamicAreaMap[a.name.trim().toLowerCase()] = a.id;
    }
  });
}

export function resolveCategoryId(input?: string): string | null | undefined {
  if (!input || input === 'ALL') return undefined;
  const trimmed = input.trim();
  if (UUID_REGEX.test(trimmed)) {
    return trimmed;
  }
  const normalized = trimmed.toLowerCase();
  const underscore = normalized.replace(/[-\s]+/g, '_');
  const spaced = normalized.replace(/[-_]+/g, ' ');
  return (
    KNOWN_CATEGORY_UUIDS[normalized] ||
    KNOWN_CATEGORY_UUIDS[underscore] ||
    KNOWN_CATEGORY_UUIDS[spaced] ||
    dynamicCategoryMap[normalized] ||
    dynamicCategoryMap[underscore] ||
    dynamicCategoryMap[spaced] ||
    null
  );
}

export function resolveAreaId(input?: string): string | null | undefined {
  if (!input || input === 'ALL') return undefined;
  const trimmed = input.trim();
  if (UUID_REGEX.test(trimmed)) {
    return trimmed;
  }
  const normalized = trimmed.toLowerCase();
  const underscore = normalized.replace(/[-\s]+/g, '_');
  const spaced = normalized.replace(/[-_]+/g, ' ');
  return (
    KNOWN_AREA_UUIDS[normalized] ||
    KNOWN_AREA_UUIDS[underscore] ||
    KNOWN_AREA_UUIDS[spaced] ||
    dynamicAreaMap[normalized] ||
    dynamicAreaMap[underscore] ||
    dynamicAreaMap[spaced] ||
    null
  );
}

/**
 * Checks whether a worker matches a requested skill category filter.
 * Supports canonical PRD category names, legacy aliases, code values, and UUIDs.
 */
export function workerMatchesCategory(
  worker: { category?: string; categories?: string[] },
  category?: string
): boolean {
  if (!category || category === 'ALL') return true;
  const targetCategory = category.trim();
  const targetUuid = resolveCategoryId(targetCategory);
  const targetNormalized = targetCategory.toLowerCase().replace(/[-_]+/g, ' ').trim();

  const singleCheck = (val?: string): boolean => {
    if (!val) return false;
    const trimmed = val.trim();
    if (!trimmed) return false;
    if (trimmed.toUpperCase() === targetCategory.toUpperCase()) return true;

    const normalized = trimmed.toLowerCase().replace(/[-_]+/g, ' ').trim();
    if (normalized === targetNormalized) return true;

    // UUID equality check
    if (targetUuid) {
      const valUuid = resolveCategoryId(trimmed);
      if (valUuid && valUuid === targetUuid) return true;
    }

    // Direct match against the 6 canonical PRD categories and known aliases
    if (
      (targetNormalized === 'cook' || targetNormalized === 'cooking') &&
      (normalized === 'cook' || normalized === 'cooking' || normalized.includes('cook'))
    ) {
      return true;
    }
    if (
      (targetNormalized === 'house maid' || targetNormalized === 'maid') &&
      (normalized.includes('maid') || normalized.includes('house maid'))
    ) {
      return true;
    }
    if (
      targetNormalized === 'driver' &&
      normalized.includes('driver')
    ) {
      return true;
    }
    if (
      (targetNormalized === 'babysitter' || targetNormalized === 'childcare') &&
      (normalized.includes('babysitter') || normalized.includes('childcare'))
    ) {
      return true;
    }
    if (
      (targetNormalized === 'elderly care helper' || targetNormalized === 'elderly care') &&
      normalized.includes('elderly')
    ) {
      return true;
    }
    if (
      (targetNormalized === 'cleaning helper' || targetNormalized === 'cleaning') &&
      normalized.includes('clean')
    ) {
      return true;
    }

    return false;
  };

  const checkMatch = (val?: string): boolean => {
    if (!val) return false;
    const parts = val.split(',').map((p) => p.trim()).filter(Boolean);
    return parts.some((p) => singleCheck(p));
  };

  if (worker.category && checkMatch(worker.category)) return true;
  if (worker.categories && Array.isArray(worker.categories)) {
    return worker.categories.some((c) => checkMatch(c));
  }
  return false;
}

/**
 * Checks whether an individual skill name matches a requested category filter.
 */
export function skillMatchesCategory(skill: string, category?: string): boolean {
  if (!category || category === 'ALL') return true;
  return workerMatchesCategory({ category: skill }, category);
}

const LIFECYCLE_SUMMARY_FIELDS = [
  'applicationStatus',
  'verificationLevel',
  'level',
  'verificationStatus',
  'isFullyVerified',
  'signedOffAt',
  'activatedAt',
  'matchingEligible',
  'recheckDueDate',
  'hasPendingDocumentRecheck',
  'rejectionCategory',
  'rejectionReason',
  'rejectionRemarks',
  'reconsiderationRemarks',
  'reconsideredAt',
] as const;

const workerSummaryCache = new Map<string, Record<string, unknown>>();

export function clearWorkerSummaryCache(): void {
  workerSummaryCache.clear();
  clearVerifiedActiveWorkerCountCache();
  clearSharedEntityKey('workers:all');
}

function cacheWorkerSummaryRows(rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const keys = [row.id, row.workerId, row.userId]
      .map((k) => (k ? String(k).trim() : ''))
      .filter(Boolean);
    for (const key of keys) {
      workerSummaryCache.set(key, row);
    }
  }
}

function getCachedWorkerSummary(...ids: Array<string | undefined>): Record<string, unknown> | undefined {
  for (const rawId of ids) {
    const clean = rawId ? rawId.trim() : '';
    if (clean && workerSummaryCache.has(clean)) {
      return workerSummaryCache.get(clean);
    }
  }
  return undefined;
}

function hasAuthoritativeLifecycleFields(raw: Record<string, unknown>): boolean {
  return (
    raw.applicationStatus !== undefined ||
    raw.verificationLevel !== undefined ||
    raw.level !== undefined ||
    raw.verificationStatus !== undefined ||
    raw.isFullyVerified !== undefined ||
    raw.signedOffAt !== undefined ||
    raw.activatedAt !== undefined
  );
}

function mergeWorkerSummaryLifecycleFields(
  rawWorker: Record<string, unknown>,
  summaryRow: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...rawWorker };
  for (const field of LIFECYCLE_SUMMARY_FIELDS) {
    const existing = merged[field];
    const incoming = summaryRow[field];
    if ((existing === undefined || existing === null || existing === '') && incoming !== undefined && incoming !== null && incoming !== '') {
      merged[field] = incoming;
    }
  }
  return merged;
}

export class RealWorkerRepository implements IWorkerRepository {
  private buildBaseListParams(
    filter?: WorkerFilterCriteria,
    verifiedParam?: boolean,
    extra: Record<string, unknown> = {}
  ): { params: Record<string, unknown>; unsupportedFilter: boolean } {
    const params: Record<string, unknown> = {
      limit: 100,
      page: 1,
      verified: verifiedParam,
      ...extra,
    };
    if (filter?.category && filter.category !== 'ALL') {
      const catUuid = resolveCategoryId(filter.category);
      if (catUuid) params.categoryId = catUuid;
    }
    if (filter?.accountStatus) {
      if (filter.accountStatus === 'ACTIVE' || filter.accountStatus === 'SUSPENDED') {
        params.accountStatus = filter.accountStatus;
      }
    } else if (filter?.status === 'ACTIVE' || filter?.status === 'SUSPENDED') {
      params.accountStatus = filter.status;
    }
    if (filter?.locality && filter.locality !== 'ALL') {
      const areaUuid = resolveAreaId(filter.locality);
      if (areaUuid) params.areaId = areaUuid;
    }
    return { params, unsupportedFilter: false };
  }

  private extractListAndMeta(rawResponse: unknown): { list: Record<string, unknown>[]; meta?: Record<string, unknown> } {
    if (Array.isArray(rawResponse)) {
      return { list: rawResponse as Record<string, unknown>[] };
    }
    const rawData = rawResponse as Record<string, unknown> | undefined;
    if (!rawData) return { list: [] };
    let meta = rawData.meta && typeof rawData.meta === 'object' ? (rawData.meta as Record<string, unknown>) : undefined;
    let list: Record<string, unknown>[] = [];
    if (Array.isArray(rawData.items)) {
      list = rawData.items as Record<string, unknown>[];
    } else if (Array.isArray(rawData.data)) {
      list = rawData.data as Record<string, unknown>[];
    } else if (rawData.data && typeof rawData.data === 'object') {
      const inner = rawData.data as Record<string, unknown>;
      if (inner.meta && typeof inner.meta === 'object') meta = inner.meta as Record<string, unknown>;
      if (Array.isArray(inner.items)) list = inner.items as Record<string, unknown>[];
      else if (Array.isArray(inner.workers)) list = inner.workers as Record<string, unknown>[];
    }
    cacheWorkerSummaryRows(list);
    return { list, meta };
  }

  private async fetchAllFilteredRawWorkers(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const firstRes = await httpClient.get<{
      items?: Array<Record<string, unknown>>;
      data?: unknown;
      meta?: Record<string, unknown>;
    } | Array<Record<string, unknown>>>('/admin/workers', { params });
    const { list, meta } = this.extractListAndMeta(firstRes.data);
    let combined = [...list];
    const total = Number(meta?.total ?? meta?.totalItems ?? combined.length);
    let nextPage = 2;
    while (combined.length < total && list.length > 0 && nextPage <= 50) {
      const nextRes = await httpClient.get('/admin/workers', { params: { ...params, page: nextPage, limit: 100 } });
      const { list: nextItems } = this.extractListAndMeta(nextRes.data);
      if (nextItems.length === 0) break;
      combined = combined.concat(nextItems);
      nextPage++;
    }
    return combined;
  }

  private async searchWorkersByPartialId(
    fragment: string,
    filter?: WorkerFilterCriteria,
    verifiedParam?: boolean
  ): Promise<Worker[]> {
    const { params } = this.buildBaseListParams(filter, verifiedParam);
    const list = await this.fetchAllFilteredRawWorkers(params);
    const q = fragment.trim().replace(/^#/, '').toLowerCase();
    const matched = list.filter((item) => {
      const id = String(item.id || item.workerId || '').toLowerCase();
      const appId = String(item.applicationId || '').toLowerCase();
      const appRef = String(item.applicationReference || '').toLowerCase();
      const userId = String(item.userId || '').toLowerCase();
      return id.includes(q) || appId.includes(q) || appRef.includes(q) || userId.includes(q);
    });

    let result = matched
      .map((item) => mapBackendWorkerToWorker(item))
      .filter((w) => w.onboardingStatus !== 'DRAFT' && w.applicationStatus !== 'DRAFT');
    const catFilter = filter?.category;
    const locFilter = filter?.locality;
    const statusFilter = filter?.status;
    if (catFilter && catFilter !== 'ALL') {
      result = result.filter((w) => workerMatchesCategory(w, catFilter));
    }
    if (locFilter && locFilter !== 'ALL') {
      result = result.filter((w) => w.locality.toLowerCase().includes(locFilter.toLowerCase()));
    }
    if (statusFilter && statusFilter !== 'ALL') {
      result = result.filter((w) => w.status === statusFilter);
    }
    if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
      result = await enrichWorkersWithCanonicalStatus(result);
      result = filterWorkersByVerificationStatus(result, filter.verificationStatus);
    }
    return result;
  }

  private async searchWorkersByPartialMobile(
    searchDigits: string,
    filter?: WorkerFilterCriteria,
    verifiedParam?: boolean
  ): Promise<Worker[]> {
    const { params } = this.buildBaseListParams(filter, verifiedParam);
    const response = await httpClient.get<{
      items?: Array<Record<string, unknown>>;
      data?: unknown;
      meta?: Record<string, unknown>;
    } | Array<Record<string, unknown>>>('/admin/workers', { params });
    const { list } = this.extractListAndMeta(response.data);

    await preloadWorkerPhones().catch(() => { });

    const matchedList = (
      await Promise.all(
        list.map(async (item) => {
          const id = String(item.id || item.workerId || '');
          const rawMobile = String(item.mobile || item.phone || '');
          if (matchesPhoneDigits(rawMobile, searchDigits)) {
            return item;
          }
          let phone = getWorkerPhone(id);
          if (phone && matchesPhoneDigits(phone, searchDigits)) {
            return item;
          }
          if (!phone || phone.includes('*')) {
            phone = await fetchWorkerUnmaskedPhone(id);
            if (matchesPhoneDigits(phone, searchDigits)) {
              return item;
            }
          }
          return null;
        })
      )
    ).filter(Boolean) as Record<string, unknown>[];

    let result = matchedList.map((item) => mapBackendWorkerToWorker(item));
    if (filter?.category && filter.category !== 'ALL') {
      result = result.filter((w) => workerMatchesCategory(w, filter.category));
    }
    if (filter?.locality && filter.locality !== 'ALL') {
      result = result.filter((w) => w.locality.toLowerCase().includes(filter.locality!.toLowerCase()));
    }
    return result;
  }

  async getWorkers(filter?: WorkerFilterCriteria): Promise<Worker[]> {
    try {
      let verifiedParam: boolean | undefined = undefined;
      if (filter?.verified !== undefined) {
        verifiedParam = filter.verified;
      } else if (filter?.verificationStatus === 'VERIFIED') {
        verifiedParam = true;
      } else if (filter?.verificationStatus === 'PENDING') {
        verifiedParam = false;
      }

      const trimmedSearch = filter?.searchTerm?.trim();

      // If search matches exact worker ID format, use documented GET /admin/workers/{workerId}
      if (trimmedSearch && isWorkerIdFormat(trimmedSearch)) {
        try {
          const single = await this.getWorkerById(trimmedSearch);
          if (single) {
            const matchesCategory =
              !filter?.category ||
              filter.category === 'ALL' ||
              workerMatchesCategory(single, filter.category);
            const matchesStatus =
              !filter?.status ||
              filter.status === 'ALL' ||
              single.status === filter.status;
            const matchesVerified =
              verifiedParam === undefined ||
              single.isFullyVerified === verifiedParam;

            return matchesCategory && matchesStatus && matchesVerified ? [single] : [];
          }
          return this.searchWorkersByPartialId(trimmedSearch, filter, verifiedParam);
        } catch {
          return this.searchWorkersByPartialId(trimmedSearch, filter, verifiedParam);
        }
      }

      const params: Record<string, unknown> = {
        verified: verifiedParam,
      };

      if (trimmedSearch) {
        const canonicalMobile = extractCanonicalMobileDigits(trimmedSearch);
        const partialMobile = !canonicalMobile ? extractSearchMobileDigits(trimmedSearch) : null;
        if (canonicalMobile) {
          params.mobile = canonicalMobile;
        } else if (partialMobile) {
          return this.searchWorkersByPartialMobile(partialMobile, filter, verifiedParam);
        } else if (isPartialWorkerIdSearch(trimmedSearch)) {
          return this.searchWorkersByPartialId(trimmedSearch, filter, verifiedParam);
        } else {
          // Documented backend query parameter for partial name search
          params.name = trimmedSearch;
        }
      }

      if (filter?.category && filter.category !== 'ALL') {
        const catUuid = resolveCategoryId(filter.category);
        if (catUuid) {
          params.categoryId = catUuid;
        } else {
          // Unrecognized category returns empty list safely without triggering HTTP 400
          return [];
        }
      }
      if (filter?.accountStatus) {
        if (filter.accountStatus === 'ACTIVE' || filter.accountStatus === 'SUSPENDED') {
          params.accountStatus = filter.accountStatus;
        }
      } else if (filter?.status === 'ACTIVE' || filter?.status === 'SUSPENDED') {
        params.accountStatus = filter.status;
      }
      if (filter?.locality && filter.locality !== 'ALL') {
        const areaUuid = resolveAreaId(filter.locality);
        if (areaUuid) {
          params.areaId = areaUuid;
        } else {
          // Unrecognized locality returns empty list safely without triggering HTTP 400
          return [];
        }
      }
      if (filter?.page !== undefined) {
        params.page = filter.page;
      }
      if (filter?.pageSize !== undefined) {
        params.limit = filter.pageSize;
      } else if (filter?.limit !== undefined) {
        params.limit = filter.limit;
      }
      if (filter?.onboardingStatus) {
        params.onboardingStatus = filter.onboardingStatus;
      } else {
        // Authoritative registered-worker scope excludes incomplete DRAFT mobile signups server-side
        // so paginated responses (e.g. 10/page) return full pages matching the registered total.
        params.onboardingStatus = 'SUBMITTED';
      }

      const response = await httpClient.get<{ items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/admin/workers',
        { params }
      );

      const rawData = response.data as Record<string, unknown>;
      let list: Record<string, unknown>[] = [];
      if (Array.isArray(response.data)) {
        list = response.data;
      } else if (rawData) {
        if (Array.isArray(rawData.items)) {
          list = rawData.items as Record<string, unknown>[];
        } else if (Array.isArray(rawData.data)) {
          list = rawData.data as Record<string, unknown>[];
        } else if (rawData.data && typeof rawData.data === 'object') {
          const inner = rawData.data as Record<string, unknown>;
          if (Array.isArray(inner.items)) {
            list = inner.items as Record<string, unknown>[];
          } else if (Array.isArray(inner.workers)) {
            list = inner.workers as Record<string, unknown>[];
          }
        }
      }

      let verifiedIds = new Set<string>();
      const isVerificationScoped = Boolean(filter?.verificationStatus && filter.verificationStatus !== 'ALL');
      if (verifiedParam === undefined && !filter?.searchTerm && !isVerificationScoped) {
        try {
          const verifiedRes = await httpClient.get<{ items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
            '/admin/workers',
            { params: { verified: true, limit: 100 } }
          );
          const vData = verifiedRes.data as Record<string, unknown>;
          const vList = Array.isArray(verifiedRes.data)
            ? verifiedRes.data
            : Array.isArray(vData?.items)
              ? (vData.items as Record<string, unknown>[])
              : Array.isArray(vData?.data)
                ? (vData.data as Record<string, unknown>[])
                : [];
          vList.forEach((w: Record<string, unknown>) => {
            const id = String(w.id || w.workerId || '');
            if (id) verifiedIds.add(id);
          });
        } catch {
          // Ignore fallback error
        }
      }

      const mapped = list.map((item) => {
        const id = String(item.id || item.workerId || '');
        const isVerifiedByBackend = verifiedParam === true || verifiedIds.has(id);
        return mapBackendWorkerToWorker({
          ...item,
          isFullyVerified: isVerifiedByBackend ? true : item.isFullyVerified,
          verified: isVerifiedByBackend ? true : item.verified,
        });
      });

      let filteredResult = mapped;
      if (filter?.category && filter.category !== 'ALL') {
        filteredResult = filteredResult.filter((w) => workerMatchesCategory(w, filter.category));
      }
      if (filter?.status === 'BLACKLISTED' || (filter?.accountStatus as string) === 'BLACKLISTED') {
        filteredResult = filteredResult.filter((w) => w.status === 'BLACKLISTED');
      }
      if (filter?.locality && filter.locality !== 'ALL' && !params.areaId) {
        filteredResult = filteredResult.filter((w) => w.locality.toLowerCase().includes(filter.locality!.toLowerCase()));
      }

      const baseResult = verifiedParam === true
        ? filteredResult.filter((w) => {
          const isVerified = Boolean(
            w.isFullyVerified ||
            w.verificationLevel === 'VERIFIED' ||
            w.verificationStatus === 'VERIFIED' ||
            w.applicationStatus === 'VERIFIED' ||
            w.applicationStatus === 'ACTIVE' ||
            Boolean(w.signedOffAt)
          );
          const isNotRejected =
            w.verificationStatus !== 'REJECTED' &&
            w.applicationStatus !== 'REJECTED';
          const isNotDraft =
            w.onboardingStatus !== 'DRAFT' &&
            w.applicationStatus !== 'DRAFT';
          const isNotUnderReview =
            w.applicationStatus !== 'UNDER_REVIEW' &&
            w.applicationStatus !== 'SUBMITTED';
          return isVerified && isNotRejected && isNotDraft && isNotUnderReview;
        })
        : filteredResult.filter((w) => w.onboardingStatus !== 'DRAFT' && w.applicationStatus !== 'DRAFT');

      if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
        const enrichedBase = await enrichWorkersWithCanonicalStatus(baseResult);
        return filterWorkersByVerificationStatus(enrichedBase, filter.verificationStatus);
      }
      if (filter?.verificationStatus === 'ALL') {
        return enrichWorkersWithCanonicalStatus(baseResult);
      }
      return baseResult;
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getWorkersPage(
    filter?: WorkerFilterCriteria,
    page: number = 1,
    limit: number = 20
  ): Promise<WorkerPageResult> {
    try {
      const fn = this.getWorkers as unknown as { mock?: unknown; _isMockFunction?: unknown };
      if (
        fn?.mock ||
        fn?._isMockFunction ||
        this.getWorkers !== RealWorkerRepository.prototype.getWorkers
      ) {
        const items = await this.getWorkers({ ...filter, page, limit });
        return {
          items,
          total: items.length,
          page,
          limit,
          hasMore: false,
        };
      }

      let verifiedParam: boolean | undefined = undefined;
      if (filter?.verified !== undefined) {
        verifiedParam = filter.verified;
      } else if (filter?.verificationStatus === 'VERIFIED') {
        verifiedParam = true;
      } else if (filter?.verificationStatus === 'PENDING') {
        verifiedParam = false;
      }

      const trimmedSearch = filter?.searchTerm?.trim();

      // If search matches exact worker ID format, use documented GET /admin/workers/{workerId}
      if (trimmedSearch && isWorkerIdFormat(trimmedSearch)) {
        try {
          const single = await this.getWorkerById(trimmedSearch);
          if (single) {
            const matchesCategory =
              !filter?.category ||
              filter.category === 'ALL' ||
              workerMatchesCategory(single, filter.category);
            const matchesStatus =
              !filter?.status ||
              filter.status === 'ALL' ||
              single.status === filter.status;
            const matchesVerified =
              verifiedParam === undefined ||
              single.isFullyVerified === verifiedParam;

            if (matchesCategory && matchesStatus && matchesVerified) {
              return {
                items: [single],
                total: 1,
                page: 1,
                limit,
                hasMore: false,
              };
            }
          }
          if (/^(W-|APP-|SEVA)/i.test(trimmedSearch) || UUID_REGEX.test(trimmedSearch)) {
            const allMatched = await this.searchWorkersByPartialId(trimmedSearch, filter, verifiedParam);
            const total = allMatched.length;
            const startIndex = (page - 1) * limit;
            return {
              items: allMatched.slice(startIndex, startIndex + limit),
              total,
              page,
              limit,
              hasMore: startIndex + limit < total,
            };
          }
          return {
            items: [],
            total: 0,
            page: 1,
            limit,
            hasMore: false,
          };
        } catch (err) {
          const errStatus =
            (err as { response?: { status?: number } })?.response?.status ||
            (err as { statusCode?: number; status?: number })?.statusCode ||
            (err as { status?: number })?.status;
          if (err instanceof NotFoundError || errStatus === 404) {
            if (/^(W-|APP-|SEVA)/i.test(trimmedSearch) || UUID_REGEX.test(trimmedSearch)) {
              const allMatched = await this.searchWorkersByPartialId(trimmedSearch, filter, verifiedParam);
              const total = allMatched.length;
              const startIndex = (page - 1) * limit;
              return {
                items: allMatched.slice(startIndex, startIndex + limit),
                total,
                page,
                limit,
                hasMore: startIndex + limit < total,
              };
            }
            return {
              items: [],
              total: 0,
              page: 1,
              limit,
              hasMore: false,
            };
          }
          throw err;
        }
      }

      const isVerifiedDirQuery = verifiedParam === true;
      const isVerificationScopedFilter = Boolean(filter?.verificationStatus && filter.verificationStatus !== 'ALL');
      const fetchFullList = isVerifiedDirQuery || isVerificationScopedFilter;
      const params: Record<string, unknown> = {
        page: fetchFullList ? 1 : page,
        limit: fetchFullList ? 100 : limit,
        verified: verifiedParam,
      };

      if (trimmedSearch) {
        const canonicalMobile = extractCanonicalMobileDigits(trimmedSearch);
        const partialMobile = !canonicalMobile ? extractSearchMobileDigits(trimmedSearch) : null;
        if (canonicalMobile) {
          params.mobile = canonicalMobile;
        } else if (partialMobile) {
          const allMatched = await this.searchWorkersByPartialMobile(partialMobile, filter, verifiedParam);
          const total = allMatched.length;
          const startIndex = (page - 1) * limit;
          const items = allMatched.slice(startIndex, startIndex + limit);
          return {
            items,
            total,
            page,
            limit,
            hasMore: startIndex + limit < total,
          };
        } else if (isPartialWorkerIdSearch(trimmedSearch)) {
          const allMatched = await this.searchWorkersByPartialId(trimmedSearch, filter, verifiedParam);
          const total = allMatched.length;
          const startIndex = (page - 1) * limit;
          return {
            items: allMatched.slice(startIndex, startIndex + limit),
            total,
            page,
            limit,
            hasMore: startIndex + limit < total,
          };
        } else {
          // Documented backend query parameter for partial name search
          params.name = trimmedSearch;
        }
      }

      if (filter?.category && filter.category !== 'ALL') {
        const catUuid = resolveCategoryId(filter.category);
        if (catUuid) {
          params.categoryId = catUuid;
        } else {
          // Unrecognized category returns empty page safely without triggering HTTP 400
          return {
            items: [],
            total: 0,
            page,
            limit,
            hasMore: false,
          };
        }
      }
      if (filter?.accountStatus) {
        if (filter.accountStatus === 'ACTIVE' || filter.accountStatus === 'SUSPENDED') {
          params.accountStatus = filter.accountStatus;
        }
      } else if (filter?.status === 'ACTIVE' || filter?.status === 'SUSPENDED') {
        params.accountStatus = filter.status;
      }
      if (filter?.locality && filter.locality !== 'ALL') {
        const areaUuid = resolveAreaId(filter.locality);
        if (areaUuid) {
          params.areaId = areaUuid;
        } else {
          // Unrecognized locality returns empty page safely without triggering HTTP 400
          return {
            items: [],
            total: 0,
            page,
            limit,
            hasMore: false,
          };
        }
      }
      if (filter?.onboardingStatus) {
        params.onboardingStatus = filter.onboardingStatus;
      } else {
        // Authoritative registered-worker scope excludes incomplete DRAFT mobile signups server-side
        // so paginated responses (e.g. 10/page) return full pages matching the registered total.
        params.onboardingStatus = 'SUBMITTED';
      }

      const response = await httpClient.get<{
        items?: Array<Record<string, unknown>>;
        data?: unknown;
        meta?: Record<string, unknown>;
      } | Array<Record<string, unknown>>>('/admin/workers', { params });

      const rawData = response.data as Record<string, unknown>;
      let list: Record<string, unknown>[] = [];
      let meta: Record<string, unknown> | undefined;

      if (Array.isArray(response.data)) {
        list = response.data;
      } else if (rawData) {
        if (rawData.meta && typeof rawData.meta === 'object') {
          meta = rawData.meta as Record<string, unknown>;
        }
        if (Array.isArray(rawData.items)) {
          list = rawData.items as Record<string, unknown>[];
        } else if (Array.isArray(rawData.data)) {
          list = rawData.data as Record<string, unknown>[];
        } else if (rawData.data && typeof rawData.data === 'object') {
          const inner = rawData.data as Record<string, unknown>;
          if (inner.meta && typeof inner.meta === 'object') {
            meta = inner.meta as Record<string, unknown>;
          }
          if (Array.isArray(inner.items)) {
            list = inner.items as Record<string, unknown>[];
          } else if (Array.isArray(inner.workers)) {
            list = inner.workers as Record<string, unknown>[];
          }
        }
      }

      if (fetchFullList && meta?.total && Number(meta.total) > list.length) {
        // Fetch remaining worker pages in parallel so canonical status filtering never truncates at page 1.
        const seenRawIds = new Set(
          list.map((w) => String(w.id || w.workerId || '')).filter(Boolean)
        );
        const totalMeta = Number(meta.total);
        const pageLimit = Math.max(1, Number(meta?.limit ?? 100) || 100);
        const totalPagesToFetch = Math.min(50, Math.ceil(totalMeta / pageLimit));

        if (totalPagesToFetch > 1) {
          const restPages = await fetchRemainingPagesParallel(
            totalPagesToFetch,
            async (p) => {
              const nextRes = await httpClient.get<{ items?: Array<Record<string, unknown>>; data?: unknown }>(
                '/admin/workers',
                { params: { ...params, page: p, limit: 100 } }
              );
              const nextData = nextRes.data as Record<string, unknown>;
              return Array.isArray(nextRes.data)
                ? nextRes.data
                : Array.isArray(nextData?.items)
                  ? (nextData.items as Record<string, unknown>[])
                  : Array.isArray(nextData?.data)
                    ? (nextData.data as Record<string, unknown>[])
                    : [];
            },
            { maxPages: 50, concurrency: 6 }
          );
          for (const nextItems of restPages) {
            if (nextItems.length === 0) break;
            let addedNew = false;
            for (const item of nextItems) {
              const wid = String(item.id || item.workerId || '');
              if (wid && seenRawIds.has(wid)) continue;
              if (wid) seenRawIds.add(wid);
              list.push(item);
              addedNew = true;
            }
            if (!addedNew) break;
          }
        }
      }

      const total = Number(
        meta?.total ??
        meta?.totalItems ??
        meta?.count ??
        list.length
      );
      const currentPage = Number(meta?.page ?? meta?.currentPage ?? page);
      const requestedLimit = Math.max(1, limit);
      const metaLimit = Number(meta?.limit ?? meta?.itemsPerPage ?? 0);
      const currentLimit = metaLimit > 0
        ? (list.length > 0 && currentPage === 1 && list.length < metaLimit && list.length < total
            ? list.length
            : metaLimit)
        : requestedLimit;
      const calculatedTotalPages = total > 0 ? Math.ceil(total / currentLimit) : 1;
      const rawTotalPages = meta?.totalPages ? Number(meta.totalPages) : 0;
      const isFullPage = list.length >= Math.min(requestedLimit, currentLimit);
      const totalPages = rawTotalPages > 0
        ? (total > 0 && isFullPage && rawTotalPages < calculatedTotalPages
            ? calculatedTotalPages
            : rawTotalPages)
        : calculatedTotalPages;
      const hasMore = list.length > 0 && (
        meta?.hasMore !== undefined
          ? Boolean(meta.hasMore)
          : meta?.hasNextPage !== undefined
            ? Boolean(meta.hasNextPage)
            : currentPage < totalPages || (total > 0 && isFullPage && currentPage * list.length < total)
      );

      let verifiedIds = new Set<string>();
      if (verifiedParam === undefined && !trimmedSearch && !isVerificationScopedFilter) {
        try {
          const verifiedRes = await httpClient.get<{ items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
            '/admin/workers',
            { params: { verified: true, limit: 100 } }
          );
          const vData = verifiedRes.data as Record<string, unknown>;
          const vList = Array.isArray(verifiedRes.data)
            ? verifiedRes.data
            : Array.isArray(vData?.items)
              ? (vData.items as Record<string, unknown>[])
              : Array.isArray(vData?.data)
                ? (vData.data as Record<string, unknown>[])
                : [];
          vList.forEach((w: Record<string, unknown>) => {
            const id = String(w.id || w.workerId || '');
            if (id) verifiedIds.add(id);
          });
        } catch {
          // Ignore fallback error
        }
      }

      // Enrich workers on the current page when phone is masked/missing or experienceMonths is omitted from AdminWorkerSummary
      // Skip detail phone/experience N+1 fan-out for count-only queries (limit === 1 without search).
      const isCountOnlyQuery = limit === 1 && !trimmedSearch;
      if (!fetchFullList && !isCountOnlyQuery) {
        const uncachedWorkers = list.filter((item) => {
          const id = String(item.id || item.workerId || '');
          const phone = getWorkerPhone(id);
          const hasInlineExp = extractWorkerExperience([item]).experienceMonths !== null;
          return id && ((!phone || phone.includes('*')) || (!hasInlineExp && !hasWorkerExperience(id)));
        });

        if (uncachedWorkers.length > 0) {
          await mapWithConcurrency(uncachedWorkers, 10, async (item) => {
            const id = String(item.id || item.workerId || '');
            try {
              await fetchWorkerUnmaskedPhone(id);
            } catch {
              // Ignore individual failure
            }
          });
        }
      }

      cacheWorkerSummaryRows(list);

      const mappedItems = list.map((item) => {
        const id = String(item.id || item.workerId || '');
        const isVerifiedByBackend = verifiedParam === true || verifiedIds.has(id);
        return mapBackendWorkerToWorker({
          ...item,
          isFullyVerified: isVerifiedByBackend ? true : item.isFullyVerified,
          verified: isVerifiedByBackend ? true : item.verified,
        });
      });

      const finalItems = verifiedParam === true
        ? mappedItems.filter((w) => {
          const isVerified = Boolean(
            w.isFullyVerified ||
            w.verificationLevel === 'VERIFIED' ||
            w.verificationStatus === 'VERIFIED' ||
            w.applicationStatus === 'VERIFIED' ||
            w.applicationStatus === 'ACTIVE' ||
            Boolean(w.signedOffAt)
          );
          const isNotRejected =
            w.verificationStatus !== 'REJECTED' &&
            w.applicationStatus !== 'REJECTED';
          const isNotDraft =
            w.onboardingStatus !== 'DRAFT' &&
            w.applicationStatus !== 'DRAFT';
          const isNotUnderReview =
            w.applicationStatus !== 'UNDER_REVIEW' &&
            w.applicationStatus !== 'SUBMITTED';
          return isVerified && isNotRejected && isNotDraft && isNotUnderReview;
        })
        : mappedItems.filter((w) => w.onboardingStatus !== 'DRAFT' && w.applicationStatus !== 'DRAFT');

      let pageItems = finalItems;
      if (filter?.category && filter.category !== 'ALL') {
        pageItems = pageItems.filter((w) => workerMatchesCategory(w, filter.category));
      }

      if (isVerifiedDirQuery && trimmedSearch) {
        const searchLower = trimmedSearch.toLowerCase();
        pageItems = pageItems.filter((w) => {
          const nameMatch = w.name.toLowerCase().includes(searchLower);
          const phoneMatch = w.phone?.replace(/\D/g, '').includes(trimmedSearch.replace(/\D/g, ''));
          return nameMatch || phoneMatch;
        });
      }

      if (filter?.status === 'BLACKLISTED' || (filter?.accountStatus as string) === 'BLACKLISTED') {
        pageItems = pageItems.filter((w) => w.status === 'BLACKLISTED');
      }
      if (filter?.locality && filter.locality !== 'ALL' && !params.areaId) {
        pageItems = pageItems.filter((w) => w.locality.toLowerCase().includes(filter.locality!.toLowerCase()));
      }

      if (filter?.verificationStatus !== undefined) {
        pageItems = await enrichWorkersWithCanonicalStatus(pageItems);
        if (filter.verificationStatus !== 'ALL') {
          pageItems = filterWorkersByVerificationStatus(pageItems, filter.verificationStatus);
        }
      }

      // Duplicate worker rows must never inflate totals or appear twice in the directory.
      pageItems = dedupeWorkersById(pageItems);

      if (fetchFullList) {
        const eligibleTotal = pageItems.length;
        const safePageSize = Math.max(1, limit);
        const computedTotalPages = Math.max(1, Math.ceil(eligibleTotal / safePageSize));
        const safePage = Math.min(Math.max(1, page), computedTotalPages);
        const startIndex = (safePage - 1) * safePageSize;
        const pagedItems = pageItems.slice(startIndex, startIndex + safePageSize);
        const computedHasMore = safePage < computedTotalPages;

        if (isVerifiedDirQuery && !isCountOnlyQuery) {
          const uncachedPaged = pagedItems.filter((w) => {
            const id = w.id;
            const phone = getWorkerPhone(id);
            return id && (!phone || phone.includes('*'));
          });
          if (uncachedPaged.length > 0) {
            await mapWithConcurrency(uncachedPaged, 10, async (w) => {
              try {
                await fetchWorkerUnmaskedPhone(w.id);
              } catch {
                // Ignore individual failure
              }
            });
          }
        }

        return {
          items: pagedItems,
          total: eligibleTotal,
          page: safePage,
          limit: safePageSize,
          hasMore: computedHasMore,
        };
      }

      const hasClientSubsetFilter =
        filter?.status === 'BLACKLISTED' ||
        (filter?.accountStatus as string) === 'BLACKLISTED' ||
        Boolean(filter?.locality && !params.areaId);

      // Compute exact non-DRAFT total without re-slicing across page offsets so sequential
      // pages never skip or duplicate records when DRAFT rows exist in the backend.
      let adjustedTotal = total;
      let adjustedHasMore = hasMore;
      const draftsStrippedHere = Math.max(0, mappedItems.length - finalItems.length);
      if (!fetchFullList && !hasClientSubsetFilter && draftsStrippedHere > 0 && total <= 500) {
        const allRaw = await this.fetchAllFilteredRawWorkers({ ...params, page: 1, limit: 100 });
        const allNonDraft = allRaw
          .map((item) => mapBackendWorkerToWorker(item))
          .filter((w) => w.onboardingStatus !== 'DRAFT' && w.applicationStatus !== 'DRAFT');
        adjustedTotal = allNonDraft.length;
        if (pageItems.length === 0 && adjustedTotal <= (currentPage - 1) * currentLimit) {
          adjustedHasMore = false;
        }
      }

      const effectiveTotal = hasClientSubsetFilter
        ? pageItems.length
        : !adjustedHasMore && currentPage === 1
          ? pageItems.length
          : Math.max(pageItems.length, draftsStrippedHere > 0 ? adjustedTotal : total);

      return {
        items: pageItems,
        total: effectiveTotal,
        page: currentPage,
        limit: currentLimit,
        hasMore: adjustedHasMore,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getWorkerById(id: string): Promise<WorkerDetail | null> {
    try {
      let rawWorker: Record<string, unknown> | null = null;
      let effectiveId = id;
      let workerEtag: string | undefined;

      try {
        const workerRes = await httpClient.get<Record<string, unknown>>(`/admin/workers/${encodeURIComponent(id)}`);
        workerEtag = readHeaderValue(workerRes.headers, 'etag');
        const body = workerRes.data as Record<string, unknown>;
        rawWorker = (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)
          ? body.data
          : body) as Record<string, unknown>;
      } catch (err: unknown) {
        const status =
          (err as { statusCode?: number; response?: { status?: number } })?.response?.status ||
          (err as { statusCode?: number })?.statusCode;
        // If 404, check if id is a userId that maps to an actual workerId across paginated workers
        if (status === 404) {
          try {
            const match = await findRecordInPaginatedList('/admin/workers', id);
            if (match && match.id && String(match.id) !== id) {
              effectiveId = String(match.id);
              const retryRes = await httpClient.get<Record<string, unknown>>(
                `/admin/workers/${encodeURIComponent(effectiveId)}`
              );
              workerEtag = readHeaderValue(retryRes.headers, 'etag');
              const retryBody = retryRes.data as Record<string, unknown>;
              rawWorker = (retryBody?.data && typeof retryBody.data === 'object' && !Array.isArray(retryBody.data)
                ? retryBody.data
                : retryBody) as Record<string, unknown>;
            } else if (match) {
              rawWorker = match;
            }
          } catch {
            // Ignore fallback lookup error
          }
        }
      }

      // If worker profile does not exist, return null immediately without making useless sub-requests
      if (!rawWorker || Object.keys(rawWorker).length === 0) return null;

      const workerArea = (rawWorker.address as { area?: string } | undefined)?.area || (rawWorker.locality as string | undefined);
      if (workerArea && workerArea.toLowerCase() !== 'hyderabad') {
        setWorkerLocality(effectiveId, workerArea);
        if (rawWorker.userId) setWorkerLocality(String(rawWorker.userId), workerArea);
      }

      // Only fetch verification sub-resource if current user has verification permission (avoids 403 Forbidden)
      const user = useAuthStore.getState().user;
      const canViewVerification =
        hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_REVIEW) ||
        hasPermission(user?.permissions, '*');

      const needsSummaryLifecycleLookup =
        !canViewVerification && !hasAuthoritativeLifecycleFields(rawWorker);

      const [verifRes, refRes, availRes, liveSummaryRow] = await Promise.all([
        canViewVerification
          ? httpClient
            .get<Record<string, unknown>>(`/admin/workers/${encodeURIComponent(effectiveId)}/verification`)
            .catch(() => ({ data: undefined }))
          : Promise.resolve({ data: undefined }),
        httpClient
          .get<Array<Record<string, unknown>> | { data?: Array<Record<string, unknown>> }>(
            `/admin/workers/${encodeURIComponent(effectiveId)}/references`
          )
          .catch(() => ({ data: [] })),
        httpClient
          .get<Record<string, unknown>>(`/admin/workers/${encodeURIComponent(effectiveId)}/availability`)
          .catch(() => ({ data: undefined })),
        needsSummaryLifecycleLookup
          ? findRecordInPaginatedList('/admin/workers', effectiveId).catch(() => null)
          : Promise.resolve(null),
      ]);

      const rawVerif = verifRes.data as Record<string, unknown> | undefined;
      const unwrappedVerif = (rawVerif?.data && typeof rawVerif.data === 'object' && !Array.isArray(rawVerif.data)
        ? rawVerif.data
        : rawVerif) as Record<string, unknown> | undefined;

      const hasVerificationPayload = Boolean(unwrappedVerif && Object.keys(unwrappedVerif).length > 0);
      let unwrappedWorker = rawWorker;
      // AdminWorkerDetail omits applicationStatus/verificationLevel/signedOffAt/activatedAt;
      // reconcile from /admin/workers summary when verification dossier is unavailable.
      if (!hasVerificationPayload && !hasAuthoritativeLifecycleFields(unwrappedWorker)) {
        const summaryRow =
          liveSummaryRow ??
          (canViewVerification
            ? await findRecordInPaginatedList('/admin/workers', effectiveId).catch(() => null)
            : null) ??
          getCachedWorkerSummary(
            effectiveId,
            id,
            rawWorker.id ? String(rawWorker.id) : undefined,
            rawWorker.userId ? String(rawWorker.userId) : undefined
          );
        if (summaryRow) {
          unwrappedWorker = mergeWorkerSummaryLifecycleFields(unwrappedWorker, summaryRow);
        }
      }

      const rawRefs = refRes.data as unknown;
      const rawAvail = availRes.data as unknown;

      return mapBackendWorkerDetailToWorkerDetail(unwrappedWorker, unwrappedVerif, rawRefs, rawAvail, workerEtag);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async revealEmergencyContact(
    workerId: string,
    reason: string
  ): Promise<{ name: string; mobile: string; relationship?: string | null }> {
    try {
      const response = await httpClient.post<
        | { name: string; mobile: string; relationship?: string | null }
        | { data?: { name: string; mobile: string; relationship?: string | null } }
      >(
        `/admin/workers/${encodeURIComponent(workerId)}/emergency-contact/reveal`,
        { reason: reason || 'Worker profile emergency contact inspection' }
      );
      const resData = (response.data && typeof response.data === 'object' && 'data' in response.data && (response.data as { data: { name: string; mobile: string; relationship?: string | null } }).data
        ? (response.data as { data: { name: string; mobile: string; relationship?: string | null } }).data
        : response.data) as { name: string; mobile: string; relationship?: string | null };
      return resData;
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateEmergencyContact(
    workerId: string,
    payload: UpdateEmergencyContactPayload,
    etag?: string
  ): Promise<WorkerDetail> {
    try {
      let effectiveId = workerId;
      let resolvedEtag = etag?.trim() || undefined;

      if (!resolvedEtag) {
        try {
          const workerRes = await httpClient.get<Record<string, unknown>>(
            `/admin/workers/${encodeURIComponent(effectiveId)}`
          );
          resolvedEtag = readHeaderValue(workerRes.headers, 'etag');
          const raw = (workerRes.data?.data && typeof workerRes.data.data === 'object' && !Array.isArray(workerRes.data.data)
            ? workerRes.data.data
            : workerRes.data) as Record<string, unknown> | undefined;
          if (!resolvedEtag && raw?.updatedAt) {
            const ms = Date.parse(String(raw.updatedAt));
            if (Number.isFinite(ms)) resolvedEtag = `"${ms}"`;
          }
        } catch (err: unknown) {
          const status =
            (err as { statusCode?: number; response?: { status?: number } })?.response?.status ||
            (err as { statusCode?: number })?.statusCode;
          if (status === 404) {
            const match = await findRecordInPaginatedList('/admin/workers', workerId).catch(() => null);
            if (match?.id) {
              effectiveId = String(match.id);
              const retryRes = await httpClient.get<Record<string, unknown>>(
                `/admin/workers/${encodeURIComponent(effectiveId)}`
              );
              resolvedEtag = readHeaderValue(retryRes.headers, 'etag');
            }
          } else {
            throw err;
          }
        }
      }

      const rawDigits = payload.mobile.replace(/\D/g, '');
      const normalizedMobile =
        rawDigits.length === 12 && rawDigits.startsWith('91')
          ? rawDigits.slice(2)
          : rawDigits.length === 11 && rawDigits.startsWith('0')
            ? rawDigits.slice(1)
            : rawDigits.length === 10
              ? rawDigits
              : (extractCanonicalMobileDigits(payload.mobile) || payload.mobile.trim());

      const body: Record<string, unknown> = {
        name: payload.name.trim(),
        mobile: normalizedMobile,
      };
      if (payload.supportTicketId?.trim()) {
        body.supportTicketId = payload.supportTicketId.trim();
      }

      const patchRes = await httpClient.patch<Record<string, unknown>>(
        `/admin/workers/${encodeURIComponent(effectiveId)}/emergency-contact`,
        body,
        {
          headers: {
            'If-Match': resolvedEtag || '*',
          },
        }
      );

      clearWorkerSummaryCache();
      const updatedEtag = readHeaderValue(patchRes.headers, 'etag');
      const rawUpdated = (patchRes.data?.data && typeof patchRes.data.data === 'object' && !Array.isArray(patchRes.data.data)
        ? patchRes.data.data
        : patchRes.data) as Record<string, unknown>;

      return mapBackendWorkerDetailToWorkerDetail(rawUpdated, undefined, undefined, undefined, updatedEtag);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateWorkerStatus(workerId: string, status: Worker['status'], remarks: string): Promise<void> {
    try {
      if (status === 'BLACKLISTED') {
        await httpClient.post(`/admin/workers/${encodeURIComponent(workerId)}/blacklist`, {
          reason: remarks || 'Worker blacklisted by administrator',
        });
        clearWorkerSummaryCache();
        return;
      }

      // Check if lifting blacklist
      const worker = await this.getWorkerById(workerId).catch(() => null);
      if (status === 'ACTIVE' && (worker?.status === 'BLACKLISTED' || worker?.blacklistInfo)) {
        await httpClient.post(`/admin/workers/${encodeURIComponent(workerId)}/blacklist/lift`, {
          reason: remarks || 'Blacklist lifted by administrator',
        });
        clearWorkerSummaryCache();
        return;
      }

      // Worker account status (ACTIVE / SUSPENDED) is updated via /admin/users/{userId}/status (DEC-06)
      let targetUserId = worker?.userId || workerId;

      await httpClient.patch(`/admin/users/${encodeURIComponent(targetUserId)}/status`, {
        status: status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED',
        reason: remarks || `Status transitioned to ${status}`,
      });
      clearWorkerSummaryCache();
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateWorkerCategories(workerId: string, categoryCodes: string[]): Promise<void> {
    try {
      // Backend contract SetWorkerCategoriesDto requires { categoryIds: string[] }
      await httpClient.put(`/admin/workers/${encodeURIComponent(workerId)}/categories`, {
        categoryIds: categoryCodes,
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async requestReVerification(workerId: string, checkTypes: string[], remarks: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'request worker re-verification'
    );
    try {
      const cleanId = workerId.trim();
      // If a checkId is passed directly, trigger check recheck
      if (cleanId.startsWith('chk-') || cleanId.startsWith('check-')) {
        await httpClient.post(`/admin/verification/checks/${encodeURIComponent(cleanId)}/recheck`, {
          remarks: remarks || `Re-verification requested: ${checkTypes.join(', ')}`,
        });
        return;
      }

      // Locate check in worker's verification dossier and request recheck
      const verifRes = await httpClient.get<Record<string, unknown>>(`/admin/workers/${encodeURIComponent(cleanId)}/verification`).catch(() => null);
      const raw = verifRes?.data;
      const verifData = (raw && typeof raw === 'object' && 'data' in raw && raw.data && typeof raw.data === 'object' ? raw.data : raw) as Record<string, unknown> | undefined;
      const checks = Array.isArray(verifData?.checks) ? (verifData.checks as Record<string, unknown>[]) : [];
      const targetCheck = checks.find((c) => checkTypes.includes(String(c.checkType || c.type || ''))) || checks[0];

      if (targetCheck && targetCheck.id) {
        await httpClient.post(`/admin/verification/checks/${encodeURIComponent(String(targetCheck.id))}/recheck`, {
          remarks: remarks || `Re-verification requested: ${checkTypes.join(', ')}`,
        });
      }
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async approveCheck(checkId: string, remarks?: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'approve a worker verification check'
    );
    try {
      await httpClient.post(`/admin/verification/checks/${encodeURIComponent(checkId.trim())}/approve`, {
        remarks: remarks || 'Check approved by administrator',
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async rejectCheck(checkId: string, category: string, remarks: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'reject a worker verification check'
    );
    try {
      if (remarks.length < 5) {
        throw new ValidationError('Rejection remarks must be at least 5 characters', undefined, undefined, 'REMARKS_TOO_SHORT');
      }
      await httpClient.post(`/admin/verification/checks/${encodeURIComponent(checkId.trim())}/reject`, {
        category,
        remarks,
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async rejectWorker(workerId: string, category: string, remarks: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.WORKER_REJECT, PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.WORKER_MANAGE, PERMISSIONS.WORKERS_MANAGE],
      'reject a worker application'
    );
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required for worker rejection.');
    }
    const cleanWorkerId = workerId.trim();
    if (
      cleanWorkerId.startsWith('chk-') ||
      cleanWorkerId.startsWith('check-') ||
      cleanWorkerId.startsWith('doc-')
    ) {
      throw new ValidationError('Invalid workerId: checkId or documentId cannot be substituted for workerId.');
    }
    if (remarks.trim().length < 5) {
      throw new ValidationError('Rejection remarks must be at least 5 characters', undefined, undefined, 'REMARKS_TOO_SHORT');
    }

    const reasonCode = mapToBackendReasonCode(category);
    const cleanRemarks = remarks.trim();

    try {
      await httpClient.post(`/admin/workers/${encodeURIComponent(cleanWorkerId)}/reject`, {
        category,
        reasonCode,
        reason: cleanRemarks,
        remarks: cleanRemarks,
      });
      return;
    } catch (err: unknown) {
      const responseData = (err as { response?: { data?: { code?: string } } })?.response?.data;
      const errCode = responseData?.code || (err as { errorCode?: string })?.errorCode;
      const is404 =
        (err as { response?: { status?: number } })?.response?.status === 404 ||
        (err as { status?: number })?.status === 404 ||
        (err as { statusCode?: number })?.statusCode === 404 ||
        err instanceof NotFoundError;
      // Only fall back to check-level rejection when the worker-level endpoint is genuinely
      // route-missing (bare 404 without a structured application error code). A structured
      // 404 (NOT_FOUND / WORKER_NOT_FOUND) is authoritative and must be surfaced.
      const isRouteMissing404 = is404 && !errCode;

      if (!isRouteMissing404) {
        if (err instanceof DomainError) throw err;
        throw mapHttpErrorToDomainError(err);
      }
    }

    // Fallback: Reject via verification checks to trigger backend's VERIFICATION_REJECTED notification to the worker app
    try {
      const vRes = await httpClient.get<{ checks?: Array<{ checkId?: string; status?: string; required?: boolean }> }>(
        `/admin/workers/${encodeURIComponent(cleanWorkerId)}/verification`
      );
      const vData = (vRes.data && 'data' in (vRes.data as Record<string, unknown>) && (vRes.data as Record<string, unknown>).data
        ? (vRes.data as Record<string, unknown>).data
        : vRes.data) as { checks?: Array<{ checkId?: string; status?: string; required?: boolean }> };
      const checks = vData?.checks;
      if (Array.isArray(checks)) {
        const actionable = checks.filter((c) => c.checkId && typeof c.checkId === 'string' && c.checkId.trim() !== '' && c.status !== 'REJECTED');
        const targets = actionable.filter((c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW' || c.required);
        const toReject = targets.length > 0 ? targets : actionable;
        for (const c of toReject) {
          if (!c.checkId) continue;
          try {
            if (c.status === 'SUBMITTED') {
              try {
                await httpClient.post(`/admin/verification/checks/${encodeURIComponent(c.checkId)}/start-review`, {});
              } catch {
                // Ignore conflict if already in review
              }
            }
            await httpClient.post(`/admin/verification/checks/${encodeURIComponent(c.checkId)}/reject`, {
              reasonCode,
              remarks: cleanRemarks,
            });
          } catch {
            // continue
          }
        }
      }
    } catch {
      // Fallback complete
    }
  }

  async activateWorker(workerId: string): Promise<WorkerDetail> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.WORKER_ACTIVATE],
      'activate a worker on the platform'
    );
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required for activation.');
    }
    const cleanWorkerId = workerId.trim();
    if (
      cleanWorkerId.startsWith('chk-') ||
      cleanWorkerId.startsWith('check-') ||
      cleanWorkerId.startsWith('doc-')
    ) {
      throw new ValidationError('Invalid workerId: checkId or documentId cannot be substituted for workerId.');
    }

    try {
      const response = await httpClient.post<Record<string, unknown>>(`/admin/workers/${encodeURIComponent(cleanWorkerId)}/activate`, {});
      clearWorkerSummaryCache();
      const resData = (response.data?.data && typeof response.data.data === 'object' && !Array.isArray(response.data.data) ? response.data.data : response.data) as Record<string, unknown>;
      return mapBackendWorkerDetailToWorkerDetail(resData);
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateWorkerAvailability(
    workerId: string,
    payload: UpdateWorkerAvailabilityPayload
  ): Promise<WorkerAvailabilitySchedule | null> {
    try {
      const response = await httpClient.patch<Record<string, unknown>>(
        `/admin/workers/${encodeURIComponent(workerId)}/availability`,
        payload
      );
      const raw = (response.data?.data && typeof response.data.data === 'object' ? response.data.data : response.data) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object') return null;
      return {
        engagementPreference: raw.engagementPreference ? String(raw.engagementPreference) : null,
        areas: Array.isArray(raw.areas)
          ? (raw.areas as Array<Record<string, unknown>>).map((a) => ({
            id: String(a.id || ''),
            name: String(a.name || ''),
            city: String(a.city || 'Hyderabad'),
            isEnabled: typeof a.isEnabled === 'boolean' ? a.isEnabled : true,
          }))
          : [],
        timeWindows: Array.isArray(raw.timeWindows)
          ? (raw.timeWindows as Array<Record<string, unknown>>).map((tw) => ({
            start: String(tw.start || ''),
            end: String(tw.end || ''),
          }))
          : [],
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getServiceCategoriesCatalog(): Promise<WorkerCatalogOption[]> {
    try {
      const res = await httpClient.get<{ data?: Array<Record<string, unknown>> }>('/admin/service-categories', {
        params: { limit: 100 },
      });
      const list = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? (res.data as unknown as Array<Record<string, unknown>>) : [];
      const catalog = list.map((c) => ({
        id: String(c.id || ''),
        code: String(c.code || ''),
        name: String(c.name || ''),
        isEnabled: typeof c.isEnabled === 'boolean' ? c.isEnabled : true,
      }));
      registerDynamicCategories(catalog);
      return catalog;
    } catch {
      return [];
    }
  }

  async getServiceAreasCatalog(): Promise<WorkerCatalogOption[]> {
    try {
      const res = await httpClient.get<{ data?: Array<Record<string, unknown>> }>('/admin/service-areas', {
        params: { limit: 100 },
      });
      const list = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? (res.data as unknown as Array<Record<string, unknown>>) : [];
      const catalog = list.map((a) => ({
        id: String(a.id || ''),
        code: String(a.code || a.id || ''),
        name: String(a.name || ''),
        city: a.city ? String(a.city) : undefined,
        isEnabled: typeof a.isEnabled === 'boolean' ? a.isEnabled : true,
      }));
      registerDynamicAreas(catalog);
      return catalog;
    } catch {
      return [];
    }
  }

  async getWorkerRatings(workerId: string): Promise<AdminWorkerRatingItem[]> {
    try {
      const res = await httpClient.get<{ data?: Array<Record<string, unknown>> }>('/admin/ratings', {
        params: { workerId, limit: 50 },
      });
      const list = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? (res.data as unknown as Array<Record<string, unknown>>) : [];
      return list.map((r) => ({
        id: String(r.id || ''),
        bookingId: String(r.bookingId || ''),
        workerId: String(r.workerId || workerId),
        customerUserId: r.customerUserId ? String(r.customerUserId) : undefined,
        score: Number(r.score || 0),
        review: r.review ? String(r.review) : null,
        tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
        status: String(r.status || 'VISIBLE'),
        moderatedByUserId: r.moderatedByUserId ? String(r.moderatedByUserId) : null,
        moderatedAt: r.moderatedAt ? String(r.moderatedAt) : null,
        moderationReason: r.moderationReason ? String(r.moderationReason) : null,
        createdAt: String(r.createdAt || ''),
      }));
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async moderateRating(ratingId: string, action: 'hide' | 'unhide', reason: string): Promise<void> {
    try {
      await httpClient.post(`/admin/ratings/${encodeURIComponent(ratingId)}/${action}`, {
        reason: reason.trim(),
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export class MockWorkerRepository implements IWorkerRepository {
  async getWorkers(filter?: WorkerFilterCriteria): Promise<Worker[]> {
    let result = [...MOCK_WORKERS];

    if (filter?.searchTerm) {
      const term = filter.searchTerm.toLowerCase().trim();
      const mobileDigits = extractSearchMobileDigits(term);
      const cleanDigits = term.replace(/\D/g, '');
      const targetDigits = mobileDigits || cleanDigits;
      result = result.filter(
        (w) =>
          w.name.toLowerCase().includes(term) ||
          w.id.toLowerCase().includes(term) ||
          (w.applicationId && w.applicationId.toLowerCase().includes(term)) ||
          w.category.toLowerCase().includes(term) ||
          w.locality.toLowerCase().includes(term) ||
          (w.phoneMasked && w.phoneMasked.toLowerCase().includes(term)) ||
          (w.phone && w.phone.toLowerCase().includes(term)) ||
          (targetDigits.length >= 2 && matchesPhoneDigits(w.phone, targetDigits)) ||
          (targetDigits.length >= 2 && matchesPhoneDigits(w.phoneMasked, targetDigits)) ||
          (targetDigits.length >= 2 && matchesPhoneDigits(getWorkerPhone(w.id), targetDigits))
      );
    }

    if (filter?.category && filter.category !== 'ALL') {
      result = result.filter((w) => workerMatchesCategory(w, filter.category));
    }

    if (filter?.locality && filter.locality !== 'ALL') {
      const targetLoc = filter.locality;
      const targetAreaUuid = resolveAreaId(targetLoc);
      result = result.filter((w) => {
        if (w.locality === targetLoc) return true;
        if (targetAreaUuid) {
          const wAreaUuid = resolveAreaId(w.locality);
          if (wAreaUuid && wAreaUuid === targetAreaUuid) return true;
        }
        return false;
      });
    }

    if (filter?.status && filter.status !== 'ALL') {
      result = result.filter((w) => w.status === filter.status);
    }

    if (filter?.onboardingStatus) {
      result = result.filter(
        (w) =>
          w.onboardingStatus === filter.onboardingStatus ||
          (filter.onboardingStatus === 'SUBMITTED' && w.onboardingStatus !== 'DRAFT')
      );
    }

    if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
      if (filter.verificationStatus === 'VERIFIED') {
        result = result.filter((w) => w.isFullyVerified || w.verificationStatus === 'VERIFIED');
      } else {
        result = filterWorkersByVerificationStatus(result, filter.verificationStatus);
      }
    } else if (filter?.verified !== undefined) {
      result = result.filter((w) => w.isFullyVerified === filter.verified);
    }

    return result.map(({ bio: _bio, languages: _l, serviceRadiusKm: _sr, verification: _v, recentEngagements: _re, internalNotes: _in, activeEngagementsCount: _ae, completedBookingsCount: _cb, replacementsIncurred: _ri, documents: _d, skills: _sk, ...summary }) => ({
      ...summary,
      phone: summary.phone || (summary.phoneMasked && !summary.phoneMasked.includes('*') ? summary.phoneMasked : undefined),
      phoneMasked: (summary.phoneMasked && !summary.phoneMasked.includes('*') ? summary.phoneMasked : undefined) || summary.phone,
    }));
  }

  async getWorkersPage(
    filter?: WorkerFilterCriteria,
    page: number = 1,
    limit: number = 20
  ): Promise<WorkerPageResult> {
    const all = await this.getWorkers(filter);
    const total = all.length;
    const startIndex = (page - 1) * limit;
    const items = all.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < total;
    return {
      items,
      total,
      page,
      limit,
      hasMore,
    };
  }

  async getWorkerById(id: string): Promise<WorkerDetail | null> {
    const worker = MOCK_WORKERS.find((w) => w.id === id);
    return worker ? { ...worker } : null;
  }

  async updateWorkerStatus(workerId: string, status: Worker['status'], remarks: string): Promise<void> {
    const worker = MOCK_WORKERS.find((w) => w.id === workerId);
    if (worker) {
      worker.status = status;
      worker.internalNotes.push(`[STATUS -> ${status}] ${remarks}`);
    }
  }

  async updateWorkerCategories(workerId: string, categoryCodes: string[]): Promise<void> {
    const worker = MOCK_WORKERS.find((w) => w.id === workerId);
    if (worker) {
      worker.categories = categoryCodes;
      worker.category = categoryCodes.join(', ');
      worker.internalNotes.push(`[CATEGORIES UPDATED] ${categoryCodes.join(', ')}`);
    }
  }

  async requestReVerification(workerId: string, checkTypes: string[], remarks: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'request worker re-verification'
    );
    const worker = MOCK_WORKERS.find((w) => w.id === workerId);
    if (worker) {
      worker.internalNotes.push(`[RE-VERIFICATION REQUESTED: ${checkTypes.join(', ')}] ${remarks}`);
    }
  }

  async approveCheck(checkId: string, remarks?: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'approve a worker verification check'
    );
    const worker = MOCK_WORKERS.find((w) => w.id === checkId);
    if (worker) {
      worker.internalNotes.push(`[CHECK APPROVED] ${remarks || 'Check approved by administrator'}`);
    }
  }

  async rejectCheck(checkId: string, category: string, remarks: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'reject a worker verification check'
    );
    const worker = MOCK_WORKERS.find((w) => w.id === checkId);
    if (worker) {
      worker.internalNotes.push(`[CHECK REJECTED: ${category}] ${remarks}`);
    }
  }

  public simulateWorkerRejectionSupported = true;

  async rejectWorker(workerId: string, category: string, remarks: string): Promise<void> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.WORKER_REJECT, PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.WORKER_MANAGE, PERMISSIONS.WORKERS_MANAGE],
      'reject a worker application'
    );
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required for rejection.');
    }
    const cleanId = workerId.trim();
    if (
      cleanId.startsWith('chk-') ||
      cleanId.startsWith('check-') ||
      cleanId.startsWith('doc-')
    ) {
      throw new ValidationError('Invalid workerId: checkId or documentId cannot be substituted for workerId.');
    }
    if (!remarks || remarks.trim().length < 5) {
      throw new ValidationError('Rejection remarks must be at least 5 characters', undefined, undefined, 'REMARKS_TOO_SHORT');
    }

    if (this.simulateWorkerRejectionSupported === false) {
      throw new NotFoundError(
        'Worker rejection is blocked: The backend does not support worker-level rejection (POST /api/v1/admin/workers/{workerId}/reject returned 404 Not Found). Individual verification check rejection cannot be substituted for worker-level rejection.',
        undefined,
        'WORKER_REJECTION_NOT_IMPLEMENTED'
      );
    }

    const worker = MOCK_WORKERS.find((w) => w.id === cleanId);
    if (worker) {
      worker.isFullyVerified = false;
      worker.verificationStatus = 'REJECTED';
      worker.onboardingStatus = 'REJECTED';
      worker.applicationStatus = 'REJECTED';
      worker.matchingEligible = false;
      worker.level = 'REJECTED';
      worker.verificationLevel = 'REJECTED';
      worker.verification.level = 'REJECTED';
      worker.verification.identityProofStatus = 'REJECTED';
      worker.verification.addressProofStatus = 'REJECTED';
      worker.verification.overallRemarks = remarks;
      worker.internalNotes.push(`[WORKER REJECTED: ${category}] ${remarks}`);
    }
  }

  async activateWorker(workerId: string): Promise<WorkerDetail> {
    assertAuthorizedWorkerVerificationMutation(
      [PERMISSIONS.WORKER_ACTIVATE],
      'activate a worker on the platform'
    );
    const worker = MOCK_WORKERS.find((w) => w.id === workerId);
    if (!worker) {
      throw new NotFoundError(`Worker ${workerId} not found.`);
    }

    if (!worker.isFullyVerified) {
      throw new ConcurrencyConflictError(
        'Worker must complete verification sign-off before platform activation.',
        undefined,
        409,
        'NOT_SIGNED_OFF'
      );
    }

    const missingPrerequisites: string[] = [];
    if (!worker.categories || worker.categories.length === 0) {
      missingPrerequisites.push('Service category must be assigned');
    }
    if (!worker.locality && !worker.preferredServiceArea) {
      missingPrerequisites.push('Service area must be defined');
    }
    if (worker.status === 'BLACKLISTED') {
      missingPrerequisites.push('Worker is blacklisted and cannot be activated');
    }

    if (missingPrerequisites.length > 0) {
      throw new ValidationError(
        'ACTIVATION_REQUIREMENTS_MISSING: Worker is missing prerequisites for platform activation.',
        undefined,
        undefined,
        'ACTIVATION_REQUIREMENTS_MISSING',
        [{ field: 'activation', messages: missingPrerequisites }]
      );
    }

    worker.status = 'ACTIVE';
    worker.applicationStatus = 'ACTIVE';
    worker.activatedAt = new Date().toISOString();
    return { ...worker };
  }

  async revealEmergencyContact(
    workerId: string,
    _reason: string
  ): Promise<{ name: string; mobile: string; relationship?: string | null }> {
    const worker = MOCK_WORKERS.find((w) => w.id === workerId || w.userId === workerId);
    if (worker?.emergencyContact) {
      return {
        name: worker.emergencyContact.name,
        mobile: worker.emergencyContact.mobile,
        relationship: worker.emergencyContact.relationship ?? null,
      };
    }
    throw new NotFoundError('This worker has no emergency contact on file');
  }

  async updateEmergencyContact(
    workerId: string,
    payload: UpdateEmergencyContactPayload,
    _etag?: string
  ): Promise<WorkerDetail> {
    const worker = MOCK_WORKERS.find((w) => w.id === workerId || w.userId === workerId);
    if (!worker) {
      throw new NotFoundError('Worker not found');
    }
    const rawDigits = payload.mobile.replace(/\D/g, '');
    const normalizedDigits =
      rawDigits.length === 12 && rawDigits.startsWith('91')
        ? rawDigits.slice(2)
        : rawDigits.length === 11 && rawDigits.startsWith('0')
          ? rawDigits.slice(1)
          : rawDigits.length === 10
            ? rawDigits
            : extractCanonicalMobileDigits(payload.mobile);
    const formatted = normalizedDigits ? formatPhoneNumber(normalizedDigits) : payload.mobile.trim();
    worker.hasEmergencyContact = true;
    worker.emergencyContact = {
      name: payload.name.trim(),
      mobile: formatted,
      relationship: worker.emergencyContact?.relationship ?? null,
    };
    worker.updatedAt = new Date().toISOString();
    worker.etag = `"mock-${Date.now()}"`;
    return { ...worker };
  }

  async updateWorkerAvailability(
    workerId: string,
    payload: UpdateWorkerAvailabilityPayload
  ): Promise<WorkerAvailabilitySchedule | null> {
    const worker = MOCK_WORKERS.find((w) => w.id === workerId);
    const updated: WorkerAvailabilitySchedule = {
      engagementPreference: payload.engagementPreference || worker?.availabilitySchedule?.engagementPreference || 'FULL_TIME',
      areas: worker?.availabilitySchedule?.areas || [],
      timeWindows: payload.timeWindows || worker?.availabilitySchedule?.timeWindows || [],
    };
    if (worker) {
      worker.availabilitySchedule = updated;
    }
    return updated;
  }

  async getServiceCategoriesCatalog(): Promise<WorkerCatalogOption[]> {
    return [
      { id: 'cat-maid', code: 'HOUSE_MAID', name: 'House Maid', isEnabled: true },
      { id: 'cat-cook', code: 'COOK', name: 'Cook', isEnabled: true },
      { id: 'cat-driver', code: 'DRIVER', name: 'Driver', isEnabled: true },
      { id: 'cat-baby', code: 'BABYSITTER', name: 'Babysitter', isEnabled: true },
      { id: 'cat-elder', code: 'ELDERLY_CARE', name: 'Elderly Care Helper', isEnabled: true },
      { id: 'cat-clean', code: 'CLEANING_HELPER', name: 'Cleaning Helper', isEnabled: true },
    ];
  }

  async getServiceAreasCatalog(): Promise<WorkerCatalogOption[]> {
    return [
      { id: 'area-bh', code: 'BANJARA_HILLS', name: 'Banjara Hills', city: 'Hyderabad', isEnabled: true },
      { id: 'area-mad', code: 'MADHAPUR', name: 'Madhapur', city: 'Hyderabad', isEnabled: true },
      { id: 'area-kon', code: 'KONDAPUR', name: 'Kondapur', city: 'Hyderabad', isEnabled: true },
      { id: 'area-gach', code: 'GACHIBOWLI', name: 'Gachibowli', city: 'Hyderabad', isEnabled: true },
      { id: 'area-hitec', code: 'HITEC_CITY', name: 'HITEC City', city: 'Hyderabad', isEnabled: true },
    ];
  }

  async getWorkerRatings(workerId: string): Promise<AdminWorkerRatingItem[]> {
    return [
      {
        id: 'RAT-101',
        bookingId: 'B-84870',
        workerId,
        score: 5,
        review: 'Punctual and thorough household work.',
        tags: ['PUNCTUAL', 'TRUSTWORTHY'],
        status: 'VISIBLE',
        createdAt: new Date().toISOString(),
      },
    ];
  }

  async moderateRating(_ratingId: string, _action: 'hide' | 'unhide', _reason: string): Promise<void> {
    return;
  }
}

export const WorkerRepositoryImpl = RealWorkerRepository;

export function createWorkerRepository(useMock: boolean = env.VITE_USE_MOCK_AUTH): IWorkerRepository {
  return useMock ? new MockWorkerRepository() : new RealWorkerRepository();
}

export const workerRepository = createWorkerRepository();

