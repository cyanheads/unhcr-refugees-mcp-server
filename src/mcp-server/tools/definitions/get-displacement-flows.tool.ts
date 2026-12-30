/**
 * @fileoverview unhcr_get_displacement_flows — newly displaced people crossing
 * borders in UNHCR's curated flows series, separate from API stocks and returns.
 * @module mcp-server/tools/definitions/get-displacement-flows
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { displacementFlows, FLOW_FIELDS } from '@/services/unhcr/displacement-flows.js';
import { FLOW_SOURCE } from '@/services/unhcr/reporting-periods.js';
import { blankAsUnset, resultInputs, scopeInputs } from '../shared/inputs.js';
import { count, table } from '../shared/markdown.js';
import {
  commonResultFields,
  dataEnrichment,
  identityCells,
  identityFields,
  renderNotesAndAttribution,
  renderResultHeader,
} from '../shared/outputs.js';
import { finishRows } from '../shared/results.js';
import { resolveScope } from '../shared/scope.js';

/** Serve annual flows from the bundled CRAN refugees release. */
export const getDisplacementFlowsTool = tool('unhcr_get_displacement_flows', {
  title: 'UNHCR cross-border displacement flows',
  description:
    'Get how many people newly fled from an origin to a country of asylum each year since 1962. Includes group recognition, temporary protection, new asylum seekers, people in refugee-like situations and others newly in need of international protection. Use newly_displaced for the combined flow. Check reporting_periods for partial years.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

  input: z.object({
    ...scopeInputs,
    sort_by: blankAsUnset(z.enum(['year', ...FLOW_FIELDS]).default('year')).describe(
      'Sort before the inline cut by year newest first, then origin and asylum ISO3, or by count largest first with nulls last.',
    ),
    ...resultInputs,
  }),
  output: z.object({
    rows: z
      .array(
        z
          .object({
            ...identityFields,
            refugees: z
              .int()
              .nullable()
              .describe('Refugee arrivals including group recognition and temporary protection.'),
            asylum_seekers: z
              .int()
              .nullable()
              .describe('New asylum seekers, excluding repeat applications and appeals.'),
            refugee_like: z.int().nullable().describe('New arrivals in refugee-like situations.'),
            oip: z
              .int()
              .nullable()
              .describe('Other new arrivals in need of international protection.'),
            newly_displaced: z
              .int()
              .nullable()
              .describe('Sum of reported components, null if all four are missing.'),
          })
          .describe('Cross-border flows for one reporting year and origin/asylum scope.'),
      )
      .describe('Inline rows, sorted, up to limit.'),
    ...commonResultFields,
    total_rows: z
      .int()
      .describe('Matching rows in the snapshot after grouping, before the inline cut.'),
    complete: z
      .boolean()
      .describe('True for the full snapshot, including rows past the inline cut.'),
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
      when: "The whole requested window lies outside the snapshot's published years",
      recovery:
        'Request years inside the span unhcr_list_reference (topic coverage) reports for this dataset.',
    },
    {
      reason: 'conflicting_scope',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      when: 'expand names a dimension that origin or asylum already filters',
      recovery: 'Drop the codes to expand that dimension or omit expand to filter by country.',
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
      when: "UNHCR answered 429 or the server's request queue could not start the country lookup before its deadline",
      recovery: 'Wait the retryAfter seconds the error carries, then retry the country lookup.',
    },
  ],

  async handler(input, ctx) {
    const resolved = await resolveScope(input, 'displacement-flows', ctx);
    if (!resolved.ok) {
      const { failure } = resolved;
      throw ctx.fail(failure.reason, failure.message, {
        ...failure.data,
        ...(failure.hint && { recovery: { hint: failure.hint } }),
      });
    }
    const { scope } = resolved;
    const rows = await displacementFlows(scope.query, ctx.signal);
    const finished = await finishRows(ctx, {
      dataset: 'displacement-flows',
      sourceTool: 'unhcr_get_displacement_flows',
      datasetLabel: 'displacement flow',
      queryParams: { ...input },
      scope,
      rows,
      fetchedRows: rows.length,
      complete: true,
      sortBy: input.sort_by,
      limit: input.limit,
      stage: input.stage,
      countFields: FLOW_FIELDS,
      providers: [],
      notices: [],
      yearlessRows: 0,
    });
    return {
      ...finished.output,
      measure: 'flow' as const,
      data_notes: [
        `${FLOW_SOURCE}. The snapshot uses UNHCR's API country identifiers XXA for stateless and UNK for unknown/other.`,
        'newly_displaced sums the reported components. Onward movement or repeated displacement can count the same person in multiple countries or years.',
        'asylum_seekers can differ from unhcr_get_asylum_applications. Since 2021 it includes people UNHCR registered outside refugee status determination. For U.S. affirmative cases in 2000–2020, estimates use each year’s average number of people per case.',
        'Coverage varies by component and country. Null means no published figure. UNHCR rounds values below 5 to the nearest multiple of 5.',
      ],
    };
  },

  format: (result) => {
    const lines = [...renderResultHeader(result), ''];
    if (result.rows.length) {
      lines.push(
        table(
          [
            'Year',
            'Origin',
            'Asylum',
            'Refugees',
            'Asylum seekers',
            'Refugee-like',
            'OIP',
            'Newly displaced',
          ],
          result.rows.map((row) => [
            String(row.year),
            ...identityCells(row),
            ...FLOW_FIELDS.map((field) => count(row[field])),
          ]),
        ),
        '',
        '— marks null (no published figure).',
        '',
      );
    } else {
      lines.push('_No rows._', '');
    }
    lines.push(...renderNotesAndAttribution(result.data_notes, result.attribution));
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
