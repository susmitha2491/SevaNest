const LANGUAGE_CODE_TO_NAME: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  te: 'Telugu',
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  bn: 'Bengali',
  gu: 'Gujarati',
  pa: 'Punjabi',
  ur: 'Urdu',
  or: 'Odia',
};

const LANGUAGE_NAME_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(LANGUAGE_CODE_TO_NAME).map(([code, name]) => [name.toLowerCase(), code])
);

/**
 * Formats an ISO 639-1 language code (or display name) into its human-readable name.
 */
export function formatLanguageName(lang: string): string {
  const trimmed = String(lang || '').trim();
  if (!trimmed) return '';
  return LANGUAGE_CODE_TO_NAME[trimmed.toLowerCase()] || trimmed;
}

/**
 * Matches worker language arrays (which may hold ISO codes like 'te' or names like 'Telugu')
 * against a free-text language filter entered in either form (e.g. 'Telugu', 'te', 'Hindi, Telugu').
 */
export function languagesMatchFilter(languages: string[] | undefined, filterText: string): boolean {
  const tokens = filterText
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  if (tokens.length === 0) return true;
  if (!Array.isArray(languages) || languages.length === 0) return false;

  const expandedWorkerTokens = new Set<string>();
  for (const rawLang of languages) {
    const lower = String(rawLang || '').trim().toLowerCase();
    if (!lower) continue;
    expandedWorkerTokens.add(lower);
    const full = LANGUAGE_CODE_TO_NAME[lower]?.toLowerCase();
    if (full) expandedWorkerTokens.add(full);
    const code = LANGUAGE_NAME_TO_CODE[lower];
    if (code) expandedWorkerTokens.add(code);
  }

  return tokens.some((query) => {
    const altCode = LANGUAGE_NAME_TO_CODE[query];
    const altFull = LANGUAGE_CODE_TO_NAME[query]?.toLowerCase();
    for (const candidate of expandedWorkerTokens) {
      if (candidate.includes(query)) return true;
      if (altCode && candidate === altCode) return true;
      if (altFull && candidate.includes(altFull)) return true;
    }
    return false;
  });
}
