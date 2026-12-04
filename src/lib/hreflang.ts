/**
 * Validation of hreflang values as Google reads them:
 * an ISO 639-1 language, optionally a script (ISO 15924) and/or an ISO 3166-1 alpha-2 region,
 * or the special value "x-default".
 */

export interface HreflangValidation {
  valid: boolean;
  /** Normalised form, e.g. "en-GB". */
  normalized: string;
  problem?: string;
  suggestion?: string;
}

const languages = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const scripts = new Intl.DisplayNames(['en'], { type: 'script', fallback: 'none' });

/** Frequent mistakes worth a specific hint. Only codes that are not real languages (so not "se" or "kr"). */
const LANGUAGE_MISTAKES: Record<string, string> = {
  jp: 'ja', // Japanese
  cn: 'zh', // Chinese
  ua: 'uk', // Ukrainian
  gr: 'el', // Greek
  cz: 'cs', // Czech
  dk: 'da', // Danish
  vn: 'vi', // Vietnamese
  iw: 'he', // deprecated code for Hebrew
  in: 'id', // deprecated code for Indonesian
  ji: 'yi', // deprecated code for Yiddish
};
const REGION_MISTAKES: Record<string, string> = { UK: 'GB' };
/** Valid in BCP 47 but not ISO 3166-1 alpha-2, so Google does not accept them. */
const UNSUPPORTED_REGIONS = new Set(['EU', 'UN', 'EZ', 'UK']);

export function validateHreflang(raw: string): HreflangValidation {
  const value = raw.trim();
  if (value.toLowerCase() === 'x-default') return { valid: true, normalized: 'x-default' };

  if (value.includes('_')) {
    const fixed = value.replace(/_/g, '-');
    return { valid: false, normalized: value, problem: 'Uses an underscore instead of a hyphen', suggestion: fixed };
  }

  const parts = value.split('-');
  const lang = parts[0].toLowerCase();

  if (LANGUAGE_MISTAKES[lang]) {
    const suggestion = [LANGUAGE_MISTAKES[lang], ...parts.slice(1)].join('-');
    return { valid: false, normalized: value, problem: `"${parts[0]}" is not a language code`, suggestion };
  }
  if (lang.length !== 2 || !languages.of(lang)) {
    if (lang.length === 2 && regions.of(lang.toUpperCase())) {
      return { valid: false, normalized: value, problem: `"${parts[0]}" is a country, not a language. Start with the language, e.g. "en-${lang.toUpperCase()}"` };
    }
    return { valid: false, normalized: value, problem: `"${parts[0]}" is not an ISO 639-1 language code` };
  }

  let script: string | undefined;
  let region: string | undefined;
  for (const part of parts.slice(1)) {
    if (/^[a-z]{4}$/i.test(part) && !script && !region) {
      script = part[0].toUpperCase() + part.slice(1).toLowerCase();
      if (!scripts.of(script)) return { valid: false, normalized: value, problem: `"${part}" is not a script code` };
    } else if (/^[a-z]{2}$/i.test(part) && !region) {
      region = part.toUpperCase();
      if (REGION_MISTAKES[region]) {
        return {
          valid: false,
          normalized: value,
          problem: `"${part}" is not an ISO 3166-1 country code`,
          suggestion: `${lang}-${REGION_MISTAKES[region]}`,
        };
      }
      if (UNSUPPORTED_REGIONS.has(region) || !regions.of(region)) {
        return { valid: false, normalized: value, problem: `"${part}" is not an ISO 3166-1 country code` };
      }
    } else {
      return { valid: false, normalized: value, problem: `Unexpected part "${part}"` };
    }
  }

  return { valid: true, normalized: [lang, script, region].filter(Boolean).join('-') };
}

/** Language part of a hreflang or lang attribute: "en-GB" → "en". */
export function primaryLanguage(code: string | undefined | null): string | undefined {
  return code?.trim().split(/[-_]/)[0]?.toLowerCase() || undefined;
}
