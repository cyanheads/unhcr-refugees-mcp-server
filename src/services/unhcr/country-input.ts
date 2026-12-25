/**
 * @fileoverview Country input normalization for the `origin` / `asylum`
 * filters. Normalizes what is certain and rejects what is ambiguous: ISO3 in
 * any case is accepted, ISO 3166-1 alpha-2 is rewritten to ISO3 through
 * UNHCR's country table (except UNHCR's `UK` for Unknown, which resolves
 * through the alias table to `GBR`), UNHCR's own codes are refused with the
 * exact ISO3 to pass instead, and exact normalized country names (aliases,
 * everyday short names, and unique matches on UNHCR's `name`, `nameLong`,
 * `nameShort`, or `nameFormal`) resolve to their ISO3. UNHCR codes are never
 * normalized because three of them are valid ISO3 codes for other countries
 * (AUS is Austria, ARE is Egypt, MAR is Martinique in UNHCR's scheme).
 * @module services/unhcr/country-input
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { COUNTRY_ALIASES, normalizeName, SHORT_COUNTRY_NAMES } from './country-aliases.js';
import type { Country } from './types.js';

/**
 * Most distinct codes one `origin` / `asylum` filter may list: above the 229
 * ISO3 codes UNHCR's table can be queried by, so every queryable country fits
 * in one filter. UNHCR itself sets no limit on a code list.
 */
export const MAX_COUNTRY_CODES = 250;

/** Lookup indexes over UNHCR's country table. */
export interface CountryTable {
  byIso2: ReadonlyMap<string, Country>;
  byIso3: ReadonlyMap<string, Country>;
  /**
   * Exact {@link normalizeName}d match over `name`, `nameLong`, `nameShort`,
   * and `nameFormal`. `null` marks a normalized name shared by two countries,
   * which is never resolved.
   */
  byName: ReadonlyMap<string, Country | null>;
  byUnhcrCode: ReadonlyMap<string, Country>;
}

/** An ISO2 or exact country-name → ISO3 rewrite, echoed in `applied_scope.normalized`. */
export interface CodeRewrite {
  input: string;
  iso3: string;
}

/** Outcome of validating a list of country codes or exact names. */
export type CountryResolution =
  | { ok: true; iso3: string[]; normalized: CodeRewrite[] }
  | {
      ok: false;
      /** Entries with no exact suggestion (partial names, ambiguous names, typos). */
      unresolved: string[];
      /** One sentence per entry the server can name an exact ISO3 for (UNHCR codes). */
      suggestions: string[];
      /** Every rejected input, in order. */
      unknown: string[];
    };

/** Delimiter split matching pre-name-resolution behavior (`"SYR AFG"`, `"['DEU','AUT']"`). */
const splitDelimiters = (text: string): string[] =>
  text.split(/[\s,[\]"']+/).filter((part) => part !== '');

/** Strip one outer pair of matching quotes after trimming, keeping internal apostrophes intact. */
function stripOuterQuotes(text: string): string {
  const trimmed = text.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** Split a string on commas, stripping optional outer brackets and per-element quotes. */
function splitCommaElements(text: string): string[] {
  const inner = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1).trim() : text.trim();
  if (inner === '') return [];
  return inner
    .split(',')
    .map(stripOuterQuotes)
    .filter((part) => part !== '');
}

/** Throw `too_many_country_codes` when distinct entries exceed {@link MAX_COUNTRY_CODES}. */
function assertWithinCap(count: number, field: string): void {
  if (count <= MAX_COUNTRY_CODES) return;
  throw validationError(
    `${field} lists ${count} distinct country codes; the limit is ${MAX_COUNTRY_CODES}.`,
    {
      reason: 'too_many_country_codes',
      field,
      count,
      max: MAX_COUNTRY_CODES,
      recovery: {
        hint: `List at most ${MAX_COUNTRY_CODES} distinct codes in ${field}, or leave ${field} empty and set expand to list every country.`,
      },
    },
  );
}

/** Count distinct entries case-insensitively. */
function distinctCount(entries: readonly string[]): number {
  const seen = new Set<string>();
  for (const entry of entries) seen.add(entry.toUpperCase());
  return seen.size;
}

/** Deduplicate entries case-insensitively while preserving the first occurrence's spelling. */
function dedupeCaseInsensitive(entries: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const entry of entries) {
    const key = entry.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }
  return unique;
}

/** Index UNHCR's country table. Entries without an ISO3 code cannot be queried and are skipped. */
export function buildCountryTable(countries: readonly Country[]): CountryTable {
  const byIso3 = new Map<string, Country>();
  const byIso2 = new Map<string, Country>();
  const byUnhcrCode = new Map<string, Country>();
  const byName = new Map<string, Country | null>();
  for (const country of countries) {
    if (!country.iso3) continue;
    byIso3.set(country.iso3, country);
    if (country.iso2) byIso2.set(country.iso2, country);
    byUnhcrCode.set(country.unhcrCode, country);
    for (const rawName of [country.name, country.nameLong, country.nameShort, country.nameFormal]) {
      if (!rawName) continue;
      const key = normalizeName(rawName);
      if (!key) continue;
      const existing = byName.get(key);
      if (existing === undefined) byName.set(key, country);
      else if (existing !== country) byName.set(key, null);
    }
  }
  return { byIso3, byIso2, byName, byUnhcrCode };
}

/**
 * Parse a filter value into trimmed raw entries before the country table loads,
 * preserving multi-word names and comma-containing names (`"Sri Lanka"`,
 * `"Bonaire, Saint Eustatius and Saba"`) while still recognizing JSON-stringified
 * arrays (`'["DEU","AUT"]'`, `'["Sri Lanka","Iran"]'`) and treating blank or
 * delimiter-only values as unset.
 *
 * Enforces {@link MAX_COUNTRY_CODES} on distinct entries before any upstream
 * request, throwing `too_many_country_codes`.
 */
export function parseCodeList(value: string | string[] | undefined, field: string): string[] {
  if (value === undefined) return [];
  if (Array.isArray(value)) {
    const entries = dedupeCaseInsensitive(
      value.map((part) => part.trim()).filter((part) => part !== ''),
    );
    assertWithinCap(entries.length, field);
    return entries;
  }

  const trimmed = value.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
        return parseCodeList(parsed, field);
      }
    } catch {
      // Not valid JSON (e.g. single-quoted or unquoted bracketed list); handle below.
    }
  }

  if (splitDelimiters(trimmed).length === 0) return [];

  // Enforce the cap before any upstream read: comma-separated elements, or whitespace tokens when no comma.
  if (trimmed.includes(',')) {
    assertWithinCap(distinctCount(splitCommaElements(trimmed)), field);
  } else {
    assertWithinCap(distinctCount(splitDelimiters(trimmed)), field);
  }
  return [trimmed];
}

type SingleMatch =
  | { kind: 'iso3'; iso3: string }
  | { kind: 'rewrite'; input: string; iso3: string }
  | { kind: 'unhcr'; code: string; suggestion: string }
  | { kind: 'none' };

/**
 * Try one trimmed candidate in exact priority order:
 * 1. ISO3
 * 2. ISO2 (skipping keys owned by `COUNTRY_ALIASES`, namely `UK`)
 * 3. UNHCR-code refusal
 * 4. Exact normalized match on `COUNTRY_ALIASES`, `SHORT_COUNTRY_NAMES`, or a unique `table.byName`
 */
function matchExact(raw: string, table: CountryTable): SingleMatch {
  const upper = raw.toUpperCase();
  if (table.byIso3.has(upper)) return { kind: 'iso3', iso3: upper };

  const norm = normalizeName(raw);
  const aliasIso3 = norm ? COUNTRY_ALIASES.get(norm) : undefined;
  // A common name is never read as ISO2: UNHCR's table gives "Unknown" the alpha-2 code UK.
  const byIso2 = aliasIso3 === undefined ? table.byIso2.get(upper) : undefined;
  if (byIso2?.iso3) return { kind: 'rewrite', input: upper, iso3: byIso2.iso3 };

  const byUnhcr = table.byUnhcrCode.get(upper);
  if (byUnhcr?.iso3) {
    return {
      kind: 'unhcr',
      code: upper,
      suggestion: `${upper} is UNHCR's code for ${byUnhcr.name}; pass ${byUnhcr.iso3}.`,
    };
  }

  if (norm) {
    const mappedIso3 = aliasIso3 ?? SHORT_COUNTRY_NAMES.get(norm);
    if (mappedIso3 !== undefined) {
      if (table.byIso3.has(mappedIso3)) {
        return { kind: 'rewrite', input: raw, iso3: mappedIso3 };
      }
      return { kind: 'none' };
    }
    const byName = table.byName.get(norm);
    if (byName?.iso3) return { kind: 'rewrite', input: raw, iso3: byName.iso3 };
  }

  return { kind: 'none' };
}

/**
 * Expand one raw entry against the loaded country table: try the whole entry
 * first, then (when it came from a string or contains delimiters) comma-separated
 * elements, and fall back to the legacy delimiter split for any element that is
 * not an exact match.
 */
function expandEntry(raw: string, table: CountryTable, allowSplit: boolean): string[] {
  const trimmed = raw.trim();
  if (trimmed === '') return [];
  if (matchExact(trimmed, table).kind !== 'none') return [trimmed];
  if (!allowSplit) return [trimmed];

  const commaParts = splitCommaElements(trimmed);
  const expanded: string[] = [];
  for (const part of commaParts) {
    if (matchExact(part, table).kind !== 'none') {
      expanded.push(part);
    } else {
      expanded.push(...splitDelimiters(part));
    }
  }
  return expanded;
}

/**
 * Validate codes and exact country names against UNHCR's country table.
 * When `options.field` is supplied, also enforces {@link MAX_COUNTRY_CODES}
 * after splitting mixed comma-and-whitespace strings.
 */
export function resolveCountryCodes(
  entries: readonly string[],
  table: CountryTable,
  options: { allowSplit?: boolean; field?: string } = {},
): CountryResolution {
  const allowSplit = options.allowSplit ?? true;
  const expanded = dedupeCaseInsensitive(
    entries.flatMap((entry) => expandEntry(entry, table, allowSplit)),
  );
  if (options.field) assertWithinCap(expanded.length, options.field);

  const iso3: string[] = [];
  const normalized: CodeRewrite[] = [];
  const unknown: string[] = [];
  const unresolved: string[] = [];
  const suggestions: string[] = [];

  for (const entry of expanded) {
    const match = matchExact(entry, table);
    switch (match.kind) {
      case 'iso3':
        iso3.push(match.iso3);
        break;
      case 'rewrite':
        iso3.push(match.iso3);
        normalized.push({ input: match.input, iso3: match.iso3 });
        break;
      case 'unhcr':
        unknown.push(match.code);
        suggestions.push(match.suggestion);
        break;
      case 'none': {
        const label = /\s/.test(entry) ? entry : entry.toUpperCase();
        unknown.push(label);
        unresolved.push(label);
        break;
      }
    }
  }

  if (unknown.length > 0) return { ok: false, unknown, unresolved, suggestions };
  return { ok: true, iso3: [...new Set(iso3)], normalized };
}
