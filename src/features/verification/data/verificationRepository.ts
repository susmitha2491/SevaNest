import {
  VerificationDossier,
  VerificationFilterCriteria,
  PaginatedVerificationQueue,
  IVerificationRepository,
  VerificationCheck,
  VerificationCheckType,
  VerificationCheckStatus,
  RejectionReasonCategory,
  FinalOnboardingResult,
  AdminWorkerVerificationResponse,
  AdminCheckView,
  ApplicationAuditEvent,
  VerificationDocumentMetadata,
  isTerminalRejectionCode,
} from '../domain/types';
import { deriveCanonicalApplicationStatus, deriveWorkerDisplayState, dedupeChecksById } from '../domain/statusDerivation';
import {
  fetchStatusQueueChecks,
  clearVerificationQueueCache,
  enrichInReviewChecksWithDossierHistory,
} from './verificationQueueClient';
import { httpClient } from '../../../core/api/httpClient';
import { fetchAllRegistryRecords, clearSharedEntityKey } from '../../../core/api/paginatedFetch';
import { findRecordInPaginatedList } from '../../../core/api/entityResolution';
import { env } from '../../../core/config/env';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import { DomainError, ServerFailureError, ValidationError, ConcurrencyConflictError, NotFoundError, ForbiddenError, UnauthorizedError } from '../../../core/errors/DomainError';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission, hasAnyPermission } from '../../../core/rbac/permissions';
import { getMockWorkerById, syncMockWorkerVerification, resolveCategoryId } from '../../workers/data/workerRepository';
import { validateDocumentSignedUrl, isSafeDocumentUrl } from '../domain/documentUrlValidator';
import { getDocumentTypeDisplayName, deduplicateSubmittedDocuments } from '../domain/documentUtils';
import { extractWorkerProfilePhoto } from '../domain/profilePhoto';
import { isRejectionHistoryEvent } from '../domain/rejectionDetails';
import {
  classifyCheckRequirement,
  resolveEffectiveRequiredCheckKeys,
  deriveEffectiveKycLevel,
  resolveDocumentPolicyCheckType,
} from '../domain/kycPolicy';
import {
  hasPriorReVerification,
  normalizePoliceClearanceReferenceNumber,
  validateEmployerReferenceCallNotes,
  validatePoliceClearanceReferenceNumber,
} from '../domain/recheckHelper';
import { emitMockApplicationReopenedNotification } from '../../notifications/data/notificationRepository';
import { formatPhoneNumber, getWorkerExperience, setWorkerExperience } from '../../../core/utils/phoneDirectory';
import { extractWorkerExperience } from '../../../shared/formatters/experience';
import {
  extractWorkerCategoriesAndSkills,
  parseWorkerAvailabilitySchedule,
  formatAvailabilitySummary,
  extractWorkerDemographics,
} from '../../../shared/formatters/workerProfile';

/**
 * Defense-in-depth RBAC guard for KYC verification mutations and restricted document access.
 * Blocks unauthorized authenticated accounts (such as Support Executive) with ForbiddenError
 * before issuing HTTP calls or mock mutations, while preserving null-user unit test isolation.
 */
function assertAuthorizedVerificationMutation(
  requiredAnyPermissions: readonly string[],
  actionLabel: string
): void {
  const activeUser = useAuthStore.getState().user;
  if (!activeUser) {
    return;
  }
  const perms = activeUser.permissions ?? [];
  if (perms.includes('*') || hasAnyPermission(perms, [...requiredAnyPermissions])) {
    return;
  }
  throw new ForbiddenError(
    `Your role does not hold permission to ${actionLabel}.`
  );
}

/**
 * Maps frontend rejection categories to backend-supported RejectCheck reason codes.
 * Backend supported codes: BLURRY_IMAGE, DOCUMENT_EXPIRED, NAME_MISMATCH, INCOMPLETE_DOCUMENT,
 * INVALID_DOCUMENT_TYPE, SUSPECTED_TAMPERING, UNVERIFIABLE_REFERENCE, CRIMINAL_RECORD_DISQUALIFIED, OTHER.
 */
export function mapToBackendReasonCode(category?: string): string {
  if (!category) return 'OTHER';
  const norm = category.toUpperCase().trim();
  switch (norm) {
    case 'BLURRY_IMAGE':
    case 'BLURRY':
      return 'BLURRY_IMAGE';
    case 'DOCUMENT_EXPIRED':
    case 'EXPIRED_DOC':
    case 'EXPIRED_DOCUMENT':
    case 'EXPIRED':
      return 'DOCUMENT_EXPIRED';
    case 'NAME_MISMATCH':
      return 'NAME_MISMATCH';
    case 'INCOMPLETE_DOCUMENT':
    case 'INCOMPLETE_DOCUMENTATION':
    case 'ADDRESS_UNVERIFIABLE':
    case 'INCOMPLETE':
      return 'INCOMPLETE_DOCUMENT';
    case 'INVALID_DOCUMENT_TYPE':
    case 'INVALID_DOCUMENT':
      return 'INVALID_DOCUMENT_TYPE';
    case 'SUSPECTED_TAMPERING':
    case 'TAMPERED_DOC':
    case 'TAMPERED_DOCUMENT':
    case 'TAMPERED':
      return 'SUSPECTED_TAMPERING';
    case 'UNVERIFIABLE_REFERENCE':
    case 'REFERENCE_UNREACHABLE':
    case 'REFERENCE_NEGATIVE':
      return 'UNVERIFIABLE_REFERENCE';
    case 'CRIMINAL_RECORD_DISQUALIFIED':
    case 'CRIMINAL_RECORD':
      return 'CRIMINAL_RECORD_DISQUALIFIED';
    default:
      return 'OTHER';
  }
}

export class MockVerificationRepository implements IVerificationRepository {
  public dossiers: VerificationDossier[] = [
    {
      id: 'VQ-101',
      checkId: 'chk-identity-101',
      applicationId: 'APP-10482',
      workerId: 'W-10482',
      workerName: 'Sunita Devi',
      category: 'House Maid',
      locality: 'Kondapur',
      experienceYears: 6,
      phoneMasked: '+91 98765 43210',
      phone: '+91 98765 43210',
      email: 'sunita.devi@sevanest.worker',
      submissionTime: '2026-10-15T12:00:00Z',
      status: 'PENDING_REVIEW',
      preCheckOtpVerified: true,
      address: {
        line1: 'Flat 302, Sai Residency',
        line2: 'Silpa Gram Craft Village Road',
        locality: 'Kondapur',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500084',
      },
      languages: ['Hindi', 'Telugu'],
      skills: ['Deep Cleaning', 'Kitchen Sanitation', 'Laundry & Ironing', 'Mopping'],
      availability: 'Available for Immediate Allocation',
      expectedSalary: '₹18,000 / month',
      emergencyContact: {
        name: 'Rajesh Devi',
        relationship: 'Spouse',
        phoneMasked: '+91 98450 12345',
        phone: '+91 98450 12345',
      },
      previousEmployer: {
        name: 'Mrs. S. Sharma',
        role: 'Prior Employer (Kondapur Residence)',
        phoneMasked: '+91 99881 67890',
        phone: '+91 99881 67890',
        period: '2 Years (2024-2026)',
        feedback: 'Exemplary conduct, trustworthy and punctual.',
      },
      accountStatus: 'ACTIVE',
      checks: {
        IDENTITY: {
          id: 'chk-identity-101',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-id-101',
            docNumberMasked: 'XXXX-XXXX-8921',
            nameOnDoc: 'Sunita Devi',
            documentTypeName: 'Aadhaar Card (Front & Back)',
          },
          mockDocumentUrl: 'mock-doc://identity/w-10482-aadhaar.pdf',
          history: [
            {
              fromStatus: null,
              toStatus: 'SUBMITTED',
              actorUserId: 'worker-app',
              actorName: 'Worker Mobile App',
              remarks: 'Initial identity proof upload via Aadhaar OCR',
              createdAt: '2026-10-15T07:15:00Z',
            },
          ],
        },
        ADDRESS: {
          id: 'chk-address-101',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-addr-101',
            docNumberMasked: 'ELEC-HYD-49201',
            nameOnDoc: 'Sunita Devi',
            documentTypeName: 'Electricity Utility Bill (Kondapur)',
          },
          mockDocumentUrl: 'mock-doc://address/w-10482-utility.pdf',
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-101',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Rajesh Devi',
            relationshipOrRole: 'Spouse',
            phoneMasked: '+91 98450 12345',
            callNotes: 'Awaiting initial telephonic verification call',
          },
        },
        REFERENCE: {
          id: 'chk-reference-101',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Mrs. S. Sharma',
            relationshipOrRole: 'Prior Employer (Kondapur Residence)',
            phoneMasked: '+91 99881 67890',
            callNotes: 'Awaiting reference feedback call regarding punctuality and conduct',
          },
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-101',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'PENDING',
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documentMetadata: {
            documentId: 'doc-pcc-101',
            docNumberMasked: 'PCC-CYB-2024-8891',
            nameOnDoc: 'Sunita Devi',
            documentTypeName: 'Cyberabad Police Clearance Certificate',
            expiryDate: '2028-12-31',
          },
          referenceNumber: 'PCC-CYB-2024-8891',
          expiresOn: '2028-12-31',
          mockDocumentUrl: 'mock-doc://police/w-10482-pcc.pdf',
        },
      },
    },
    {
      id: 'VQ-102',
      checkId: 'chk-identity-102',
      applicationId: 'APP-10483',
      workerId: 'W-10483',
      workerName: 'Ramesh Yadav',
      category: 'Driver',
      locality: 'Madhapur',
      experienceYears: 9,
      phoneMasked: '+91 98450 12345',
      phone: '+91 98450 12345',
      email: 'ramesh.yadav@sevanest.worker',
      submissionTime: '2026-10-15T08:00:00Z',
      status: 'IN_REVIEW',
      reviewerUserId: 'adm-003',
      claimedAt: '2026-10-15T08:00:00Z',
      preCheckOtpVerified: true,
      address: {
        line1: 'House 14-B, Near Madhapur Metro',
        line2: 'Ayyappa Society Main Road',
        locality: 'Madhapur',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500081',
      },
      languages: ['Hindi', 'Telugu', 'Basic English'],
      skills: ['Automatic Transmission', 'Manual Transmission', 'Highway Driving', 'City Navigation'],
      availability: 'Available for Allocation',
      expectedSalary: '₹22,000 / month',
      emergencyContact: {
        name: 'Geeta Yadav',
        relationship: 'Spouse',
        phoneMasked: '+91 97001 23456',
        phone: '+91 97001 54321',
      },
      previousEmployer: {
        name: 'Mr. Vivek Kapoor',
        role: 'Prior Employer (Madhapur)',
        phoneMasked: '+91 99490 12345',
        phone: '+91 99490 88211',
        period: '3 Years (2023-2026)',
        feedback: 'Cautious driver, excellent knowledge of Hyderabad routes.',
      },
      accountStatus: 'ACTIVE',
      checks: {
        IDENTITY: {
          id: 'chk-identity-102',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-id-102',
            docNumberMasked: 'XXXX-XXXX-4512',
            nameOnDoc: 'Ramesh Yadav',
            documentTypeName: 'Aadhaar Card',
          },
          verifiedAt: 'Recent',
          verifiedBy: 'adm-003',
          history: [
            {
              fromStatus: 'SUBMITTED',
              toStatus: 'IN_REVIEW',
              actorUserId: 'adm-003',
              actorName: 'Verification Executive',
              remarks: 'Claimed review and verified Aadhaar number match',
              createdAt: '2026-10-15T08:05:00Z',
            },
            {
              fromStatus: 'IN_REVIEW',
              toStatus: 'APPROVED',
              actorUserId: 'adm-003',
              actorName: 'Verification Executive',
              remarks: 'Identity document verified with UIDAI format',
              createdAt: '2026-10-15T08:15:00Z',
            },
          ],
        },
        ADDRESS: {
          id: 'chk-address-102',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-addr-102',
            docNumberMasked: 'GAS-HYD-99120',
            nameOnDoc: 'Ramesh Yadav',
            documentTypeName: 'LPG Gas Connection Bill',
          },
          verifiedAt: 'Recent',
          verifiedBy: 'adm-003',
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-102',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'APPROVED',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Geeta Yadav',
            relationshipOrRole: 'Spouse',
            phoneMasked: '+91 97001 23456',
            callNotes: 'Confirmed residential address and marital relationship via phone interview',
          },
          verifiedAt: 'Recent',
          verifiedBy: 'adm-003',
        },
        REFERENCE: {
          id: 'chk-reference-102',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Mr. Vivek Kapoor',
            relationshipOrRole: 'Prior Employer (Madhapur)',
            phoneMasked: '+91 99490 12345',
            callNotes: 'Scheduled follow-up call for driver safety and route knowledge feedback',
          },
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-102',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'IN_REVIEW',
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documentMetadata: {
            documentId: 'doc-pcc-102',
            docNumberMasked: 'PCC-HYD-2024-1102',
            nameOnDoc: 'Ramesh Yadav',
            documentTypeName: 'Commercial Driver Police Clearance Certificate',
          },
          mockDocumentUrl: 'mock-doc://police/w-10483-pcc.pdf',
        },
      },
    },
    {
      id: 'VQ-103',
      checkId: 'chk-identity-103',
      applicationId: 'W-10484',
      workerId: 'W-10484',
      workerName: 'Meena Bai',
      category: 'Cook',
      locality: 'Gachibowli',
      experienceYears: 4,
      phoneMasked: '+91 91234 56789',
      phone: '+91 91234 56789',
      email: 'meena.bai@sevanest.worker',
      submissionTime: '2026-10-15T09:30:00Z',
      status: 'PENDING_REVIEW',
      reviewerUserId: 'adm-002',
      claimedAt: '2026-10-15T09:30:00Z',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: {
          id: 'chk-identity-103',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-id-103',
            docNumberMasked: 'XXXX-XXXX-6701',
            nameOnDoc: 'Meena Bai',
            documentTypeName: 'Aadhaar Card',
          },
        },
        ADDRESS: {
          id: 'chk-address-103',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-addr-103',
            docNumberMasked: 'RENT-AGR-HYD-55',
            nameOnDoc: 'Meena Bai',
            documentTypeName: 'Registered Rent Agreement',
          },
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-103',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Santosh Bai',
            relationshipOrRole: 'Brother',
            phoneMasked: '+91 98111 23456',
          },
        },
        REFERENCE: {
          id: 'chk-reference-103',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Mrs. Ananya V',
            relationshipOrRole: 'Prior Employer (Gachibowli)',
            phoneMasked: '+91 94401 23456',
          },
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-103',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'PENDING',
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documentMetadata: {
            documentId: 'doc-pcc-103',
            docNumberMasked: 'PCC-HYD-2024-9031',
            nameOnDoc: 'Meena Bai',
            documentTypeName: 'Hyderabad City Police Verification',
          },
        },
      },
    },
    {
      id: 'VQ-104',
      checkId: 'chk-identity-104',
      applicationId: 'W-10485',
      workerId: 'W-10485',
      workerName: 'Lakshmi Devi',
      category: 'House Maid',
      locality: 'Hitec City',
      experienceYears: 7,
      phoneMasked: '+91 99887 65432',
      submissionTime: '2026-10-15T10:45:00Z',
      status: 'RECHECK_DUE',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: {
          id: 'chk-identity-104',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-id-104',
            docNumberMasked: 'XXXX-XXXX-9900',
            nameOnDoc: 'Lakshmi Devi',
            documentTypeName: 'Aadhaar Card',
          },
        },
        ADDRESS: {
          id: 'chk-address-104',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'RECHECK_DUE',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-addr-104',
            docNumberMasked: 'ELEC-HYD-11029',
            nameOnDoc: 'Lakshmi Devi',
            documentTypeName: 'Annual Address Re-verification',
          },
          recheckDueDate: 'Impending Annual Expiry',
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-104',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'APPROVED',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Venkatesh D',
            relationshipOrRole: 'Spouse',
            phoneMasked: '+91 98499 12345',
          },
        },
        REFERENCE: {
          id: 'chk-reference-104',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'APPROVED',
          evaluationMethod: 'TELEPHONIC_VETTING',
          contactDetails: {
            contactName: 'Mr. Arvind S',
            relationshipOrRole: 'Prior Employer',
            phoneMasked: '+91 99120 12345',
          },
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-104',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'APPROVED',
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documentMetadata: {
            documentId: 'doc-pcc-104',
            docNumberMasked: 'PCC-CYB-2023-4011',
            nameOnDoc: 'Lakshmi Devi',
            documentTypeName: 'Annual PCC Renewal Tracked',
          },
        },
      },
    },
    {
      id: 'VQ-105',
      checkId: 'chk-identity-105',
      workerId: 'W-10486',
      workerName: 'Anil Rao',
      category: 'Elderly Care Helper',
      locality: 'Banjara Hills',
      experienceYears: 5,
      phoneMasked: '+91 97112 34567',
      submissionTime: 'Recent Submission',
      status: 'REJECTED',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: {
          id: 'chk-identity-105',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'REJECTED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-id-105',
            docNumberMasked: 'XXXX-XXXX-1122',
            nameOnDoc: 'Anil Kumar',
            documentTypeName: 'Aadhaar Card',
          },
          rejectionCategory: 'NAME_MISMATCH',
          rejectionRemarks: 'Name on Aadhaar (Anil Kumar) does not match profile registration name (Anil Rao).',
        },
        ADDRESS: {
          id: 'chk-address-105',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-105',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
        REFERENCE: {
          id: 'chk-reference-105',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-105',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'PENDING',
          evaluationMethod: 'CERTIFICATE_TRACKING',
        },
      },
    },
    {
      id: 'VQ-106',
      checkId: 'chk-identity-106',
      workerId: 'W-10487',
      workerName: 'Suresh Kumar',
      category: 'General Housekeeper',
      locality: 'Jubilee Hills',
      experienceYears: 6,
      phoneMasked: '+91 98765 43210',
      submissionTime: 'Completed Verification',
      status: 'APPROVED',
      reviewerUserId: 'adm-003',
      claimedAt: '2026-10-14T10:00:00Z',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: {
          id: 'chk-identity-106',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          verifiedAt: '2026-10-14T10:00:00Z',
          verifiedBy: 'adm-003',
        },
        ADDRESS: {
          id: 'chk-address-106',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          verifiedAt: '2026-10-14T10:05:00Z',
          verifiedBy: 'adm-003',
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-106',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'APPROVED',
          evaluationMethod: 'TELEPHONIC_VETTING',
          verifiedAt: '2026-10-14T10:10:00Z',
          verifiedBy: 'adm-003',
        },
        REFERENCE: {
          id: 'chk-reference-106',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'APPROVED',
          evaluationMethod: 'TELEPHONIC_VETTING',
          verifiedAt: '2026-10-14T10:15:00Z',
          verifiedBy: 'adm-003',
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-106',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'APPROVED',
          evaluationMethod: 'CERTIFICATE_TRACKING',
          verifiedAt: '2026-10-14T10:20:00Z',
          verifiedBy: 'adm-003',
        },
      },
    },
    {
      id: 'VQ-199',
      checkId: 'chk-identity-199',
      applicationId: 'W-10499',
      workerId: 'W-10499',
      workerName: 'Pooja Sharma',
      category: 'House Maid',
      locality: 'Kondapur',
      experienceYears: 2,
      phoneMasked: '+91 98111 23456',
      phone: '+91 98111 22334',
      email: 'pooja.sharma@sevanest.worker',
      submissionTime: '2026-02-01T10:00:00Z',
      status: 'PENDING_REVIEW',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: {
          id: 'chk-identity-199',
          type: 'IDENTITY',
          title: 'Identity Proof (Aadhaar)',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        ADDRESS: {
          id: 'chk-address-199',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'PENDING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        EMERGENCY_CONTACT: {
          id: 'chk-emergency-199',
          type: 'EMERGENCY_CONTACT',
          title: 'Emergency Contact Vetting',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
        REFERENCE: {
          id: 'chk-reference-199',
          type: 'REFERENCE',
          title: 'Previous Employer Reference',
          status: 'PENDING',
          evaluationMethod: 'TELEPHONIC_VETTING',
        },
        POLICE_CLEARANCE: {
          id: 'chk-police-199',
          type: 'POLICE_CLEARANCE',
          title: 'Police Clearance Certificate',
          status: 'PENDING',
          evaluationMethod: 'CERTIFICATE_TRACKING',
        },
      },
    },
  ];

  async getVerificationQueue(filter?: VerificationFilterCriteria): Promise<PaginatedVerificationQueue> {
    let result = [...this.dossiers];

    if (filter?.status && filter.status !== 'ALL') {
      if (filter.status === 'REJECTED') {
        result = result.filter((item) => item.status === 'REJECTED');
      } else if ((filter.status as string) === 'CORRECTIONS' || (filter.status as string) === 'ACTION_REQUIRED') {
        result = result.filter((item) => item.status === 'ACTION_REQUIRED');
      } else {
        const targetStatus = ((filter.status as string) === 'SUBMITTED' || filter.status === 'PENDING_REVIEW') ? 'PENDING_REVIEW' : filter.status;
        result = result.filter((item) => item.status === targetStatus);
      }
    }

    if (filter?.categoryId) {
      result = result.filter((item) => item.category === filter.categoryId || item.category.toLowerCase().includes(filter.categoryId!.toLowerCase()));
    } else if (filter?.category && filter.category !== 'ALL') {
      result = result.filter((item) => item.category === filter.category);
    }

    // Do not send assignedTo and reviewerId together. The backend returns HTTP 400 if both are supplied.
    // Unassigned applications (reviewerUserId === null) must not be filtered out of the pending queue.
    if (filter?.assignedTo === 'me' && filter?.status !== 'PENDING_REVIEW' && (filter?.status as string) !== 'SUBMITTED') {
      const currentUserId = useAuthStore.getState().user?.id || 'adm-003';
      result = result.filter((item) => item.reviewerUserId === currentUserId);
    } else if (filter?.reviewerId) {
      result = result.filter((item) => item.reviewerUserId === filter.reviewerId);
    }

    if (filter?.checkType && filter.checkType !== 'ALL') {
      result = result.filter((item) => matchesCheckTypeDueFilter(item, filter.checkType));
    }

    if (filter?.searchTerm) {
      const q = filter.searchTerm.toLowerCase();
      result = result.filter(
        (item) =>
          item.workerName.toLowerCase().includes(q) ||
          item.workerId.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          item.locality.toLowerCase().includes(q)
      );
    }

    // Order by real submission timestamp according to sortOrder (defaults to asc unless explicitly requested)
    const order = filter?.sortOrder === 'desc' ? 'desc' : 'asc';
    if (filter?.sortOrder) {
      result.sort((a, b) => {
        const parsedA = a.submissionTime ? new Date(a.submissionTime).getTime() : NaN;
        const parsedB = b.submissionTime ? new Date(b.submissionTime).getTime() : NaN;
        const timeA = !Number.isNaN(parsedA) ? parsedA : (order === 'asc' ? Infinity : -Infinity);
        const timeB = !Number.isNaN(parsedB) ? parsedB : (order === 'asc' ? Infinity : -Infinity);
        if (timeA !== timeB) {
          return order === 'asc' ? timeA - timeB : timeB - timeA;
        }
        return order === 'asc' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
      });
    }

    const page = filter?.page || 1;
    const pageSize = filter?.pageSize || 10;
    const totalCount = result.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    const paginated = result.slice((page - 1) * pageSize, page * pageSize);

    return {
      items: paginated,
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  }

  async getDossierById(workerId: string): Promise<VerificationDossier | null> {
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required to fetch verification dossier.');
    }
    const cleanWorkerId = workerId.trim();
    if (cleanWorkerId.startsWith('chk-') || cleanWorkerId.startsWith('check-')) {
      throw new ValidationError('Invalid workerId: checkId cannot be substituted for workerId.');
    }
    const item = this.dossiers.find((d) => d.workerId === cleanWorkerId || d.id === cleanWorkerId);
    if (!item) return null;
    const copy = JSON.parse(JSON.stringify(item)) as VerificationDossier;
    if (!copy.submittedDocuments || copy.submittedDocuments.length === 0) {
      copy.submittedDocuments = Object.values(copy.checks)
        .filter((c) => c.documentMetadata?.documentId)
        .map((c) => ({
          ...c.documentMetadata!,
          reviewable: true,
          available: true,
          availability: 'AVAILABLE',
          checkType: c.type,
          checkTitle: getDocumentTypeDisplayName(c.title || c.type),
          documentTypeName: getDocumentTypeDisplayName(c.documentMetadata?.documentTypeName || c.type),
          checkId: c.id,
        }));
    } else {
      copy.submittedDocuments = copy.submittedDocuments.map((d) => ({
        ...d,
        reviewable: d.reviewable !== false,
        available: d.available !== false,
        documentTypeName: getDocumentTypeDisplayName(d.documentTypeName || d.checkType),
        checkTitle: getDocumentTypeDisplayName(d.checkTitle || d.checkType),
      }));
    }
    copy.submittedDocuments = deduplicateSubmittedDocuments(copy.submittedDocuments);
    Object.values(copy.checks).forEach((c) => {
      if (c.documentMetadata) {
        c.documentMetadata.reviewable = c.documentMetadata.reviewable !== false;
        c.documentMetadata.available = c.documentMetadata.available !== false;
      }
      if (Array.isArray(c.documents)) {
        c.documents.forEach((d) => {
          d.reviewable = d.reviewable !== false;
          d.available = d.available !== false;
        });
      }
    });
    return copy;
  }

  async claimCheck(checkId: string): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'claim verification review'
    );
    if (
      !checkId ||
      typeof checkId !== 'string' ||
      checkId.trim() === '' ||
      checkId.startsWith('W-') ||
      checkId.startsWith('wrk-') ||
      checkId.startsWith('VQ-') ||
      checkId.startsWith('APP-') ||
      checkId.startsWith('usr-')
    ) {
      throw new ValidationError('A valid verification checkId is required to start review. Dossier or worker ID cannot be used.');
    }

    const cleanCheckId = checkId.trim();
    let targetDossier: VerificationDossier | undefined;
    let targetCheck: VerificationCheck | undefined;

    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === cleanCheckId) {
          targetDossier = dossier;
          targetCheck = check;
          break;
        }
      }
      if (!targetDossier && dossier.checkId === cleanCheckId) {
        targetDossier = dossier;
        targetCheck = Object.values(dossier.checks).find((c) => c.id === cleanCheckId) || dossier.checks.IDENTITY;
        break;
      }
      if (targetDossier) break;
    }

    if (!targetDossier) {
      throw new ValidationError(`Verification check with ID '${checkId}' not found.`);
    }

    const currentUserId = useAuthStore.getState().user?.id || 'adm-003';

    // If another reviewer owns the check, return 409 CHECK_ALREADY_ASSIGNED
    if (targetDossier.reviewerUserId && targetDossier.reviewerUserId !== currentUserId) {
      throw new ConcurrencyConflictError('Check is already assigned to another reviewer.');
    }

    // Harmless repeated claim by same reviewer
    targetDossier.status = 'IN_REVIEW';
    targetDossier.reviewerUserId = currentUserId;
    targetDossier.claimedAt = new Date().toISOString();
    delete targetDossier.assignedReviewer;
    if (targetCheck) {
      targetCheck.status = 'IN_REVIEW';
      targetCheck.reviewerUserId = currentUserId;
      targetCheck.claimedAt = new Date().toISOString();
    }

    const checksArray: AdminCheckView[] = Object.values(targetDossier.checks).map((chk) => ({
      checkId: chk.id || '',
      checkType: chk.type,
      status: chk.status as AdminCheckView['status'],
      required: chk.type !== 'REFERENCE' && chk.type !== 'SKILL_CERTIFICATE',
      submittedAt: targetDossier!.submissionTime || null,
      reviewedAt: chk.verifiedAt || null,
      remarks: chk.rejectionRemarks || null,
      recheckAt: chk.recheckDueDate || null,
      reviewerUserId: targetDossier!.reviewerUserId || null,
      claimedAt: targetDossier!.claimedAt || null,
    }));

    return {
      workerId: targetDossier.workerId,
      level: targetDossier.level || 'IN_PROGRESS',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_VERIFICATION'],
      checks: checksArray,
    };
  }

  async claimDossier(_dossierId: string, checkId?: string): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'claim verification dossier'
    );
    if (
      !checkId ||
      typeof checkId !== 'string' ||
      checkId.trim() === '' ||
      checkId.startsWith('W-') ||
      checkId.startsWith('wrk-') ||
      checkId.startsWith('VQ-') ||
      checkId.startsWith('APP-') ||
      checkId.startsWith('usr-')
    ) {
      throw new ValidationError('Claiming requires a valid verification checkId from backend data. Dossier or worker IDs cannot be used.');
    }
    await this.claimCheck(checkId);
  }

  async approveCheck(
    checkId: string,
    checkType?: VerificationCheckType,
    notes?: string,
    metadata?: { referenceNumber?: string; documentNumber?: string; expiresOn?: string; callNotes?: string; recheckAt?: string }
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'approve verification checks'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for approval.');
    }
    const cleanCheckId = checkId.trim();
    if (
      cleanCheckId.startsWith('W-') ||
      cleanCheckId.startsWith('wrk-') ||
      cleanCheckId.startsWith('APP-') ||
      cleanCheckId.startsWith('usr-') ||
      cleanCheckId.startsWith('VQ-')
    ) {
      throw new ValidationError('Invalid checkId: worker ID or dossier ID cannot be substituted for checkId.');
    }

    let found = false;
    let targetDossier: VerificationDossier | undefined;
    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === cleanCheckId || (checkType && check.type === checkType && dossier.checkId === cleanCheckId)) {
          found = true;
          targetDossier = dossier;

          // Check required fields per OpenAPI specification:
          // Licence and police clearance need expiresOn (and police clearance the reference number)
          const isPolice = (check.type as string) === 'POLICE_CLEARANCE' || (check.type as string) === 'POLICE_VERIFICATION';
          const isLicense = (check.type as string) === 'LICENSE' || (check.type as string) === 'DRIVING_LICENSE';
          const docNum = metadata?.documentNumber || metadata?.referenceNumber || check.referenceNumber || (check.documentMetadata?.docNumberMasked && !check.documentMetadata.docNumberMasked.includes('XXXX') ? check.documentMetadata.docNumberMasked : undefined);
          const expOn = metadata?.expiresOn || check.expiresOn || (check.documentMetadata?.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(check.documentMetadata.expiryDate) ? check.documentMetadata.expiryDate : undefined);

          if (isPolice && (!docNum || !expOn)) {
            const missing: string[] = [];
            if (!docNum) missing.push('referenceNumber');
            if (!expOn) missing.push('expiresOn');
            const err = new ValidationError(`This check cannot be approved yet. Missing fields: ${missing.join(', ')}`, {
              errorCode: 'APPROVAL_REQUIREMENTS_MISSING',
              details: missing,
            });
            throw err;
          }

          if (isLicense && !expOn) {
            const err = new ValidationError('This check cannot be approved yet. Missing fields: expiresOn', {
              errorCode: 'APPROVAL_REQUIREMENTS_MISSING',
              details: ['expiresOn'],
            });
            throw err;
          }

          if (check.status === 'SUBMITTED') {
            check.status = 'IN_REVIEW';
          }
          check.status = 'APPROVED';
          check.verifiedAt = new Date().toISOString();
          check.verifiedBy = 'Verification Executive';
          if (metadata?.callNotes && check.contactDetails) {
            check.contactDetails.callNotes = metadata.callNotes;
          } else if (notes && check.contactDetails) {
            check.contactDetails.callNotes = notes;
          }
          if (check.documentMetadata) {
            if (docNum) {
              check.documentMetadata.docNumberMasked = docNum;
              check.referenceNumber = docNum;
            }
            if (expOn) {
              check.documentMetadata.expiryDate = expOn;
              check.expiresOn = expOn;
            }
          }

          // Check if all 5 checks are approved + pre-check is passed
          const allOpsApproved = (['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'] as VerificationCheckType[]).every(
            (t) => dossier.checks[t]?.status === 'APPROVED'
          );

          if (allOpsApproved && dossier.preCheckOtpVerified) {
            dossier.status = 'APPROVED';
            dossier.level = 'LEVEL_3';
            syncMockWorkerVerification(dossier.workerId, true);
          } else {
            dossier.status = 'IN_REVIEW';
            dossier.level = 'LEVEL_1';
          }
          break;
        }
      }
      if (found) break;
    }

    if (!found || !targetDossier) {
      throw new ValidationError(`Verification check with ID '${checkId}' not found.`);
    }

    const checksArray: AdminCheckView[] = Object.values(targetDossier.checks).map((chk) => ({
      checkId: chk.id || '',
      checkType: chk.type,
      status: chk.status as AdminCheckView['status'],
      required: true,
      submittedAt: targetDossier!.submissionTime || null,
      reviewedAt: chk.verifiedAt || null,
      remarks: chk.rejectionRemarks || null,
      recheckAt: chk.recheckDueDate || null,
      reviewerUserId: targetDossier!.reviewerUserId || null,
      claimedAt: targetDossier!.claimedAt || null,
    }));

    return {
      workerId: targetDossier.workerId,
      level: targetDossier.status === 'APPROVED' ? 'VERIFIED' : 'IN_PROGRESS',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
      checks: checksArray,
    };
  }

  async rejectCheck(
    checkId: string,
    checkType?: VerificationCheckType,
    category?: RejectionReasonCategory,
    remarks?: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'reject verification checks'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for rejection.');
    }
    const cleanCheckId = checkId.trim();
    if (
      cleanCheckId.startsWith('W-') ||
      cleanCheckId.startsWith('wrk-') ||
      cleanCheckId.startsWith('APP-') ||
      cleanCheckId.startsWith('usr-') ||
      cleanCheckId.startsWith('VQ-')
    ) {
      throw new ValidationError('Invalid checkId: worker ID or dossier ID cannot be substituted for checkId.');
    }

    const reasonCode = mapToBackendReasonCode(category);
    const cleanRemarks = remarks?.trim();
    if (reasonCode === 'OTHER' && (!cleanRemarks || cleanRemarks === '')) {
      throw new ValidationError(
        'Mandatory remarks explanation is required when selecting rejection reason OTHER.',
        undefined,
        undefined,
        'REMARKS_REQUIRED'
      );
    }

    const isTerminal = isTerminalRejectionCode(reasonCode);

    let found = false;
    let targetDossier: VerificationDossier | undefined;
    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === cleanCheckId || (checkType && check.type === checkType && dossier.checkId === cleanCheckId)) {
          found = true;
          targetDossier = dossier;
          check.status = 'REJECTED';
          check.rejectionCategory = reasonCode as RejectionReasonCategory;
          check.rejectionCode = reasonCode;
          check.rejectionRemarks = cleanRemarks || (reasonCode === 'OTHER' ? 'Rejected by executive' : undefined);
          check.terminal = isTerminal;

          if (!check.history) {
            check.history = [];
          }
          check.history.push({
            fromStatus: 'IN_REVIEW',
            toStatus: 'REJECTED',
            rejectionCode: reasonCode,
            actorUserId: 'admin-reviewer',
            actorName: 'Verification Executive',
            remarks: cleanRemarks || reasonCode,
            createdAt: new Date().toISOString(),
          });

          if (isTerminal) {
            dossier.status = 'REJECTED';
            dossier.level = 'REJECTED';
            dossier.applicationStatus = 'REJECTED';
          } else {
            dossier.status = 'PENDING_REVIEW';
            dossier.level = 'IN_PROGRESS';
            dossier.applicationStatus = 'ACTION_REQUIRED';
          }
          dossier.overallRemarks = cleanRemarks;
          syncMockWorkerVerification(dossier.workerId, false);
          break;
        }
      }
      if (found) break;
    }

    if (!found || !targetDossier) {
      throw new ValidationError(`Verification check with ID '${checkId}' not found.`);
    }

    const checksArray: AdminCheckView[] = Object.values(targetDossier.checks).map((chk) => ({
      checkId: chk.id || '',
      checkType: chk.type,
      status: chk.status as AdminCheckView['status'],
      required: true,
      submittedAt: targetDossier!.submissionTime || null,
      reviewedAt: chk.verifiedAt || null,
      remarks: chk.rejectionRemarks || null,
      recheckAt: chk.recheckDueDate || null,
      reviewerUserId: targetDossier!.reviewerUserId || null,
      claimedAt: targetDossier!.claimedAt || null,
      history: chk.history ? (chk.history as unknown as Array<Record<string, unknown>>) : undefined,
    }));

    return {
      workerId: targetDossier.workerId,
      applicationStatus: targetDossier.applicationStatus || (isTerminal ? 'REJECTED' : 'ACTION_REQUIRED'),
      level: isTerminal ? 'REJECTED' : 'IN_PROGRESS',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
      checks: checksArray,
    };
  }

  async releaseReview(checkId: string): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_REASSIGN],
      'release verification review'
    );
    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === checkId) {
          check.status = 'PENDING';
          return;
        }
      }
    }
  }

  async reassignReview(checkId: string, reviewerUserId: string, _reason?: string): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_REASSIGN, PERMISSIONS.VERIFICATION_DECIDE],
      'reassign verification review'
    );
    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === checkId) {
          dossier.reviewerUserId = reviewerUserId;
          return;
        }
      }
    }
  }

  async addCheckNote(checkId: string, note: string, _kind: 'CALL' | 'REVIEW' = 'REVIEW'): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'add verification check notes'
    );
    if (_kind === 'CALL') {
      const callNotesError = validateEmployerReferenceCallNotes(note);
      if (callNotesError) {
        throw new ValidationError(callNotesError);
      }
    }
    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === checkId) {
          if (!check.notes) check.notes = [];
          check.notes.push(note);
          return;
        }
      }
    }
  }

  async updateDocumentDetails(checkId: string, details: { documentNumber?: string; referenceNumber?: string; expiresOn?: string }): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'update verification document details'
    );
    const rawDocNum = details.documentNumber ?? details.referenceNumber;
    if (rawDocNum !== undefined) {
      const refError = validatePoliceClearanceReferenceNumber(rawDocNum);
      if (refError) {
        throw new ValidationError(refError);
      }
    }
    for (const dossier of this.dossiers) {
      for (const check of Object.values(dossier.checks)) {
        if (check.id === checkId) {
          const docNum = rawDocNum !== undefined ? normalizePoliceClearanceReferenceNumber(rawDocNum) : undefined;
          if (docNum) {
            check.referenceNumber = docNum;
            if (check.documentMetadata) {
              check.documentMetadata.docNumberMasked = docNum;
            }
          }
          if (details.expiresOn) {
            check.expiresOn = details.expiresOn;
            if (check.documentMetadata) {
              check.documentMetadata.expiryDate = details.expiresOn;
            }
          }
          return;
        }
      }
    }
  }

  async requestReVerification(
    checkId: string,
    checkTypes?: VerificationCheckType[],
    instructions?: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'request check re-verification'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for re-verification.');
    }
    const cleanCheckId = checkId.trim();
    if (
      cleanCheckId.startsWith('W-') ||
      cleanCheckId.startsWith('wrk-') ||
      cleanCheckId.startsWith('APP-') ||
      cleanCheckId.startsWith('usr-') ||
      cleanCheckId.startsWith('VQ-')
    ) {
      throw new ValidationError('Invalid checkId: worker ID or dossier ID cannot be substituted for checkId.');
    }

    const cleanRemarks = instructions?.trim();
    if (!cleanRemarks) {
      throw new ValidationError('Mandatory reason / instructions are required to request re-verification.');
    }

    let found = false;
    let targetDossier: VerificationDossier | undefined;
    for (const dossier of this.dossiers) {
      for (const [t, check] of Object.entries(dossier.checks) as [VerificationCheckType, VerificationCheck][]) {
        if (check.id === cleanCheckId || (checkTypes && checkTypes.includes(t) && dossier.checkId === cleanCheckId)) {
          found = true;
          targetDossier = dossier;
          if (check.status !== 'APPROVED') {
            throw new ConcurrencyConflictError(
              `A check that is ${check.status} cannot move to IN_REVIEW (allowed from: APPROVED).`,
              undefined,
              409,
              'INVALID_TRANSITION'
            );
          }
          check.status = 'IN_REVIEW';
          if (!check.history) check.history = [];
          check.history.push({
            fromStatus: 'APPROVED',
            toStatus: 'IN_REVIEW',
            actorUserId: 'admin-reviewer',
            actorName: 'Verification Executive',
            remarks: cleanRemarks,
            createdAt: new Date().toISOString(),
          });
          dossier.status = 'IN_REVIEW';
          dossier.overallRemarks = cleanRemarks;
          syncMockWorkerVerification(dossier.workerId, false);
          break;
        }
      }
      if (found) break;
    }

    if (!found || !targetDossier) {
      throw new ValidationError(`Verification check with ID '${checkId}' not found.`);
    }

    const checksArray: AdminCheckView[] = Object.values(targetDossier.checks).map((chk) => ({
      checkId: chk.id || '',
      checkType: chk.type,
      status: chk.status as AdminCheckView['status'],
      required: true,
      submittedAt: targetDossier!.submissionTime || null,
      reviewedAt: chk.verifiedAt || null,
      remarks: chk.rejectionRemarks || null,
      recheckAt: chk.recheckDueDate || null,
      reviewerUserId: targetDossier!.reviewerUserId || null,
      claimedAt: targetDossier!.claimedAt || null,
      history: chk.history ? (chk.history as unknown as Array<Record<string, unknown>>) : undefined,
    }));

    return {
      workerId: targetDossier.workerId,
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
      checks: checksArray,
    };
  }

  async getSignedDocumentUrl(
    workerId: string,
    checkType: VerificationCheckType,
    documentId?: string
  ): Promise<{ signedUrl: string; url?: string; mimeType?: string; expiresAt: string; expiresInSeconds?: number }> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DOCUMENT_VIEW, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_DECIDE],
      'view restricted verification documents'
    );
    if (!documentId || typeof documentId !== 'string' || documentId.trim() === '') {
      throw new ValidationError(
        'A valid, non-empty backend documentId is required to request a signed document URL. Substitution with dossierId or workerId is prohibited.'
      );
    }
    const cleanDocId = documentId.trim();
    if (workerId && cleanDocId === workerId.trim()) {
      throw new ValidationError(
        'Invalid documentId: documentId matches dossierId or workerId. Dossier ID substitution is prohibited.'
      );
    }
    if (cleanDocId.toUpperCase() === checkType) {
      throw new ValidationError(
        'Invalid documentId: checkType cannot be substituted for documentId.'
      );
    }
    if (
      (cleanDocId.startsWith('VQ-') && !cleanDocId.includes('doc')) ||
      (cleanDocId.startsWith('APP-') && !cleanDocId.includes('doc')) ||
      (workerId && cleanDocId === workerId.trim())
    ) {
      throw new ValidationError(
        'Invalid documentId: dossier or application identifier cannot be substituted for documentId.'
      );
    }

    const expiresInSeconds = 900;
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
    const isPdf = checkType === 'POLICE_CLEARANCE' || checkType === 'POLICE_VERIFICATION';
    const mimeType = isPdf ? 'application/pdf' : 'image/jpeg';
    const signedUrl = `https://storage.sevanest.internal/documents/vault/${cleanDocId}/${checkType.toLowerCase()}${isPdf ? '.pdf' : '.jpg'}?token=access_token_${Date.now()}`;
    return {
      signedUrl,
      url: signedUrl,
      mimeType,
      expiresAt,
      expiresInSeconds,
    };
  }

  async signOffVerification(
    workerId: string,
    remarks?: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_SIGNOFF, PERMISSIONS.VERIFICATION_DECIDE],
      'sign off worker verification'
    );
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required for verification sign-off.');
    }
    const cleanWorkerId = workerId.trim();
    const dossier = this.dossiers.find((d) => d.workerId === cleanWorkerId || d.id === cleanWorkerId);
    if (!dossier) {
      throw new NotFoundError(`Verification dossier for worker '${workerId}' not found.`);
    }

    const hasRejected = Object.values(dossier.checks).some((c) => c.status === 'REJECTED');
    if (hasRejected) {
      throw new ConcurrencyConflictError(
        'Worker disqualified: application cannot be signed off due to a rejected check.',
        undefined,
        409,
        'WORKER_DISQUALIFIED'
      );
    }

    const allChecksApproved = Object.values(dossier.checks).every(
      (c) => c.status === 'APPROVED' || (c.status === 'NOT_SUBMITTED' && c.required === false)
    );
    const otpPassed = dossier.preCheckOtpVerified ?? true;
    if (!allChecksApproved || !otpPassed) {
      throw new ConcurrencyConflictError(
        'Cannot sign off: all 5 mandatory KYC verification checks must be approved first.',
        undefined,
        409,
        'NOT_FULLY_VERIFIED'
      );
    }

    const mockWorker = getMockWorkerById(dossier.workerId || cleanWorkerId);
    if (
      mockWorker?.status === 'SUSPENDED' ||
      mockWorker?.status === 'BLACKLISTED' ||
      mockWorker?.accountStatus === 'SUSPENDED' ||
      dossier.accountStatus === 'SUSPENDED' ||
      Boolean(mockWorker?.blacklistInfo)
    ) {
      throw new ConcurrencyConflictError(
        `Worker account is ${mockWorker?.status || dossier.accountStatus || 'RESTRICTED'} and cannot be signed off.`,
        undefined,
        409,
        'ACCOUNT_RESTRICTED'
      );
    }

    dossier.status = 'APPROVED';
    dossier.level = 'VERIFIED';
    dossier.applicationStatus = 'VERIFIED';
    dossier.overallRemarks = remarks || 'Verification signed off by supervisor';
    dossier.signedOffAt = new Date().toISOString();
    if (!dossier.approvalHistory) {
      dossier.approvalHistory = [];
    }
    dossier.approvalHistory.push({
      approvedAt: dossier.signedOffAt,
      approvedBy: dossier.signedOffBy || 'Operations Admin',
      remarks: dossier.overallRemarks,
    });
    syncMockWorkerVerification(dossier.workerId, true);

    return {
      workerId: dossier.workerId,
      level: 'VERIFIED',
      requiredChecks: Object.keys(dossier.checks),
      checks: Object.values(dossier.checks).map((c) => ({
        checkId: c.id || `chk-${c.type.toLowerCase()}-${dossier.workerId}`,
        checkType: c.type,
        status: (c.status === 'APPROVED' ? 'APPROVED' : c.status === 'REJECTED' ? 'REJECTED' : c.status === 'RECHECK_DUE' ? 'RECHECK_DUE' : 'IN_REVIEW') as AdminCheckView['status'],
        required: true,
        reviewedAt: c.verifiedAt || new Date().toISOString(),
        remarks: c.contactDetails?.callNotes || dossier.overallRemarks,
      })),
      status: 'APPROVED',
      applicationStatus: 'VERIFIED',
      signedOffAt: dossier.signedOffAt,
    };
  }

  public simulateWorkerRejectionSupported = true;

  async rejectWorker(
    workerId: string,
    category: RejectionReasonCategory | string,
    remarks: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.WORKER_REJECT, PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.WORKER_MANAGE, PERMISSIONS.WORKERS_MANAGE],
      'reject worker applications'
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
    if (!remarks || remarks.trim().length < 5) {
      throw new ValidationError('Rejection remarks must be at least 5 characters.', undefined, undefined, 'REMARKS_TOO_SHORT');
    }

    if (this.simulateWorkerRejectionSupported === false) {
      throw new NotFoundError(
        'Worker rejection is blocked: The backend does not support worker-level rejection (POST /api/v1/admin/workers/{workerId}/reject returned 404 Not Found). Individual verification check rejection cannot be substituted for worker-level rejection.',
        undefined,
        'WORKER_REJECTION_NOT_IMPLEMENTED'
      );
    }

    const dossier = this.dossiers.find((d) => d.workerId === cleanWorkerId || d.id === cleanWorkerId);
    if (dossier) {
      const isTerminal = isTerminalRejectionCode(category as string);
      const now = new Date().toISOString();

      if (!dossier.rejectionHistory) {
        dossier.rejectionHistory = [];
      }
      dossier.rejectionHistory.push({
        rejectedAt: now,
        reasonCode: (category as string) || 'OPERATIONAL_REJECTION',
        remarks,
        terminal: isTerminal,
      });

      dossier.status = 'REJECTED';
      dossier.level = 'NOT_STARTED';
      dossier.applicationStatus = 'REJECTED';
      dossier.overallRemarks = remarks;
      if (dossier.checks) {
        Object.values(dossier.checks).forEach((c) => {
          if (!c.history) {
            c.history = [];
          }
          c.history.push({
            fromStatus: c.status || 'IN_REVIEW',
            toStatus: 'REJECTED',
            rejectionCode: (category as string),
            remarks,
            actorUserId: 'admin',
            createdAt: now,
          });
          c.status = 'REJECTED';
          c.rejectionCategory = (category as RejectionReasonCategory) || 'OTHER';
          c.rejectionCode = (category as string);
          c.rejectionRemarks = remarks;
          c.terminal = isTerminal;
        });
      }
    }

    syncMockWorkerVerification(cleanWorkerId, false, true);

    const checksArray: AdminCheckView[] = dossier?.checks
      ? Object.values(dossier.checks).map((chk) => ({
        checkId: chk.id || '',
        checkType: chk.type,
        status: chk.status as AdminCheckView['status'],
        required: true,
        rejectionCode: chk.rejectionCategory,
        rejectionMessage: chk.rejectionRemarks,
      }))
      : [];

    return {
      workerId: cleanWorkerId,
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
      level: 'NOT_STARTED',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
      checks: checksArray,
    };
  }

  async reconsiderApplication(
    workerId: string,
    remarks: string
  ): Promise<AdminWorkerVerificationResponse> {
    const activeUser = useAuthStore.getState().user;
    if (
      !activeUser ||
      activeUser.role !== 'SUPER_ADMIN' ||
      !(
        activeUser.permissions?.includes('*') ||
        hasPermission(activeUser.permissions, PERMISSIONS.WORKER_RECONSIDER)
      )
    ) {
      throw new ForbiddenError(
        'Only Super Admin accounts holding worker.reconsider permission may reopen a rejected worker application.'
      );
    }

    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required to reopen an application.');
    }
    const cleanWorkerId = workerId.trim();
    if (
      cleanWorkerId.startsWith('chk-') ||
      cleanWorkerId.startsWith('check-') ||
      cleanWorkerId.startsWith('doc-')
    ) {
      throw new ValidationError('Invalid workerId: checkId or documentId cannot be substituted for workerId.');
    }
    const cleanRemarks = typeof remarks === 'string' ? remarks.trim() : '';
    if (cleanRemarks.length === 0) {
      throw new ValidationError(
        'Reopening reason is required and cannot be empty or whitespace.',
        undefined,
        undefined,
        'REASON_REQUIRED'
      );
    }
    if (cleanRemarks.length < 5) {
      throw new ValidationError(
        'Reopening rationale remarks must be at least 5 characters.',
        undefined,
        undefined,
        'REMARKS_TOO_SHORT'
      );
    }

    const dossier = this.dossiers.find((d) => d.workerId === cleanWorkerId || d.id === cleanWorkerId);
    if (!dossier) {
      throw new NotFoundError(`Verification dossier for worker '${workerId}' not found.`);
    }

    // Check for terminal disqualification under backend compliance governance
    const hasTerminalCheck = dossier.checks && Object.values(dossier.checks).some(
      (c) => c.terminal === true || isTerminalRejectionCode(c.rejectionCode || c.rejectionCategory)
    );
    if (hasTerminalCheck) {
      throw new ValidationError(
        'Worker application is permanently disqualified due to a terminal rejection reason. Under backend compliance governance, terminal disqualifications cannot be reopened.',
        undefined,
        undefined,
        'TERMINAL_DISQUALIFIED'
      );
    }

    const now = new Date().toISOString();

    // Preserve previous rejection in history
    if (!dossier.rejectionHistory) {
      dossier.rejectionHistory = [];
    }
    const rejectedCheck = Object.values(dossier.checks || {}).find(
      (c) => c.rejectionCode || c.rejectionCategory || c.status === 'REJECTED'
    );
    const lastRejectionCode =
      (rejectedCheck?.rejectionCode as string) ||
      (rejectedCheck?.rejectionCategory as string) ||
      'OPERATIONAL_REJECTION';
    if (dossier.rejectionHistory.length === 0) {
      dossier.rejectionHistory.push({
        rejectedAt: dossier.applicationRejection?.rejectedAt || dossier.signedOffAt || now,
        reasonCode: dossier.applicationRejection?.reasonCode || lastRejectionCode,
        remarks: dossier.applicationRejection?.reason || dossier.overallRemarks || rejectedCheck?.rejectionRemarks || 'Application rejected',
        terminal: false,
      });
    }

    if (!dossier.reconsiderationHistory) {
      dossier.reconsiderationHistory = [];
    }
    dossier.reconsiderationHistory.push({
      reconsideredAt: now,
      reconsideredBy: activeUser?.name || 'Super Administrator',
      remarks: cleanRemarks,
    });

    // Transition application status to UNDER_REVIEW / IN_REVIEW (never auto-approve or activate)
    dossier.status = 'IN_REVIEW';
    dossier.level = 'IN_PROGRESS';
    dossier.applicationStatus = 'UNDER_REVIEW';
    dossier.applicationRejection = null;
    dossier.overallRemarks = undefined;
    dossier.signedOffAt = undefined;
    dossier.signedOffBy = undefined;
    dossier.activatedAt = undefined;

    // Reset non-terminal rejected checks to SUBMITTED while preserving history (do NOT auto-approve!)
    if (dossier.checks) {
      Object.values(dossier.checks).forEach((c) => {
        if (c.status === 'REJECTED') {
          if (!c.history) {
            c.history = [];
          }
          const hasRejectionInHistory = c.history.some((ev) => ev.toStatus === 'REJECTED');
          if (!hasRejectionInHistory) {
            c.history.push({
              fromStatus: 'IN_REVIEW',
              toStatus: 'REJECTED',
              rejectionCode: c.rejectionCode || c.rejectionCategory || 'REJECTED',
              remarks: c.rejectionRemarks || 'Check rejected',
              actorUserId: 'admin',
              createdAt: now,
            });
          }
          c.history.push({
            fromStatus: 'REJECTED',
            toStatus: 'SUBMITTED',
            remarks: `Application reopened: ${cleanRemarks}`,
            actorUserId: activeUser?.id || 'super-admin',
            createdAt: now,
          });

          // Move to SUBMITTED with cleared claim ownership so verification team repeats check verification
          c.status = 'SUBMITTED';
          c.rejectionCategory = undefined;
          c.rejectionCode = undefined;
          c.rejectionRemarks = undefined;
          c.rejectionMessage = undefined;
          c.reviewerUserId = undefined;
          c.claimedAt = undefined;
          c.terminal = false;
        }
      });
    }

    dossier.reviewerUserId = undefined;
    dossier.claimedAt = undefined;
    dossier.assignedReviewer = undefined;

    syncMockWorkerVerification(cleanWorkerId, false, false);
    clearVerificationQueueCache();
    emitMockApplicationReopenedNotification({
      workerId: cleanWorkerId,
      workerName: dossier.workerName,
      applicationId: dossier.applicationId,
    });

    const checksArray: AdminCheckView[] = dossier.checks
      ? Object.values(dossier.checks).map((chk) => ({
        checkId: chk.id || '',
        checkType: chk.type,
        status: chk.status as AdminCheckView['status'],
        required: true,
      }))
      : [];

    return {
      workerId: cleanWorkerId,
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      requiredChecks: Object.keys(dossier.checks || {}),
      checks: checksArray,
    };
  }

  async getApplicationAuditEvents(workerId: string): Promise<ApplicationAuditEvent[]> {
    const cleanId = workerId.trim();
    const dossier = this.dossiers.find((d) => d.workerId === cleanId || d.id === cleanId);
    if (!dossier) return [];
    const events: ApplicationAuditEvent[] = [];
    (dossier.rejectionHistory || []).forEach((r, idx) => {
      events.push({
        id: `mock-rej-${idx}`,
        action: 'worker.reject',
        actorRole: 'ADMIN',
        actorId: r.rejectedBy,
        entityType: 'worker_profile',
        entityId: dossier.workerId,
        toStatus: 'REJECTED',
        reason: r.remarks || r.reasonCode,
        createdAt: r.rejectedAt,
      });
    });
    (dossier.reconsiderationHistory || []).forEach((r, idx) => {
      events.push({
        id: `mock-reopen-${idx}`,
        action: 'worker.reconsider',
        actorRole: 'SUPER_ADMIN',
        actorId: r.reconsideredBy,
        entityType: 'worker_profile',
        entityId: dossier.workerId,
        fromStatus: 'REJECTED',
        toStatus: 'UNDER_REVIEW',
        reason: r.remarks,
        createdAt: r.reconsideredAt,
      });
    });
    return events.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async activateWorker(
    workerId: string
  ): Promise<AdminWorkerVerificationResponse | FinalOnboardingResult> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.WORKER_ACTIVATE],
      'activate workers'
    );
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required for activation.');
    }
    const cleanWorkerId = workerId.trim();
    const dossier = this.dossiers.find((d) => d.workerId === cleanWorkerId || d.id === cleanWorkerId);
    if (!dossier) {
      throw new NotFoundError(`Verification dossier for worker '${workerId}' not found.`);
    }

    const mockWorker = getMockWorkerById(dossier.workerId || cleanWorkerId);
    const displayState = deriveWorkerDisplayState({
      worker: {
        status: mockWorker?.status,
        accountStatus: dossier.accountStatus || mockWorker?.accountStatus,
        blacklistInfo: mockWorker?.blacklistInfo,
        applicationStatus: dossier.applicationStatus,
        verificationLevel: dossier.level,
        signedOffAt: dossier.signedOffAt,
        activatedAt: dossier.activatedAt,
      },
      dossier,
    });

    if (displayState.isSuspendedOrBlacklisted) {
      throw new ConcurrencyConflictError(
        `Worker account is ${displayState.headerStatus} and cannot be activated.`,
        undefined,
        409,
        'ACCOUNT_RESTRICTED'
      );
    }
    if (displayState.isRejected) {
      throw new ConcurrencyConflictError(
        'Worker application is rejected and cannot be activated.',
        undefined,
        409,
        'WORKER_DISQUALIFIED'
      );
    }
    const hasSignedOffEvidence = Boolean(
      dossier.signedOffAt ||
      dossier.activatedAt ||
      dossier.applicationStatus === 'VERIFIED' ||
      dossier.applicationStatus === 'ACTIVE' ||
      dossier.status === 'APPROVED' ||
      dossier.level === 'VERIFIED'
    );
    if (!hasSignedOffEvidence) {
      throw new ConcurrencyConflictError(
        'Worker must complete verification sign-off before platform activation.',
        undefined,
        409,
        'NOT_SIGNED_OFF'
      );
    }
    if (displayState.hasActionRequired) {
      throw new ConcurrencyConflictError(
        'Worker has rejected checks or corrections required and cannot be activated.',
        undefined,
        409,
        'ACTION_REQUIRED'
      );
    }
    if (displayState.isRecheckDue) {
      throw new ConcurrencyConflictError(
        'Worker has pending re-verification and cannot be activated until re-check is approved.',
        undefined,
        409,
        'RECHECK_DUE'
      );
    }
    if (displayState.hasIncompleteMandatoryChecks || dossier.preCheckOtpVerified === false) {
      throw new ConcurrencyConflictError(
        'Cannot activate: all mandatory KYC verification checks must be approved first.',
        undefined,
        409,
        'NOT_FULLY_VERIFIED'
      );
    }
    if (!displayState.isSignedOff) {
      throw new ConcurrencyConflictError(
        'Worker must complete verification sign-off before platform activation.',
        undefined,
        409,
        'NOT_SIGNED_OFF'
      );
    }

    dossier.accountStatus = 'ACTIVE';
    dossier.applicationStatus = 'ACTIVE';
    dossier.activatedAt = new Date().toISOString();
    if (mockWorker) {
      mockWorker.status = 'ACTIVE';
      mockWorker.accountStatus = 'ACTIVE';
      mockWorker.applicationStatus = 'ACTIVE';
      mockWorker.activatedAt = dossier.activatedAt;
      mockWorker.matchingEligible = true;
    }

    return {
      workerId: dossier.workerId,
      level: 'VERIFIED',
      requiredChecks: Object.keys(dossier.checks),
      checks: Object.values(dossier.checks).map((c) => ({
        checkId: c.id || `chk-${c.type.toLowerCase()}-${dossier.workerId}`,
        checkType: c.type,
        status: (c.status === 'APPROVED' ? 'APPROVED' : c.status === 'REJECTED' ? 'REJECTED' : c.status === 'RECHECK_DUE' ? 'RECHECK_DUE' : 'IN_REVIEW') as AdminCheckView['status'],
        required: true,
      })),
      status: 'APPROVED',
      applicationStatus: 'ACTIVE',
      activatedAt: dossier.activatedAt,
    };
  }

  async approveApplicationAndOnboardWorker(
    workerId: string,
    notes?: string
  ): Promise<FinalOnboardingResult> {
    await this.signOffVerification(workerId, notes);
    await this.activateWorker(workerId);
    return {
      success: true,
      workerId,
      status: 'ACTIVE',
      activated: true,
      signedOff: true,
      message: 'Worker verification signed off and worker activated on platform roster.',
      acceptedAt: new Date().toISOString(),
      acceptedBy: 'CURRENT_ADMIN',
    };
  }
}

export function normalizeCheckType(rawType: unknown): VerificationCheckType | null {
  if (typeof rawType !== 'string') return null;
  const upper = rawType.trim().toUpperCase().replace(/[\s-]+/g, '_');
  switch (upper) {
    case 'IDENTITY':
      return 'IDENTITY';
    case 'ADDRESS':
      return 'ADDRESS';
    case 'EMERGENCY_CONTACT':
      return 'EMERGENCY_CONTACT';
    case 'PREVIOUS_EMPLOYMENT':
    case 'EMPLOYER_REFERENCE':
    case 'REFERENCE':
      return 'REFERENCE';
    case 'POLICE_VERIFICATION':
    case 'POLICE_CLEARANCE':
      return 'POLICE_CLEARANCE';
    case 'SKILL_CERTIFICATE':
      return 'SKILL_CERTIFICATE';
    case 'LICENSE':
      return 'LICENSE';
    default:
      return null;
  }
}

/**
 * Maps canonical frontend check types to backend `/admin/verification/queue` `checkType` query enum values.
 */
export function mapCheckTypeToBackendParam(checkType?: string | null): string | undefined {
  if (!checkType) return undefined;
  const upper = checkType.trim().toUpperCase();
  if (!upper || upper === 'ALL') return undefined;
  if (upper === 'POLICE_CLEARANCE' || upper === 'POLICE_VERIFICATION') {
    return 'POLICE_VERIFICATION';
  }
  if (upper === 'REFERENCE' || upper === 'PREVIOUS_EMPLOYMENT') {
    return 'PREVIOUS_EMPLOYMENT';
  }
  return upper;
}

/**
 * Matches dossiers whose requested check type currently requires verification review.
 * Synthetic `defaultCheck` placeholders (`status: 'PENDING'` with no check id) are excluded
 * so applicants at earlier stages without a submitted check never leak into filtered queues.
 */
export function matchesCheckTypeDueFilter(
  dossier: Pick<VerificationDossier, 'checks'>,
  checkType?: string | null
): boolean {
  if (!checkType) return true;
  const target = checkType.trim().toUpperCase();
  if (!target || target === 'ALL') return true;
  const check =
    dossier.checks[target] ||
    (target === 'POLICE_CLEARANCE' ? dossier.checks['POLICE_VERIFICATION'] : undefined) ||
    (target === 'POLICE_VERIFICATION' ? dossier.checks['POLICE_CLEARANCE'] : undefined) ||
    (target === 'REFERENCE' ? dossier.checks['PREVIOUS_EMPLOYMENT'] : undefined) ||
    (target === 'PREVIOUS_EMPLOYMENT' ? dossier.checks['REFERENCE'] : undefined);
  if (!check) return false;
  const st = String(check.status || '').toUpperCase();
  if (st === 'PENDING') {
    return Boolean(check.id || check.checkId);
  }
  return st === 'SUBMITTED' || st === 'IN_REVIEW' || st === 'RECHECK_DUE';
}

export function mapCheckStatus(rawStatus: unknown): VerificationCheckStatus {
  if (typeof rawStatus !== 'string') return 'PENDING';
  const upper = rawStatus.trim().toUpperCase();
  switch (upper) {
    case 'APPROVED':
    case 'VERIFIED':
    case 'PASSED':
      return 'APPROVED';
    case 'REJECTED':
    case 'FAILED':
      return 'REJECTED';
    case 'IN_REVIEW':
    case 'IN_PROGRESS':
    case 'UNDER_REVIEW':
      return 'IN_REVIEW';
    case 'RECHECK_REQUESTED':
    case 'RECHECK_DUE':
    case 'NEEDS_RECHECK':
      return 'RECHECK_DUE';
    case 'SUBMITTED':
      return 'SUBMITTED';
    case 'NOT_SUBMITTED':
      return 'NOT_SUBMITTED';
    case 'PENDING':
    default:
      return 'PENDING';
  }
}

function defaultCheck(type: VerificationCheckType, title: string): VerificationCheck {
  return {
    type,
    title,
    status: 'PENDING',
    evaluationMethod:
      type === 'EMERGENCY_CONTACT' || type === 'REFERENCE' || type === 'PREVIOUS_EMPLOYMENT'
        ? 'TELEPHONIC_VETTING'
        : type === 'POLICE_CLEARANCE' || type === 'POLICE_VERIFICATION'
          ? 'CERTIFICATE_TRACKING'
          : 'DOCUMENT_INSPECTION',
  };
}

export function mapChecks(raw: unknown): Record<VerificationCheckType, VerificationCheck> {
  const result: Record<VerificationCheckType, VerificationCheck> = {
    IDENTITY: defaultCheck('IDENTITY', 'Identity Proof'),
    ADDRESS: defaultCheck('ADDRESS', 'Address Proof'),
    EMERGENCY_CONTACT: defaultCheck('EMERGENCY_CONTACT', 'Emergency Contact Vetting'),
    REFERENCE: defaultCheck('REFERENCE', 'Previous Employer Reference'),
    PREVIOUS_EMPLOYMENT: defaultCheck('PREVIOUS_EMPLOYMENT', 'Previous Employer Reference'),
    POLICE_CLEARANCE: defaultCheck('POLICE_CLEARANCE', 'Police Clearance Certificate'),
    POLICE_VERIFICATION: defaultCheck('POLICE_VERIFICATION', 'Police Clearance Certificate'),
    SKILL_CERTIFICATE: defaultCheck('SKILL_CERTIFICATE', 'Skill Certificate Verification'),
    LICENSE: defaultCheck('LICENSE', 'Commercial / Driving License Verification'),
  };

  const processItem = (item: Record<string, unknown>) => {
    const rawCheckType = item.checkType || item.type;
    const typeKey = normalizeCheckType(rawCheckType);
    if (!typeKey) {
      // Explicitly handle unknown enum values; do not assign to an unrelated check type
      return;
    }

    const checkId = typeof item.checkId === 'string' && item.checkId.trim() !== ''
      ? item.checkId.trim()
      : typeof item.id === 'string' && item.id.trim() !== ''
        ? item.id.trim()
        : undefined;

    let rawDocId: string | undefined;
    let docNumberMasked: string | undefined;
    let nameOnDoc: string | undefined;
    let issueDate: string | undefined;
    let expiryDate: string | undefined;
    let documentTypeName = 'Document';

    const checkDocs: VerificationDocumentMetadata[] = [];
    if (Array.isArray(item.documents)) {
      item.documents.forEach((docItem, idx) => {
        if (docItem && typeof docItem === 'object') {
          const docObj = docItem as Record<string, unknown>;
          const docId = String(docObj.documentId || docObj.id || '').trim();
          if (docId) {
            const isAvailable =
              docObj.available !== false &&
              docObj.availability !== 'DISCARDED' &&
              docObj.availability !== 'NOT_UPLOADED' &&
              docObj.status !== 'PENDING_UPLOAD';
            const isSubmitted = docObj.submitted !== false;
            const isReviewable = docObj.reviewable === true;

            checkDocs.push({
              id: docId,
              documentId: docId,
              docNumberMasked: String(item.maskedDocumentNumber || docObj.documentNumber || docObj.docNumberMasked || ''),
              nameOnDoc: String(docObj.nameOnDoc || docObj.name || ''),
              issueDate: docObj.issueDate ? String(docObj.issueDate) : undefined,
              expiryDate: item.documentExpiresOn ? String(item.documentExpiresOn) : (docObj.expiryDate ? String(docObj.expiryDate) : undefined),
              documentTypeName: getDocumentTypeDisplayName(String(docObj.documentTypeName || docObj.documentType || docObj.type || typeKey || `Document ${idx + 1}`)),
              contentType: docObj.contentType ? String(docObj.contentType) : (docObj.mimeType ? String(docObj.mimeType) : undefined),
              mimeType: docObj.mimeType ? String(docObj.mimeType) : (docObj.contentType ? String(docObj.contentType) : undefined),
              sizeBytes: typeof docObj.sizeBytes === 'number' ? docObj.sizeBytes : undefined,
              status: docObj.status ? String(docObj.status) : undefined,
              availability: docObj.availability ? String(docObj.availability) : (isAvailable ? 'AVAILABLE' : undefined),
              available: isAvailable,
              reviewable: isReviewable,
              submitted: isSubmitted,
              checkType: typeKey,
              checkTitle: getDocumentTypeDisplayName(String(item.title || result[typeKey].title || typeKey)),
              checkId,
              submittedAt: docObj.submittedAt
                ? String(docObj.submittedAt)
                : docObj.createdAt
                  ? String(docObj.createdAt)
                  : docObj.uploadedAt
                    ? String(docObj.uploadedAt)
                    : undefined,
            });
          }
        }
      });
    }

    let previousDocs: VerificationDocumentMetadata[] = [];

    // 1. Extract from backend document records: documents: [{ id: "..." }]
    if (checkDocs.length > 0) {
      // Pick the latest confirmed REVIEWABLE and available document (by timestamp, then array order)
      const pickLatestDoc = (candidates: VerificationDocumentMetadata[]): VerificationDocumentMetadata | undefined => {
        if (candidates.length === 0) return undefined;
        return candidates.reduce((latest, candidate) => {
          const latestTs = new Date(latest.submittedAt || latest.createdAt || 0).getTime();
          const candTs = new Date(candidate.submittedAt || candidate.createdAt || 0).getTime();
          if (!Number.isNaN(candTs) && !Number.isNaN(latestTs) && candTs !== 0 && latestTs !== 0) {
            return candTs >= latestTs ? candidate : latest;
          }
          // When timestamps are missing, later item in backend array supersedes earlier item
          return candidate;
        });
      };

      const reviewableAvailable = checkDocs.filter(
        (d) => d.reviewable === true && d.available !== false && d.availability !== 'DISCARDED' && d.status !== 'PENDING_UPLOAD'
      );
      const fallbackAvailable = checkDocs.filter(
        (d) => d.available !== false && d.availability !== 'DISCARDED' && d.status !== 'PENDING_UPLOAD'
      );
      const activeDoc =
        pickLatestDoc(reviewableAvailable) ||
        pickLatestDoc(fallbackAvailable) ||
        checkDocs[checkDocs.length - 1];
      rawDocId = activeDoc.documentId;
      previousDocs = checkDocs.filter(
        (d) =>
          d.documentId &&
          d.documentId !== rawDocId &&
          d.available !== false &&
          d.availability !== 'DISCARDED' &&
          d.status !== 'PENDING_UPLOAD'
      );
      if (activeDoc.docNumberMasked) docNumberMasked = activeDoc.docNumberMasked;
      if (activeDoc.nameOnDoc) nameOnDoc = activeDoc.nameOnDoc;
      if (activeDoc.issueDate) issueDate = activeDoc.issueDate;
      if (activeDoc.expiryDate) expiryDate = activeDoc.expiryDate;
      if (activeDoc.documentTypeName) documentTypeName = activeDoc.documentTypeName;
    }

    if (!docNumberMasked && item.maskedDocumentNumber) {
      docNumberMasked = String(item.maskedDocumentNumber);
    }
    if (!expiryDate && item.documentExpiresOn) {
      expiryDate = String(item.documentExpiresOn);
    }

    // 2. Extract from documentMetadata if present
    if (!rawDocId && item.documentMetadata && typeof item.documentMetadata === 'object') {
      const rawMeta = item.documentMetadata as Record<string, unknown>;
      if (typeof rawMeta.documentId === 'string' && rawMeta.documentId.trim() !== '') {
        rawDocId = rawMeta.documentId.trim();
      }
      if (rawMeta.docNumberMasked) docNumberMasked = String(rawMeta.docNumberMasked);
      if (rawMeta.nameOnDoc) nameOnDoc = String(rawMeta.nameOnDoc);
      if (rawMeta.issueDate) issueDate = String(rawMeta.issueDate);
      if (rawMeta.expiryDate) expiryDate = String(rawMeta.expiryDate);
      if (rawMeta.documentTypeName) documentTypeName = String(rawMeta.documentTypeName);
    }

    // 3. Fallback to direct check fields
    if (!rawDocId && typeof item.documentId === 'string' && item.documentId.trim() !== '') {
      rawDocId = item.documentId.trim();
    }
    if (!docNumberMasked && item.documentNumber) {
      docNumberMasked = String(item.documentNumber);
    }
    if (documentTypeName === 'Document' && (item.documentType || item.documentTypeName)) {
      documentTypeName = String(item.documentTypeName || item.documentType);
    }

    let docMeta: VerificationCheck['documentMetadata'] = undefined;
    if (rawDocId || docNumberMasked || nameOnDoc || issueDate || expiryDate || documentTypeName !== 'Document') {
      const activeDoc = checkDocs.find((d) => d.documentId === rawDocId);
      const isReviewable = activeDoc ? activeDoc.reviewable === true : (item.documentMetadata as Record<string, unknown>)?.reviewable === true;
      const rawMeta =
        item.documentMetadata && typeof item.documentMetadata === 'object'
          ? (item.documentMetadata as Record<string, unknown>)
          : undefined;
      docMeta = {
        id: rawDocId,
        documentId: rawDocId,
        docNumberMasked,
        nameOnDoc,
        issueDate,
        expiryDate,
        documentTypeName: getDocumentTypeDisplayName(documentTypeName),
        reviewable: isReviewable,
        available: activeDoc ? activeDoc.available : true,
        submittedAt:
          activeDoc?.submittedAt ||
          (typeof rawMeta?.submittedAt === 'string' ? rawMeta.submittedAt : undefined) ||
          (typeof item.submittedAt === 'string' ? item.submittedAt : undefined) ||
          activeDoc?.createdAt,
        createdAt:
          activeDoc?.createdAt ||
          (typeof rawMeta?.createdAt === 'string' ? rawMeta.createdAt : undefined) ||
          (typeof item.createdAt === 'string' ? item.createdAt : undefined),
        checkType: typeKey,
        checkId,
      };
    }

    const historyEvents = Array.isArray(item.history)
      ? (item.history as VerificationCheck['history'])
      : Array.isArray(item.events)
        ? (item.events as VerificationCheck['history'])
        : undefined;
    const latestRejectionEvent = historyEvents
      ? [...historyEvents].reverse().find((ev) => isRejectionHistoryEvent(ev))
      : undefined;

    const mappedStatus = mapCheckStatus(item.status);
    const isRejectedCheck = mappedStatus === 'REJECTED';
    const isApprovedCheck = mappedStatus === 'APPROVED';

    const rawRejectionCode = !isApprovedCheck && (item.rejectionCode || item.rejectionCategory || latestRejectionEvent?.rejectionCode)
      ? String(item.rejectionCode || item.rejectionCategory || latestRejectionEvent?.rejectionCode)
      : undefined;
    const isTerminal = !isApprovedCheck && (item.terminal === true || isTerminalRejectionCode(rawRejectionCode));
    // Backend AdminCheckView shares `remarks` across approvals, rechecks, and rejections.
    // Only treat `item.remarks` as a rejection reason when the check is actually REJECTED.
    const rawRejectionRemarks = isRejectedCheck
      ? (item.rejectionRemarks || item.remarks || item.rejectionMessage || latestRejectionEvent?.remarks)
      : isApprovedCheck
        ? undefined
        : (item.rejectionRemarks || item.rejectionMessage || latestRejectionEvent?.remarks);
    const resolvedRejectionRemarks = rawRejectionRemarks ? String(rawRejectionRemarks) : undefined;

    const checkObj: VerificationCheck = {
      id: checkId,
      checkId,
      type: typeKey,
      title: String(item.title || result[typeKey].title),
      status: mappedStatus,
      required: typeof item.required === 'boolean' ? item.required : undefined,
      ...(typeof item.applicability === 'string' && item.applicability.trim() !== ''
        ? { applicability: item.applicability.trim().toUpperCase() }
        : {}),
      ...(typeof item.isRecheckRequested === 'boolean'
        ? { isRecheckRequested: item.isRecheckRequested }
        : {}),
      evaluationMethod: (item.evaluationMethod as VerificationCheck['evaluationMethod']) || result[typeKey].evaluationMethod,
      documentMetadata: docMeta,
      documents: checkDocs.length > 0 ? deduplicateSubmittedDocuments(checkDocs) : (docMeta?.documentId ? [docMeta] : undefined),
      previousDocuments: previousDocs.length > 0 ? previousDocs : undefined,
      contactDetails: item.contactDetails as VerificationCheck['contactDetails'],
      rejectionCategory: (rawRejectionCode ? mapToBackendReasonCode(rawRejectionCode) : undefined) as VerificationCheck['rejectionCategory'],
      rejectionCode: rawRejectionCode ? mapToBackendReasonCode(rawRejectionCode) : undefined,
      rejectionMessage: !isApprovedCheck && item.rejectionMessage ? String(item.rejectionMessage) : undefined,
      terminal: isTerminal,
      rejectionRemarks: resolvedRejectionRemarks,
      verifiedAt: (item.verifiedAt || item.reviewedAt || item.decidedAt) ? String(item.verifiedAt || item.reviewedAt || item.decidedAt) : undefined,
      decidedAt: (item.decidedAt || item.reviewedAt || item.verifiedAt) ? String(item.decidedAt || item.reviewedAt || item.verifiedAt) : undefined,
      submittedAt: item.submittedAt
        ? String(item.submittedAt)
        : item.createdAt
          ? String(item.createdAt)
          : docMeta?.submittedAt,
      updatedAt: item.updatedAt ? String(item.updatedAt) : undefined,
      approvedAt: item.approvedAt ? String(item.approvedAt) : undefined,
      verifiedBy: (item.verifiedBy || item.reviewerUserId) ? String(item.verifiedBy || item.reviewerUserId) : undefined,
      reviewerUserId: item.reviewerUserId ? String(item.reviewerUserId) : undefined,
      claimedAt: item.claimedAt ? String(item.claimedAt) : undefined,
      recheckDueDate: (item.recheckDueDate || item.recheckAt) ? String(item.recheckDueDate || item.recheckAt) : undefined,
      referenceNumber: item.maskedDocumentNumber ? String(item.maskedDocumentNumber) : undefined,
      expiresOn: item.documentExpiresOn ? String(item.documentExpiresOn) : undefined,
      notes: Array.isArray(item.notes)
        ? item.notes.map((n) => typeof n === 'string' ? n : (n as { body?: string })?.body || JSON.stringify(n))
        : undefined,
      history: historyEvents,
      ...(typeof item.attemptCount === 'number' ? { attemptCount: item.attemptCount } : {}),
      ...(typeof item.attemptsUsed === 'number' ? { attemptsUsed: item.attemptsUsed } : {}),
      ...(typeof item.retryCount === 'number' ? { retryCount: item.retryCount } : {}),
      ...(typeof item.retryLimit === 'number' ? { retryLimit: item.retryLimit } : {}),
      ...(typeof item.maxAttempts === 'number' ? { maxAttempts: item.maxAttempts } : {}),
      ...(typeof item.maxRetries === 'number' ? { maxRetries: item.maxRetries } : {}),
      ...(typeof item.attemptLimit === 'number' ? { attemptLimit: item.attemptLimit } : {}),
      ...(typeof item.remainingAttempts === 'number' ? { remainingAttempts: item.remainingAttempts } : {}),
      ...(typeof item.attemptsRemaining === 'number' ? { attemptsRemaining: item.attemptsRemaining } : {}),
      ...(typeof item.escalationThreshold === 'number' ? { escalationThreshold: item.escalationThreshold } : {}),
      ...(typeof item.manualReviewThreshold === 'number' ? { manualReviewThreshold: item.manualReviewThreshold } : {}),
      ...(typeof item.isEscalated === 'boolean' ? { isEscalated: item.isEscalated } : {}),
      ...(typeof item.escalated === 'boolean' ? { escalated: item.escalated } : {}),
      ...(typeof item.retryLimitReached === 'boolean' ? { retryLimitReached: item.retryLimitReached } : {}),
      ...(typeof item.retriesExhausted === 'boolean' ? { retriesExhausted: item.retriesExhausted } : {}),
      ...(typeof item.resubmissionBlocked === 'boolean' ? { resubmissionBlocked: item.resubmissionBlocked } : {}),
    };

    result[typeKey] = checkObj;
    if (typeKey === 'REFERENCE') {
      result['PREVIOUS_EMPLOYMENT'] = checkObj;
    } else if (typeKey === 'PREVIOUS_EMPLOYMENT') {
      result['REFERENCE'] = checkObj;
    }
    if (typeKey === 'POLICE_CLEARANCE') {
      result['POLICE_VERIFICATION'] = checkObj;
    } else if (typeKey === 'POLICE_VERIFICATION') {
      result['POLICE_CLEARANCE'] = checkObj;
    }
  };

  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      if (item && typeof item === 'object') {
        processItem(item as Record<string, unknown>);
      }
    });
  } else if (raw && typeof raw === 'object') {
    const c = raw as Record<string, unknown>;
    if (Array.isArray(c.checks)) {
      c.checks.forEach((item) => {
        if (item && typeof item === 'object') {
          processItem(item as Record<string, unknown>);
        }
      });
    } else {
      Object.entries(c).forEach(([key, val]) => {
        if (val && typeof val === 'object') {
          processItem({ checkType: key, ...(val as Record<string, unknown>) });
        }
      });
    }
  }

  return result;
}

interface WorkerEnrichmentInfo {
  workerName?: string;
  applicationReference?: string;
  submittedAt?: string;
  category: string;
  categories?: string[];
  skills?: string[];
  availabilitySchedule?: VerificationDossier['availabilitySchedule'];
  availability?: string;
  phoneMasked?: string;
  locality?: string;
  experienceYears?: number;
  experienceMonths?: number | null;
  applicationStatus?: string;
  verificationLevel?: string;
  isFullyVerified?: boolean;
  signedOffAt?: string | null;
  activatedAt?: string | null;
  onboardingStatus?: string;
}

let cachedWorkerEnrichment: Map<string, WorkerEnrichmentInfo> | null = null;
let cachedUserIdToWorkerId: Map<string, string> = new Map();
let lastWorkerEnrichmentFetch = 0;

export function clearWorkerEnrichmentCache(): void {
  cachedWorkerEnrichment = null;
  cachedUserIdToWorkerId = new Map();
  lastWorkerEnrichmentFetch = 0;
  clearVerificationQueueCache();
  clearSharedEntityKey('workers:all');
}

async function getWorkerEnrichmentMap(): Promise<Map<string, WorkerEnrichmentInfo>> {
  const now = Date.now();
  if (cachedWorkerEnrichment && now - lastWorkerEnrichmentFetch < 60000) {
    return cachedWorkerEnrichment;
  }
  try {
    const list = await fetchAllRegistryRecords('/admin/workers', {
      altArrayKey: 'workers',
      cacheKey: 'workers:all',
      ttlMs: 60_000,
    });

    const map = new Map<string, WorkerEnrichmentInfo>();
    const userToWorker = new Map<string, string>();
    for (const w of list) {
      if (w && w.id) {
        const id = String(w.id);
        if (w.userId) {
          userToWorker.set(String(w.userId), id);
        }
        const extracted = extractWorkerCategoriesAndSkills([w]);
        const availSchedule = parseWorkerAvailabilitySchedule([w.availabilitySchedule, w.workerAvailability, w.availability]);
        const availSummary = formatAvailabilitySummary(availSchedule, w.availability);
        const listExp = extractWorkerExperience([w]);
        const cachedExp = listExp.experienceMonths === null ? getWorkerExperience(id) : undefined;
        const resolvedMonths = listExp.experienceMonths !== null ? listExp.experienceMonths : (cachedExp ?? null);
        if (listExp.experienceMonths !== null) {
          setWorkerExperience(id, listExp.experienceMonths);
        }
        map.set(id, {
          workerName: String(w.fullName || w.name || '').trim() || undefined,
          applicationReference: w.applicationReference ? String(w.applicationReference) : undefined,
          submittedAt: w.submittedAt
            ? String(w.submittedAt)
            : (w.applicationSubmittedAt ? String(w.applicationSubmittedAt) : undefined),
          category: extracted.category || 'General Help',
          categories: extracted.categories.length > 0 ? extracted.categories : undefined,
          skills: extracted.skills,
          availabilitySchedule: availSchedule,
          availability: availSummary,
          phoneMasked: w.mobile ? formatPhoneNumber(String(w.mobile)) : undefined,
          locality: (w.locality as string) || 'Hyderabad',
          experienceYears: resolvedMonths !== null ? Math.floor(resolvedMonths / 12) : undefined,
          experienceMonths: resolvedMonths,
          applicationStatus: w.applicationStatus ? String(w.applicationStatus).toUpperCase() : undefined,
          verificationLevel: w.verificationLevel ? String(w.verificationLevel).toUpperCase() : undefined,
          isFullyVerified: Boolean(w.isFullyVerified),
          signedOffAt: w.signedOffAt ? String(w.signedOffAt) : null,
          activatedAt: w.activatedAt ? String(w.activatedAt) : null,
          onboardingStatus: w.onboardingStatus ? String(w.onboardingStatus).toUpperCase() : undefined,
        });
      }
    }
    cachedWorkerEnrichment = map;
    cachedUserIdToWorkerId = userToWorker;
    lastWorkerEnrichmentFetch = now;
    return map;
  } catch {
    return cachedWorkerEnrichment || new Map();
  }
}

export class RealVerificationRepository implements IVerificationRepository {
  async getVerificationQueue(
    filter?: VerificationFilterCriteria
  ): Promise<PaginatedVerificationQueue> {
    try {
      const page = filter?.page || 1;
      const pageSize = filter?.pageSize || (filter as { limit?: number })?.limit || 10;
      const baseParams: Record<string, unknown> = {
        sortBy: filter?.sortBy || 'submittedAt',
        sortOrder: filter?.sortOrder === 'desc' ? 'desc' : 'asc',
      };
      if (filter?.searchTerm) {
        baseParams.search = filter.searchTerm;
      }
      if (filter?.categoryId) {
        baseParams.categoryId = filter.categoryId;
      } else if (filter?.category && filter.category !== 'ALL') {
        const catUuid = resolveCategoryId(filter.category);
        if (catUuid) {
          baseParams.categoryId = catUuid;
        }
        baseParams.category = filter.category;
      }

      const backendCheckType = mapCheckTypeToBackendParam(filter?.checkType);
      if (backendCheckType) {
        baseParams.checkType = backendCheckType;
      }

      // Do not send assignedTo and reviewerId together. The backend returns HTTP 400 if both are supplied.
      // Unassigned applications (reviewerUserId === null) must not be filtered out of the pending queue.
      if (filter?.assignedTo === 'me' && filter?.status !== 'PENDING_REVIEW' && (filter?.status as string) !== 'SUBMITTED') {
        baseParams.assignedTo = 'me';
      } else if (filter?.reviewerId) {
        baseParams.reviewerId = filter.reviewerId;
      }

      let rawItems: Record<string, unknown>[] = [];

      // The backend /admin/verification/queue endpoint filters by individual check status,
      // not application status. Applications awaiting supervisor sign-off (like Kabir) have
      // checks marked APPROVED while the application is UNDER_REVIEW.
      // Therefore, query all status buckets in parallel to aggregate full worker dossiers,
      // and then apply canonical application status derivation.
      const rawItemsPromise = (async (): Promise<Record<string, unknown>[]> => {
        if (backendCheckType) {
          // Check-type deep links (e.g. Police Verification Due) target active actionable checks (SUBMITTED / IN_REVIEW).
          // Querying default active status with `checkType` uses server-side filtering and avoids 4x full-queue scans.
          const activeChecks = await fetchStatusQueueChecks(undefined, baseParams);
          return dedupeChecksById(activeChecks);
        }
        if (
          !filter?.status ||
          filter?.status === 'ALL' ||
          filter?.status === 'IN_REVIEW' ||
          (filter.status as string) === 'CORRECTIONS' ||
          (filter.status as string) === 'ACTION_REQUIRED' ||
          filter.status === 'REJECTED' ||
          filter.status === 'APPROVED'
        ) {
          const [activeChecks, approvedChecks, rejectedChecks, notSubmittedChecks] = await Promise.all([
            fetchStatusQueueChecks(undefined, baseParams), // SUBMITTED & IN_REVIEW
            fetchStatusQueueChecks('APPROVED', baseParams),
            fetchStatusQueueChecks('REJECTED', baseParams),
            fetchStatusQueueChecks('NOT_SUBMITTED', baseParams),
          ]);

          return dedupeChecksById([...activeChecks, ...approvedChecks, ...rejectedChecks, ...notSubmittedChecks]);
        }
        if (filter.status === 'PENDING_REVIEW' || (filter.status as string) === 'SUBMITTED') {
          // Fetch all check buckets so worker-level canonical status matches ALL without splitting multi-status dossiers.
          const [submittedChecks, activeChecks, approvedChecks, rejectedChecks, notSubmittedChecks] = await Promise.all([
            fetchStatusQueueChecks('SUBMITTED', baseParams),
            fetchStatusQueueChecks(undefined, baseParams),
            fetchStatusQueueChecks('APPROVED', baseParams),
            fetchStatusQueueChecks('REJECTED', baseParams),
            fetchStatusQueueChecks('NOT_SUBMITTED', baseParams),
          ]);

          return dedupeChecksById([...submittedChecks, ...activeChecks, ...approvedChecks, ...rejectedChecks, ...notSubmittedChecks]);
        }
        if (filter.status === 'RECHECK_DUE') {
          const [inReviewChecks, activeChecks, approvedChecks, rejectedChecks, notSubmittedChecks] = await Promise.all([
            fetchStatusQueueChecks('IN_REVIEW', baseParams),
            fetchStatusQueueChecks(undefined, baseParams),
            fetchStatusQueueChecks('APPROVED', baseParams),
            fetchStatusQueueChecks('REJECTED', baseParams),
            fetchStatusQueueChecks('NOT_SUBMITTED', baseParams),
          ]);

          return dedupeChecksById([
            ...inReviewChecks,
            ...activeChecks,
            ...approvedChecks,
            ...rejectedChecks,
            ...notSubmittedChecks,
          ]);
        }
        return await fetchStatusQueueChecks(filter.status, baseParams);
      })();

      // Start worker directory enrichment in parallel after initiating queue requests
      const workerEnrichmentPromise = getWorkerEnrichmentMap().catch(
        () => new Map<string, WorkerEnrichmentInfo>()
      );

      rawItems = await rawItemsPromise;

      if (filter?.assignedTo === 'me') {
        const currentUserId = useAuthStore.getState().user?.id;
        if (currentUserId) {
          rawItems = rawItems.filter((item) => {
            const reviewer = (item.reviewer || item.assignedTo || item.assignedReviewer) as Record<string, unknown> | undefined;
            const rawReviewerId = item.reviewerUserId || item.reviewerId || reviewer?.id || reviewer?.userId;
            return !rawReviewerId || String(rawReviewerId) === currentUserId;
          });
        }
      }

      // When server-side filtering by checkType returned single-check rows, enrich each matched
      // worker once with their full dossier checks/history so stage progress, rechecks, and status stay accurate.
      const dossierChecksByWorkerId = new Map<string, {
        checks: Record<string, VerificationCheck>;
        applicationStatus?: string;
        level?: string;
        signedOffAt?: string;
        activatedAt?: string;
      }>();
      if (backendCheckType && rawItems.length > 0) {
        const matchedWorkerIds = new Set<string>();
        for (const r of rawItems) {
          const worker = (r.worker || r.workerProfile || r.applicant) as Record<string, unknown> | undefined;
          const rwId = r.workerId || worker?.id || r.userId;
          if (rwId) matchedWorkerIds.add(String(rwId));
        }
        await Promise.all(
          Array.from(matchedWorkerIds).map(async (wId) => {
            try {
              const vRes = await httpClient.get<Record<string, unknown>>(
                `/admin/workers/${encodeURIComponent(wId)}/verification`
              );
              const payload = vRes?.data as Record<string, unknown> | undefined;
              const verif = (
                payload?.data && typeof payload.data === 'object' ? payload.data : payload
              ) as Record<string, unknown> | undefined;
              if (!verif || typeof verif !== 'object' || !Array.isArray(verif.checks)) return;

              const byId = new Map<string, Record<string, unknown>>();
              const byType = new Map<string, Record<string, unknown>>();
              for (const vc of verif.checks as Array<Record<string, unknown>>) {
                if (vc?.checkId) byId.set(String(vc.checkId), vc);
                if (vc?.checkType) byType.set(String(vc.checkType).toUpperCase(), vc);
              }
              for (const row of rawItems) {
                const w = (row.worker || row.workerProfile || row.applicant) as Record<string, unknown> | undefined;
                const rwId = row.workerId || w?.id || row.userId;
                if (!rwId || String(rwId) !== wId) continue;
                const rowCheckId = row.checkId || (row.check as Record<string, unknown> | undefined)?.id;
                const match =
                  (rowCheckId ? byId.get(String(rowCheckId)) : undefined) ||
                  (row.checkType ? byType.get(String(row.checkType).toUpperCase()) : undefined);
                if (!match) continue;
                if (Array.isArray(match.history) && !Array.isArray(row.history)) row.history = match.history;
                if (match.recheckAt !== undefined && row.recheckAt === undefined) row.recheckAt = match.recheckAt;
                if (Array.isArray(match.documents) && !Array.isArray(row.documents)) row.documents = match.documents;
                if (verif.applicationStatus && !row.applicationStatus) row.applicationStatus = verif.applicationStatus;
                if (verif.level && !row.level) row.level = verif.level;
              }

              dossierChecksByWorkerId.set(wId, {
                checks: mapChecks(verif.checks),
                applicationStatus: verif.applicationStatus ? String(verif.applicationStatus).toUpperCase() : undefined,
                level: verif.level ? String(verif.level).toUpperCase() : undefined,
                signedOffAt: verif.signedOffAt ? String(verif.signedOffAt) : undefined,
                activatedAt: verif.activatedAt ? String(verif.activatedAt) : undefined,
              });
            } catch {
              // Gracefully keep queue-derived check data if detail endpoint is unavailable in tests
            }
          })
        );
      } else if (
        !filter?.status ||
        filter.status === 'ALL' ||
        filter.status === 'IN_REVIEW' ||
        filter.status === 'RECHECK_DUE' ||
        filter.status === 'PENDING_REVIEW'
      ) {
        await enrichInReviewChecksWithDossierHistory(rawItems);
      }

      // Optional worker category / phone enrichment from worker directory (started in parallel above)
      const workerEnrichment = await workerEnrichmentPromise;

      // Group checks by workerId to form consolidated application dossiers
      const workerGroups = new Map<string, {
        id: string;
        workerId: string;
        workerName: string;
        applicationId: string;
        category: string;
        locality: string;
        experienceYears?: number;
        experienceMonths?: number | null;
        phoneMasked: string;
        applicationSubmittedAt?: string;
        submissionTime: string;
        reviewerUserId?: string;
        assignedReviewer?: string;
        claimedAt?: string;
        level?: string;
        enriched?: WorkerEnrichmentInfo;
        checksMap: Record<string, VerificationCheck>;
        rawList: Record<string, unknown>[];
      }>();

      for (const raw of rawItems) {
        const worker = (raw.worker || raw.workerProfile || raw.applicant) as Record<string, unknown> | undefined;
        const reviewer = (raw.reviewer || raw.assignedTo || raw.assignedReviewer) as Record<string, unknown> | undefined;

        const rawWorkerId = raw.workerId || worker?.id || raw.userId;
        const workerId = rawWorkerId ? String(rawWorkerId) : (raw.id ? String(raw.id) : '');
        if (!workerId) continue;

        if (!workerGroups.has(workerId)) {
          const rawCheckId = raw.checkId || (raw.check as Record<string, unknown>)?.id;
          const checkId = rawCheckId ? String(rawCheckId) : undefined;
          let id = String(raw.id || '');
          if (!id || id === checkId || id.startsWith('chk-') || id.startsWith('check-')) {
            id = workerId;
          }
          const appRef = raw.applicationReference || (worker as Record<string, unknown>)?.applicationReference;
          const applicationId = appRef ? String(appRef) : (workerId || id);

          const enriched = workerEnrichment.get(workerId);

          const workerName = String(
            raw.workerName ||
            worker?.fullName ||
            worker?.name ||
            raw.fullName ||
            raw.applicantName ||
            ''
          ).trim() || 'Applicant Name Unavailable';

          const category = String(
            raw.category ||
            raw.serviceCategory ||
            raw.serviceType ||
            worker?.category ||
            worker?.primaryCategory ||
            enriched?.category ||
            'General'
          );

          const locality = String(
            raw.locality ||
            raw.area ||
            raw.city ||
            worker?.locality ||
            worker?.area ||
            worker?.city ||
            enriched?.locality ||
            'Hyderabad'
          );

          const { experienceYears, experienceMonths } = extractWorkerExperience([
            raw,
            worker,
            enriched as unknown as Record<string, unknown>,
          ]);

          const phoneMasked = String(
            raw.phoneMasked ||
            worker?.phoneMasked ||
            enriched?.phoneMasked ||
            (worker?.phone ? formatPhoneNumber(String(worker.phone)) : '')
          );

          const rawTimestamp = raw.applicationSubmittedAt || raw.submittedAt || raw.createdAt || raw.applicationDate || raw.submissionTime;
          const submissionTime = rawTimestamp ? String(rawTimestamp) : '';
          const applicationSubmittedAt = raw.applicationSubmittedAt ? String(raw.applicationSubmittedAt) : (rawTimestamp ? String(rawTimestamp) : undefined);

          const reviewerUserId = (raw.reviewerUserId || raw.reviewerId || reviewer?.id || reviewer?.userId)
            ? String(raw.reviewerUserId || raw.reviewerId || reviewer?.id || reviewer?.userId)
            : undefined;
          const claimedAt = (raw.claimedAt || raw.claimedTime || reviewer?.claimedAt || reviewer?.assignedAt)
            ? String(raw.claimedAt || raw.claimedTime || reviewer?.claimedAt || reviewer?.assignedAt)
            : undefined;
          const assignedReviewer = reviewerUserId ? `Reviewer (${reviewerUserId})` : undefined;

          const rawLevel = (raw.level ?? (raw.verification as Record<string, unknown>)?.level ?? enriched?.verificationLevel) as string | undefined;
          const level = rawLevel !== undefined ? String(rawLevel) : undefined;

          workerGroups.set(workerId, {
            id,
            workerId,
            workerName,
            applicationId,
            category,
            locality,
            experienceYears,
            experienceMonths,
            phoneMasked,
            applicationSubmittedAt,
            submissionTime,
            reviewerUserId,
            assignedReviewer,
            claimedAt,
            level,
            enriched,
            checksMap: {},
            rawList: [],
          });
        }

        const group = workerGroups.get(workerId)!;
        group.rawList.push(raw);

        if (raw.reviewerUserId && !group.reviewerUserId) {
          group.reviewerUserId = String(raw.reviewerUserId);
          group.assignedReviewer = `Reviewer (${group.reviewerUserId})`;
          if (raw.claimedAt) group.claimedAt = String(raw.claimedAt);
        }

        if (raw.checks && typeof raw.checks === 'object') {
          const mappedSubChecks = mapChecks(raw.checks);
          Object.entries(mappedSubChecks).forEach(([k, v]) => {
            if (v.id || v.status !== 'PENDING' || !group.checksMap[k]) {
              group.checksMap[k] = v;
            }
          });
        } else if (raw.checkType) {
          const singleMapped = mapChecks([raw]);
          Object.entries(singleMapped).forEach(([k, v]) => {
            if (v.id || v.status !== 'PENDING' || !group.checksMap[k]) {
              group.checksMap[k] = v;
            }
          });
        }
      }

      // Enrich ambiguous rejected workers via GET /admin/workers/{id}/verification when queue rows omit
      // terminal/rejectionCode and directory projection does not report REJECTED.
      const shouldInspectRejectedWorkers =
        filter?.status === 'REJECTED' ||
        (filter?.status as string) === 'CORRECTIONS' ||
        (filter?.status as string) === 'ACTION_REQUIRED';

      if (shouldInspectRejectedWorkers) {
        const ambiguousRejectedGroups = Array.from(workerGroups.values()).filter((g) => {
          const hasRejectedQueueRow = g.rawList.some((c) => String(c.status || '').toUpperCase() === 'REJECTED');
          if (!hasRejectedQueueRow) return false;
          const hasExplicitTerminalOrCode = g.rawList.some(
            (c) =>
              c.terminal !== undefined ||
              Boolean(c.rejectionCode) ||
              Boolean(c.rejectionCategory) ||
              String(c.applicationStatus || '').toUpperCase() === 'REJECTED'
          );
          const dirAppStatus = g.enriched?.applicationStatus?.toUpperCase();
          return !hasExplicitTerminalOrCode && dirAppStatus !== 'REJECTED';
        });

        if (ambiguousRejectedGroups.length > 0) {
          await Promise.all(
            ambiguousRejectedGroups.map(async (g) => {
              try {
                const vRes = await httpClient.get<Record<string, unknown>>(
                  `/admin/workers/${encodeURIComponent(g.workerId)}/verification`
                );
                const payload = vRes?.data as Record<string, unknown> | undefined;
                const verif = (payload?.data && typeof payload.data === 'object' ? payload.data : payload) as
                  | Record<string, unknown>
                  | undefined;
                if (!verif || typeof verif !== 'object') return;
                if (verif.applicationStatus && g.enriched) {
                  g.enriched.applicationStatus = String(verif.applicationStatus).toUpperCase();
                } else if (verif.applicationStatus) {
                  g.rawList.forEach((r) => {
                    if (!r.applicationStatus) r.applicationStatus = verif.applicationStatus;
                  });
                }
                if (verif.level && !g.level) {
                  g.level = String(verif.level).toUpperCase();
                }
                if (Array.isArray(verif.checks)) {
                  const enrichedByCheckId = new Map<string, Record<string, unknown>>();
                  const enrichedByType = new Map<string, Record<string, unknown>>();
                  for (const vc of verif.checks as Array<Record<string, unknown>>) {
                    if (vc?.checkId) enrichedByCheckId.set(String(vc.checkId), vc);
                    if (vc?.checkType) enrichedByType.set(String(vc.checkType).toUpperCase(), vc);
                  }
                  for (const rawRow of g.rawList) {
                    const match =
                      (rawRow.checkId ? enrichedByCheckId.get(String(rawRow.checkId)) : undefined) ||
                      (rawRow.checkType ? enrichedByType.get(String(rawRow.checkType).toUpperCase()) : undefined);
                    if (match) {
                      if (match.terminal !== undefined && rawRow.terminal === undefined) rawRow.terminal = match.terminal;
                      if (match.rejectionCode && !rawRow.rejectionCode) rawRow.rejectionCode = match.rejectionCode;
                      if (match.rejectionMessage && !rawRow.rejectionMessage) rawRow.rejectionMessage = match.rejectionMessage;
                      if (match.remarks && !rawRow.remarks) rawRow.remarks = match.remarks;
                    }
                  }
                  const mappedUpdated = mapChecks(verif.checks);
                  Object.entries(mappedUpdated).forEach(([k, v]) => {
                    g.checksMap[k] = v;
                  });
                }
              } catch {
                // Keep queue-derived data if detail fetch is mocked or unavailable
              }
            })
          );
        }
      }

      // Include workers marked REJECTED at application/worker level who may have zero queue check rows
      // Never inject unassigned/other-reviewer directory entries into My Reviews (assignedTo=me / reviewerId).
      const includeDirectoryRejected =
        filter?.assignedTo !== 'me' &&
        !filter?.reviewerId &&
        (!filter?.status ||
          filter.status === 'ALL' ||
          filter.status === 'REJECTED' ||
          (filter.status as string) === 'CORRECTIONS');

      if (includeDirectoryRejected) {
        workerEnrichment.forEach((info, wId) => {
          if (
            !workerGroups.has(wId) &&
            (info.applicationStatus === 'REJECTED' || info.verificationLevel === 'REJECTED')
          ) {
            workerGroups.set(wId, {
              id: wId,
              workerId: wId,
              workerName: info.workerName || 'Applicant Name Unavailable',
              applicationId: info.applicationReference || wId,
              category: info.category || 'General',
              locality: info.locality || 'Hyderabad',
              experienceYears: info.experienceYears,
              experienceMonths: info.experienceMonths,
              phoneMasked: info.phoneMasked || '',
              applicationSubmittedAt: info.submittedAt,
              submissionTime: info.submittedAt || '',
              level: info.verificationLevel,
              enriched: info,
              checksMap: {},
              rawList: [],
            });
          }
        });
      }

      const deduped: VerificationDossier[] = Array.from(workerGroups.values()).map((g) => {
        const rawChecks = g.rawList;
        const enriched = g.enriched;
        const dossierDetail = dossierChecksByWorkerId.get(g.workerId);
        if (dossierDetail) {
          Object.entries(dossierDetail.checks).forEach(([k, v]) => {
            if (v.id || v.status !== 'PENDING' || !g.checksMap[k]) {
              g.checksMap[k] = v;
            }
          });
        }

        const rawSignedOffAt = dossierDetail?.signedOffAt || rawChecks.find((c) => c.signedOffAt)?.signedOffAt;
        const rawActivatedAt = dossierDetail?.activatedAt || rawChecks.find((c) => c.activatedAt)?.activatedAt;
        const rawAppStatusVal = dossierDetail?.applicationStatus || rawChecks.find((c) => c.applicationStatus)?.applicationStatus;
        const derivedAppStatus =
          enriched?.applicationStatus ||
          (rawAppStatusVal ? String(rawAppStatusVal).toUpperCase() : undefined);
        const derivedSignedOffAt =
          enriched?.signedOffAt ||
          (rawSignedOffAt ? String(rawSignedOffAt) : undefined);
        const derivedActivatedAt =
          enriched?.activatedAt ||
          (rawActivatedAt ? String(rawActivatedAt) : undefined);

        const status = deriveCanonicalApplicationStatus({
          rawChecks,
          checksMap: g.checksMap,
          worker: enriched,
          level: dossierDetail?.level || g.level,
          signedOffAt: derivedSignedOffAt,
          activatedAt: derivedActivatedAt,
          applicationStatus: derivedAppStatus,
          isFullyVerified: enriched?.isFullyVerified,
        });

        let contractInconsistency: string | undefined = undefined;
        let hasContractInconsistency = false;

        const actionableRaw =
          rawChecks.find((c) => {
            const s = String(c.status || '').toUpperCase();
            return s === 'SUBMITTED';
          }) ||
          rawChecks.find((c) => {
            const s = String(c.status || '').toUpperCase();
            return s === 'PENDING' || s === 'PENDING_REVIEW';
          }) ||
          rawChecks.find((c) => {
            const s = String(c.status || '').toUpperCase();
            return s === 'IN_REVIEW' || s === 'IN_PROGRESS';
          }) ||
          rawChecks.find((c) => {
            const s = String(c.status || '').toUpperCase();
            return s !== '' && s !== 'APPROVED' && s !== 'REJECTED';
          });
        const rawCheckId = actionableRaw?.checkId || (actionableRaw?.check as Record<string, unknown>)?.id;
        const checkId = rawCheckId ? String(rawCheckId) : undefined;

        const queueSubmittedDocs: VerificationDocumentMetadata[] = [];
        const queueDocIds = new Set<string>();
        Object.values(g.checksMap).forEach((chk) => {
          if (Array.isArray(chk.documents)) {
            chk.documents.forEach((d) => {
              if (d.reviewable === true && d.available !== false && d.availability !== 'DISCARDED' && d.status !== 'PENDING_UPLOAD' && d.documentId && !queueDocIds.has(d.documentId)) {
                queueDocIds.add(d.documentId);
                queueSubmittedDocs.push({
                  ...d,
                  checkType: d.checkType || chk.type,
                  checkTitle: d.checkTitle || chk.title,
                  checkId: d.checkId || chk.id,
                });
              }
            });
          } else if (chk.documentMetadata?.documentId && chk.documentMetadata.reviewable === true && !queueDocIds.has(chk.documentMetadata.documentId)) {
            queueDocIds.add(chk.documentMetadata.documentId);
            queueSubmittedDocs.push({
              ...chk.documentMetadata,
              checkType: chk.type,
              checkTitle: chk.title,
              checkId: chk.id,
            });
          }
        });

        const queueRequiredRaw: string[] = [];
        rawChecks.forEach((rc) => {
          if (Array.isArray(rc.requiredChecks)) {
            (rc.requiredChecks as string[]).forEach((k) => {
              if (k) queueRequiredRaw.push(String(k));
            });
          }
          if (rc.required === true && rc.checkType) {
            queueRequiredRaw.push(String(rc.checkType));
          }
        });
        const queueRequiredChecks = resolveEffectiveRequiredCheckKeys({
          checks: g.checksMap,
          backendRequiredChecks: queueRequiredRaw,
          category: g.category,
          categories: enriched?.categories,
        });

        return {
          id: g.id,
          checkId,
          applicationId: g.applicationId,
          workerId: g.workerId,
          workerName: g.workerName,
          category: g.category,
          categories: enriched?.categories,
          skills: enriched?.skills,
          availability: enriched?.availability,
          availabilitySchedule: enriched?.availabilitySchedule,
          locality: g.locality,
          experienceYears: g.experienceYears,
          experienceMonths: g.experienceMonths,
          phoneMasked: g.phoneMasked,
          submissionTime: g.submissionTime,
          applicationSubmittedAt: g.applicationSubmittedAt,
          status,
          contractInconsistency,
          hasContractInconsistency,
          assignedReviewer: g.assignedReviewer,
          reviewerUserId: g.reviewerUserId,
          claimedAt: g.claimedAt,
          level: g.level || enriched?.verificationLevel,
          applicationStatus: derivedAppStatus,
          signedOffAt: derivedSignedOffAt,
          activatedAt: derivedActivatedAt,
          preCheckOtpVerified: true,
          checks: g.checksMap,
          submittedDocuments: queueSubmittedDocs,
          requiredChecks: queueRequiredChecks,
        };
      });

      let filtered = deduped;

      // Authoritative status filter: Corrections Required (ACTION_REQUIRED) vs Rejected (REJECTED)
      if (filter?.status === 'PENDING_REVIEW' || (filter?.status as string) === 'SUBMITTED') {
        filtered = filtered.filter((item) => item.status === 'PENDING_REVIEW');
      } else if (filter?.status === 'REJECTED') {
        filtered = filtered.filter((item) => item.status === 'REJECTED');
      } else if ((filter?.status as string) === 'CORRECTIONS' || (filter?.status as string) === 'ACTION_REQUIRED') {
        filtered = filtered.filter((item) => item.status === 'ACTION_REQUIRED');
      } else if (filter?.status && filter.status !== 'ALL') {
        filtered = filtered.filter((item) => item.status === filter.status);
      }

      // Filter by specific checkType when deep-linked from Dashboard (e.g. checkType=POLICE_CLEARANCE)
      if (filter?.checkType && filter.checkType !== 'ALL') {
        filtered = filtered.filter((item) => matchesCheckTypeDueFilter(item, filter.checkType));
      }

      // Filter by category if category was passed
      if (filter?.category && filter.category !== 'ALL') {
        const filterUuid = resolveCategoryId(filter.category);
        const normFilter = filter.category.toLowerCase().replace(/[\s_-]+/g, '');
        filtered = filtered.filter((item) => {
          if (!item.category) return false;
          const itemUuid = resolveCategoryId(item.category);
          if (filterUuid && itemUuid && filterUuid === itemUuid) return true;
          const normItem = item.category.toLowerCase().replace(/[\s_-]+/g, '');
          return normItem.includes(normFilter) || normFilter.includes(normItem);
        });
      }

      // Filter by searchTerm if passed (checks workerName, workerId, applicationId, locality)
      if (filter?.searchTerm) {
        const q = filter.searchTerm.toLowerCase().trim();
        filtered = filtered.filter(
          (item) =>
            (item.workerName || '').toLowerCase().includes(q) ||
            (item.workerId || '').toLowerCase().includes(q) ||
            (item.applicationId || '').toLowerCase().includes(q) ||
            (item.locality || '').toLowerCase().includes(q)
        );
      }

      // Order by real submission timestamp according to sortOrder (defaults to asc unless explicitly requested)
      const order = filter?.sortOrder === 'desc' ? 'desc' : 'asc';
      filtered.sort((a, b) => {
        const getTimestamp = (item: VerificationDossier) => {
          const t1 = item.submissionTime ? new Date(item.submissionTime).getTime() : NaN;
          if (!Number.isNaN(t1)) return t1;
          const t2 = item.applicationSubmittedAt ? new Date(item.applicationSubmittedAt).getTime() : NaN;
          if (!Number.isNaN(t2)) return t2;
          return NaN;
        };
        const parsedA = getTimestamp(a);
        const parsedB = getTimestamp(b);
        const timeA = !Number.isNaN(parsedA) ? parsedA : (order === 'asc' ? Infinity : -Infinity);
        const timeB = !Number.isNaN(parsedB) ? parsedB : (order === 'asc' ? Infinity : -Infinity);
        if (timeA !== timeB) {
          return order === 'asc' ? timeA - timeB : timeB - timeA;
        }
        return order === 'asc' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
      });

      // Consolidated application dossiers pagination (based on filtered application count)
      const totalCount = filtered.length;
      const totalPages = Math.ceil(totalCount / pageSize) || 1;
      const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

      return {
        items: paginated,
        totalCount,
        page,
        pageSize,
        totalPages,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getDossierById(workerId: string): Promise<VerificationDossier | null> {
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required to fetch verification dossier.');
    }
    const cleanWorkerId = workerId.trim();
    if (cleanWorkerId.startsWith('chk-') || cleanWorkerId.startsWith('check-')) {
      throw new ValidationError('Invalid workerId: checkId cannot be substituted for workerId.');
    }
    try {
      let resolvedWorkerId = cachedUserIdToWorkerId.get(cleanWorkerId) || cleanWorkerId;

      const fetchVerificationAndWorker = async (targetId: string) =>
        Promise.all([
          httpClient.get<{ success?: boolean; data?: Record<string, unknown> } | Record<string, unknown>>(
            `/admin/workers/${encodeURIComponent(targetId)}/verification`
          ),
          httpClient.get<{ success?: boolean; data?: Record<string, unknown> } | Record<string, unknown>>(
            `/admin/workers/${encodeURIComponent(targetId)}`
          ).catch(() => ({ data: undefined })),
          httpClient.get<{ success?: boolean; data?: Record<string, unknown> } | Record<string, unknown>>(
            `/admin/workers/${encodeURIComponent(targetId)}/availability`
          ).catch(() => ({ data: undefined })),
          httpClient.get<Array<Record<string, unknown>> | { data?: Array<Record<string, unknown>> }>(
            `/admin/workers/${encodeURIComponent(targetId)}/references`
          ).catch(() => ({ data: [] })),
        ]);

      let verifRes: { data: { success?: boolean; data?: Record<string, unknown> } | Record<string, unknown> };
      let workerRes: { data: { success?: boolean; data?: Record<string, unknown> } | Record<string, unknown> | undefined };
      let availRes: { data: { success?: boolean; data?: Record<string, unknown> } | Record<string, unknown> | undefined };
      let refsRes: { data: Array<Record<string, unknown>> | { data?: Array<Record<string, unknown>> } | undefined };

      try {
        [verifRes, workerRes, availRes, refsRes] = await fetchVerificationAndWorker(resolvedWorkerId);
      } catch (lookupErr) {
        const domainErr = mapHttpErrorToDomainError(lookupErr);
        // Notification payloads for WORKER_REGISTERED may pass userId instead of workerId.
        // If direct lookup returns 404, resolve canonical workerId from /admin/workers once.
        if (domainErr instanceof NotFoundError && resolvedWorkerId === cleanWorkerId) {
          const matchedWorker = await findRecordInPaginatedList('/admin/workers', cleanWorkerId).catch(() => null);
          const mappedId = matchedWorker?.id ? String(matchedWorker.id) : null;
          if (mappedId && mappedId !== cleanWorkerId) {
            cachedUserIdToWorkerId.set(cleanWorkerId, mappedId);
            resolvedWorkerId = mappedId;
            [verifRes, workerRes, availRes, refsRes] = await fetchVerificationAndWorker(resolvedWorkerId);
          } else {
            throw domainErr;
          }
        } else {
          throw domainErr;
        }
      }
      const raw = ((verifRes.data as Record<string, unknown>)?.data && typeof (verifRes.data as Record<string, unknown>).data === 'object'
        ? (verifRes.data as Record<string, unknown>).data
        : verifRes.data) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object') return null;

      const workerData = ((workerRes.data as Record<string, unknown>)?.data && typeof (workerRes.data as Record<string, unknown>).data === 'object'
        ? (workerRes.data as Record<string, unknown>).data
        : workerRes.data) as Record<string, unknown> | undefined;

      const availData = ((availRes.data as Record<string, unknown>)?.data && typeof (availRes.data as Record<string, unknown>).data === 'object'
        ? (availRes.data as Record<string, unknown>).data
        : availRes.data) as Record<string, unknown> | undefined;

      const worker = (raw.worker || raw.workerProfile || raw.applicant || workerData) as Record<string, unknown> | undefined;
      const reviewer = (raw.reviewer || raw.assignedTo || raw.assignedReviewer) as Record<string, unknown> | undefined;

      // Genuine workerId as application identity
      const returnedWorkerId = String(raw.workerId || worker?.id || workerData?.id || cleanWorkerId);
      const applicationId = String(raw.applicationId || workerData?.applicationId || returnedWorkerId);

      const workerName = String(
        raw.workerName ||
        worker?.fullName ||
        worker?.name ||
        workerData?.fullName ||
        workerData?.name ||
        raw.fullName ||
        raw.applicantName ||
        ''
      ).trim() || 'Applicant Name Unavailable';

      const rawSubmission = raw.applicationSubmittedAt || raw.submittedAt || raw.createdAt || raw.applicationDate || raw.submissionTime || workerData?.createdAt || workerData?.registeredAt;
      const submissionTime = rawSubmission ? String(rawSubmission) : '';
      const applicationSubmittedAt = raw.applicationSubmittedAt ? String(raw.applicationSubmittedAt) : (rawSubmission ? String(rawSubmission) : undefined);

      const rawCheckId = raw.checkId || (raw.check as Record<string, unknown>)?.id;
      const checkId = rawCheckId ? String(rawCheckId) : undefined;

      const reviewerUserId = (raw.reviewerUserId || raw.reviewerId || reviewer?.id || reviewer?.userId)
        ? String(raw.reviewerUserId || raw.reviewerId || reviewer?.id || reviewer?.userId)
        : undefined;
      const claimedAt = (raw.claimedAt || raw.claimedTime || reviewer?.claimedAt || reviewer?.assignedAt)
        ? String(raw.claimedAt || raw.claimedTime || reviewer?.claimedAt || reviewer?.assignedAt)
        : undefined;
      // Never fabricate reviewer profile names
      const assignedReviewer = reviewerUserId
        ? `Reviewer (${reviewerUserId})`
        : undefined;

      // Overall verification result from level / verificationLevel field
      const rawLevel =
        raw.level ??
        raw.verificationLevel ??
        (raw.verification as Record<string, unknown> | undefined)?.level ??
        (raw.verification as Record<string, unknown> | undefined)?.verificationLevel;
      const level =
        rawLevel !== undefined && rawLevel !== null && String(rawLevel).trim() !== ''
          ? String(rawLevel)
          : undefined;

      // Map checks first to verify individual check completeness
      const mappedChecks = mapChecks(raw.checks);

      // Extract required checks from backend response (AdminWorkerVerificationResponse.requiredChecks)
      const rawRequiredChecks: string[] = Array.isArray(raw.requiredChecks)
        ? (raw.requiredChecks as string[])
        : Array.isArray(raw.checks)
          ? (raw.checks as Array<{ checkType?: string; required?: boolean }>)
            .filter((c) => c.required && c.checkType)
            .map((c) => c.checkType as string)
          : [];

      const rawCategory = String(raw.category || raw.serviceCategory || worker?.category || workerData?.category || '');
      const extractedCatSkills = extractWorkerCategoriesAndSkills([workerData, worker, raw]);
      const categories = extractedCatSkills.categories.length > 0 ? extractedCatSkills.categories : undefined;
      const skills = extractedCatSkills.skills;
      const fallbackRawCategories = Array.isArray(workerData?.categories)
        ? workerData.categories.map((c) =>
          typeof c === 'object' && c !== null
            ? String((c as { name?: string; code?: string }).name || (c as { code?: string }).code || '')
            : String(c)
        )
        : undefined;

      // Enforce approved core verification checks plus backend and category-specific requirements
      const effectiveRequiredCheckKeys = resolveEffectiveRequiredCheckKeys({
        checks: mappedChecks,
        backendRequiredChecks: rawRequiredChecks,
        category: extractedCatSkills.category || rawCategory,
        categories: categories && categories.length > 0 ? categories : fallbackRawCategories,
      });

      const checkLabelMap: Record<string, string> = {
        IDENTITY: 'Identity Proof',
        ADDRESS: 'Address Proof',
        EMERGENCY_CONTACT: 'Emergency Contact',
        REFERENCE: 'Employer Reference',
        PREVIOUS_EMPLOYMENT: 'Employer Reference',
        POLICE_CLEARANCE: 'Police Certificate',
        POLICE_VERIFICATION: 'Police Certificate',
        SKILL_CERTIFICATE: 'Skill Certificate',
        LICENSE: 'Driving License',
      };

      const resolveMappedCheck = (key: string) => {
        const normKey = (
          key === 'PREVIOUS_EMPLOYMENT'
            ? 'REFERENCE'
            : key === 'POLICE_VERIFICATION'
              ? 'POLICE_CLEARANCE'
              : key
        ) as VerificationCheckType;
        return mappedChecks[normKey] || mappedChecks[key as VerificationCheckType];
      };

      const isCheckTypeApproved = (key: string): boolean => {
        return resolveMappedCheck(key)?.status === 'APPROVED';
      };

      const isCheckInPostApprovalRecheck = (key: string): boolean => {
        const chk = resolveMappedCheck(key);
        return Boolean(chk && (chk.status === 'RECHECK_DUE' || hasPriorReVerification(chk)));
      };

      const rawAppStatus = raw.applicationStatus ? String(raw.applicationStatus).toUpperCase() : undefined;
      const upperStatus = String(raw.status || '').toUpperCase();
      const upperLevel = level ? level.toUpperCase() : '';
      const hasFinalSignOff =
        Boolean(raw.signedOffAt) ||
        Boolean(raw.activatedAt) ||
        rawAppStatus === 'VERIFIED' ||
        rawAppStatus === 'ACTIVE' ||
        upperStatus === 'APPROVED' ||
        upperLevel === 'APPROVED' ||
        upperLevel === 'LEVEL_3';

      const checksToValidate =
        hasFinalSignOff && rawRequiredChecks.length > 0
          ? rawRequiredChecks
          : effectiveRequiredCheckKeys;

      const incompleteRequiredChecks = checksToValidate
        .filter((k) => !isCheckTypeApproved(k))
        .map((k) => checkLabelMap[k] || k);

      // Checks that already reached APPROVED prior to post-approval document re-verification
      // must not be reported as an unapproved initial-application contract inconsistency.
      const trulyIncompleteRequiredChecks = checksToValidate
        .filter((k) => !isCheckTypeApproved(k) && !(hasFinalSignOff && isCheckInPostApprovalRecheck(k)))
        .map((k) => checkLabelMap[k] || k);

      const allRequiredChecksApproved = incompleteRequiredChecks.length === 0;

      const checksList = Object.values(mappedChecks);
      const relevantChecksList = checksList.filter((c) => {
        const reqClass = classifyCheckRequirement(c.type, {
          check: c,
          backendRequiredChecks: rawRequiredChecks,
          category: extractedCatSkills.category || rawCategory,
          categories: categories && categories.length > 0 ? categories : fallbackRawCategories,
          trustExplicitRequiredChecksOnly: hasFinalSignOff && rawRequiredChecks.length > 0,
        });
        return reqClass !== 'NOT_APPLICABLE';
      });
      const hasTerminalRejection = checksList.some(
        (c) => c.status === 'REJECTED' && (c.terminal === true || isTerminalRejectionCode(c.rejectionCode || c.rejectionCategory))
      );
      const hasNonTerminalRejection = checksList.some(
        (c) => c.status === 'REJECTED' && !c.terminal && !isTerminalRejectionCode(c.rejectionCode || c.rejectionCategory)
      );
      const hasInReview = relevantChecksList.some((c) => c.status === 'IN_REVIEW');
      const hasSubmitted = relevantChecksList.some((c) => c.status === 'SUBMITTED');
      const hasRecheck = relevantChecksList.some((c) => c.status === 'RECHECK_DUE');

      let status: VerificationDossier['status'] = 'PENDING_REVIEW';
      let contractInconsistency: string | undefined = undefined;
      let hasContractInconsistency = false;

      const isInProgressAppStatus =
        rawAppStatus === 'UNDER_REVIEW' ||
        rawAppStatus === 'SUBMITTED' ||
        rawAppStatus === 'ACTION_REQUIRED' ||
        rawAppStatus === 'CORRECTIONS_REQUIRED';

      const backendClaimsApproved =
        hasFinalSignOff ||
        (!isInProgressAppStatus && (upperStatus === 'VERIFIED' || upperLevel === 'VERIFIED'));

      const rawChecksGiven = raw.checks !== undefined && raw.checks !== null &&
        (Array.isArray(raw.checks) ? raw.checks.length > 0 : Object.keys(raw.checks).length > 0);

      const isWorkerOnboardingDraft = workerData?.onboardingStatus === 'DRAFT';
      const hasConfirmedActiveLifecycle =
        !isWorkerOnboardingDraft &&
        !hasTerminalRejection &&
        !isInProgressAppStatus &&
        upperStatus !== 'REJECTED' &&
        upperLevel !== 'REJECTED' &&
        rawAppStatus !== 'REJECTED' &&
        rawAppStatus !== 'RECHECK_DUE' &&
        upperLevel !== 'RECHECK_DUE' &&
        Boolean(raw.activatedAt) &&
        (Boolean(raw.signedOffAt) || rawAppStatus === 'ACTIVE' || rawAppStatus === 'VERIFIED' || upperLevel === 'VERIFIED');

      if (rawChecksGiven) {
        if (hasTerminalRejection || upperStatus === 'REJECTED' || upperLevel === 'REJECTED' || rawAppStatus === 'REJECTED') {
          status = 'REJECTED';
        } else if (hasConfirmedActiveLifecycle) {
          // Already approved & commercially active worker: document-level re-verification
          // (or post-approval re-review of an individual check) never resets overall approval.
          status = 'APPROVED';
        } else if (backendClaimsApproved && trulyIncompleteRequiredChecks.length > 0) {
          hasContractInconsistency = true;
          contractInconsistency = `Contract Inconsistency: Backend reports application as ${level || raw.applicationStatus || 'VERIFIED'} / signed-off, but required KYC checks (${trulyIncompleteRequiredChecks.join(', ')}) remain incomplete. In compliance with SevaNest verification rules, full approval is withheld until all required checks are verified.`;
          status = hasNonTerminalRejection ? 'PENDING_REVIEW' : hasInReview ? 'IN_REVIEW' : hasRecheck ? 'RECHECK_DUE' : 'PENDING_REVIEW';
        } else if (allRequiredChecksApproved && hasFinalSignOff && !isInProgressAppStatus && !hasNonTerminalRejection) {
          if (isWorkerOnboardingDraft) {
            hasContractInconsistency = true;
            contractInconsistency = `Contract Inconsistency: Worker onboarding status is DRAFT, but verification level is reported as ${level || raw.applicationStatus || 'VERIFIED'}. Full approval requires completed onboarding.`;
            status = 'PENDING_REVIEW';
          } else {
            status = 'APPROVED';
          }
        } else if (hasInReview || upperStatus === 'IN_REVIEW' || upperLevel === 'IN_REVIEW' || rawAppStatus === 'UNDER_REVIEW') {
          status = 'IN_REVIEW';
        } else if (hasSubmitted) {
          status = 'PENDING_REVIEW';
        } else if (hasRecheck || upperStatus === 'RECHECK_DUE' || upperLevel === 'RECHECK_DUE') {
          status = 'RECHECK_DUE';
        } else if (hasNonTerminalRejection || rawAppStatus === 'ACTION_REQUIRED' || rawAppStatus === 'CORRECTIONS_REQUIRED') {
          status = 'ACTION_REQUIRED';
        } else if (allRequiredChecksApproved) {
          // Mandatory checks passed, but supervisor sign-off has not been completed on backend
          status = 'IN_REVIEW';
        } else {
          status = 'PENDING_REVIEW';
        }
      } else {
        if (hasTerminalRejection || upperStatus === 'REJECTED' || upperLevel === 'REJECTED' || rawAppStatus === 'REJECTED') {
          status = 'REJECTED';
        } else if (isWorkerOnboardingDraft) {
          hasContractInconsistency = true;
          contractInconsistency = `Contract Inconsistency: Worker onboarding status is DRAFT, but verification level is reported as ${level || raw.applicationStatus || 'VERIFIED'}. Full approval requires completed onboarding and verification.`;
          status = 'PENDING_REVIEW';
        } else if (backendClaimsApproved) {
          status = 'APPROVED';
        } else if (hasNonTerminalRejection || rawAppStatus === 'ACTION_REQUIRED' || rawAppStatus === 'CORRECTIONS_REQUIRED') {
          status = 'ACTION_REQUIRED';
        } else if (hasInReview || upperStatus === 'IN_REVIEW' || upperLevel === 'IN_REVIEW' || rawAppStatus === 'UNDER_REVIEW') {
          status = 'IN_REVIEW';
        } else if (hasRecheck || upperStatus === 'RECHECK_DUE' || upperLevel === 'RECHECK_DUE') {
          status = 'RECHECK_DUE';
        } else {
          status = 'PENDING_REVIEW';
        }
      }

      // Calculate authoritative derived application status strictly adhering to standard statuses:
      // DRAFT, SUBMITTED, UNDER_REVIEW, ACTION_REQUIRED, VERIFIED, ACTIVE, REJECTED
      let derivedApplicationStatus: string = 'DRAFT';
      if (hasTerminalRejection || upperStatus === 'REJECTED' || upperLevel === 'REJECTED' || rawAppStatus === 'REJECTED') {
        derivedApplicationStatus = 'REJECTED';
      } else if (rawAppStatus) {
        if (rawAppStatus === 'IN_REVIEW') {
          derivedApplicationStatus = 'UNDER_REVIEW';
        } else if (rawAppStatus === 'CORRECTIONS_REQUIRED') {
          derivedApplicationStatus = 'ACTION_REQUIRED';
        } else if (rawAppStatus === 'APPROVED') {
          derivedApplicationStatus = 'VERIFIED';
        } else {
          derivedApplicationStatus = rawAppStatus;
        }
      } else {
        if (hasNonTerminalRejection) {
          derivedApplicationStatus = 'ACTION_REQUIRED';
        } else if (allRequiredChecksApproved && (backendClaimsApproved || raw.signedOffAt)) {
          derivedApplicationStatus = raw.activatedAt ? 'ACTIVE' : 'VERIFIED';
        } else if (hasInReview) {
          derivedApplicationStatus = 'UNDER_REVIEW';
        } else if (hasSubmitted || status === 'PENDING_REVIEW') {
          derivedApplicationStatus = 'SUBMITTED';
        } else {
          derivedApplicationStatus = 'DRAFT';
        }
      }

      // Address mapping
      const rawAddress = (workerData?.address || raw.address) as Record<string, unknown> | undefined;
      const address = rawAddress ? {
        line1: rawAddress.line1 ? String(rawAddress.line1) : undefined,
        line2: rawAddress.line2 ? String(rawAddress.line2) : undefined,
        city: String(rawAddress.city || 'Hyderabad'),
        state: String(rawAddress.state || 'Telangana'),
        pincode: rawAddress.pincode ? String(rawAddress.pincode) : undefined,
        locality: String(rawAddress.locality || workerData?.locality || raw.locality || 'Hyderabad'),
      } : (workerData?.locality || raw.locality) ? {
        locality: String(workerData?.locality || raw.locality || 'Hyderabad'),
        city: 'Hyderabad',
        state: 'Telangana',
      } : undefined;

      const languages = Array.isArray(workerData?.languages)
        ? workerData.languages.map(String)
        : Array.isArray(raw.languages)
          ? (raw.languages as string[])
          : ['Hindi', 'Telugu'];

      const availabilitySchedule = parseWorkerAvailabilitySchedule([
        availData,
        workerData?.availabilitySchedule,
        workerData?.workerAvailability,
        workerData?.availability,
        raw.availabilitySchedule,
        raw.workerAvailability,
        raw.availability,
        worker?.availabilitySchedule,
        worker?.availability,
      ]);
      const availability = formatAvailabilitySummary(
        availabilitySchedule,
        workerData?.availability ?? raw.availability ?? worker?.availability
      );
      const expectedSalary = workerData?.expectedSalary || workerData?.expectedCompensation ? String(workerData.expectedSalary || workerData.expectedCompensation) : raw.expectedSalary ? String(raw.expectedSalary) : undefined;

      const rawEmergencyContact = (workerData?.emergencyContact || raw.emergencyContact) as Record<string, unknown> | null | undefined;
      const emergencyContactRel =
        rawEmergencyContact?.relationship ||
        rawEmergencyContact?.relationshipOrRole ||
        rawEmergencyContact?.relation;
      const emergencyContact: VerificationDossier['emergencyContact'] = rawEmergencyContact
        ? {
            name: rawEmergencyContact.name ? String(rawEmergencyContact.name) : undefined,
            relationship: emergencyContactRel ? String(emergencyContactRel) : undefined,
            relationshipOrRole: rawEmergencyContact.relationshipOrRole
              ? String(rawEmergencyContact.relationshipOrRole)
              : emergencyContactRel
                ? String(emergencyContactRel)
                : undefined,
            mobile: rawEmergencyContact.mobile ? String(rawEmergencyContact.mobile) : undefined,
            phone:
              rawEmergencyContact.phone || rawEmergencyContact.mobile
                ? String(rawEmergencyContact.phone || rawEmergencyContact.mobile)
                : undefined,
            phoneMasked: rawEmergencyContact.phoneMasked ? String(rawEmergencyContact.phoneMasked) : undefined,
            alternatePhone:
              rawEmergencyContact.alternatePhone || rawEmergencyContact.alternateMobile
                ? String(rawEmergencyContact.alternatePhone || rawEmergencyContact.alternateMobile)
                : undefined,
            alternateMobile:
              rawEmergencyContact.alternateMobile || rawEmergencyContact.alternatePhone
                ? String(rawEmergencyContact.alternateMobile || rawEmergencyContact.alternatePhone)
                : undefined,
            callNotes: rawEmergencyContact.callNotes ? String(rawEmergencyContact.callNotes) : undefined,
          }
        : undefined;
      const hasEmergencyContact =
        typeof workerData?.hasEmergencyContact === 'boolean'
          ? workerData.hasEmergencyContact
          : typeof raw.hasEmergencyContact === 'boolean'
            ? raw.hasEmergencyContact
            : Boolean(emergencyContact?.name || emergencyContact?.mobile || emergencyContact?.phone || emergencyContact?.phoneMasked);

      const rawRefsCandidate = Array.isArray(refsRes?.data)
        ? refsRes.data
        : refsRes?.data && typeof refsRes.data === 'object' && Array.isArray((refsRes.data as { data?: unknown[] }).data)
          ? (refsRes.data as { data: Record<string, unknown>[] }).data
          : Array.isArray(workerData?.references)
            ? (workerData.references as Record<string, unknown>[])
            : Array.isArray(raw.references)
              ? (raw.references as Record<string, unknown>[])
              : [];
      const parsedReferences: NonNullable<VerificationDossier['references']> = rawRefsCandidate
        .filter((r) => r && typeof r === 'object' && (r.name || r.mobile))
        .map((r) => ({
          id: r.id ? String(r.id) : undefined,
          name: String(r.name || ''),
          mobile: String(r.mobile || ''),
          relationship: r.relationship ? String(r.relationship) : null,
        }));

      const rawPrevEmp = (workerData?.previousEmployer || workerData?.employerReference || raw.previousEmployer || raw.employerReference) as Record<string, unknown> | null | undefined;
      const prevEmpMobile = rawPrevEmp?.mobile ? String(rawPrevEmp.mobile) : undefined;
      const prevEmpPhone = rawPrevEmp?.phone ? String(rawPrevEmp.phone) : undefined;
      const prevEmpRole =
        rawPrevEmp?.role || rawPrevEmp?.relationship || rawPrevEmp?.relationshipOrRole
          ? String(rawPrevEmp.role || rawPrevEmp.relationship || rawPrevEmp.relationshipOrRole)
          : undefined;
      const previousEmployer: VerificationDossier['previousEmployer'] =
        rawPrevEmp && typeof rawPrevEmp === 'object'
          ? {
              name: rawPrevEmp.name ? String(rawPrevEmp.name) : undefined,
              mobile: prevEmpMobile,
              phone: prevEmpPhone || prevEmpMobile,
              phoneMasked: rawPrevEmp.phoneMasked ? String(rawPrevEmp.phoneMasked) : undefined,
              role: prevEmpRole,
              relationship: rawPrevEmp.relationship ? String(rawPrevEmp.relationship) : prevEmpRole,
              relationshipOrRole: rawPrevEmp.relationshipOrRole
                ? String(rawPrevEmp.relationshipOrRole)
                : prevEmpRole,
              period: rawPrevEmp.period ? String(rawPrevEmp.period) : undefined,
              feedback: rawPrevEmp.feedback ? String(rawPrevEmp.feedback) : undefined,
            }
          : undefined;
      const resolvedDemographics = extractWorkerDemographics([
        workerData,
        workerData?.profile as Record<string, unknown> | undefined,
        workerData?.user as Record<string, unknown> | undefined,
        worker,
        raw,
      ]);

      // Extract profile photo information if exposed by backend
      const {
        photoUrl: rawPhotoUrl,
        photo: photoObj,
        hasProfilePhoto,
      } = extractWorkerProfilePhoto([
        workerData,
        raw,
        worker as Record<string, unknown> | undefined,
      ]);

      // (mappedChecks already mapped above)

      // Collect all submitted documents across checks
      const submittedDocuments: VerificationDocumentMetadata[] = [];
      const seenDocIds = new Set<string>();

      // 1. Collect from mapped checks (only reviewable === true, never discarded or unuploaded)
      Object.values(mappedChecks).forEach((chk) => {
        if (Array.isArray(chk.documents)) {
          chk.documents.forEach((d) => {
            const isDiscarded =
              d.available === false ||
              d.availability === 'DISCARDED' ||
              d.availability === 'NOT_UPLOADED' ||
              d.status === 'PENDING_UPLOAD';
            if (d.reviewable === true && !isDiscarded && d.documentId && !seenDocIds.has(d.documentId)) {
              seenDocIds.add(d.documentId);
              submittedDocuments.push({
                ...d,
                documentTypeName: getDocumentTypeDisplayName(d.documentTypeName || d.checkType || chk.type),
                checkType: d.checkType || chk.type,
                checkTitle: getDocumentTypeDisplayName(d.checkTitle || chk.title || chk.type),
                checkId: d.checkId || chk.id,
              });
            }
          });
        } else if (chk.documentMetadata?.documentId && chk.documentMetadata.reviewable === true && !seenDocIds.has(chk.documentMetadata.documentId)) {
          seenDocIds.add(chk.documentMetadata.documentId);
          submittedDocuments.push({
            ...chk.documentMetadata,
            documentTypeName: getDocumentTypeDisplayName(chk.documentMetadata.documentTypeName || chk.type),
            checkType: chk.type,
            checkTitle: getDocumentTypeDisplayName(chk.title || chk.type),
            checkId: chk.id,
          });
        }
      });

      // 2. Also inspect raw.checks for any additional document types (e.g. SKILL_CERTIFICATE, LICENSE)
      const rawChecksList = Array.isArray(raw.checks)
        ? (raw.checks as Record<string, unknown>[])
        : Array.isArray((raw.verification as Record<string, unknown>)?.checks)
          ? ((raw.verification as Record<string, unknown>).checks as Record<string, unknown>[])
          : [];

      rawChecksList.forEach((rawChk) => {
        if (Array.isArray(rawChk.documents)) {
          rawChk.documents.forEach((docItem) => {
            if (docItem && typeof docItem === 'object') {
              const docObj = docItem as Record<string, unknown>;
              const docId = String(docObj.documentId || docObj.id || '').trim();
              const isDiscarded =
                docObj.available === false ||
                docObj.availability === 'DISCARDED' ||
                docObj.availability === 'NOT_UPLOADED' ||
                docObj.status === 'PENDING_UPLOAD';
              const isReviewable = docObj.reviewable === true;
              if (docId && isReviewable && !isDiscarded && !seenDocIds.has(docId)) {
                seenDocIds.add(docId);
                const rawType = String(rawChk.checkType || rawChk.type || docObj.documentType || 'DOCUMENT');
                const resolvedPolicyCheckType =
                  normalizeCheckType(rawType) ||
                  resolveDocumentPolicyCheckType({
                    checkType: rawType,
                    documentType: docObj.documentType ? String(docObj.documentType) : undefined,
                    documentTypeName: docObj.documentTypeName ? String(docObj.documentTypeName) : undefined,
                    checkTitle: rawChk.title ? String(rawChk.title) : undefined,
                  });
                submittedDocuments.push({
                  id: docId,
                  documentId: docId,
                  docNumberMasked: String(rawChk.maskedDocumentNumber || docObj.documentNumber || docObj.docNumberMasked || ''),
                  nameOnDoc: String(docObj.nameOnDoc || docObj.name || ''),
                  issueDate: docObj.issueDate ? String(docObj.issueDate) : undefined,
                  expiryDate: rawChk.documentExpiresOn ? String(rawChk.documentExpiresOn) : (docObj.expiryDate ? String(docObj.expiryDate) : undefined),
                  documentTypeName: getDocumentTypeDisplayName(String(docObj.documentTypeName || docObj.documentType || rawType)),
                  contentType: docObj.contentType ? String(docObj.contentType) : (docObj.mimeType ? String(docObj.mimeType) : undefined),
                  mimeType: docObj.mimeType ? String(docObj.mimeType) : (docObj.contentType ? String(docObj.contentType) : undefined),
                  sizeBytes: typeof docObj.sizeBytes === 'number' ? docObj.sizeBytes : undefined,
                  status: docObj.status ? String(docObj.status) : undefined,
                  availability: docObj.availability ? String(docObj.availability) : undefined,
                  available: true,
                  reviewable: true,
                  checkType: resolvedPolicyCheckType,
                  checkTitle: getDocumentTypeDisplayName(String(rawChk.title || rawType)),
                  checkId: rawChk.checkId ? String(rawChk.checkId) : (rawChk.id ? String(rawChk.id) : undefined),
                  submittedAt: docObj.submittedAt
                    ? String(docObj.submittedAt)
                    : docObj.createdAt
                      ? String(docObj.createdAt)
                      : docObj.uploadedAt
                        ? String(docObj.uploadedAt)
                        : undefined,
                });
              }
            }
          });
        }
      });

      const dedupedSubmittedDocuments = deduplicateSubmittedDocuments(submittedDocuments);
      const { experienceYears, experienceMonths } = extractWorkerExperience([raw, worker, workerData]);
      if (returnedWorkerId && workerData) {
        setWorkerExperience(returnedWorkerId, experienceMonths);
      }

      const preCheckOtpVerified = Boolean(raw.preCheckOtpVerified ?? true);
      const rawOtpTimestamp =
        raw.preCheckOtpVerifiedAt ||
        raw.phoneOtpVerifiedAt ||
        raw.otpVerifiedAt ||
        raw.phoneVerifiedAt ||
        workerData?.phoneOtpVerifiedAt ||
        workerData?.otpVerifiedAt ||
        workerData?.phoneVerifiedAt ||
        worker?.phoneVerifiedAt;
      const preCheckOtpVerifiedAt = rawOtpTimestamp ? String(rawOtpTimestamp) : undefined;
      const approvedOpsCount = checksToValidate.filter((k) => isCheckTypeApproved(k)).length;
      const isRejectedApplication =
        rawAppStatus === 'REJECTED' ||
        upperStatus === 'REJECTED' ||
        upperLevel === 'REJECTED' ||
        hasTerminalRejection;
      const effectiveLevel =
        ((!rawChecksGiven && !isWorkerOnboardingDraft && !isRejectedApplication && backendClaimsApproved) ||
          (hasFinalSignOff && allRequiredChecksApproved)) &&
          level
          ? level
          : deriveEffectiveKycLevel({
            backendLevel: level,
            allMandatoryPassed: preCheckOtpVerified && allRequiredChecksApproved,
            hasRejectedCheck: hasTerminalRejection || hasNonTerminalRejection,
            isApplicationRejected: isRejectedApplication,
            allSubmittedChecksRejected:
              (hasTerminalRejection || hasNonTerminalRejection) &&
              !hasInReview &&
              !hasSubmitted &&
              !hasRecheck &&
              approvedOpsCount === 0,
            approvedChecksCount: approvedOpsCount + (preCheckOtpVerified ? 1 : 0),
            hasInReviewOrSubmitted: hasInReview || hasSubmitted || hasRecheck,
            isPostApprovalActiveLifecycle: hasConfirmedActiveLifecycle,
          });

      const rawAppRejectionObj =
        raw.applicationRejection && typeof raw.applicationRejection === 'object'
          ? (raw.applicationRejection as Record<string, unknown>)
          : undefined;

      const parsedApplicationRejection = rawAppRejectionObj
        ? {
          rejectedAt: rawAppRejectionObj.rejectedAt ? String(rawAppRejectionObj.rejectedAt) : undefined,
          rejectedBy: rawAppRejectionObj.rejectedBy ? String(rawAppRejectionObj.rejectedBy) : undefined,
          reasonCode: rawAppRejectionObj.reasonCode
            ? String(rawAppRejectionObj.reasonCode)
            : rawAppRejectionObj.category
              ? String(rawAppRejectionObj.category)
              : undefined,
          category: rawAppRejectionObj.category ? String(rawAppRejectionObj.category) : undefined,
          reason: rawAppRejectionObj.reason
            ? String(rawAppRejectionObj.reason)
            : rawAppRejectionObj.remarks
              ? String(rawAppRejectionObj.remarks)
              : undefined,
        }
        : null;

      const parsedRejectionHistory: NonNullable<VerificationDossier['rejectionHistory']> = Array.isArray(raw.rejectionHistory)
        ? (raw.rejectionHistory as Array<Record<string, unknown>>).map((r) => ({
          rejectedAt: String(r.rejectedAt || r.createdAt || ''),
          rejectedBy: r.rejectedBy ? String(r.rejectedBy) : undefined,
          reasonCode: r.reasonCode ? String(r.reasonCode) : r.category ? String(r.category) : undefined,
          remarks: r.remarks ? String(r.remarks) : r.reason ? String(r.reason) : undefined,
          terminal: typeof r.terminal === 'boolean' ? r.terminal : undefined,
        }))
        : [];

      if (parsedApplicationRejection && parsedRejectionHistory.length === 0) {
        parsedRejectionHistory.push({
          rejectedAt: parsedApplicationRejection.rejectedAt || new Date().toISOString(),
          rejectedBy: parsedApplicationRejection.rejectedBy,
          reasonCode: parsedApplicationRejection.reasonCode || parsedApplicationRejection.category || 'APPLICATION_REJECTED',
          remarks: parsedApplicationRejection.reason,
          terminal: hasTerminalRejection,
        });
      } else if (isRejectedApplication && parsedRejectionHistory.length === 0) {
        const rejectedChecksList = checksList.filter((c) => c.status === 'REJECTED');
        rejectedChecksList.forEach((rc) => {
          parsedRejectionHistory.push({
            rejectedAt: rc.decidedAt || rc.verifiedAt || new Date().toISOString(),
            rejectedBy: rc.verifiedBy,
            reasonCode: String(rc.rejectionCode || rc.rejectionCategory || 'REJECTED'),
            remarks: rc.rejectionRemarks || rc.rejectionMessage,
            terminal: rc.terminal,
          });
        });
      }

      const parsedReconsiderationHistory: VerificationDossier['reconsiderationHistory'] = Array.isArray(raw.reconsiderationHistory)
        ? (raw.reconsiderationHistory as Array<Record<string, unknown>>).map((r) => ({
          reconsideredAt: String(r.reconsideredAt || r.createdAt || ''),
          reconsideredBy: r.reconsideredBy ? String(r.reconsideredBy) : undefined,
          remarks: String(r.remarks || r.reason || ''),
        }))
        : undefined;

      const parsedApprovalHistory: VerificationDossier['approvalHistory'] = Array.isArray(raw.approvalHistory)
        ? (raw.approvalHistory as Array<Record<string, unknown>>).map((a) => ({
          approvedAt: String(a.approvedAt || a.createdAt || ''),
          approvedBy: a.approvedBy ? String(a.approvedBy) : undefined,
          remarks: a.remarks ? String(a.remarks) : undefined,
        }))
        : undefined;

      const resolvedOverallRemarks =
        (raw.overallRemarks ? String(raw.overallRemarks) : undefined) ||
        parsedApplicationRejection?.reason ||
        (parsedRejectionHistory.length > 0 ? parsedRejectionHistory[parsedRejectionHistory.length - 1]?.remarks : undefined);

      return {
        id: returnedWorkerId,
        checkId,
        applicationId,
        workerId: returnedWorkerId,
        workerName,
        hasProfilePhoto,
        photoUrl: rawPhotoUrl,
        photo: photoObj,
        category: extractedCatSkills.category || String(raw.category || raw.serviceCategory || worker?.category || workerData?.category || 'General'),
        locality: String(raw.locality || raw.area || worker?.locality || workerData?.locality || 'Hyderabad'),
        experienceYears,
        experienceMonths,
        phoneMasked: String(raw.phone || workerData?.phone || worker?.phone || raw.phoneMasked || worker?.phoneMasked || workerData?.phoneMasked || ''),
        phone: (workerData?.phone || raw.phone || worker?.phone || workerData?.mobile || raw.mobile || workerData?.mobileNumber || raw.mobileNumber)
          ? String(workerData?.phone || raw.phone || worker?.phone || workerData?.mobile || raw.mobile || workerData?.mobileNumber || raw.mobileNumber)
          : undefined,
        dateOfBirth: resolvedDemographics.dateOfBirth,
        gender: resolvedDemographics.gender,
        submissionTime,
        applicationSubmittedAt,
        status,
        contractInconsistency,
        hasContractInconsistency,
        assignedReviewer,
        reviewerUserId,
        claimedAt,
        level: effectiveLevel,
        preCheckOtpVerified,
        preCheckOtpVerifiedAt,
        checks: mappedChecks,
        submittedDocuments: dedupedSubmittedDocuments,
        overallRemarks: resolvedOverallRemarks,
        address,
        languages,
        categories,
        skills,
        availability,
        availabilitySchedule,
        expectedSalary,
        hasEmergencyContact,
        emergencyContact,
        previousEmployer,
        references: parsedReferences.length > 0 ? parsedReferences : undefined,
        accountStatus: (workerData?.status as 'ACTIVE' | 'SUSPENDED') || 'ACTIVE',
        applicationStatus: derivedApplicationStatus as VerificationDossier['applicationStatus'],
        activatedAt: raw.activatedAt ? String(raw.activatedAt) : undefined,
        signedOffAt: raw.signedOffAt ? String(raw.signedOffAt) : undefined,
        signedOffBy: raw.signedOffBy ? String(raw.signedOffBy) : undefined,
        requiredChecks: checksToValidate,
        applicationRejection: parsedApplicationRejection,
        rejectionHistory: parsedRejectionHistory.length > 0 ? parsedRejectionHistory : undefined,
        reconsiderationHistory: parsedReconsiderationHistory,
        approvalHistory: parsedApprovalHistory,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async claimCheck(checkId: string): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'claim verification review'
    );
    if (
      !checkId ||
      typeof checkId !== 'string' ||
      checkId.trim() === '' ||
      checkId.startsWith('W-') ||
      checkId.startsWith('wrk-') ||
      checkId.startsWith('VQ-') ||
      checkId.startsWith('APP-') ||
      checkId.startsWith('usr-')
    ) {
      throw new ValidationError('A valid verification check UUID from the backend is required to start review. Worker or dossier IDs cannot be used.');
    }
    const cleanCheckId = checkId.trim();
    try {
      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/start-review`);
      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;
      return resData;
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async claimDossier(_dossierId: string, checkId?: string): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'claim verification dossier'
    );
    if (
      !checkId ||
      typeof checkId !== 'string' ||
      checkId.trim() === '' ||
      checkId.startsWith('W-') ||
      checkId.startsWith('wrk-') ||
      checkId.startsWith('VQ-') ||
      checkId.startsWith('APP-') ||
      checkId.startsWith('usr-')
    ) {
      throw new ValidationError('Claiming requires a valid verification checkId from backend data. Dossier, worker, or synthetic IDs cannot be used.');
    }
    await this.claimCheck(checkId);
  }

  async approveCheck(
    checkId: string,
    _checkType?: VerificationCheckType,
    notes?: string,
    metadata?: { referenceNumber?: string; documentNumber?: string; expiresOn?: string; callNotes?: string; recheckAt?: string }
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'approve verification checks'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for approval.');
    }
    const cleanCheckId = checkId.trim();
    if (
      cleanCheckId.startsWith('W-') ||
      cleanCheckId.startsWith('wrk-') ||
      cleanCheckId.startsWith('APP-') ||
      cleanCheckId.startsWith('usr-') ||
      cleanCheckId.startsWith('VQ-')
    ) {
      throw new ValidationError('Invalid checkId: worker ID, dossier ID, or synthetic check ID cannot be substituted for genuine checkId.');
    }
    try {
      if (
        (_checkType === 'REFERENCE' || _checkType === 'PREVIOUS_EMPLOYMENT') &&
        metadata?.callNotes !== undefined
      ) {
        const callNotesError = validateEmployerReferenceCallNotes(metadata.callNotes);
        if (callNotesError) {
          throw new ValidationError(callNotesError);
        }
      }
      if (
        (_checkType === 'POLICE_CLEARANCE' || _checkType === 'POLICE_VERIFICATION') &&
        (metadata?.referenceNumber !== undefined || metadata?.documentNumber !== undefined)
      ) {
        const refError = validatePoliceClearanceReferenceNumber(
          metadata.referenceNumber ?? metadata.documentNumber ?? ''
        );
        if (refError) {
          throw new ValidationError(refError);
        }
      }
      // Build payload strictly adhering to ApproveCheckDto: { remarks?: string, recheckAt?: string }
      const trimmedNotes = typeof notes === 'string' && notes.trim() !== ''
        ? notes.trim().slice(0, 1000)
        : 'Verified and approved by Verification Executive';

      const payload: { remarks: string; recheckAt?: string } = {
        remarks: trimmedNotes,
      };

      // Handle recheck date if provided (format must be YYYY-MM-DD date string)
      const rawRecheck = metadata?.recheckAt || (metadata?.expiresOn && /^\d{4}-\d{2}-\d{2}$/.test(metadata.expiresOn) ? metadata.expiresOn : undefined);
      if (rawRecheck && typeof rawRecheck === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawRecheck.trim())) {
        payload.recheckAt = rawRecheck.trim();
      }

      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(
        `/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/approve`,
        payload
      );

      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;

      clearWorkerEnrichmentCache();
      return resData;
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async rejectCheck(
    checkId: string,
    _checkType?: VerificationCheckType,
    category?: RejectionReasonCategory,
    remarks?: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'reject verification checks'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for rejection.');
    }
    const cleanCheckId = checkId.trim();
    if (
      cleanCheckId.startsWith('W-') ||
      cleanCheckId.startsWith('wrk-') ||
      cleanCheckId.startsWith('APP-') ||
      cleanCheckId.startsWith('usr-') ||
      cleanCheckId.startsWith('VQ-')
    ) {
      throw new ValidationError('Invalid checkId: worker ID or dossier ID cannot be substituted for checkId.');
    }
    try {
      const validBackendCodes = [
        'BLURRY_IMAGE',
        'DOCUMENT_EXPIRED',
        'NAME_MISMATCH',
        'INCOMPLETE_DOCUMENT',
        'INVALID_DOCUMENT_TYPE',
        'SUSPECTED_TAMPERING',
        'UNVERIFIABLE_REFERENCE',
        'CRIMINAL_RECORD_DISQUALIFIED',
        'OTHER',
      ];

      let reasonCode = 'OTHER';
      if (category) {
        if (validBackendCodes.includes(category)) {
          reasonCode = category;
        } else if (category === 'TAMPERED_DOC') {
          reasonCode = 'SUSPECTED_TAMPERING';
        } else if (category === 'EXPIRED_DOC') {
          reasonCode = 'DOCUMENT_EXPIRED';
        } else if (category === 'REFERENCE_UNREACHABLE' || category === 'REFERENCE_NEGATIVE') {
          reasonCode = 'UNVERIFIABLE_REFERENCE';
        } else if (category === 'ADDRESS_UNVERIFIABLE') {
          reasonCode = 'INCOMPLETE_DOCUMENT';
        }
      }

      const cleanRemarks = remarks?.trim();
      if (reasonCode === 'OTHER' && (!cleanRemarks || cleanRemarks === '')) {
        throw new ValidationError(
          'Mandatory remarks explanation is required when selecting rejection reason OTHER.',
          undefined,
          undefined,
          'REMARKS_REQUIRED'
        );
      }

      const payload: { reasonCode: string; remarks?: string } = {
        reasonCode,
      };

      if (cleanRemarks) {
        payload.remarks = cleanRemarks.slice(0, 1000);
      }

      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/reject`, payload);
      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;
      clearWorkerEnrichmentCache();
      return resData;
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async releaseReview(checkId: string): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_REASSIGN],
      'release verification review'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required to release review.');
    }
    const cleanCheckId = checkId.trim();
    try {
      await httpClient.post(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/release-review`);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async reassignReview(checkId: string, reviewerUserId: string, reason?: string): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_REASSIGN, PERMISSIONS.VERIFICATION_DECIDE],
      'reassign verification review'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for reassignment.');
    }
    if (!reviewerUserId || typeof reviewerUserId !== 'string' || reviewerUserId.trim() === '') {
      throw new ValidationError('A valid reviewerUserId is required for reassignment.');
    }
    const cleanCheckId = checkId.trim();
    try {
      await httpClient.post(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/reassign-review`, {
        reviewerUserId: reviewerUserId.trim(),
        ...(reason && reason.trim() ? { reason: reason.trim().slice(0, 500) } : {}),
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async addCheckNote(checkId: string, note: string, kind: 'CALL' | 'REVIEW' = 'REVIEW'): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'add verification check notes'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required to add notes.');
    }
    if (!note || typeof note !== 'string' || note.trim() === '') {
      throw new ValidationError('Note content cannot be empty.');
    }
    if (kind === 'CALL') {
      const callNotesError = validateEmployerReferenceCallNotes(note);
      if (callNotesError) {
        throw new ValidationError(callNotesError);
      }
    }
    const cleanCheckId = checkId.trim();
    try {
      await httpClient.post(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/notes`, {
        kind,
        body: note.trim().slice(0, 2000),
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateDocumentDetails(checkId: string, details: { documentNumber?: string; referenceNumber?: string; expiresOn?: string }): Promise<void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'update verification document details'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required to update document details.');
    }
    const cleanCheckId = checkId.trim();
    const payload: { documentNumber?: string; expiresOn?: string } = {};
    const rawDocNum = details.documentNumber ?? details.referenceNumber;
    if (rawDocNum !== undefined) {
      const refError = validatePoliceClearanceReferenceNumber(rawDocNum);
      if (refError) {
        throw new ValidationError(refError);
      }
      payload.documentNumber = normalizePoliceClearanceReferenceNumber(rawDocNum);
    }
    if (details.expiresOn && details.expiresOn.trim() !== '') {
      payload.expiresOn = details.expiresOn.trim();
    }
    if (!payload.documentNumber && !payload.expiresOn) {
      throw new ValidationError('Provide a valid document number and/or future expiration date.');
    }
    try {
      await httpClient.put(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/document-details`, payload);
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async requestReVerification(
    checkId: string,
    _checkTypes?: VerificationCheckType[],
    instructions?: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.VERIFICATION_REVIEW],
      'request check re-verification'
    );
    if (!checkId || typeof checkId !== 'string' || checkId.trim() === '') {
      throw new ValidationError('A valid verification checkId is required for re-verification.');
    }
    const cleanCheckId = checkId.trim();
    if (
      cleanCheckId.startsWith('W-') ||
      cleanCheckId.startsWith('wrk-') ||
      cleanCheckId.startsWith('APP-') ||
      cleanCheckId.startsWith('usr-') ||
      cleanCheckId.startsWith('VQ-')
    ) {
      throw new ValidationError('Invalid checkId: worker ID or dossier ID cannot be substituted for checkId.');
    }
    const cleanRemarks = instructions?.trim();
    if (!cleanRemarks) {
      throw new ValidationError('Mandatory reason / instructions are required to request re-verification.');
    }
    try {
      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/verification/checks/${encodeURIComponent(cleanCheckId)}/recheck`, {
        remarks: cleanRemarks,
      });
      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;
      clearWorkerEnrichmentCache();
      return resData;
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getSignedDocumentUrl(
    workerId: string,
    checkType: VerificationCheckType,
    documentId?: string
  ): Promise<{ signedUrl: string; url?: string; mimeType?: string; expiresAt: string; expiresInSeconds?: number }> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_DOCUMENT_VIEW, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_DECIDE],
      'view restricted verification documents'
    );
    if (!documentId || typeof documentId !== 'string' || documentId.trim() === '') {
      throw new ValidationError(
        'A valid, non-empty backend documentId is required to request a signed document URL. Substitution with dossierId or workerId is prohibited.'
      );
    }

    const cleanDocId = documentId.trim();

    // Guard against substitution of workerId, checkType, or queue IDs
    if (workerId && cleanDocId === workerId.trim()) {
      throw new ValidationError(
        'Invalid documentId: documentId matches dossierId or workerId. Dossier ID substitution is prohibited.'
      );
    }
    if (cleanDocId.toUpperCase() === checkType) {
      throw new ValidationError(
        'Invalid documentId: checkType cannot be substituted for documentId.'
      );
    }
    if (
      (cleanDocId.startsWith('VQ-') && !cleanDocId.includes('doc')) ||
      (cleanDocId.startsWith('APP-') && !cleanDocId.includes('doc')) ||
      (workerId && cleanDocId === workerId.trim())
    ) {
      throw new ValidationError(
        'Invalid documentId: dossier or application identifier cannot be substituted for documentId.'
      );
    }

    try {
      const res = await httpClient.get<{
        success?: boolean;
        data?: { url?: string; signedUrl?: string; mimeType?: string; expiresAt?: string; expiresInSeconds?: number };
        url?: string;
        signedUrl?: string;
        mimeType?: string;
        expiresAt?: string;
        expiresInSeconds?: number;
      }>(
        `/admin/verification/documents/${encodeURIComponent(cleanDocId)}/link`
      );
      const payload = res.data?.data || res.data;
      const rawSignedUrl = payload?.url || payload?.signedUrl;
      if (!rawSignedUrl || typeof rawSignedUrl !== 'string' || rawSignedUrl.trim() === '') {
        throw new ServerFailureError(
          'Authorized signed document URL was not provided by the backend vault. Required contract: GET /api/v1/admin/verification/documents/{documentId}/link'
        );
      }

      const validatedUrl = validateDocumentSignedUrl(rawSignedUrl);

      const expiresInSeconds = typeof payload.expiresInSeconds === 'number'
        ? payload.expiresInSeconds
        : undefined;

      let expiresAt = typeof payload.expiresAt === 'string' && payload.expiresAt.trim() !== ''
        ? payload.expiresAt
        : undefined;

      if (!expiresAt && expiresInSeconds !== undefined) {
        expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
      }

      return {
        url: validatedUrl,
        signedUrl: validatedUrl,
        mimeType: payload.mimeType,
        expiresAt: expiresAt || '',
        expiresInSeconds,
      };
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async signOffVerification(
    workerId: string,
    remarks?: string
  ): Promise<AdminWorkerVerificationResponse> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.VERIFICATION_SIGNOFF, PERMISSIONS.VERIFICATION_DECIDE],
      'sign off worker verification'
    );
    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required for verification sign-off.');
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
      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/workers/${encodeURIComponent(cleanWorkerId)}/verification/sign-off`, {
        remarks: remarks || 'Verification sign-off completed by administrator',
      });

      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;

      clearWorkerEnrichmentCache();
      return resData;
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async rejectWorker(
    workerId: string,
    category: RejectionReasonCategory | string,
    remarks: string
  ): Promise<AdminWorkerVerificationResponse | void> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.WORKER_REJECT, PERMISSIONS.VERIFICATION_DECIDE, PERMISSIONS.WORKER_MANAGE, PERMISSIONS.WORKERS_MANAGE],
      'reject worker applications'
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
    if (!remarks || remarks.trim().length < 5) {
      throw new ValidationError('Rejection remarks must be at least 5 characters.', undefined, undefined, 'REMARKS_TOO_SHORT');
    }

    const reasonCode = mapToBackendReasonCode(category);
    const cleanRemarks = remarks.trim();

    // 1. Attempt worker-level reject endpoint if provided by backend
    try {
      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/workers/${encodeURIComponent(cleanWorkerId)}/reject`, {
        category,
        reasonCode,
        reason: cleanRemarks,
        remarks: cleanRemarks,
      });
      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;
      clearWorkerEnrichmentCache();
      return resData;
    } catch (err: unknown) {
      const responseData = (err as { response?: { data?: { code?: string; message?: string } } })?.response?.data;
      const errCode = responseData?.code || (err as { errorCode?: string })?.errorCode;
      const is404 =
        (err as { response?: { status?: number } })?.response?.status === 404 ||
        (err as { status?: number })?.status === 404 ||
        (err as { statusCode?: number })?.statusCode === 404 ||
        err instanceof NotFoundError;
      // Only a bare route-not-found (HTTP 404 WITHOUT a structured application error code)
      // means the backend lacks the worker-level rejection endpoint. A structured 404
      // (e.g. NOT_FOUND / WORKER_NOT_FOUND) is an authoritative response and must be
      // surfaced directly.
      const isRouteMissing404 = is404 && !errCode;

      if (!isRouteMissing404) {
        if (err instanceof DomainError) {
          throw err;
        }
        const errStatus =
          (err as { response?: { status?: number } })?.response?.status ||
          (err as { status?: number })?.status ||
          (err as { statusCode?: number })?.statusCode;
        if ((err as { isAxiosError?: boolean })?.isAxiosError !== true) {
          if (errStatus === 401) {
            throw new UnauthorizedError(responseData?.message || 'Session expired or unauthenticated.');
          }
          if (errStatus === 403) {
            throw new ForbiddenError(responseData?.message || 'You do not have permission to perform this action.');
          }
        }
        throw mapHttpErrorToDomainError(err);
      }
    }

    // Do not substitute individual verification check rejection (/admin/verification/checks/{checkId}/reject)
    // for a final worker-level application rejection when POST /admin/workers/{workerId}/reject returns 404.
    throw new NotFoundError(
      'Worker rejection is blocked: The backend does not support worker-level rejection (POST /api/v1/admin/workers/{workerId}/reject returned 404 Not Found). Individual verification check rejection cannot be substituted for worker-level rejection.',
      undefined,
      'WORKER_REJECTION_NOT_IMPLEMENTED'
    );
  }

  async reconsiderApplication(
    workerId: string,
    remarks: string
  ): Promise<AdminWorkerVerificationResponse> {
    const activeUser = useAuthStore.getState().user;
    if (
      !activeUser ||
      activeUser.role !== 'SUPER_ADMIN' ||
      !(
        activeUser.permissions?.includes('*') ||
        hasPermission(activeUser.permissions, PERMISSIONS.WORKER_RECONSIDER)
      )
    ) {
      throw new ForbiddenError(
        'Only Super Admin accounts holding worker.reconsider permission may reopen a rejected worker application.'
      );
    }

    if (!workerId || typeof workerId !== 'string' || workerId.trim() === '') {
      throw new ValidationError('A valid workerId is required to reopen an application.');
    }
    const cleanWorkerId = workerId.trim();
    if (
      cleanWorkerId.startsWith('chk-') ||
      cleanWorkerId.startsWith('check-') ||
      cleanWorkerId.startsWith('doc-')
    ) {
      throw new ValidationError('Invalid workerId: checkId or documentId cannot be substituted for workerId.');
    }
    const cleanRemarks = typeof remarks === 'string' ? remarks.trim() : '';
    if (cleanRemarks.length === 0) {
      throw new ValidationError(
        'Reopening reason is required and cannot be empty or whitespace.',
        undefined,
        undefined,
        'REASON_REQUIRED'
      );
    }
    if (cleanRemarks.length < 5) {
      throw new ValidationError(
        'Reopening rationale remarks must be at least 5 characters.',
        undefined,
        undefined,
        'REMARKS_TOO_SHORT'
      );
    }

    // 1. Fetch current verification details to inspect checks and terminal rejection codes
    let verifResponse: AdminWorkerVerificationResponse | null = null;
    let verifFetchError: unknown = null;
    try {
      const vRes = await httpClient.get<unknown>(
        `/admin/workers/${encodeURIComponent(cleanWorkerId)}/verification`
      );
      const vRaw = vRes.data as Record<string, unknown> | null | undefined;
      verifResponse = (vRaw && 'data' in vRaw && vRaw.data
        ? vRaw.data
        : vRaw) as AdminWorkerVerificationResponse;
    } catch (fetchErr: unknown) {
      verifFetchError = fetchErr;
    }

    if (verifFetchError) {
      const fetchStatus =
        (verifFetchError as { response?: { status?: number } })?.response?.status ||
        (verifFetchError as { status?: number; statusCode?: number })?.status ||
        (verifFetchError as { statusCode?: number })?.statusCode;
      if (fetchStatus === 401 || verifFetchError instanceof UnauthorizedError) {
        throw new UnauthorizedError(
          'Session expired or unauthenticated while checking verification records.'
        );
      }
      if (fetchStatus === 403 || verifFetchError instanceof ForbiddenError) {
        throw new ForbiddenError(
          'Only Super Admin accounts holding worker.reconsider permission may reopen rejected applications.'
        );
      }
    }

    // Check for terminal disqualification under backend compliance governance
    if (verifResponse && Array.isArray(verifResponse.checks)) {
      const hasTerminal = verifResponse.checks.some(
        (c) => (c as { terminal?: boolean }).terminal === true || isTerminalRejectionCode(c.rejectionCode || c.remarks)
      );
      if (hasTerminal) {
        throw new ValidationError(
          'Worker application is permanently disqualified due to a terminal rejection reason. Under backend compliance governance, terminal disqualifications cannot be reopened.',
          undefined,
          undefined,
          'TERMINAL_DISQUALIFIED'
        );
      }
    }

    // 2. Call the authoritative backend reopen/reconsider endpoint (DTO requires non-empty `reason`)
    try {
      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/workers/${encodeURIComponent(cleanWorkerId)}/reconsider`, {
        reason: cleanRemarks,
        remarks: cleanRemarks,
      });
      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;
      clearWorkerEnrichmentCache();
      clearVerificationQueueCache();
      return resData;
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getApplicationAuditEvents(workerId: string): Promise<ApplicationAuditEvent[]> {
    const cleanWorkerId = (workerId || '').trim();
    if (!cleanWorkerId) return [];
    try {
      const res = await httpClient.get<{ data?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/admin/audit-logs',
        { params: { entityId: cleanWorkerId, limit: 25 } }
      );
      const rows = Array.isArray(res?.data)
        ? res.data
        : Array.isArray((res?.data as { data?: Array<Record<string, unknown>> })?.data)
          ? (res.data as { data: Array<Record<string, unknown>> }).data
          : [];
      return rows
        .filter((r) => {
          const act = String(r.action || '');
          return (
            act === 'worker.reject' ||
            act === 'worker.reconsider' ||
            act === 'verification.signoff' ||
            act === 'worker.activate'
          );
        })
        .map((r) => {
          const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as Record<string, unknown>;
          return {
            id: String(r.id || ''),
            action: String(r.action || ''),
            actorId: r.actorId ? String(r.actorId) : undefined,
            actorRole: r.actorRole ? String(r.actorRole) : undefined,
            entityType: r.entityType ? String(r.entityType) : undefined,
            entityId: r.entityId ? String(r.entityId) : undefined,
            fromStatus: meta.from ? String(meta.from) : undefined,
            toStatus: meta.to ? String(meta.to) : undefined,
            reason: meta.reason ? String(meta.reason) : (meta.remarks ? String(meta.remarks) : undefined),
            decisionId: meta.decisionId ? String(meta.decisionId) : undefined,
            createdAt: String(r.createdAt || ''),
          };
        });
    } catch {
      return [];
    }
  }

  async activateWorker(
    workerId: string
  ): Promise<AdminWorkerVerificationResponse | FinalOnboardingResult> {
    assertAuthorizedVerificationMutation(
      [PERMISSIONS.WORKER_ACTIVATE],
      'activate workers'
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
      const response = await httpClient.post<
        AdminWorkerVerificationResponse | { success?: boolean; data?: AdminWorkerVerificationResponse }
      >(`/admin/workers/${encodeURIComponent(cleanWorkerId)}/activate`, {});

      const resData = (response.data && 'data' in response.data && response.data.data
        ? response.data.data
        : response.data) as AdminWorkerVerificationResponse;

      clearWorkerEnrichmentCache();
      return resData;
    } catch (err) {
      if (err instanceof DomainError) {
        throw err;
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async approveApplicationAndOnboardWorker(
    workerId: string,
    notes?: string
  ): Promise<FinalOnboardingResult> {
    const signOffRes = await this.signOffVerification(workerId, notes);
    const currentUser = useAuthStore.getState().user;
    if (currentUser && !hasPermission(currentUser.permissions, PERMISSIONS.WORKER_ACTIVATE)) {
      return {
        success: true,
        workerId: signOffRes.workerId || workerId,
        status: 'VERIFIED',
        applicationStatus: signOffRes.applicationStatus || 'VERIFIED',
        level: signOffRes.level || 'VERIFIED',
        signedOffAt: signOffRes.signedOffAt,
        signedOffBy: signOffRes.signedOffBy,
        activated: false,
        signedOff: true,
        message: 'Verification sign-off completed cleanly. Platform activation remains a separate lifecycle step.',
        acceptedAt: signOffRes.signedOffAt || new Date().toISOString(),
      };
    }
    try {
      const actRes = await this.activateWorker(workerId);
      const actRecord = actRes as AdminWorkerVerificationResponse | undefined;
      return {
        success: true,
        workerId: signOffRes.workerId || workerId,
        status: 'ACTIVE',
        applicationStatus: actRecord?.applicationStatus || 'ACTIVE',
        level: actRecord?.level || signOffRes.level || 'VERIFIED',
        signedOffAt: signOffRes.signedOffAt || actRecord?.signedOffAt,
        signedOffBy: signOffRes.signedOffBy || actRecord?.signedOffBy,
        activatedAt: actRecord?.activatedAt,
        activated: true,
        signedOff: true,
        message: 'Worker verification signed off and worker activated on platform roster.',
        acceptedAt: signOffRes.signedOffAt || new Date().toISOString(),
      };
    } catch (actErr) {
      return {
        success: true,
        workerId: signOffRes.workerId || workerId,
        status: 'VERIFIED',
        applicationStatus: signOffRes.applicationStatus || 'VERIFIED',
        level: signOffRes.level || 'VERIFIED',
        signedOffAt: signOffRes.signedOffAt,
        signedOffBy: signOffRes.signedOffBy,
        activated: false,
        signedOff: true,
        message: 'Verification signed off successfully, but worker activation could not be completed.',
        activationError: (actErr as Error)?.message || 'Worker activation failed',
        acceptedAt: signOffRes.signedOffAt || new Date().toISOString(),
      };
    }
  }
}

export { RealVerificationRepository as VerificationRepositoryImpl, validateDocumentSignedUrl, isSafeDocumentUrl };

export const createVerificationRepository = (
  useMock: boolean = env.VITE_USE_MOCK_AUTH
): IVerificationRepository => {
  return useMock ? new MockVerificationRepository() : new RealVerificationRepository();
};

export const verificationRepository = createVerificationRepository();
