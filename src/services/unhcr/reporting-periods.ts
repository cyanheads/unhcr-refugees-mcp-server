/**
 * @fileoverview Verified statistical reporting periods for the legacy year-only
 * API, computed per call from the UTC year and the latest year the demographics
 * dataset publishes. UNHCR publishes demographics only with its annual end-year
 * release (mid-June of the following year), so any year up to `UTC year - 2` is
 * annual without a lookup, later years up to the demographics latest year `D`
 * are annual, `D + 1` is the January–June mid-year release, and anything past
 * `D + 1` (or when `D` is unavailable) reads unverified. IDMC publishes its
 * annual figures in May, so its mid-year carry-forward label expires on 1 May of
 * `year + 1`.
 * https://www.unhcr.org/refugee-statistics/methodology
 * @module services/unhcr/reporting-periods
 */

import type { Dataset, ProbedDataset } from './codes.js';
import release from './displacement-release.json' with { type: 'json' };

/** Include the release in staged provenance so SQL projections retain it. */
export const FLOW_SOURCE = `UNHCR displacement flows (refugees ${release.version}, published ${release.published})`;

const PERIODS = {
  'displacement-flows': {
    series: FLOW_SOURCE,
    annual: 'January through December.',
    midYear: () => 'January through June.',
  },
  population: {
    series: 'UNHCR population',
    annual: 'stocks at 31 December; returns from January through December.',
    midYear: () => 'stocks at 30 June; returns from January through June.',
  },
  'asylum-applications': {
    series: 'UNHCR asylum applications',
    annual: 'January through December.',
    midYear: () => 'January through June.',
  },
  'asylum-decisions': {
    series: 'UNHCR asylum decisions',
    annual: 'January through December.',
    midYear: () => 'January through June.',
  },
  solutions: {
    series: 'UNHCR durable solutions',
    annual: 'January through December.',
    midYear: () => 'January through June.',
  },
  demographics: {
    series: 'UNHCR demographics',
    annual: 'annual collection; stocks at 31 December and returns during the year.',
  },
  unrwa: {
    series: 'UNRWA refugee registrations',
    annual: 'year-end reporting period.',
    midYear: (year: number) => `June ${year} reporting period.`,
  },
  idmc: {
    series: 'IDMC conflict displacement',
    annual: 'year-end stocks.',
    midYear: (year: number) => `end-${year - 1} stock carried forward.`,
  },
} as const satisfies Record<
  Dataset,
  { series: string; annual: string; midYear?: (year: number) => string }
>;

/**
 * Latest row year guaranteed to be annual without consulting demographics
 * coverage: UNHCR publishes end-year statistics in June of the following year,
 * so any year at or before `UTC year - 2` has already had its annual release.
 */
export function annualCutoffYear(observedAt: number): number {
  return new Date(observedAt).getUTCFullYear() - 2;
}

/**
 * Whether resolving reporting periods for a window ending at `latestYear`
 * requires the demographics dataset's latest published year.
 */
export function needsDemographicsCoverage(
  dataset: ProbedDataset,
  latestYear: number,
  observedAt: number,
): boolean {
  return dataset !== 'demographics' && latestYear > annualCutoffYear(observedAt);
}

/**
 * Describe only years present in the source, compacting contiguous years that
 * share a release period. Country caveats can narrow the publication window.
 */
export function reportingPeriods(
  dataset: Dataset,
  years: Iterable<number>,
  observedAt: number,
  demographicsLatestYear?: number,
): string[] {
  const series = PERIODS[dataset];
  const cutoffYear = annualCutoffYear(observedAt);
  const spans: { first: number; last: number; period: string }[] = [];
  for (const year of [...new Set(years)].sort((a, b) => a - b)) {
    let period: string;
    if (dataset === 'displacement-flows') {
      period =
        year === release.latestYear && release.endMonth === 6
          ? PERIODS[dataset].midYear()
          : PERIODS[dataset].annual;
    } else if (dataset === 'demographics' || year <= cutoffYear) {
      period = series.annual;
    } else if (demographicsLatestYear !== undefined && year <= demographicsLatestYear) {
      period = series.annual;
    } else if (
      demographicsLatestYear !== undefined &&
      year === demographicsLatestYear + 1 &&
      'midYear' in series
    ) {
      period =
        dataset === 'idmc' && observedAt >= Date.UTC(year + 1, 4, 1)
          ? 'reporting period unverified.'
          : series.midYear(year);
    } else {
      period = 'reporting period unverified.';
    }
    const previous = spans.at(-1);
    if (previous && previous.last === year - 1 && previous.period === period) previous.last = year;
    else spans.push({ first: year, last: year, period });
  }
  return spans.map(
    ({ first, last, period }) =>
      `${first === last ? first : `${first}–${last}`} · ${series.series}: ${period}`,
  );
}
