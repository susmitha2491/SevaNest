/**
 * Date and Time Formatter for SevaNest Admin Portal.
 * Formats all timestamps in Indian Standard Time (IST - Asia/Kolkata / UTC+05:30).
 */

function parseTimestampInput(dateInput: unknown): Date | null {
  if (dateInput === undefined || dateInput === null || dateInput === '') return null;

  try {
    let date: Date;
    if (dateInput instanceof Date) {
      date = dateInput;
    } else if (typeof dateInput === 'number') {
      if (!Number.isFinite(dateInput)) return null;
      date = new Date(Math.abs(dateInput) < 100000000000 ? dateInput * 1000 : dateInput);
    } else if (typeof dateInput === 'string') {
      const trimmed = dateInput.trim();
      if (!trimmed) return null;
      if (/^\d+(\.\d+)?$/.test(trimmed)) {
        const num = Number(trimmed);
        if (!Number.isFinite(num)) return null;
        date = new Date(Math.abs(num) < 100000000000 ? num * 1000 : num);
      } else {
        date = new Date(trimmed);
      }
    } else {
      return null;
    }

    return isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

export function formatDateTimeIST(dateInput: string | number | Date | undefined | null): string {
  const date = parseTimestampInput(dateInput);
  if (!date) return '—';

  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    })
      .format(date)
      .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
  } catch {
    return '—';
  }
}

/**
 * Formats timestamps for CSV and Excel exports in Asia/Kolkata (IST) with seconds
 * (e.g., "09 Oct 2026, 10:12:24 AM IST"). Prevents double timezone conversion when
 * already formatted as IST, and preserves date-only strings without inventing times.
 */
export function formatExportDateTimeIST(
  dateInput: unknown,
  fallback: string = '—'
): string {
  if (dateInput === undefined || dateInput === null) return fallback;

  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (!trimmed) return fallback;
    if (/^\d{2}\s+[A-Za-z]{3}\s+\d{4},.+\bIST$/i.test(trimmed)) {
      return trimmed;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return formatDateIST(trimmed);
    }
  }

  const date = parseTimestampInput(dateInput);
  if (!date) return fallback;

  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    })
      .format(date)
      .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
  } catch {
    return fallback;
  }
}

/**
 * Formats a registration date or timestamp to IST date and time.
 * If the input is a non-date text string (such as 'Recent' or 'Prior' from test fixtures),
 * it returns that string as-is.
 */
export function formatRegistrationDateIST(dateInput: string | number | Date | undefined | null): string {
  if (dateInput === undefined || dateInput === null || dateInput === '') return '—';

  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (!trimmed) return '—';
    const parsed = Date.parse(trimmed);
    if (isNaN(parsed)) {
      return trimmed;
    }
    return formatDateTimeIST(parsed);
  }

  return formatDateTimeIST(dateInput);
}

export function formatDateIST(dateInput: string | number | Date | undefined | null): string {
  if (!dateInput) return '—';

  try {
    const date = new Date(dateInput);
    if (isNaN(date.getTime())) {
      return '—';
    }

    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return '—';
  }
}
