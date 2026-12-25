/**
 * @fileoverview Value and identity normalization for UNHCR rows. One upstream
 * row mixes integers, numeric strings (`"0"`), and `"-"` — UNHCR's marker for a
 * category that is not applicable or was not collected. A number or numeric
 * string becomes a number, `"-"` becomes `null`, and anything else becomes
 * `null` and is counted so the tool can say so rather than invent a zero.
 * @module services/unhcr/normalize
 */

import {
  type DataRow,
  POPULATION_FIELDS,
  type PopulationField,
  type PopulationRow,
  type RawRow,
  type RowIdentity,
} from './types.js';

/**
 * First year UNHCR published named-country figures in `/population/` for
 * columns where the endpoint sends `"0"` instead of `"-"` in earlier years.
 * `oip` already arrives as `"-"` before 2018.
 */
export const POPULATION_FIRST_YEAR: Partial<Record<PopulationField, number>> = {
  returned_refugees: 1965,
  idps: 1993,
  returned_idps: 1997,
  ooc: 1997,
  asylum_seekers: 2000,
  stateless: 2004,
  hst: 2019,
};

/**
 * Turn pre-publication `"0"` cells in normalized `/population/` rows into
 * `null`, keeping any non-zero value (such as 1993–1999 world and `UNK`
 * `asylum_seekers` totals) and every zero in or after the column's first year.
 * Returns the columns where at least one zero was converted, in column order.
 */
export function nullPrePublicationZeros(rows: PopulationRow[]): PopulationField[] {
  const converted = new Set<PopulationField>();
  for (const row of rows) {
    for (const field of POPULATION_FIELDS) {
      const firstYear = POPULATION_FIRST_YEAR[field];
      if (firstYear !== undefined && row.year < firstYear && row[field] === 0) {
        row[field] = null;
        converted.add(field);
      }
    }
  }
  return POPULATION_FIELDS.filter((field) => converted.has(field));
}

/** Running count of upstream values that were neither numeric nor `"-"`. */
export interface ValueTally {
  unexpected: number;
}

const NUMERIC = /^-?\d+(?:\.\d+)?$/;

/** Normalize one count cell. */
export function toCount(value: unknown, tally: ValueTally): number | null {
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    tally.unexpected++;
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '-') return null;
    if (NUMERIC.test(trimmed)) return Number(trimmed);
  }
  tally.unexpected++;
  return null;
}

/** Normalize a year cell; a year that is not an integer is a malformed row. */
export function toYear(value: unknown): number | undefined {
  const year = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof year === 'number' && Number.isInteger(year) ? year : undefined;
}

/** Normalize a code or name cell: trimmed, with `""` and `"-"` meaning summed. */
export function toIdentityText(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  return trimmed === '' || trimmed === '-' ? null : trimmed;
}

/** Normalize the seven identity columns of a data row. */
export function toIdentity(raw: RawRow, year: number): RowIdentity {
  return {
    year,
    origin_iso3: toIdentityText(raw.coo_iso),
    origin_unhcr_code: toIdentityText(raw.coo),
    origin_name: toIdentityText(raw.coo_name),
    asylum_iso3: toIdentityText(raw.coa_iso),
    asylum_unhcr_code: toIdentityText(raw.coa),
    asylum_name: toIdentityText(raw.coa_name),
  };
}

/** Copy just the seven identity columns of a normalized row. */
export function pickIdentity(row: RowIdentity): RowIdentity {
  return {
    year: row.year,
    origin_iso3: row.origin_iso3,
    origin_unhcr_code: row.origin_unhcr_code,
    origin_name: row.origin_name,
    asylum_iso3: row.asylum_iso3,
    asylum_unhcr_code: row.asylum_unhcr_code,
    asylum_name: row.asylum_name,
  };
}

/**
 * Normalize one data row: identity plus the listed count columns. Returns
 * `undefined` for a row with no usable year, which cannot be placed in a
 * series; the caller counts such rows apart from the tallied values.
 */
export function toDataRow<F extends string>(
  raw: RawRow,
  fields: readonly F[],
  tally: ValueTally,
): DataRow<F> | undefined {
  const year = toYear(raw.year);
  if (year === undefined) return;
  const counts = {} as Record<F, number | null>;
  for (const field of fields) counts[field] = toCount(raw[field], tally);
  return { ...toIdentity(raw, year), ...counts };
}
