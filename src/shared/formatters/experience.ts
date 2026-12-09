export interface ExperienceFields {
  experienceMonths?: number | null;
  experienceYears?: number | null;
}

export interface ExtractedExperience {
  experienceMonths: number | null;
  experienceYears: number | undefined;
}

function parseNonNegativeNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function parseExperienceFromValue(value: unknown, unitHint: 'months' | 'years'): number | null {
  const direct = parseNonNegativeNumber(value);
  if (direct !== null) {
    return unitHint === 'months' ? Math.round(direct) : Math.round(direct * 12);
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const explicitMonths = parseNonNegativeNumber(obj.experienceMonths ?? obj.months);
    const explicitYears = parseNonNegativeNumber(obj.experienceYears ?? obj.years);
    if (explicitMonths !== null || explicitYears !== null) {
      return Math.round((explicitYears ?? 0) * 12 + (explicitMonths ?? 0));
    }
    return null;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const yearMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:y|yr|yrs|year|years)\b/i);
    const monthMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:m|mo|mos|month|months)\b/i);
    if (yearMatch || monthMatch) {
      const years = yearMatch ? Number(yearMatch[1]) : 0;
      const months = monthMatch ? Number(monthMatch[1]) : 0;
      if (Number.isFinite(years) && Number.isFinite(months) && years >= 0 && months >= 0) {
        return Math.round(years * 12 + months);
      }
    }
  }

  return null;
}

/**
 * Extracts normalized worker experience in total months and whole years from backend objects.
 * Returns { experienceMonths: null, experienceYears: undefined } when no value is present.
 */
export function extractWorkerExperience(
  sources: Array<Record<string, unknown> | undefined | null>
): ExtractedExperience {
  const validSources = sources.filter(
    (src): src is Record<string, unknown> => Boolean(src && typeof src === 'object')
  );

  for (const src of validSources) {
    const months = parseExperienceFromValue(src.experienceMonths, 'months');
    if (months !== null) {
      return { experienceMonths: months, experienceYears: Math.floor(months / 12) };
    }
  }

  for (const src of validSources) {
    const yearsVal = src.experienceYears ?? src.yearsOfExperience;
    const months = parseExperienceFromValue(yearsVal, 'years');
    if (months !== null) {
      return { experienceMonths: months, experienceYears: Math.floor(months / 12) };
    }
  }

  for (const src of validSources) {
    const months = parseExperienceFromValue(src.experience, 'years');
    if (months !== null) {
      return { experienceMonths: months, experienceYears: Math.floor(months / 12) };
    }
  }

  return { experienceMonths: null, experienceYears: undefined };
}

/**
 * Resolves total experience months from normalized Worker/Dossier fields.
 * Distinguishes explicit 0 experience from missing/null/undefined experience.
 */
export function resolveExperienceMonths(input?: ExperienceFields | null): number | null {
  if (!input) return null;
  const directMonths = parseNonNegativeNumber(input.experienceMonths);
  if (directMonths !== null) {
    return Math.round(directMonths);
  }
  const directYears = parseNonNegativeNumber(input.experienceYears);
  if (directYears !== null) {
    return Math.round(directYears * 12);
  }
  return null;
}

export function hasExperienceValue(input?: ExperienceFields | null): boolean {
  return resolveExperienceMonths(input) !== null;
}

export interface MinExperienceValidationResult {
  isValid: boolean;
  months?: number;
  error: string | null;
}

/**
 * Validates optional Min Experience (Months) filter input against backend contract
 * (blank allowed; otherwise positive whole integer >= 1 month).
 */
export function validateMinExperienceMonthsInput(
  rawValue: string,
  hasBadInput = false
): MinExperienceValidationResult {
  if (hasBadInput) {
    return {
      isValid: false,
      error: 'Minimum experience must be a whole number of months (at least 1).',
    };
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { isValid: true, months: undefined, error: null };
  }

  if (/^-\d+$/.test(trimmed)) {
    return {
      isValid: false,
      error: 'Minimum experience must be at least 1 month.',
    };
  }

  if (!/^\d+$/.test(trimmed)) {
    return {
      isValid: false,
      error: 'Minimum experience must be a whole number of months (at least 1).',
    };
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return {
      isValid: false,
      error: 'Minimum experience must be at least 1 month.',
    };
  }

  return { isValid: true, months: parsed, error: null };
}

/**
 * Returns true when a candidate meets or exceeds the specified minimum experience in months.
 */
export function matchesMinExperience(
  candidate: ExperienceFields | null | undefined,
  minMonths?: number
): boolean {
  if (minMonths === undefined) return true;
  const candidateMonths = resolveExperienceMonths(candidate);
  return candidateMonths !== null && candidateMonths >= minMonths;
}

/**
 * Short table format: "5 yrs", "1 yr 6 mos", "6 mos", "0 yrs", or "Not provided".
 */
export function formatExperienceShort(input?: ExperienceFields | null): string {
  const months = resolveExperienceMonths(input);
  if (months === null) return 'Not provided';
  if (months === 0) return '0 yrs';

  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(years === 1 ? '1 yr' : `${years} yrs`);
  if (remainingMonths > 0) parts.push(remainingMonths === 1 ? '1 mo' : `${remainingMonths} mos`);
  return parts.join(' ');
}

/**
 * Full profile/dossier format: "5 Years", "1 Year 6 Months", "6 Months", "0 Years", or "Not provided".
 */
export function formatExperienceFull(input?: ExperienceFields | null): string {
  const months = resolveExperienceMonths(input);
  if (months === null) return 'Not provided';
  if (months === 0) return '0 Years';

  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(years === 1 ? '1 Year' : `${years} Years`);
  if (remainingMonths > 0) parts.push(remainingMonths === 1 ? '1 Month' : `${remainingMonths} Months`);
  return parts.join(' ');
}

/**
 * Compact badge format: "5 Yrs Exp", "3 Yrs 2 Mos Exp", "6 Mos Exp", "0 Yrs Exp", or "Experience: Not provided".
 */
export function formatExperienceBadge(input?: ExperienceFields | null): string {
  const months = resolveExperienceMonths(input);
  if (months === null) return 'Experience: Not provided';
  if (months === 0) return '0 Yrs Exp';

  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(years === 1 ? '1 Yr' : `${years} Yrs`);
  if (remainingMonths > 0) parts.push(remainingMonths === 1 ? '1 Mo' : `${remainingMonths} Mos`);
  return `${parts.join(' ')} Exp`;
}
