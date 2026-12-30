/**
 * @fileoverview unhcr_get_demographics — year-end stocks (2001 to the latest
 * year) by population type, sex, and age band, by origin and/or asylum
 * country, with separate coverage shares for sex and age. A sex breakdown
 * does not guarantee any ages were recorded for either sex.
 * These totals come from a separate collection and need not match
 * unhcr_get_population.
 * @module mcp-server/tools/definitions/get-demographics
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import type { ColumnSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { DEMOGRAPHIC_TYPES, POPULATION_TYPES } from '@/services/unhcr/codes.js';
import { matchFootnotes, withFolded } from '@/services/unhcr/footnote-match.js';
import { pickIdentity } from '@/services/unhcr/normalize.js';
import type { DemographicsField, DemographicsRow, RowIdentity } from '@/services/unhcr/types.js';
import { getUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import { blankAsUnset, codeList, resultInputs, scopeInputs } from '../shared/inputs.js';
import { cell, count, table } from '../shared/markdown.js';
import {
  dataEnrichment,
  identityCells,
  identityFields,
  normalizationNotes,
  renderFootnotes,
  renderNotesAndAttribution,
  renderResultHeader,
  sharedResultFields,
} from '../shared/outputs.js';
import { finishRows } from '../shared/results.js';
import { resolveScope } from '../shared/scope.js';

const SEXES = [
  { key: 'female', upstream: 'f', label: 'Females', short: 'F' },
  { key: 'male', upstream: 'm', label: 'Males', short: 'M' },
] as const;

const KNOWN_AGES = [
  { key: '0_4', upstream: '0_4', label: 'aged 0–4', short: '0–4' },
  { key: '5_11', upstream: '5_11', label: 'aged 5–11', short: '5–11' },
  { key: '12_17', upstream: '12_17', label: 'aged 12–17', short: '12–17' },
  { key: '18_59', upstream: '18_59', label: 'aged 18–59', short: '18–59' },
  { key: '60_plus', upstream: '60', label: 'aged 60 or older', short: '60+' },
] as const;

const AGE_BANDS = [
  ...KNOWN_AGES,
  { key: 'unknown_age', upstream: 'other', label: 'of unknown age', short: 'unknown age' },
  { key: 'total', upstream: 'total', label: 'of all ages (the sum of the bands)', short: 'total' },
] as const;

type BandField = `${(typeof SEXES)[number]['key']}_${(typeof AGE_BANDS)[number]['key']}`;

/** The fourteen sex × age columns, female first, in output order. */
const BANDS = SEXES.flatMap((sex) =>
  AGE_BANDS.map((band) => ({
    field: `${sex.key}_${band.key}` as BandField,
    upstream: `${sex.upstream}_${band.upstream}` as DemographicsField,
    sex: sex.upstream,
    knownAge: band.key !== 'unknown_age' && band.key !== 'total',
    description: `${sex.label} ${band.label}.`,
    header: `${sex.short} ${band.short}`,
  })),
);

/** A demographics row in output shape. */
type DemographicsOutputRow = RowIdentity &
  Record<BandField, number | null> & {
    disaggregated: boolean;
    population_type: string | null;
    sex_disaggregated_share: number | null;
    age_disaggregated_share: number | null;
    total: number | null;
  };

/** A missing band need not prevent subtraction, but a contradictory published count does. */
function knownAgeCount(row: DemographicsRow, sex: 'f' | 'm'): number | null {
  const total = row[`${sex}_total`];
  const unknown = row[`${sex}_other`];
  if (total === null || unknown === null || unknown < 0 || unknown > total) return null;
  const known = total - unknown;
  let sum = 0;
  let complete = true;
  for (const band of KNOWN_AGES) {
    const count = row[`${sex}_${band.upstream}`];
    if (count === null) complete = false;
    else if (count < 0) return null;
    else sum += count;
  }
  return sum > known || (complete && sum !== known) ? null : known;
}

/** Compute coverage from the published totals before hiding placeholder zeros. */
function toOutputRow(row: DemographicsRow): DemographicsOutputRow {
  const { f_total: female, m_total: male, total } = row;
  const bySex = female !== null && male !== null && female >= 0 && male >= 0 ? female + male : null;
  const known = { f: knownAgeCount(row, 'f'), m: knownAgeCount(row, 'm') };
  const denominator =
    total !== null && total > 0 && bySex !== null && bySex <= total ? total : null;
  const noBreakdown =
    denominator !== null &&
    bySex === 0 &&
    BANDS.every(({ upstream }) => row[upstream] === 0 || row[upstream] === null);
  const share = (count: number | null) =>
    denominator === null || count === null
      ? null
      : Math.round((count / denominator) * 10_000) / 10_000;
  const bands = Object.fromEntries(
    BANDS.map((band) => {
      const sexTotal = row[`${band.sex}_total`];
      const noAges = band.knownAge && sexTotal !== null && sexTotal > 0 && known[band.sex] === 0;
      return [band.field, noBreakdown || noAges ? null : row[band.upstream]];
    }),
  ) as Record<BandField, number | null>;
  return {
    ...pickIdentity(row),
    population_type: row.population_type,
    total: row.total,
    ...bands,
    disaggregated: (female !== null && female > 0) || (male !== null && male > 0),
    sex_disaggregated_share: share(bySex),
    age_disaggregated_share: share(known.f === null || known.m === null ? null : known.f + known.m),
  };
}

/** Rows of one year and scope follow the `population_types` code order; unknown codes last. */
const TYPE_ORDER: readonly (string | null)[] = DEMOGRAPHIC_TYPES;
const typeRank = (code: string | null): number => {
  const rank = TYPE_ORDER.indexOf(code);
  return rank === -1 ? TYPE_ORDER.length : rank;
};

const typeLabel = (code: string | null): string => {
  if (code === null) return '—';
  const label = POPULATION_TYPES.find((type) => type.code === code)?.label;
  return cell(label ? `${code} ${label}` : code);
};

function dataNotes(counts: { unexpectedValues: number; yearlessRows: number }): string[] {
  return [
    'Counts are year-end stocks by population type: people in each situation on 31 December. Rows of type RET and RDP count returns during the year (flows).',
    'sex_disaggregated_share divides the sum of the sex totals by total. age_disaggregated_share subtracts both unknown-age counts from that sum before dividing. A zero denominator or missing or inconsistent inputs give a null share.',
    'When a positive sex total equals its unknown-age count and no age band contradicts it, the five age bands for that sex are null. A positive row with both sex totals zero and no other counts has nulls in all bands. Published zeros elsewhere are retained.',
    'Demographic totals come from a separate collection and can differ from unhcr_get_population for the same scope and year.',
    'Values below 5 are rounded to the nearest multiple of 5, so small counts are approximate.',
    ...normalizationNotes(counts),
  ];
}

const percent = (share: number | null) => (share === null ? '—' : `${(share * 100).toFixed(2)}%`);

const bandSchema = (band: (typeof BANDS)[number]) =>
  z
    .number()
    .nullable()
    .describe(
      `${band.description} Null if unavailable, if the row has no sex breakdown${band.knownAge ? ', or if this sex has a positive total but no known ages' : ''}.`,
    );

const bandShape = Object.fromEntries(BANDS.map((band) => [band.field, bandSchema(band)])) as Record<
  BandField,
  ReturnType<typeof bandSchema>
>;

const STAGED_TYPES: Partial<Record<keyof DemographicsOutputRow & string, ColumnSchema['type']>> = {
  population_type: 'VARCHAR',
  disaggregated: 'BOOLEAN',
  sex_disaggregated_share: 'DOUBLE',
  age_disaggregated_share: 'DOUBLE',
};

/** This tool's list input for one normalize mode. */
export const demographicLists = (normalize: boolean) => ({
  population_types: codeList(DEMOGRAPHIC_TYPES, 'A population-type code.', normalize).describe(
    'Keep only these population types, case-insensitive: REF refugees, ASY asylum-seekers, OIP other people in need of international protection, IDP internally displaced, STA stateless, OOC others of concern, HST host community, RET returned refugees, RDP returned IDPs. Decode them with unhcr_list_reference (topic population_types). Omit for every type.',
  ),
});

export const getDemographicsTool = tool('unhcr_get_demographics', {
  title: 'UNHCR demographics',
  description:
    'Get UNHCR year-end stocks (2001 to the latest year) broken down by population type, sex, and age band (0–4, 5–11, 12–17, 18–59, 60+, unknown age), by country of origin and/or asylum. Each row gives separate coverage shares for sex and age. Age bands are null for a sex with no ages recorded. These totals come from a separate collection and need not match unhcr_get_population.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

  input: z.object({
    ...scopeInputs,
    ...demographicLists(true),
    sort_by: blankAsUnset(z.enum(['year', 'total']).default('year')).describe(
      'Order of the full result before the inline cut. year (default) orders by year newest first, then origin ISO3, then asylum ISO3, then population type; total orders largest first, nulls last.',
    ),
    ...resultInputs,
  }),

  output: z.object({
    rows: z
      .array(
        z
          .object({
            ...identityFields,
            population_type: z
              .string()
              .nullable()
              .describe(
                'Population-type code (REF, ASY, OIP, IDP, STA, OOC, HST, RET, RDP); decode with unhcr_list_reference (topic population_types).',
              ),
            total: z
              .number()
              .nullable()
              .describe(
                'Everyone of this population type in this scope, broken down or not. Null when UNHCR marks it not applicable or not collected.',
              ),
            ...bandShape,
            disaggregated: z
              .boolean()
              .describe(
                'True when either reported sex total is positive, even if all ages are unknown.',
              ),
            sex_disaggregated_share: z
              .number()
              .nullable()
              .describe(
                'Share with known sex, (female_total + male_total) ÷ total, rounded to 4 decimals. Null for zero total or missing or inconsistent totals.',
              ),
            age_disaggregated_share: z
              .number()
              .nullable()
              .describe(
                'Share with known age, (female_total + male_total − female_unknown_age − male_unknown_age) ÷ total, rounded to 4 decimals. Null for zero total or missing or inconsistent inputs.',
              ),
          })
          .describe('One year of one population type for one origin/asylum scope.'),
      )
      .describe('Inline rows, sorted, up to limit.'),
    ...sharedResultFields,
  }),

  enrichment: dataEnrichment,

  errors: [
    {
      reason: 'unknown_country_code',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      when: "An origin or asylum value is not an ISO3 code, ISO2 code, or exact country name in UNHCR's country list",
      recovery:
        'Find the country with unhcr_list_reference (topic countries, name_contains) and pass its ISO3 code.',
    },
    {
      reason: 'invalid_year_window',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      when: 'year_from is later than year_to',
      recovery:
        'Set year_from no later than year_to, or omit one bound to run to the edge of coverage.',
    },
    {
      reason: 'year_out_of_coverage',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      when: "The whole requested window lies outside the dataset's published years",
      recovery:
        'Request years inside the span unhcr_list_reference (topic coverage) reports for this dataset.',
    },
    {
      reason: 'conflicting_scope',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      when: 'expand names a dimension that origin or asylum already filters',
      recovery:
        'Either list codes in origin/asylum or expand that dimension, not both; drop the codes to list every country.',
    },
    {
      reason: 'too_many_country_codes',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      thrownBy: 'service',
      when: 'origin or asylum lists more distinct codes than one filter accepts',
      recovery:
        'List fewer distinct codes in origin or asylum, or leave that filter empty and set expand to list every country.',
    },
    {
      reason: 'upstream_busy',
      code: JsonRpcErrorCode.RateLimited,
      retryable: true,
      thrownBy: 'service',
      when: "This server's UNHCR request queue cannot start the call's requests before its deadline, or UNHCR answered 429",
      recovery:
        'Wait the retryAfter seconds the error carries, then retry; a narrower year window or no expand needs fewer upstream requests.',
    },
  ],

  async handler(input, ctx) {
    const resolved = await resolveScope(input, 'demographics', ctx);
    if (!resolved.ok) {
      const { failure } = resolved;
      throw ctx.fail(failure.reason, failure.message, {
        ...failure.data,
        ...(failure.hint && { recovery: { hint: failure.hint } }),
      });
    }

    const { scope } = resolved;
    const service = getUnhcrService();
    const [fetched, footnotes] = await Promise.all([
      service.demographics(scope.query, ctx),
      service.footnotes(ctx),
    ]);
    const types = input.population_types ?? [];
    const wanted = new Set<string>(types);
    const rows = fetched.rows
      .filter((row) => types.length === 0 || wanted.has(row.population_type ?? ''))
      .map(toOutputRow)
      .sort((a, b) => typeRank(a.population_type) - typeRank(b.population_type));

    const filterEmptied = types.length > 0 && fetched.rows.length > 0 && rows.length === 0;
    const finished = await finishRows(ctx, {
      dataset: 'demographics',
      sourceTool: 'unhcr_get_demographics',
      datasetLabel: 'demographics',
      queryParams: { ...input },
      scope,
      rows,
      fetchedRows: fetched.rows.length + fetched.skippedRows,
      complete: fetched.complete,
      sortBy: input.sort_by,
      limit: input.limit,
      stage: input.stage,
      countFields: [
        'population_type',
        'total',
        ...BANDS.map((band) => band.field),
        'disaggregated',
        'sex_disaggregated_share',
        'age_disaggregated_share',
      ],
      columnTypes: STAGED_TYPES,
      providers: [],
      notices: [],
      emptyNotice: filterEmptied
        ? `No rows matched population_types=${types.join(', ')}. Drop the filter or check the codes with unhcr_list_reference (topic population_types).`
        : undefined,
      yearlessRows: fetched.skippedRows,
    });
    // Each row is one population type, so the filter narrows the footnotes with the rows.
    const matched = matchFootnotes(
      footnotes,
      finished.sorted,
      (row) => withFolded(row.population_type),
      finished.limit,
      scope,
    );

    return {
      ...finished.output,
      measure: 'stock' as const,
      data_notes: [
        ...dataNotes({
          unexpectedValues: fetched.unexpectedValues,
          yearlessRows: fetched.skippedRows,
        }),
        ...matched.notices,
      ],
      footnotes: matched.footnotes,
      footnotes_total: matched.total,
    };
  },

  format: (result) => {
    const lines = [...renderResultHeader(result), ''];
    if (result.rows.length > 0) {
      lines.push(
        table(
          [
            'Year',
            'Origin',
            'Asylum',
            'Type',
            'Total',
            'Disaggregated',
            'Share by sex',
            'Share by age',
            ...BANDS.map((band) => band.header),
          ],
          result.rows.map((row) => [
            String(row.year),
            ...identityCells(row),
            typeLabel(row.population_type),
            count(row.total),
            row.disaggregated ? 'yes' : 'no',
            percent(row.sex_disaggregated_share),
            percent(row.age_disaggregated_share),
            ...BANDS.map((band) => count(row[band.field])),
          ]),
        ),
        '',
        '— marks an unavailable count, breakdown or share.',
        '',
      );
    } else {
      lines.push('_No rows._', '');
    }
    lines.push(...renderFootnotes(result.footnotes, result.footnotes_total), '');
    lines.push(...renderNotesAndAttribution(result.data_notes, result.attribution));
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
