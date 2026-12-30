/**
 * @fileoverview unhcr_get_population — displacement stocks by origin
 * and/or asylum country (1951 to the latest year), with UNRWA's Palestine
 * refugees and IDMC's conflict-IDP estimate joined beside each row as separate
 * series, matched UNHCR footnotes, and an optional current-year nowcast.
 * @module mcp-server/tools/definitions/get-population
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { rowCountLabel } from '@/services/canvas-bridge/canvas-bridge.js';
import type { Provider } from '@/services/unhcr/codes.js';
import { matchFootnotes, typesWithCounts } from '@/services/unhcr/footnote-match.js';
import { POPULATION_FIRST_YEAR, pickIdentity } from '@/services/unhcr/normalize.js';
import {
  type CompanionRow,
  type NowcastResult,
  type NowcastRow,
  POPULATION_FIELDS,
  type PopulationField,
  type PopulationRow,
  type RowIdentity,
} from '@/services/unhcr/types.js';
import { getUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import { blankAsUnset, resultInputs, scalarInput, scopeInputs } from '../shared/inputs.js';
import { cell, count, inline, table } from '../shared/markdown.js';
import {
  countField,
  countryCell,
  dataEnrichment,
  datasetSchema,
  identityCells,
  identityFields,
  normalizationNotes,
  renderEvicted,
  renderFootnotes,
  renderNotesAndAttribution,
  renderResultHeader,
  sharedResultFields,
} from '../shared/outputs.js';
import { finishRows } from '../shared/results.js';
import { appliedScope, readDemographicsLatestYear, resolveScope } from '../shared/scope.js';

/** A population row with the companion series joined beside it. */
type JoinedRow = PopulationRow & {
  idmc_conflict_idps?: number | null;
  unrwa_refugees?: number | null;
};

const rowKey = (row: RowIdentity) =>
  `${row.year}|${row.origin_iso3 ?? ''}|${row.asylum_iso3 ?? ''}`;

const NO_POPULATION_COUNTS = Object.fromEntries(
  POPULATION_FIELDS.map((field) => [field, null]),
) as Record<PopulationField, null>;

/**
 * Join the companion series beside the population rows by (year, origin,
 * asylum); never summed in. A key only a companion reports becomes its own row
 * with every UNHCR count null, so no fetched companion figure is dropped.
 * When a series repeats a key, its last row wins.
 */
function joinCompanions(
  population: readonly PopulationRow[],
  companions: readonly {
    field: 'idmc_conflict_idps' | 'unrwa_refugees';
    rows: readonly CompanionRow[];
  }[],
): { companionOnlyRows: number; rows: JoinedRow[] } {
  const rows: JoinedRow[] = population.map((row) => ({ ...row }));
  const byKey = Map.groupBy(rows, rowKey);
  let companionOnlyRows = 0;
  for (const { field, rows: series } of companions) {
    for (const companion of series) {
      const key = rowKey(companion);
      let group = byKey.get(key);
      if (!group) {
        const row: JoinedRow = { ...pickIdentity(companion), ...NO_POPULATION_COUNTS };
        group = [row];
        byKey.set(key, group);
        rows.push(row);
        companionOnlyRows++;
      }
      for (const row of group) row[field] = companion.total;
    }
  }
  return { companionOnlyRows, rows };
}

const STOCK_NOTES = [
  'Stocks count people in each situation at the reporting date, not arrivals. returned_refugees and returned_idps are the same flows unhcr_get_solutions reports, recorded against the country returned from and against the origin country itself, respectively. Check footnotes for country-specific dates.',
  'refugees includes people in refugee-like situations; idps counts conflict IDPs UNHCR protects or assists, including people in IDP-like situations.',
  'Rows for the same country as origin and asylum carry IDPs, host communities, and IDP returns.',
  'Values below 5 are rounded to the nearest multiple of 5, so small counts are approximate.',
  'null means UNHCR marks the category not applicable or not collected (oip, for example, before the category existed); it is never zero.',
];

/**
 * When a nowcast row is dated: "August 2026", or the year alone when UNHCR sent
 * no month. The month is upstream text inside server prose, so it is flattened.
 */
const snapshotLabel = (row: NowcastRow): string =>
  row.month === null ? String(row.year) : `${inline(row.month)} ${row.year}`;

/**
 * The population result's data notes. `unexpectedValues` and `yearlessRows`
 * count the population and companion series; the nowcast's own counts are added
 * here. `companionOnlyRows` counts the rows only UNRWA or IDMC reports.
 */
function dataNotes(options: {
  companionOnlyRows: number;
  nowcast: NowcastResult | undefined;
  prePublicationNulls: readonly PopulationField[];
  providers: readonly Provider[];
  unexpectedValues: number;
  yearlessRows: number;
}): string[] {
  const notes = [...STOCK_NOTES];
  if (options.prePublicationNulls.length > 0) {
    const list = options.prePublicationNulls
      .map((field) => `${field} (first published ${POPULATION_FIRST_YEAR[field]})`)
      .join(', ');
    notes.push(
      `Zero counts in years before UNHCR published a column are reported as null: ${list}.`,
    );
  }
  if (options.providers.includes('UNRWA')) {
    notes.push(
      'unrwa_refugees counts Palestine refugees registered with UNRWA, a separate series shown beside the row; it is never added into refugees.',
    );
  }
  if (options.providers.includes('IDMC')) {
    notes.push(
      "idmc_conflict_idps is IDMC's estimate of people internally displaced by conflict and violence — the series UNHCR uses for its total-forcibly-displaced headline. It differs from idps and is never added into it.",
    );
  }
  if (options.companionOnlyRows > 0) {
    notes.push(
      `${options.companionOnlyRows} row(s) carry only UNRWA or IDMC figures: UNHCR has no row for that year and scope, so every UNHCR column there is null.`,
    );
  }
  const period = options.nowcast?.rows[0];
  if (period) {
    notes.push(
      `Nowcast figures are estimates for ${snapshotLabel(period)}, sourced per country as the source field says.`,
    );
  }
  notes.push(
    ...normalizationNotes({
      unexpectedValues: options.unexpectedValues + (options.nowcast?.unexpectedValues ?? 0),
      yearlessRows: options.yearlessRows,
    }),
  );
  if (options.nowcast?.skippedRows) {
    notes.push(
      `${options.nowcast.skippedRows} nowcast row(s) carried no usable year and were left out.`,
    );
  }
  return notes;
}

const nowcastSchema = z
  .object({
    asylum_iso3: z.string().nullable().describe('Asylum country, ISO3. Null for the world total.'),
    asylum_unhcr_code: z
      .string()
      .nullable()
      .describe("UNHCR's code for the asylum country. Null for the world total."),
    asylum_name: z.string().nullable().describe('Asylum country name. Null for the world total.'),
    year: z.number().int().describe('Year of the estimate.'),
    month: z
      .string()
      .nullable()
      .describe('Month name of the estimate (e.g. "August"). Null when UNHCR sent none.'),
    refugees: countField('Estimated refugees.'),
    asylum_seekers: countField('Estimated asylum-seekers.'),
    source: z
      .string()
      .nullable()
      .describe(
        'Provenance of the estimate, as UNHCR labels it (a comma-separated list). Null when UNHCR sent none.',
      ),
  })
  .describe("One row of UNHCR's current-year estimate.");

/** The population tool's current-year estimate toggle for one normalization mode. */
export const includeNowcastInput = (normalize: boolean) =>
  scalarInput('include_nowcast', z.boolean().default(false), normalize).describe(
    "Append UNHCR's latest monthly estimate of refugees and asylum-seekers by asylum country: one current-year snapshot, independent of the year window. It is sorted and cut to limit on its own, and staged as its own dataframe (nowcast_dataset) when it overflows or stage is set. The nowcast has no origin dimension, so it is skipped when origin lists codes. When origin lists no codes, a window entirely after the latest published year returns the nowcast alone instead of failing.",
  );

export const getPopulationTool = tool('unhcr_get_population', {
  title: 'UNHCR displacement stocks',
  description:
    "Get UNHCR displacement stocks (1951 to the latest year) by country of origin and/or asylum: refugees, asylum-seekers, other people in need of international protection, IDPs, stateless people, others of concern, and host communities, plus refugees and IDPs who returned during the reporting period. Stocks count people in a situation at the reporting date, not arrivals. Palestine refugees under UNRWA's mandate and IDMC's conflict-IDP estimate are separate series shown beside each row. Set include_nowcast for UNHCR's monthly estimate by asylum country; for sex and age breakdowns, use unhcr_get_demographics.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

  input: z.object({
    ...scopeInputs,
    include_nowcast: includeNowcastInput(true),
    sort_by: blankAsUnset(
      z
        .enum([
          'year',
          'refugees',
          'asylum_seekers',
          'oip',
          'idps',
          'stateless',
          'ooc',
          'hst',
          'returned_refugees',
          'returned_idps',
        ])
        .default('year'),
    ).describe(
      'Order of the full result before the inline cut. year (default) orders by year newest first, then origin ISO3, then asylum ISO3; a count field orders largest first, nulls last. The nowcast is ordered by refugees or asylum_seekers when sort_by names one, otherwise by asylum ISO3.',
    ),
    ...resultInputs,
  }),

  output: z.object({
    rows: z
      .array(
        z
          .object({
            ...identityFields,
            refugees: countField('Refugees, including people in refugee-like situations.'),
            asylum_seekers: countField('Asylum-seekers awaiting a decision.'),
            oip: countField('Other people in need of international protection.'),
            idps: countField(
              'Conflict IDPs UNHCR protects or assists, including IDP-like situations.',
            ),
            stateless: countField('Stateless people.'),
            ooc: countField('Others of concern to UNHCR.'),
            hst: countField('Host community.'),
            returned_refugees: countField(
              'Refugees who returned during the year (a flow), recorded against the country returned from.',
            ),
            returned_idps: countField(
              'IDPs who returned during the year (a flow), recorded against the origin country.',
            ),
            unrwa_refugees: countField(
              'Palestine refugees registered with UNRWA; a separate series, never inside refugees. Present only where UNRWA has a row for this year and scope.',
            ).optional(),
            idmc_conflict_idps: countField(
              "IDMC's estimate of people displaced by conflict and violence; a separate series from idps. Present only where IDMC has a row for this year and scope.",
            ).optional(),
          })
          .describe(
            'One year of stocks for one origin/asylum scope. A year and scope only UNRWA or IDMC reports carries every UNHCR count null.',
          ),
      )
      .describe('Inline rows, sorted, up to limit.'),
    ...sharedResultFields,
    nowcast: z
      .array(nowcastSchema)
      .optional()
      .describe(
        "UNHCR's current-year estimate by asylum country, sorted and cut to limit apart from rows: largest first by refugees or asylum_seekers when sort_by names one (nulls last, ties by asylum ISO3), otherwise by asylum ISO3. Present when include_nowcast was set and origin lists no codes.",
      ),
    nowcast_total: z
      .number()
      .int()
      .optional()
      .describe('Nowcast rows before the cut at limit. Present whenever nowcast is.'),
    nowcast_dataset: datasetSchema
      .describe(
        'Present when the nowcast was staged as its own dataframe, because it overflowed limit or stage was set: columns year, month, asylum_iso3, asylum_unhcr_code, asylum_name, asylum_unhcr_region, asylum_unsd_region, refugees, asylum_seekers, source, and no origin columns. It stays apart from dataset because both count largely the same people at different dates; read its columns with unhcr_dataframe_describe, then query it with unhcr_dataframe_query.',
      )
      .optional(),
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
      when: "The whole requested window lies outside the dataset's published years, unless include_nowcast is set without origin codes and the window starts after the latest year (the nowcast is then returned instead)",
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
    const service = getUnhcrService();
    const resolved = await resolveScope(input, 'population', ctx);
    // What both branches hand finishRows, so the nowcast is sorted, cut, and staged one way.
    const finishFields = {
      sourceTool: 'unhcr_get_population',
      dataset: 'population' as const,
      datasetLabel: 'population',
      queryParams: { ...input },
      sortBy: input.sort_by,
      limit: input.limit,
      stage: input.stage,
      countFields: [...POPULATION_FIELDS, 'unrwa_refugees', 'idmc_conflict_idps'] as const,
    };

    if (!resolved.ok) {
      const { failure } = resolved;
      const afterCoverage =
        failure.reason === 'year_out_of_coverage' &&
        failure.window.year_from > failure.coverage.latestYear;

      if (afterCoverage && input.include_nowcast && failure.dimensions.origin.mode !== 'listed') {
        const nowcast = await service.nowcast(failure.dimensions.asylum, ctx);
        const period = nowcast.rows[0];
        const { year_from: yearFrom, year_to: yearTo } = failure.window;
        // No population rows exist here, so the scope echoes the requested window.
        const finished = await finishRows<JoinedRow>(ctx, {
          ...finishFields,
          scope: {
            ...failure.dimensions,
            coverage: failure.coverage,
            clamps: [],
            query: {
              origin: failure.dimensions.origin,
              asylum: failure.dimensions.asylum,
              yearFrom,
              yearTo,
            },
            applied: appliedScope(failure.dimensions, yearFrom, yearTo),
          },
          rows: [],
          fetchedRows: 0,
          complete: true,
          providers: [],
          notices: [],
          yearlessRows: 0,
          emptyNotice: period
            ? `Population rows stop at ${failure.coverage.latestYear}, so none fall in the requested window. The nowcast is UNHCR's ${snapshotLabel(period)} estimate of refugees and asylum-seekers by asylum country.`
            : `Population rows stop at ${failure.coverage.latestYear}, and UNHCR's nowcast has no row for this asylum scope.`,
          nowcast: nowcast.rows,
        });
        return {
          ...finished.output,
          ...finished.nowcast,
          measure: 'stock' as const,
          data_notes: dataNotes({
            companionOnlyRows: 0,
            nowcast,
            prePublicationNulls: [],
            providers: [],
            unexpectedValues: 0,
            yearlessRows: 0,
          }),
          footnotes: [],
          footnotes_total: 0,
        };
      }

      const hint = afterCoverage
        ? `${failure.hint} For current-year estimates by asylum country, set include_nowcast and omit origin.`
        : failure.hint;
      throw ctx.fail(failure.reason, failure.message, {
        ...failure.data,
        ...(hint && { recovery: { hint } }),
      });
    }

    const { scope } = resolved;
    const observedAt = Date.now();
    const originListed = scope.origin.mode === 'listed';
    const [population, unrwa, idmc, footnotes, nowcast, demographicsLatestYear] = await Promise.all(
      [
        service.population(scope.query, ctx),
        service.unrwa(scope.query, ctx),
        service.idmc(scope.query, ctx),
        service.footnotes(ctx),
        input.include_nowcast && !originListed ? service.nowcast(scope.asylum, ctx) : undefined,
        readDemographicsLatestYear('population', scope.query.yearTo, observedAt, ctx),
      ],
    );

    const { companionOnlyRows, rows } = joinCompanions(population.rows, [
      { field: 'unrwa_refugees', rows: unrwa.rows },
      { field: 'idmc_conflict_idps', rows: idmc.rows },
    ]);
    const providers: Provider[] = [
      ...(unrwa.rows.length > 0 ? (['UNRWA'] as const) : []),
      ...(idmc.rows.length > 0 ? (['IDMC'] as const) : []),
    ];
    const yearlessRows = population.skippedRows + unrwa.skippedRows + idmc.skippedRows;

    const notices =
      input.include_nowcast && originListed
        ? [
            'include_nowcast was skipped: the nowcast has no origin dimension. Omit origin to get current-year estimates by asylum country.',
          ]
        : [];
    const finished = await finishRows(ctx, {
      ...finishFields,
      scope,
      rows,
      demographicsLatestYear,
      observedAt,
      reportingSources: [
        { dataset: 'population', rows: population.rows },
        { dataset: 'unrwa', rows: unrwa.rows },
        { dataset: 'idmc', rows: idmc.rows },
      ],
      fetchedRows: population.rows.length + unrwa.rows.length + idmc.rows.length + yearlessRows,
      complete: population.complete && unrwa.complete && idmc.complete,
      providers,
      notices,
      yearlessRows,
      nowcast: nowcast?.rows,
    });
    // UNHCR caveats describe UNHCR counts: a companion-only row has every UNHCR
    // count null, so it carries no type and matches none.
    const matched = matchFootnotes(
      footnotes,
      finished.sorted,
      typesWithCounts,
      finished.limit,
      scope,
    );

    return {
      ...finished.output,
      ...finished.nowcast,
      measure: 'stock' as const,
      data_notes: [
        ...dataNotes({
          companionOnlyRows,
          nowcast,
          prePublicationNulls: population.prePublicationNulls,
          providers,
          unexpectedValues:
            population.unexpectedValues + unrwa.unexpectedValues + idmc.unexpectedValues,
          yearlessRows,
        }),
        ...matched.notices,
      ],
      footnotes: matched.footnotes,
      footnotes_total: matched.total,
    };
  },

  format: (result) => {
    const hasUnrwa = result.rows.some((row) => row.unrwa_refugees !== undefined);
    const hasIdmc = result.rows.some((row) => row.idmc_conflict_idps !== undefined);
    const lines = [...renderResultHeader(result), ''];

    if (result.rows.length > 0) {
      lines.push(
        table(
          [
            'Year',
            'Origin',
            'Asylum',
            'Refugees',
            'Asylum-seekers',
            'OIP',
            'IDPs',
            'Stateless',
            'Others of concern',
            'Host community',
            'Returned refugees',
            'Returned IDPs',
            ...(hasUnrwa ? ['UNRWA refugees'] : []),
            ...(hasIdmc ? ['IDMC conflict IDPs'] : []),
          ],
          result.rows.map((row) => [
            String(row.year),
            ...identityCells(row),
            count(row.refugees),
            count(row.asylum_seekers),
            count(row.oip),
            count(row.idps),
            count(row.stateless),
            count(row.ooc),
            count(row.hst),
            count(row.returned_refugees),
            count(row.returned_idps),
            ...(hasUnrwa ? [count(row.unrwa_refugees)] : []),
            ...(hasIdmc ? [count(row.idmc_conflict_idps)] : []),
          ]),
        ),
        '',
        '— marks null: not applicable or not collected.',
        '',
      );
    } else {
      lines.push('_No population rows._', '');
    }

    if (result.nowcast) {
      lines.push(
        '### Nowcast',
        `**Nowcast rows:** ${result.nowcast.length} shown of ${result.nowcast_total} total`,
      );
      const staged = result.nowcast_dataset;
      if (staged) {
        lines.push(
          `**Nowcast dataset:** ${staged.name} (${rowCountLabel(staged.row_count)}, expires ${staged.expires_at})`,
        );
        if (staged.evicted) lines.push(renderEvicted(staged.evicted));
      }
      lines.push(
        '',
        result.nowcast.length > 0
          ? table(
              ['Asylum', 'Year', 'Month', 'Refugees', 'Asylum-seekers', 'Source'],
              result.nowcast.map((row) => [
                countryCell(row.asylum_iso3, row.asylum_unhcr_code, row.asylum_name),
                String(row.year),
                row.month === null ? '—' : cell(row.month),
                count(row.refugees),
                count(row.asylum_seekers),
                row.source === null ? '—' : cell(row.source),
              ]),
            )
          : '_No nowcast rows for this asylum scope._',
        '',
      );
    }

    lines.push(...renderFootnotes(result.footnotes, result.footnotes_total), '');
    lines.push(...renderNotesAndAttribution(result.data_notes, result.attribution));
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
