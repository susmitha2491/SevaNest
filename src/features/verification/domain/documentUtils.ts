import type { VerificationDocumentMetadata } from './types';

/**
 * Utility functions for KYC document formatting, byte-size calculation,
 * canonical document naming, and replacement upload deduplication.
 */

/**
 * Authoritative document display name mapping aligned across SevaNest Mobile and Admin Portal.
 * Maps backend document/check types to distinct human-readable display names:
 * - IDENTITY -> "Aadhaar Identity Card"
 * - ADDRESS -> "Residential Address Proof"
 * - POLICE_VERIFICATION -> "Police Clearance / Criminal Declaration"
 * - SKILL_CERTIFICATE -> "Skill Certificate"
 * - LICENSE -> "Driving License"
 */
export function getDocumentTypeDisplayName(rawType?: string | null): string {
  if (!rawType) return 'Submitted Document';
  const clean = String(rawType).trim();
  if (!clean) return 'Submitted Document';

  const norm = clean.toUpperCase().replace(/[\s/_-]+/g, '_');

  // Aadhaar Identity Card
  if (
    norm === 'IDENTITY' ||
    norm === 'AADHAAR' ||
    norm === 'GOVERNMENT_ID' ||
    norm === 'IDENTITY_PROOF' ||
    norm.includes('AADHAAR') ||
    norm.includes('IDENTITY_PROOF')
  ) {
    return 'Aadhaar Identity Card';
  }

  // Residential Address Proof
  if (
    norm === 'ADDRESS' ||
    norm === 'RESIDENTIAL_ADDRESS' ||
    norm === 'ADDRESS_PROOF' ||
    norm.includes('RESIDENTIAL_ADDRESS') ||
    norm.includes('ADDRESS_PROOF')
  ) {
    return 'Residential Address Proof';
  }

  // Police Clearance / Criminal Declaration
  if (
    norm === 'POLICE_VERIFICATION' ||
    norm === 'POLICE' ||
    norm === 'POLICE_CLEARANCE' ||
    norm === 'POLICE_CLEARANCE_CERTIFICATE' ||
    norm === 'POLICE_CERTIFICATE' ||
    norm === 'CRIMINAL_DECLARATION' ||
    norm.includes('POLICE_CLEARANCE') ||
    norm.includes('CRIMINAL_DECLARATION')
  ) {
    return 'Police Clearance / Criminal Declaration';
  }

  // Skill Certificate (distinct from Driving License so Step 2 cards do not collide)
  if (
    norm === 'SKILL_CERTIFICATE' ||
    norm === 'SKILL' ||
    norm === 'SKILL_CERTIFICATE_VERIFICATION' ||
    norm.includes('SKILL_CERTIFICATE')
  ) {
    return 'Skill Certificate';
  }

  // Commercial / Driving License
  if (
    norm === 'LICENSE' ||
    norm === 'DRIVING_LICENSE' ||
    norm === 'COMMERCIAL_DRIVING_LICENSE' ||
    norm.includes('DRIVING_LICENSE')
  ) {
    return 'Driving License';
  }

  // Prior Employee Reference
  if (
    norm === 'PREVIOUS_EMPLOYMENT' ||
    norm === 'EMPLOYMENT' ||
    norm === 'REFERENCE' ||
    norm === 'REFERENCES' ||
    norm === 'PRIOR_REFERENCE' ||
    norm === 'EXPERIENCE_LETTER' ||
    norm === 'PREVIOUS_EMPLOYER_REFERENCE' ||
    norm === 'EMPLOYER_REFERENCE' ||
    norm.includes('PREVIOUS_EMPLOYMENT') ||
    norm.includes('EMPLOYER_REFERENCE')
  ) {
    return 'Prior Employee Reference';
  }

  // Emergency Contact Declaration
  if (
    norm === 'EMERGENCY_CONTACT' ||
    norm === 'EMERGENCY_CONTACT_VETTING' ||
    norm === 'EMERGENCY_CONTACT_VERIFICATION' ||
    norm === 'EMERGENCY_CONTACT_DECLARATION' ||
    norm.includes('EMERGENCY_CONTACT')
  ) {
    return 'Emergency Contact Declaration';
  }

  return clean.replace(/_/g, ' ');
}

/**
 * Deduplicates submitted documents for Step 2 and dossier displays.
 * Rules:
 * 1. Filter out discarded, unuploaded or draft stubs.
 * 2. Collapse duplicate representations of the same document ID to a single card.
 * 3. When an applicant re-uploads or updates a document for the same check category,
 *    keep only the latest valid document (by timestamp/upload order).
 * 4. Two legitimate documents with different non-empty document numbers
 *    (e.g. Aadhaar Card and Voter ID) are preserved and NOT collapsed.
 * 5. Documents belonging to different check types remain separate.
 * 6. Preserves existing document statuses, checkIds, reviewable flags, and action capabilities.
 */
export function deduplicateSubmittedDocuments(
  documents: VerificationDocumentMetadata[]
): VerificationDocumentMetadata[] {
  if (!Array.isArray(documents) || documents.length === 0) return [];

  const result: VerificationDocumentMetadata[] = [];

  for (const doc of documents) {
    if (!doc) continue;

    // Filter out discarded, non-reviewable, or pending-upload stubs
    if (
      doc.reviewable === false ||
      doc.available === false ||
      doc.availability === 'DISCARDED' ||
      doc.availability === 'NOT_UPLOADED' ||
      (doc.status as string) === 'PENDING_UPLOAD'
    ) {
      continue;
    }

    if (!doc.id && !doc.documentId && !doc.docNumberMasked && !doc.submittedAt) {
      continue;
    }

    const docId = String(doc.documentId || doc.id || '').trim();
    const effectiveType = String(doc.checkType || (doc as { documentType?: string }).documentType || '').toUpperCase().trim();
    const canonicalName = getDocumentTypeDisplayName(doc.documentTypeName || effectiveType);
    const cleanDocNumber = (doc.docNumberMasked || '').trim();
    const isSpecificDocNumber = Boolean(
      cleanDocNumber &&
      !cleanDocNumber.toUpperCase().includes('MASKED') &&
      cleanDocNumber !== 'XXXX-XXXX-MASKED'
    );

    const docTimestamp = new Date(
      doc.submittedAt || (doc as { createdAt?: string }).createdAt || (doc as { uploadedAt?: string }).uploadedAt || 0
    ).getTime();

    // Check if matching document already in result
    const matchIndex = result.findIndex((existing) => {
      const existingId = String(existing.documentId || existing.id || '').trim();
      // 1. Exact document ID match
      if (docId && existingId && docId === existingId) {
        return true;
      }

      // 2. Same check category match
      const existingType = String(existing.checkType || (existing as { documentType?: string }).documentType || '').toUpperCase().trim();
      if (!effectiveType || !existingType || effectiveType !== existingType) {
        return false;
      }

      const existingDocNumber = (existing.docNumberMasked || '').trim();
      const isExistingSpecificDocNumber = Boolean(
        existingDocNumber &&
        !existingDocNumber.toUpperCase().includes('MASKED') &&
        existingDocNumber !== 'XXXX-XXXX-MASKED'
      );

      // If both have distinct specific document numbers (e.g. Aadhaar vs Voter ID), they are separate legitimate documents!
      if (isSpecificDocNumber && isExistingSpecificDocNumber && cleanDocNumber !== existingDocNumber) {
        return false;
      }

      // If both share the same checkId or neither contradicts doc number, they are re-upload replacement attempts
      if (doc.checkId && existing.checkId && doc.checkId === existing.checkId) {
        return true;
      }

      // If neither has distinct differing document numbers, they belong to the same category stream
      if (!isSpecificDocNumber || !isExistingSpecificDocNumber || cleanDocNumber === existingDocNumber) {
        return true;
      }

      return false;
    });

    if (matchIndex === -1) {
      result.push({
        ...doc,
        documentTypeName: canonicalName,
        checkTitle: getDocumentTypeDisplayName(doc.checkTitle || effectiveType),
      });
    } else {
      const existing = result[matchIndex];
      const existingTimestamp = new Date(
        existing.submittedAt || (existing as { createdAt?: string }).createdAt || (existing as { uploadedAt?: string }).uploadedAt || 0
      ).getTime();

      // If incoming document is newer (or if timestamps are missing/equal, incoming came later in order), incoming replaces existing
      const isIncomingNewer =
        docTimestamp !== 0 && existingTimestamp !== 0
          ? docTimestamp > existingTimestamp
          : true;

      if (isIncomingNewer) {
        result[matchIndex] = {
          ...existing,
          ...doc,
          documentTypeName: canonicalName,
          checkTitle: getDocumentTypeDisplayName(doc.checkTitle || existing.checkTitle || effectiveType),
          docNumberMasked: doc.docNumberMasked || existing.docNumberMasked,
        };
      } else {
        // Existing is newer; retain existing but enrich any missing fields from doc
        result[matchIndex] = {
          ...doc,
          ...existing,
          documentTypeName: getDocumentTypeDisplayName(existing.documentTypeName || canonicalName),
          checkTitle: getDocumentTypeDisplayName(existing.checkTitle || doc.checkTitle || effectiveType),
          docNumberMasked: existing.docNumberMasked || doc.docNumberMasked,
        };
      }
    }
  }

  return result;
}

/**
 * Accurately formats document file size into a human-readable string.
 * Ensures non-zero byte files (such as 193 B or 328 B stubs) are never
 * deceptively rounded down to "0 KB".
 *
 * @param bytes - Size in bytes from backend document metadata.
 * @returns Formatted size string (e.g. "193 B", "145.2 KB", "1.50 MB", "0 B (Empty)")
 */
export function formatDocumentSize(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) {
    return '';
  }

  if (bytes === 0) {
    return '0 B (Empty)';
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }

  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(2)} MB`;
}

/**
 * Checks whether a document file size represents a minimal structural stub
 * (typically a minimal PDF skeleton of < 500 bytes with no content streams,
 * which renders as a blank white page).
 */
export function isSuspiciousMinimalDocument(bytes?: number | null): boolean {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) {
    return false;
  }
  return bytes > 0 && bytes < 500;
}

/**
 * Checks whether a document is completely empty (0 bytes).
 */
export function isEmptyDocument(bytes?: number | null): boolean {
  return bytes === 0;
}


