/**
 * @fileoverview UNHCR flows against the published CRAN snapshot and in-memory DuckDB.
 * @module tests/tools/get-displacement-flows.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { getDisplacementFlowsTool as flows } from '@/mcp-server/tools/definitions/get-displacement-flows.tool.js';
import { initCanvasBridge } from '@/services/canvas-bridge/canvas-bridge.js';
import { reportingPeriods } from '@/services/unhcr/reporting-periods.js';
import { disposeUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import { COUNTRY_ROWS } from '../fixtures/unhcr.js';
import { flowContext, seededFrom } from '../helpers/dataframes.js';
import type { FakeUnhcr } from '../helpers/fake-unhcr.js';
import { errorOf, structuredOf, textOf, unescapeMarkdown } from '../helpers/results.js';
import { createTestCanvas, initFakeUpstream, shutdownCanvas } from '../helpers/services.js';

const canvas = createTestCanvas();
let fake: FakeUnhcr;
const source = 'UNHCR displacement flows (refugees 2026.6.1, published 2026-11-23)';
const midYear = `2026 · ${source}: January through June.`;

beforeEach(() => {
  ({ fake } = initFakeUpstream({
    tables: {
      countries: [
        ...COUNTRY_ROWS,
        { name: 'Sudan', iso: 'SDN', iso2: 'SD', code: 'SUD' },
        { name: 'Chad', iso: 'TCD', iso2: 'TD', code: 'CHD' },
        { name: 'Mali', iso: 'MLI', iso2: 'ML', code: 'MLI' },
        { name: 'Mauritania', iso: 'MRT', iso2: 'MR', code: 'MAU' },
      ],
    },
  }));
  initCanvasBridge(canvas, { ttlMs: 60_000 });
});
afterEach(() => disposeUnhcrService());
afterAll(() => shutdownCanvas(canvas));

describe('curated displacement flows', () => {
  it('sums world figures and preserves missing components without contacting the API', async () => {
    const result = await runToolContract(flows, { origin: '', asylum: [' '], limit: 65 });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({
      measure: 'flow',
      complete: true,
      total_rows: 65,
      latest_year: 2026,
      attribution: { source: 'UNHCR Refugee Population Statistics Database', license: 'CC BY 4.0' },
      reporting_periods: [`1962–2025 · ${source}: January through December.`, midYear],
      rows: expect.arrayContaining([
        expect.objectContaining({
          year: 1962,
          refugees: 22587,
          asylum_seekers: null,
          refugee_like: null,
          oip: null,
          newly_displaced: 22587,
        }),
        expect.objectContaining({
          year: 2022,
          refugees: 4175501,
          asylum_seekers: 2590746,
          refugee_like: 2605693,
          oip: 959646,
          newly_displaced: 10331586,
        }),
      ]),
    });
    expect(structured).not.toHaveProperty('footnotes');
    expect(structured).not.toHaveProperty('dataset');
    const text = textOf(result.content);
    expect(text).toContain(
      '| 2022 | all (summed) | all (summed) | 4,175,501 | 2,590,746 | 2,605,693 | 959,646 | 10,331,586 |',
    );
    expect(text).toContain('| 1962 | all (summed) | all (summed) | 22,587 | — | — | — | 22,587 |');
    expect(text).toContain(midYear);
    expect(text).toContain('UNHCR Refugee Population Statistics Database (CC BY 4.0)');
    for (const term of ['unhcr_get_asylum_applications', '2021', '2000–2020']) {
      expect(structured.data_notes).toContainEqual(expect.stringContaining(term));
      expect(text).toContain(term);
    }
    expect(fake.calls).toHaveLength(0);
  });

  it('resolves mixed names, lists and ISO2 codes while keeping each pair separate', async () => {
    const result = await runToolContract(flows, {
      origin: ['Sudan', 'MLI'],
      asylum: 'td, Mauritania',
      year_from: 2023,
      year_to: 2025,
      sort_by: 'newly_displaced',
    });
    expect(structuredOf(result)).toMatchObject({
      applied_scope: { origin: { codes: ['SDN', 'MLI'] }, asylum: { codes: ['TCD', 'MRT'] } },
      rows: expect.arrayContaining([
        expect.objectContaining({
          year: 2023,
          origin_iso3: 'SDN',
          asylum_iso3: 'TCD',
          refugees: 490964,
          asylum_seekers: 471,
          refugee_like: null,
          oip: null,
          newly_displaced: 491435,
        }),
        expect.objectContaining({
          year: 2024,
          origin_iso3: 'SDN',
          asylum_iso3: 'TCD',
          newly_displaced: 240724,
        }),
        expect.objectContaining({
          year: 2025,
          origin_iso3: 'MLI',
          asylum_iso3: 'MRT',
          newly_displaced: 149544,
        }),
      ]),
    });
    const text = textOf(result.content);
    expect(text).toContain(
      '| 2023 | Sudan [SDN · UNHCR SUD] | Chad [TCD · UNHCR CHD] | 490,964 | 471 | — | — | 491,435 |',
    );
    expect(text).toContain('240,724');
    expect(text).toContain('149,544');
    expect(fake.urlsFor('footnotes')).toHaveLength(0);
    expect(fake.urlsFor('demographics')).toHaveLength(0);
  });

  it('makes the UNHCR special codes queryable under the country reference ISO keys', async () => {
    const origins = await runToolContract(flows, {
      origin: ['XXA', 'UNK'],
      year_from: 2022,
      year_to: 2022,
    });
    expect(structuredOf(origins).rows).toMatchObject([
      { origin_iso3: 'UNK', origin_unhcr_code: 'UKN', asylum_iso3: null, newly_displaced: 56670 },
      { origin_iso3: 'XXA', origin_unhcr_code: 'STA', asylum_iso3: null, newly_displaced: 3420 },
    ]);
    expect(textOf(origins.content)).toContain('Stateless [XXA · UNHCR STA]');
    const paired = await runToolContract(flows, {
      origin: 'UNK',
      asylum: 'UNK',
      year_from: 1997,
      year_to: 1997,
    });
    expect(structuredOf(paired).rows).toMatchObject([
      { asylum_unhcr_code: 'UKN', newly_displaced: 4193 },
    ]);
  });

  it.each([
    ['refugees', 'ETH', 'SOM', 1525000],
    ['asylum_seekers', 'UNK', 'USA', 424094],
    ['refugee_like', 'UKR', 'RUS', 1209915],
    ['oip', 'VEN', 'COL', 1102818],
    ['newly_displaced', 'ETH', 'SOM', 1525000],
  ] as const)(
    'orders the full source by %s before the cut',
    async (sort_by, origin, asylum, value) => {
      initCanvasBridge(undefined);
      const result = await runToolContract(flows, { expand: 'both', sort_by, limit: 1 });
      expect(structuredOf(result)).toMatchObject({
        total_rows: 108716,
        truncated: true,
        shown: 1,
        rows: [{ origin_iso3: origin, asylum_iso3: asylum, [sort_by]: value }],
      });
      expect(textOf(result.content)).toContain(value.toLocaleString('en-US'));
    },
  );

  it('sums over either omitted dimension and clamps both year bounds', async () => {
    const origins = await runToolContract(flows, {
      expand: 'origin',
      year_from: 2022,
      year_to: 2022,
      sort_by: 'newly_displaced',
    });
    expect(structuredOf(origins).rows).toContainEqual(
      expect.objectContaining({ origin_iso3: 'UKR', asylum_iso3: null, newly_displaced: 5782252 }),
    );
    const asylums = await runToolContract(flows, {
      expand: 'asylum',
      year_from: 1961,
      year_to: 1962,
    });
    expect(structuredOf(asylums).rows).toContainEqual(
      expect.objectContaining({ origin_iso3: null, asylum_iso3: 'COD', newly_displaced: 20000 }),
    );
    expect(textOf(asylums.content)).toContain('window starts at 1962');
    const latest = await runToolContract(flows, { year_from: 2026, year_to: 2027, stage: true });
    expect(structuredOf(latest)).toMatchObject({
      dataset: { row_count: 1 },
      reporting_periods: [midYear],
    });
    expect(textOf(latest.content)).toContain('window ends at 2026');
    expect(structuredOf(latest).notice).toContain('(1 row).');
    expect(textOf(latest.content)).toContain('(1 row, expires ');
  });

  it('retains release provenance when no pair matched', async () => {
    const result = await runToolContract(flows, {
      origin: 'SDN',
      asylum: 'TCD',
      year_to: 1962,
      stage: true,
    });
    expect(structuredOf(result)).toMatchObject({
      rows: [],
      total_rows: 0,
      reporting_periods: [],
      data_notes: expect.arrayContaining([expect.stringContaining(source)]),
    });
    expect(structuredOf(result)).not.toHaveProperty('dataset');
    expect(textOf(result.content)).toContain(source);
    expect(textOf(result.content)).toContain('No rows for origin SDN in asylum TCD');
  });

  it('stages all pairs by default on overflow and retains the release through SQL projections', async () => {
    const ctx = flowContext();
    const staged = await flows.handler(flows.input.parse({ expand: 'both' }), ctx);
    expect(staged).toMatchObject({
      total_rows: 108716,
      complete: true,
      dataset: { row_count: 108716 },
    });
    expect(staged.rows).toHaveLength(25);
    expect(staged.rows[0]?.year).toBe(2026);
    const name = staged.dataset?.name;
    const totals = await runToolContract(seededFrom(dataframeQueryTool, ctx), {
      sql: `SELECT count(*)::INTEGER AS n, count(distinct (year, origin_iso3, asylum_iso3))::INTEGER AS triples, sum(newly_displaced)::INTEGER AS total FROM ${name}`,
    });
    expect(structuredOf(totals)).toMatchObject({
      rows: [{ n: 108716, triples: 108716, total: 118086366 }],
      reporting_periods: expect.arrayContaining([midYear]),
    });
    expect(textOf(totals.content)).toContain(midYear);
    await dataframeQueryTool.handler(
      dataframeQueryTool.input.parse({
        sql: `SELECT newly_displaced, refugee_like FROM ${name} WHERE origin_iso3='SDN' AND asylum_iso3='TCD' AND year=2023`,
        register_as: 'df_FLOWS_00001',
      }),
      ctx,
    );
    const project = (offset: number) =>
      runToolContract(seededFrom(dataframeQueryTool, ctx), {
        sql: `SELECT * FROM df_FLOWS_00001 ORDER BY newly_displaced OFFSET ${offset}`,
      });
    const pair = await project(0);
    expect(structuredOf(pair)).toMatchObject({
      rows: [{ newly_displaced: 491435, refugee_like: null }],
      reporting_periods: expect.arrayContaining([midYear]),
    });
    expect(textOf(pair.content)).toContain('491435');
    const empty = await project(1);
    expect(structuredOf(empty).rows).toEqual([]);
    expect(textOf(empty.content)).toContain(midYear);
    expect(reportingPeriods('displacement-flows', [2026], Date.UTC(2030, 0), 2029)).toEqual([
      midYear,
    ]);
  });
});

describe('flow scope failures', () => {
  it.each([
    ['unknown_country_code', { origin: 'ZZZ' }],
    ['conflicting_scope', { origin: 'SDN', expand: 'origin' }],
    ['too_many_country_codes', { origin: Array.from({ length: 251 }, (_, i) => String(i)) }],
    ['invalid_year_window', { year_from: 2024, year_to: 2023 }],
    ['year_out_of_coverage', { year_to: 1961 }],
    ['year_out_of_coverage', { year_from: 2027 }],
  ] as const)('reports %s with recovery', async (reason, input) => {
    const result = await runToolContract(flows, input);
    const error = errorOf(result);
    expect(error.data).toMatchObject({ reason, recovery: { hint: expect.any(String) } });
    expect(unescapeMarkdown(textOf(result.content))).toContain(error.message);
  });

  it('surfaces a throttled country lookup with its retry delay', async () => {
    fake.intercept({
      endpoint: 'countries',
      respond: () => new Response('', { status: 429, headers: { 'retry-after': '45' } }),
    });
    const result = await runToolContract(flows, { origin: 'SDN' });
    expect(errorOf(result).data).toMatchObject({
      reason: 'upstream_busy',
      retryAfter: 45,
      retryable: true,
      recovery: { hint: expect.stringContaining('retryAfter') },
    });
    expect(textOf(result.content)).toContain('retryAfter');
  });

  it('rejects an unsupported sort field before the country lookup', async () => {
    const result = await runToolContract(flows, {
      origin: 'SDN',
      sort_by: 'returned_refugees' as 'year',
    });
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(fake.calls).toHaveLength(0);
  });

  it('propagates cancellation on a local query', async () => {
    const reason = new Error('Cancelled local flow query');
    const ctx = createMockContext({ signal: AbortSignal.abort(reason), errors: flows.errors });
    await expect(flows.handler(flows.input.parse({}), ctx)).rejects.toBe(reason);
  });
});
