import type { WorkerAvailabilitySchedule, WorkerAvailabilityTimeWindow } from '../../features/workers/domain/types';

const GENERIC_DEFAULT_CATEGORIES = new Set([
  'general',
  'general help',
  'domestic worker',
  'unavailable',
  'not specified',
]);

const ENGAGEMENT_PREFERENCE_LABELS: Record<string, string> = {
  FULL_TIME: 'Full Time (Monthly)',
  PART_TIME: 'Part Time',
  LIVE_IN: 'Live-In Resident',
  DAILY: 'Daily / Day Shifts',
  HOURLY: 'Hourly Basis',
  SHIFT: 'Rotational Shift',
  ONE_TIME: 'One-Time On-Demand',
};

const IGNORED_AVAILABILITY_STRINGS = new Set([
  'unavailable',
  'available',
  'discarded',
  'not_uploaded',
  'pending_upload',
  'null',
  'undefined',
  '[object object]',
]);

function dedupeTrimmed(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const val of values) {
    const trimmed = val.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function parseNamedList(rawValue: unknown): string[] | undefined {
  if (Array.isArray(rawValue)) {
    const parsed = rawValue
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          return String(obj.name || obj.label || obj.title || obj.skill || obj.code || '').trim();
        }
        return '';
      })
      .filter(Boolean);
    return dedupeTrimmed(parsed);
  }
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return [];
    return dedupeTrimmed(trimmed.split(','));
  }
  return undefined;
}

/**
 * Extracts categories, primary category, and skills consistently across backend
 * worker verification, worker detail, and queue responses without inventing defaults.
 */
export function extractWorkerCategoriesAndSkills(
  sources: Array<Record<string, unknown> | undefined | null>
): {
  categories: string[];
  category?: string;
  skills?: string[];
} {
  const categoryValues: string[] = [];
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const key of ['categories', 'serviceCategories', 'roles'] as const) {
      const parsed = parseNamedList(src[key]);
      if (parsed && parsed.length > 0) {
        categoryValues.push(...parsed);
      }
    }
  }
  const categories = dedupeTrimmed(categoryValues);

  let explicitCategory: string | undefined;
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const key of ['category', 'serviceCategory', 'serviceType', 'primaryCategory'] as const) {
      const val = src[key];
      if (typeof val === 'string' && val.trim() && !GENERIC_DEFAULT_CATEGORIES.has(val.trim().toLowerCase())) {
        explicitCategory = val.trim();
        break;
      }
    }
    if (explicitCategory) break;
  }

  const category =
    categories.length > 0
      ? categories.join(', ')
      : explicitCategory;

  let hasExplicitEmptySkills = false;
  let explicitSkills: string[] | undefined;
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const key of ['skills', 'skillTags', 'subSkills', 'specializations'] as const) {
      if (!(key in src) || src[key] === undefined || src[key] === null) continue;
      const parsed = parseNamedList(src[key]);
      if (parsed !== undefined) {
        if (parsed.length > 0) {
          explicitSkills = parsed;
          break;
        }
        hasExplicitEmptySkills = true;
      }
    }
    if (explicitSkills) break;
  }

  let skills: string[] | undefined;
  if (explicitSkills && explicitSkills.length > 0) {
    skills = explicitSkills;
  } else if (hasExplicitEmptySkills) {
    skills = [];
  } else if (categories.length > 0) {
    // Backend AdminWorkerDetail stores worker-selected roles under `categories` (PUT /workers/me/categories)
    skills = categories;
  } else if (explicitCategory) {
    skills = [explicitCategory];
  }

  return { categories, category, skills };
}

function unwrapObject(candidate: unknown): Record<string, unknown> | unknown[] | null {
  if (!candidate) return null;
  if (typeof candidate === 'object') {
    if (!Array.isArray(candidate) && 'data' in candidate && (candidate as { data?: unknown }).data && typeof (candidate as { data?: unknown }).data === 'object') {
      return (candidate as { data: Record<string, unknown> | unknown[] }).data;
    }
    return candidate as Record<string, unknown> | unknown[];
  }
  return null;
}

function parseTimeWindows(rawWindows: unknown): WorkerAvailabilityTimeWindow[] {
  if (!Array.isArray(rawWindows)) return [];
  const result: WorkerAvailabilityTimeWindow[] = [];
  for (const item of rawWindows) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const start = String(obj.start ?? obj.startTime ?? obj.from ?? '').trim();
    const end = String(obj.end ?? obj.endTime ?? obj.to ?? '').trim();
    if (!start && !end) continue;
    const day = typeof obj.day === 'string' && obj.day.trim() ? obj.day.trim() : undefined;
    const days = parseNamedList(obj.days ?? obj.weekdays);
    result.push({
      start,
      end,
      ...(day ? { day } : {}),
      ...(days && days.length > 0 ? { days } : {}),
    });
  }
  return result;
}

/**
 * Parses backend WorkerAvailabilityResponse or embedded availability structures
 * into canonical WorkerAvailabilitySchedule, returning null if empty/absent.
 */
export function parseWorkerAvailabilitySchedule(sources: unknown[]): WorkerAvailabilitySchedule | null {
  for (const source of sources) {
    const unwrapped = unwrapObject(source);
    if (!unwrapped) continue;

    if (Array.isArray(unwrapped)) {
      const timeWindows = parseTimeWindows(unwrapped);
      if (timeWindows.length === 0) continue;
      const days = dedupeTrimmed(
        timeWindows.flatMap((tw) => [
          ...(tw.day ? [tw.day] : []),
          ...(tw.days || []),
        ])
      );
      return {
        engagementPreference: null,
        areas: [],
        timeWindows,
        ...(days.length > 0 ? { days } : {}),
      };
    }

    const obj = unwrapped;
    const engagementPreference =
      typeof obj.engagementPreference === 'string' && obj.engagementPreference.trim()
        ? obj.engagementPreference.trim()
        : null;

    const rawAreas = obj.areas ?? obj.serviceAreas ?? obj.preferredAreas;
    const areas = Array.isArray(rawAreas)
      ? rawAreas
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .map((a) => ({
            id: String(a.id || ''),
            name: String(a.name || a.areaName || ''),
            city: String(a.city || ''),
            isEnabled: typeof a.isEnabled === 'boolean' ? a.isEnabled : true,
          }))
          .filter((a) => Boolean(a.name))
      : [];

    const timeWindows = parseTimeWindows(obj.timeWindows ?? obj.slots ?? obj.availableSlots ?? obj.timeSlots ?? obj.schedule);

    const rawDays = parseNamedList(obj.days ?? obj.availableDays ?? obj.weekdays) || [];
    const windowDays = timeWindows.flatMap((tw) => [
      ...(tw.day ? [tw.day] : []),
      ...(tw.days || []),
    ]);
    const days = dedupeTrimmed([...rawDays, ...windowDays]);

    const hasScheduleData = Boolean(
      engagementPreference ||
      areas.length > 0 ||
      timeWindows.length > 0 ||
      days.length > 0
    );

    if (hasScheduleData) {
      return {
        engagementPreference,
        areas,
        timeWindows,
        ...(days.length > 0 ? { days } : {}),
      };
    }
  }

  return null;
}

export function formatEngagementPreferenceLabel(pref?: string | null): string | null {
  if (!pref || typeof pref !== 'string') return null;
  const trimmed = pref.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (ENGAGEMENT_PREFERENCE_LABELS[upper]) {
    return ENGAGEMENT_PREFERENCE_LABELS[upper];
  }
  return trimmed
    .toLowerCase()
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatAvailabilityDaysLabel(schedule?: WorkerAvailabilitySchedule | null): string | null {
  if (!schedule) return null;
  if (schedule.days && schedule.days.length > 0) {
    return schedule.days.join(', ');
  }
  if (schedule.timeWindows && schedule.timeWindows.length > 0) {
    // OpenAPI UpdateAvailabilityDto.timeWindows: daily timings applied every day
    return 'Daily (Every day)';
  }
  return null;
}

export function formatAvailabilitySummary(
  schedule?: WorkerAvailabilitySchedule | null,
  fallbackText?: unknown
): string | undefined {
  if (schedule) {
    const parts: string[] = [];
    const prefLabel = formatEngagementPreferenceLabel(schedule.engagementPreference);
    if (prefLabel) parts.push(prefLabel);

    const daysLabel = formatAvailabilityDaysLabel(schedule);
    if (daysLabel) parts.push(daysLabel);

    if (schedule.timeWindows && schedule.timeWindows.length > 0) {
      const slots = schedule.timeWindows
        .map((tw) => [tw.start, tw.end].filter(Boolean).join(' - '))
        .filter(Boolean);
      if (slots.length > 0) parts.push(slots.join(', '));
    }

    if (parts.length > 0) {
      return parts.join(' · ');
    }

    if (schedule.areas && schedule.areas.length > 0) {
      return schedule.areas.map((a) => (a.city ? `${a.name} (${a.city})` : a.name)).join(', ');
    }
  }

  if (typeof fallbackText === 'string') {
    const trimmed = fallbackText.trim();
    if (trimmed && !IGNORED_AVAILABILITY_STRINGS.has(trimmed.toLowerCase())) {
      return trimmed;
    }
  }

  return undefined;
}

const GENDER_LABELS: Record<string, string> = {
  MALE: 'Male',
  M: 'Male',
  FEMALE: 'Female',
  F: 'Female',
  OTHER: 'Other',
  NON_BINARY: 'Non-Binary',
  PREFER_NOT_TO_SAY: 'Prefer not to say',
};

const EMPTY_STRING_VALUES = new Set(['', 'null', 'undefined', 'n/a', 'na', 'not provided', 'unavailable']);

function readNonEmptyDemographicField(
  source: Record<string, unknown> | undefined | null,
  keys: readonly string[]
): string | null {
  if (!source || typeof source !== 'object') return null;
  for (const key of keys) {
    const val = source[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && !EMPTY_STRING_VALUES.has(trimmed.toLowerCase())) {
        return trimmed;
      }
    }
  }
  return null;
}

/**
 * Extracts Date of Birth and Gender from backend worker/user records without fabricating or inferring values.
 */
export function extractWorkerDemographics(
  sources: Array<Record<string, unknown> | undefined | null>
): {
  dateOfBirth: string | null;
  gender: string | null;
} {
  let dateOfBirth: string | null = null;
  let gender: string | null = null;

  for (const src of sources) {
    if (!dateOfBirth) {
      dateOfBirth = readNonEmptyDemographicField(src, ['dateOfBirth', 'dob', 'birthDate', 'date_of_birth']);
    }
    if (!gender) {
      gender = readNonEmptyDemographicField(src, ['gender', 'sex']);
    }
    if (dateOfBirth && gender) break;
  }

  return { dateOfBirth, gender };
}

/**
 * Formats an explicit Date of Birth string cleanly; returns null if empty or null.
 */
export function formatWorkerDateOfBirth(rawDob?: string | null): string | null {
  if (!rawDob || typeof rawDob !== 'string') return null;
  const trimmed = rawDob.trim();
  if (!trimmed || EMPTY_STRING_VALUES.has(trimmed.toLowerCase())) return null;

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(dt.getTime()) && dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day) {
      return dt.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime()) && /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return parsed.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    });
  }

  return trimmed;
}

/**
 * Formats an explicit backend Gender enum/string cleanly; returns null if empty or null.
 */
export function formatWorkerGender(rawGender?: string | null): string | null {
  if (!rawGender || typeof rawGender !== 'string') return null;
  const trimmed = rawGender.trim();
  if (!trimmed || EMPTY_STRING_VALUES.has(trimmed.toLowerCase())) return null;

  const upper = trimmed.toUpperCase().replace(/[\s-]+/g, '_');
  if (GENDER_LABELS[upper]) {
    return GENDER_LABELS[upper];
  }

  return trimmed
    .toLowerCase()
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
