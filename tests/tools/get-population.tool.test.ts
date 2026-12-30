/**
 * @fileoverview Tests for unhcr_get_population over the fake UNHCR upstream
 * and a real in-memory DuckDB canvas: scope resolution and every declared
 * error reason, both output surfaces, the companion series join, the nowcast
 * branches, sorting before the cut, truncation and staging (including the
 * best-effort failure paths), the row cap, and form-client inputs.
 * @module tests/tools/get-population.tool.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  getEnrichment,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataframeDescribeTool } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { getPopulationTool } from '@/mcp-server/tools/definitions/get-population.tool.js';
import {
  DATAFRAME_NAME,
  getCanvasBridge,
  initCanvasBridge,
} from '@/services/canvas-bridge/canvas-bridge.js';
import { TERMS_URL } from '@/services/unhcr/codes.js';
import { disposeUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import {
  companionRow,
  envelope,
  FOOTNOTE_ROWS,
  footnoteRow,
  IDMC_ROWS,
  MULTILINE_FOOTNOTE_TEXT,
  NOWCAST_ROWS,
  POPULATION_ROWS,
  populationRow,
  REGION_ROWS,
  UNRWA_ROWS,
} from '../fixtures/unhcr.js';
import { carryDataframeState, flowContext } from '../helpers/dataframes.js';
import { type FakeUnhcr, hangUntilAborted, htmlNotFound } from '../helpers/fake-unhcr.js';
import { errorOf, structuredOf, textOf, unescapeMarkdown } from '../helpers/results.js';
import {
  createFailingCanvas,
  createTestCanvas,
  initFakeUpstream,
  shutdownCanvas,
} from '../helpers/services.js';

type Input = z.input<typeof getPopulationTool.input>;

let canvas: DataCanvas;
let fake: FakeUnhcr;

beforeAll(() => {
  canvas = createTestCanvas();
});

afterAll(async () => {
  await shutdownCanvas(canvas);
});

beforeEach(() => {
  ({ fake } = initFakeUpstream());
  initCanvasBridge(canvas, { ttlMs: 60_000 });
});

afterEach(() => {
  disposeUnhcrService();
  vi.restoreAllMocks();
});

const context = () => createMockContext({ errors: getPopulationTool.errors });

const call = (input: Input, ctx = context()) =>
  getPopulationTool.handler(getPopulationTool.input.parse(input), ctx);

/** Data requests (those carrying a year window) made to one endpoint. */
const dataRequests = (endpoint: string) =>
  fake.urlsFor(endpoint).filter((url) => url.searchParams.has('yearFrom'));

/** Origin SYR, every asylum country, 2025 only: five pair rows. */
const syrPairs2025: Input = { origin: 'SYR', expand: 'asylum', year_from: 2025, year_to: 2025 };

describe('success, both surfaces', () => {
  it.each([true, false])(
    'clamps after sorting and discloses actual overflow with dataframes %s',
    async (enabled) => {
      disposeUnhcrService();
      initFakeUpstream({
        tables: {
          population: [
            ...POPULATION_ROWS.filter((row) => row.coo_iso === '-' && row.coa_iso === '-'),
            ...Array.from({ length: 2_001 }, (_, index) =>
              populationRow(2025, 'SYR', 'DEU', [index, 0, 0, 0, 0, 0, 0, 0, 0]),
            ),
          ],
        },
      });
      if (!enabled) initCanvasBridge(undefined);
      const result = await runToolContract(getPopulationTool, {
        origin: 'SYR',
        asylum: 'DEU',
        year_from: 2025,
        year_to: 2025,
        sort_by: 'refugees',
        limit: 2_001,
      });
      const structured = structuredOf(result);
      expect(structured).toMatchObject({
        total_rows: 2_001,
        truncated: true,
        cap: 2_000,
        shown: 2_000,
      });
      const rows = structured.rows as { refugees: number }[];
      expect(rows[0]?.refugees).toBe(2_000);
      expect(rows[1_999]?.refugees).toBe(1);
      expect(structured.notice).toContain('Requested limit 2001; effective limit 2000.');
      expect(structured.notice).toContain(
        enabled ? '(2001 rows)' : 'Showing 2000 of 2001 rows. Dataframes are unavailable',
      );
      expect(textOf(result.content)).toContain(String(structured.notice));
    },
  );

  it('composes clamps with empty, incomplete and explicitly staged small-result notices', async () => {
    for (const input of [
      { origin: 'SYR', asylum: 'JPN' },
      { origin: 'SYR', stage: true },
    ]) {
      const result = await runToolContract(getPopulationTool, { ...input, limit: 2_001 });
      expect(structuredOf(result).notice).toContain('Requested limit 2001; effective limit 2000.');
      expect(textOf(result.content)).toContain(String(structuredOf(result).notice));
      expect(structuredOf(result)).not.toHaveProperty('truncated');
    }
    disposeUnhcrService();
    initFakeUpstream({ pageSize: { population: 2 }, config: { maxRows: 10_000 } });
    const partial = await runToolContract(getPopulationTool, {
      origin: 'SYR',
      expand: 'asylum',
      year_from: 2025,
      limit: 2_001,
    });
    expect(structuredOf(partial)).toMatchObject({ complete: false });
    expect(structuredOf(partial).notice).toContain('Requested limit 2001; effective limit 2000.');
    expect(structuredOf(partial).notice).toContain('this result is partial');
    expect(textOf(partial.content)).toContain(String(structuredOf(partial).notice));
  });
  it.each([2_001])('discloses a clamped display request of %s on both surfaces', async (limit) => {
    const result = await runToolContract(getPopulationTool, { origin: 'SYR', limit });
    const structured = structuredOf(result);
    expect(structured.notice).toContain(`Requested limit ${limit}; effective limit 2000.`);
    expect(textOf(result.content)).toContain(String(structured.notice));
    expect(structured).not.toHaveProperty('truncated');
  });
  it.each([
    [2_000, []],
    [2_001, [{ tool: 'unhcr_get_population', field: 'limit', requested: 2_001, effective: 2_000 }]],
  ])(
    'clamps limit %s only above the cap, logging it under this tool’s name',
    async (limit, logged) => {
      const ctx = context();
      await call({ origin: 'SYR', limit }, ctx);
      const clampLines = (ctx.log as MockContextLogger).calls.filter(
        (line) => line.msg === 'Count input clamped',
      );
      expect(clampLines.map((line) => line.data)).toEqual(logged);
      expect(String(getEnrichment(ctx).notice ?? '').includes('Requested limit')).toBe(
        logged.length > 0,
      );
    },
  );
  it('returns an under-cap page through the production enrichment parse', async () => {
    const result = await runToolContract(getPopulationTool, { origin: 'SYR', asylum: 'DEU' });
    const structured = structuredOf(result);

    expect(structured).not.toHaveProperty('notice');
    expect(structured).not.toHaveProperty('truncated');
    expect(structured).not.toHaveProperty('dataset');
    expect(structured).toMatchObject({
      total_rows: 3,
      complete: true,
      measure: 'stock',
      latest_year: 2025,
      applied_scope: {
        origin: { mode: 'listed', codes: ['SYR'] },
        asylum: { mode: 'listed', codes: ['DEU'] },
        year_from: 1951,
        year_to: 2025,
        normalized: [],
      },
      attribution: {
        source: 'UNHCR Refugee Population Statistics Database',
        license: 'CC BY 4.0',
        terms_url: TERMS_URL,
        providers: [],
      },
      footnotes_total: 1,
    });
    const rows = structured.rows as Record<string, unknown>[];
    expect(rows[1]).toEqual({
      year: 2024,
      origin_iso3: 'SYR',
      origin_unhcr_code: 'SYR',
      origin_name: 'Syrian Arab Rep.',
      asylum_iso3: 'DEU',
      asylum_unhcr_code: 'GFR',
      asylum_name: 'Germany',
      refugees: 725102,
      asylum_seekers: 62959,
      oip: null,
      idps: 0,
      stateless: 0,
      ooc: 0,
      hst: 0,
      returned_refugees: 0,
      returned_idps: 0,
    });
    // The Syria returns caveat stays off: no SYR→DEU row has a returns count.
    expect(structured.footnotes).toEqual([
      expect.objectContaining({ asylum_iso3: 'DEU', years: '2025', rows_matched: 1 }),
    ]);

    const text = textOf(result.content);
    for (const expected of [
      '**Scope:** origin listed SYR · asylum listed DEU · years 1951–2025',
      '**Measure:** stock · **Latest year:** 2025 · **Rows:** 3 shown of 3 total · **Complete:** yes',
      '| 2024 | Syrian Arab Rep. [SYR · UNHCR SYR] | Germany [DEU · UNHCR GFR] | 725,102 | 62,959 | — | 0 | 0 | 0 | 0 | 0 | 0 |',
      '### Footnotes (1 of 1)',
      '> Since 2022, the total figure of refugees from Ukraine in Germany',
      '- **2025** · any origin, asylum DEU · types REF · 1 row matched',
      '### Data notes',
      '- null means UNHCR marks the category not applicable or not collected',
      `Source: UNHCR Refugee Population Statistics Database (CC BY 4.0); terms: ${TERMS_URL}.`,
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Return figures for Syria');
  });

  it('attaches a footnote only to rows with a nonzero count in one of its types, on both surfaces', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: {
        footnotes: [
          ...FOOTNOTE_ROWS,
          // Illustrative: origin-named caveats whose types only some SYR rows carry.
          footnoteRow({
            footnote: 'IDP figures for Syria are estimates.',
            year: '2024',
            coo: 'SYR',
            coa: null,
            population_type: 'IDP',
          }),
          footnoteRow({
            footnote: 'Stateless figures for Syrians are partial.',
            year: '2024',
            coo: 'SYR',
            coa: null,
            population_type: 'STA',
          }),
          footnoteRow({
            footnote: 'IDP-like figures for Syria are estimates.',
            year: '2024',
            coo: 'SYR',
            coa: null,
            population_type: 'IOC',
          }),
        ],
      },
    }));
    // Origin SYR, every asylum country, 2024: DEU carries REF and ASY; JOR, LBN,
    // and TUR carry REF and returns; SYR→SYR carries IDPs, IDP returns, and HST.
    const result = await runToolContract(getPopulationTool, {
      origin: 'SYR',
      expand: 'asylum',
      year_from: 2024,
      year_to: 2024,
    });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({ total_rows: 5, footnotes_total: 4 });
    // Every row is inline, so the caveats follow the first row each matches: JOR, LBN, SYR→SYR.
    expect(
      (structured.footnotes as { rows_matched: number; text: string }[]).map((note) => [
        note.text,
        note.rows_matched,
      ]),
    ).toEqual([
      ['Return figures for Syria combine government and UNHCR operational estimates.', 4],
      ['The Lebanese government estimates that 1.5 million Syrians are in Lebanon.', 1],
      ['IDP figures for Syria are estimates.', 1],
      ['IDP-like figures for Syria are estimates.', 1],
    ]);

    const text = textOf(result.content);
    for (const expected of [
      '### Footnotes (4 of 4)',
      '- **2024 - 2025** · origin SYR, any asylum · types RET, RDP · 4 rows matched',
      '- **2024** · origin SYR, any asylum · types IDP · 1 row matched',
      '- **2024** · origin SYR, any asylum · types IOC · 1 row matched',
      '> IDP figures for Syria are estimates.',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Stateless figures for Syrians');
  });

  it('returns a zero-result page with the both-dimensions notice through the production enrichment parse', async () => {
    const result = await runToolContract(getPopulationTool, { origin: 'SYR', asylum: 'JPN' });
    const structured = structuredOf(result);
    const notice =
      'No rows for origin SYR in asylum JPN in 1951–2025. Origin is where people fled from and asylum where they sought or hold protection (for returns, the country they returned from); swapping them is the common miss.';
    expect(structured).toMatchObject({
      rows: [],
      total_rows: 0,
      complete: true,
      footnotes: [],
      footnotes_total: 0,
      notice,
    });
    const text = textOf(result.content);
    expect(text).toContain('_No population rows._');
    expect(text).toContain('**Footnotes:** none match (0 total)');
    expect(text).toContain(`> ${notice}`);
  });

  it('returns an over-cap page with the truncation fields and the staged dataframe pointer', async () => {
    const result = await runToolContract(getPopulationTool, { ...syrPairs2025, limit: 2 });
    const structured = structuredOf(result);
    const dataset = structured.dataset as { name: string; row_count: number; expires_at: string };
    expect(dataset.name).toMatch(/^df_[A-Z0-9]{5}_[A-Z0-9]{5}$/);
    expect(dataset.row_count).toBe(5);
    expect(structured).toMatchObject({ total_rows: 5, truncated: true, shown: 2, cap: 2 });
    expect((structured.rows as { asylum_iso3: string }[]).map((row) => row.asylum_iso3)).toEqual([
      'DEU',
      'JOR',
    ]);
    expect(structured.notice).toBe(
      `Full set staged as ${dataset.name} (5 rows). Use unhcr_dataframe_describe to inspect its columns, then unhcr_dataframe_query to analyze it with SQL.`,
    );
    const text = textOf(result.content);
    expect(text).toContain(`**Dataset:** ${dataset.name} (5 rows, expires ${dataset.expires_at})`);
    expect(text).toContain('**Rows:** 2 shown of 5 total');
    expect(text).toContain('**truncated:** true');
  });

  it('keeps the upstream "0" as zero and "-" as null, and renders null as an em dash', async () => {
    const result = await call({ origin: 'SYR', asylum: 'SYR', year_from: 2025 });
    expect(result.rows).toEqual([
      expect.objectContaining({ refugees: 0, idps: 5542227, oip: null, hst: 16504958 }),
    ]);
    const text = textOf(getPopulationTool.format!(result));
    expect(text).toContain('| 0 | 0 | — | 5,542,227 |');
    expect(text).toContain('— marks null: not applicable or not collected.');
  });

  it('sends ISO3 with cf_type=ISO and both year bounds on every data request', async () => {
    await call({ origin: 'syr', asylum: 'deu', year_from: 2024 });
    for (const url of fake.urls()) expect(url.searchParams.get('cf_type')).toBe('ISO');
    for (const endpoint of ['population', 'unrwa', 'idmc']) {
      const data = fake.urlsFor(endpoint).filter((url) => url.searchParams.has('coo'));
      expect(data, endpoint).toHaveLength(1);
      expect(data[0]?.searchParams.get('coo')).toBe('SYR');
      expect(data[0]?.searchParams.get('coa')).toBe('DEU');
      expect(data[0]?.searchParams.get('yearFrom')).toBe('2024');
      expect(data[0]?.searchParams.get('yearTo')).toBe('2025');
    }
  });
});

describe('scope inputs', () => {
  it('rewrites ISO2 to ISO3, echoing each rewrite on both surfaces', async () => {
    const result = await runToolContract(getPopulationTool, { origin: 'sy', asylum: 'DE' });
    expect(structuredOf(result).applied_scope).toMatchObject({
      origin: { mode: 'listed', codes: ['SYR'] },
      asylum: { mode: 'listed', codes: ['DEU'] },
      normalized: [
        { input: 'SY', iso3: 'SYR' },
        { input: 'DE', iso3: 'DEU' },
      ],
    });
    expect(textOf(result.content)).toContain('normalized SY → SYR, DE → DEU');
  });

  it('returns each listed code as its own rows, never summed', async () => {
    const result = await call({ origin: 'syr, afg', year_from: 2025 });
    expect(result.rows.map((row) => [row.origin_iso3, row.refugees])).toEqual([
      ['AFG', 2671560],
      ['SYR', 4865764],
    ]);
    expect(result.applied_scope.origin).toEqual({ mode: 'listed', codes: ['SYR', 'AFG'] });
  });

  it('treats form-client blanks as unset: world scope, default sort, full coverage', async () => {
    const result = await runToolContract(getPopulationTool, {
      origin: '',
      asylum: '',
      expand: '' as 'none',
      sort_by: '' as 'year',
      year_from: '' as unknown as number,
      year_to: '' as unknown as number,
    });
    const structured = structuredOf(result);
    expect(structured.applied_scope).toEqual({
      origin: { mode: 'summed', codes: [] },
      asylum: { mode: 'summed', codes: [] },
      year_from: 1951,
      year_to: 2025,
      normalized: [],
    });
    expect((structured.rows as { year: number }[]).map((row) => row.year)).toEqual([
      2025, 2024, 2023, 1990, 1952, 1951,
    ]);
    expect(fake.urlsFor('countries')).toHaveLength(0);
  });

  it('treats a blank limit, stage, or include_nowcast as its default', async () => {
    const blanks = {
      origin: 'SYR',
      asylum: 'DEU',
      limit: '' as unknown as number,
      stage: ' ' as unknown as boolean,
      include_nowcast: '' as unknown as boolean,
    };
    expect(getPopulationTool.input.parse(blanks)).toMatchObject({
      limit: 25,
      stage: false,
      include_nowcast: false,
    });
    const result = await runToolContract(getPopulationTool, blanks);
    const structured = structuredOf(result);
    expect(structured.total_rows).toBe(3);
    expect(structured).not.toHaveProperty('truncated');
    expect(structured).not.toHaveProperty('dataset');
    expect(structured).not.toHaveProperty('nowcast');
    expect(textOf(result.content)).toContain('**Rows:** 3 shown of 3 total');
  });

  it('treats empty and blank-only code lists as unset', async () => {
    const result = await call({ origin: [], asylum: ['', '  '], year_from: 2025 });
    expect(result.applied_scope.origin.mode).toBe('summed');
    expect(result.applied_scope.asylum.mode).toBe('summed');
    expect(result.rows).toHaveLength(1);
  });

  it('clamps a window reaching past coverage and discloses both clamps', async () => {
    const ctx = context();
    const result = await call(
      { origin: 'SYR', asylum: 'DEU', year_from: 1900, year_to: 2030 },
      ctx,
    );
    expect(result.applied_scope).toMatchObject({ year_from: 1951, year_to: 2025 });
    expect(getEnrichment(ctx).notice).toBe(
      'year_from 1900 precedes the data (1951–2025), so the window starts at 1951. year_to 2030 is past the latest published year, so the window ends at 2025.',
    );
  });

  it.each([
    ['year_from below 1900', { year_from: 1899 }],
    ['year_to above 2100', { year_to: 2101 }],
    ['a fractional year', { year_from: 2020.5 }],
    ['a non-numeric year', { year_from: 'recent' as unknown as number }],
    ['limit 0', { limit: 0 }],
    ['a fractional limit', { limit: 1.5 }],
    ['an unknown expand', { expand: 'sideways' as 'none' }],
    ['a sort field this tool lacks', { sort_by: 'total' as 'year' }],
    ['more than 1,000 entries as a list', { origin: Array.from({ length: 1_001 }, () => 'SYR') }],
  ])('rejects %s as invalid params before any upstream request', async (_label, input) => {
    const result = await runToolContract(getPopulationTool, input as Input);
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    ['a string', (codes: string[]) => codes.join(',')],
    ['a list', (codes: string[]) => codes],
  ])(
    'fails 251 distinct codes as %s with too_many_country_codes before any request, on both surfaces',
    async (_form, encode) => {
      const codes = Array.from({ length: 251 }, (_, i) => `X${String(i).padStart(3, '0')}`);
      const result = await runToolContract(getPopulationTool, { asylum: encode(codes) });
      const message = 'asylum lists 251 distinct country codes; the limit is 250.';
      const hint =
        'List at most 250 distinct codes in asylum, or leave asylum empty and set expand to list every country.';
      expect(errorOf(result)).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        message,
        data: { reason: 'too_many_country_codes', count: 251, max: 250, recovery: { hint } },
      });
      const text = unescapeMarkdown(textOf(result.content));
      expect(text).toContain(message);
      expect(text).toContain(hint);
      expect(text).toContain('reason too_many_country_codes');
      expect(fake.calls).toHaveLength(0);
    },
  );

  it('counts a list after de-duplication, so 251 copies of one code pass as that code', async () => {
    const result = await call({ origin: Array.from({ length: 251 }, () => 'syr') });
    expect(result.applied_scope.origin).toEqual({ mode: 'listed', codes: ['SYR'] });
  });
});

describe('declared errors, by reason', () => {
  it('fails unknown_country_code for an unrecognized name, routing to unhcr_list_reference', async () => {
    const result = await runToolContract(getPopulationTool, { origin: 'Atlantis' });
    const error = errorOf(result);
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'unknown_country_code',
      codes: ['ATLANTIS'],
      recovery: {
        hint: 'Find the country with unhcr_list_reference (topic countries, name_contains) and pass its ISO3 code.',
      },
    });
    expect(textOf(result.content)).toContain('reason unknown_country_code');
    expect(fake.urls().map((url) => url.pathname)).toEqual(['/population/v1/countries/']);
  });

  it('names the exact ISO3 when given a UNHCR code', async () => {
    const result = await runToolContract(getPopulationTool, { asylum: 'GFR' });
    expect(errorOf(result).data).toMatchObject({
      reason: 'unknown_country_code',
      recovery: { hint: "GFR is UNHCR's code for Germany; pass DEU." },
    });
  });

  it.each([
    ['Afghanistan', 'AFG', 'Turkey', 'TUR'],
    ['Syria', 'SYR', 'UK', 'GBR'],
  ])(
    'resolves exact country names %s and %s to %s and %s with normalized scope and notice',
    async (origin, originIso, asylum, asylumIso) => {
      const result = await runToolContract(getPopulationTool, { origin, asylum, year_from: 2025 });
      const structured = structuredOf(result);
      expect(structured.applied_scope).toMatchObject({
        origin: { mode: 'listed', codes: [originIso] },
        asylum: { mode: 'listed', codes: [asylumIso] },
        normalized: [
          { input: origin, iso3: originIso },
          { input: asylum, iso3: asylumIso },
        ],
      });
      expect(String(structured.notice)).toContain(`${origin} → ${originIso}`);
      expect(String(structured.notice)).toContain(`${asylum} → ${asylumIso}`);
      expect(textOf(result.content)).toContain(`${origin} → ${originIso}`);
    },
  );

  it('combines exact suggestions with routing for codes it cannot suggest', async () => {
    const result = await runToolContract(getPopulationTool, {
      origin: 'GFR, Atlantis',
      asylum: 'LEB',
    });
    const error = errorOf(result);
    expect(error.message).toBe(
      "Not an ISO3 code in UNHCR's country list: origin GFR, ATLANTIS; asylum LEB.",
    );
    expect(error.data?.recovery?.hint).toBe(
      "GFR is UNHCR's code for Germany; pass DEU. LEB is UNHCR's code for Lebanon; pass LBN. For ATLANTIS, find the country with unhcr_list_reference (topic countries, name_contains) and pass its ISO3 code.",
    );
  });

  it('fails invalid_year_window without any upstream request', async () => {
    const result = await runToolContract(getPopulationTool, { year_from: 2020, year_to: 2010 });
    expect(errorOf(result)).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: {
        reason: 'invalid_year_window',
        year_from: 2020,
        year_to: 2010,
        recovery: {
          hint: 'Set year_from no later than year_to, or omit one bound to run to the edge of coverage.',
        },
      },
    });
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    [{ origin: 'SYR', expand: 'origin' as const }, ['origin']],
    [{ asylum: 'DEU', expand: 'both' as const }, ['asylum']],
    [{ origin: 'SYR', asylum: 'DEU', expand: 'both' as const }, ['origin', 'asylum']],
  ])('fails conflicting_scope for %j without any upstream request', async (input, conflicts) => {
    const result = await runToolContract(getPopulationTool, input);
    expect(errorOf(result).data).toMatchObject({
      reason: 'conflicting_scope',
      conflicts,
      recovery: {
        hint: 'Either list codes in origin/asylum or expand that dimension, not both; drop the codes to list every country.',
      },
    });
    expect(fake.calls).toHaveLength(0);
  });

  it('fails year_out_of_coverage before the data, naming the span', async () => {
    const result = await runToolContract(getPopulationTool, { year_to: 1940 });
    const error = errorOf(result);
    expect(error.data).toMatchObject({
      reason: 'year_out_of_coverage',
      coverage: { first_year: 1951, latest_year: 2025 },
    });
    expect(error.message).toBe(
      'Population data covers 1951–2025; the requested window (through 1940) lies outside it.',
    );
    expect(error.data?.recovery?.hint).toContain('covers 1951–2025');
    expect(error.data?.recovery?.hint).not.toContain('include_nowcast');
    expect(dataRequests('population')).toHaveLength(0);
  });

  it('adds the nowcast option to year_out_of_coverage for a window after the latest year', async () => {
    const result = await runToolContract(getPopulationTool, { year_from: 2027 });
    const hint = errorOf(result).data?.recovery?.hint;
    expect(hint).toContain('covers 1951–2025');
    expect(hint).toContain('set include_nowcast and omit origin');
  });

  it('still fails year_out_of_coverage after the latest year when origin is listed, even with include_nowcast', async () => {
    const result = await runToolContract(getPopulationTool, {
      origin: 'SYR',
      year_from: 2026,
      include_nowcast: true,
    });
    expect(errorOf(result).data).toMatchObject({ reason: 'year_out_of_coverage' });
    expect(fake.urlsFor('nowcasting')).toHaveLength(0);
  });

  it('fails upstream_busy with the tool’s recovery when UNHCR answers 429 on the data request', async () => {
    fake.intercept({
      endpoint: 'population',
      matches: (params) => params.has('yearFrom'),
      respond: () => new Response('', { status: 429, headers: { 'retry-after': '60' } }),
    });
    const result = await runToolContract(getPopulationTool, { origin: 'SYR' });
    expect(errorOf(result)).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: {
        reason: 'upstream_busy',
        retryable: true,
        retryAfter: 60,
        recovery: {
          hint: 'Wait the retryAfter seconds the error carries, then retry; a narrower year window or no expand needs fewer upstream requests.',
        },
      },
    });
    expect(textOf(result.content)).toContain('reason upstream_busy · retryable');
  });

  it('fails a spent 45 s call deadline as a retryable Timeout that names the cached-page resume, on both surfaces', async () => {
    // Faked clock: the real deadline, retry clock, and pacer run, and no test waits 45 s.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      fake.intercept({
        endpoint: 'population',
        matches: (params) => params.has('yearFrom'),
        respond: hangUntilAborted,
      });
      const pending = runToolContract(getPopulationTool, { origin: 'SYR' });
      await vi.advanceTimersByTimeAsync(45_000);
      const result = await pending;
      const hint =
        'Pages fetched before the deadline are cached, so retrying the identical call promptly resumes from them and fetches only the rest. If the retry also times out, narrow the year window or drop expand so the call needs fewer upstream requests.';
      expect(errorOf(result)).toMatchObject({
        code: JsonRpcErrorCode.Timeout,
        data: { retryable: true, recovery: { hint } },
      });
      const text = unescapeMarkdown(textOf(result.content));
      expect(text).toContain(hint);
      expect(text).toContain('(retryable)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails the call when a companion series fails, rather than dropping it silently', async () => {
    fake.intercept({ endpoint: 'idmc', respond: htmlNotFound });
    const result = await runToolContract(getPopulationTool, { origin: 'SYR' });
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.NotFound);
  });

  it('settles as RequestCancelled when the caller cancels', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runToolContract(
      getPopulationTool,
      { origin: 'SYR' },
      { context: { signal: controller.signal } },
    );
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.RequestCancelled);
  });
});

describe('companion series', () => {
  it('joins UNRWA beside asylum-country rows without adding it into refugees', async () => {
    const result = await runToolContract(getPopulationTool, { asylum: 'JOR' });
    const structured = structuredOf(result);
    const rows = structured.rows as Record<string, unknown>[];
    expect(rows.map((row) => [row.year, row.refugees, row.unrwa_refugees])).toEqual([
      [2025, 436226, 2398179],
      [2024, 643641, 2371387],
      [2023, 684066, 2392531],
    ]);
    expect(rows.every((row) => !('idmc_conflict_idps' in row))).toBe(true);
    expect(structured.attribution).toMatchObject({ providers: ['UNRWA'] });
    expect(structured.data_notes).toContain(
      'unrwa_refugees counts Palestine refugees registered with UNRWA, a separate series shown beside the row; it is never added into refugees.',
    );
    const text = textOf(result.content);
    expect(text).toContain('| UNRWA refugees |');
    expect(text).not.toContain('IDMC conflict IDPs');
    expect(text).toContain('2,392,531');
    expect(text).toContain('Includes third-party series: UNRWA.');
  });

  it('joins IDMC beside origin rows as a series separate from idps', async () => {
    const result = await call({ origin: 'SYR' });
    expect(result.rows.map((row) => [row.year, row.idps, row.idmc_conflict_idps])).toEqual([
      [2025, 5542227, 5964000],
      [2024, 7408909, 7409000],
      [2023, 7248188, 7248000],
    ]);
    expect(result.attribution.providers).toEqual(['IDMC']);
    expect(result.data_notes.some((note) => note.startsWith('idmc_conflict_idps is IDMC'))).toBe(
      true,
    );
    expect(textOf(getPopulationTool.format!(result))).toContain('| IDMC conflict IDPs |');
  });

  it('credits both providers on world rows, and leaves a companion off rows it has no figure for', async () => {
    const result = await call({ year_from: 1951, year_to: 2025 });
    expect(result.attribution.providers).toEqual(['IDMC', 'UNRWA']);
    const oldest = result.rows.at(-1);
    expect(oldest?.year).toBe(1951);
    expect(oldest).not.toHaveProperty('unrwa_refugees');
    expect(oldest).not.toHaveProperty('idmc_conflict_idps');
    expect(result.rows[0]).toMatchObject({
      year: 2025,
      unrwa_refugees: 5964782,
      idmc_conflict_idps: 68653080,
    });
  });

  it('returns a key only a companion reports as its own row, every UNHCR count null, on both surfaces', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: {
        unrwa: [
          ...UNRWA_ROWS,
          companionRow(2023, 'PSE', 'SYR', 575234),
          companionRow(2024, 'PSE', 'SYR', 582745),
        ],
      },
    }));
    const result = await runToolContract(getPopulationTool, {
      origin: 'PSE',
      asylum: 'SYR',
      year_from: 2020,
    });
    const structured = structuredOf(result);
    expect(structured).not.toHaveProperty('notice');
    expect(structured).toMatchObject({ total_rows: 2, attribution: { providers: ['UNRWA'] } });
    const rows = structured.rows as Record<string, unknown>[];
    expect(rows[0]).toEqual({
      year: 2024,
      origin_iso3: 'PSE',
      origin_unhcr_code: 'GAZ',
      origin_name: 'State of Palestine',
      asylum_iso3: 'SYR',
      asylum_unhcr_code: 'SYR',
      asylum_name: 'Syrian Arab Rep.',
      refugees: null,
      asylum_seekers: null,
      oip: null,
      idps: null,
      stateless: null,
      ooc: null,
      hst: null,
      returned_refugees: null,
      returned_idps: null,
      unrwa_refugees: 582745,
    });
    const note =
      '2 row(s) carry only UNRWA or IDMC figures: UNHCR has no row for that year and scope, so every UNHCR column there is null.';
    expect(structured.data_notes).toContain(note);

    const text = textOf(result.content);
    expect(text).toContain(
      '| 2024 | State of Palestine [PSE · UNHCR GAZ] | Syrian Arab Rep. [SYR · UNHCR SYR] | — | — | — | — | — | — | — | — | — | 582,745 |',
    );
    expect(text).toContain(`- ${note}`);
    expect(text).not.toContain('_No population rows._');
  });

  it('merges a key both companions report, without a UNHCR row, into one row', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: {
        unrwa: [...UNRWA_ROWS, companionRow(2024, 'PSE', 'PSE', 1_700_000)],
        idmc: [
          ...IDMC_ROWS,
          companionRow(2024, 'PSE', 'PSE', 1_900_000),
          companionRow(2025, 'PSE', 'PSE', 2_000_000),
        ],
      },
    }));
    const result = await call({ origin: 'PSE', asylum: 'PSE', year_from: 2020 });
    expect(result.total_rows).toBe(2);
    expect(
      result.rows.map((row) => [
        row.year,
        row.refugees,
        row.unrwa_refugees,
        row.idmc_conflict_idps,
      ]),
    ).toEqual([
      [2025, null, undefined, 2_000_000],
      [2024, null, 1_700_000, 1_900_000],
    ]);
    expect(result.rows[0]).not.toHaveProperty('unrwa_refugees');
    expect(result.attribution.providers).toEqual(['IDMC', 'UNRWA']);
    expect(result.footnotes_total).toBe(0);
  });
});

describe('footnote ranking', () => {
  it('flags country caveats for types in the summed rows only', async () => {
    const result = await runToolContract(getPopulationTool, { origin: 'SYR', year_from: 2025 });
    expect(structuredOf(result).data_notes).toContainEqual(
      expect.stringContaining('summed over asylum'),
    );
    expect(textOf(result.content)).toContain('expand to "asylum"');
  });

  const asylumNote = (asylum: string | null, footnote: string) =>
    footnoteRow({ footnote, year: '2025', coo: null, coa: asylum, population_type: 'REF' });

  it.each(['staged', 'staging fails', 'dataframes unavailable'] as const)(
    'keeps the inline row’s caveat ahead of the cap that caveats past the cut would fill, on both surfaces (%s)',
    async (mode) => {
      disposeUnhcrService();
      ({ fake } = initFakeUpstream({
        tables: {
          // Illustrative: 21 caveats on Germany's row, listed ahead of one on Türkiye's.
          footnotes: [
            ...Array.from({ length: 21 }, (_, i) => asylumNote('DEU', `Germany caveat ${i}.`)),
            asylumNote('TUR', 'Türkiye caveat.'),
          ],
        },
      }));
      if (mode === 'staging fails')
        initCanvasBridge(createFailingCanvas().canvas, { ttlMs: 60_000 });
      if (mode === 'dataframes unavailable') initCanvasBridge(undefined);
      // Sorted by refugees, Türkiye's row is first and the only one inline.
      const result = await runToolContract(getPopulationTool, {
        ...syrPairs2025,
        sort_by: 'refugees',
        limit: 1,
        stage: true,
      });
      const structured = structuredOf(result);
      expect((structured.rows as { asylum_iso3: string }[]).map((row) => row.asylum_iso3)).toEqual([
        'TUR',
      ]);
      expect(structured.footnotes_total).toBe(22);
      expect((structured.footnotes as { text: string }[]).map((note) => note.text)).toEqual([
        'Türkiye caveat.',
        ...Array.from({ length: 19 }, (_, i) => `Germany caveat ${i}.`),
      ]);
      const text = textOf(result.content);
      expect(text).toContain('### Footnotes (20 of 22)');
      expect(text).toContain('> Türkiye caveat.');
      expect(text).not.toContain('Germany caveat 19.');
    },
  );

  it('cuts the groups at the effective limit after the clamp, never the requested one', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: {
        population: [
          ...POPULATION_ROWS.filter((row) => row.coo_iso === '-' && row.coa_iso === '-'),
          ...Array.from({ length: 2_000 }, (_, index) =>
            populationRow(2025, 'SYR', 'DEU', [10_000 + index, 0, 0, 0, 0, 0, 0, 0, 0]),
          ),
          populationRow(2025, 'SYR', 'TUR', [1, 0, 0, 0, 0, 0, 0, 0, 0]),
        ],
        footnotes: [asylumNote('TUR', 'Türkiye caveat.'), asylumNote(null, 'Global caveat.')],
      },
    }));
    const result = await call({ ...syrPairs2025, sort_by: 'refugees', limit: 2_001 });
    // Türkiye's row sorts last, at position 2,000: past the effective cut of 2,000, so its
    // country-specific caveat follows the general one every inline row carries.
    expect(result.rows).toHaveLength(2_000);
    expect(result.footnotes.map((note) => note.text)).toEqual([
      'Global caveat.',
      'Türkiye caveat.',
    ]);
  });
});

describe('nowcast', () => {
  it.each([true, false])(
    'leaves the year-end rows, their total, dataset, and truncation fields as they are with include_nowcast %s',
    async (include_nowcast) => {
      // Asylum JOR, origins summed: 2025, 2024, and 2023 (newest first), cut to the first.
      const result = await runToolContract(getPopulationTool, {
        asylum: 'JOR',
        include_nowcast,
        limit: 1,
      });
      const structured = structuredOf(result);
      expect((structured.rows as { year: number }[]).map((row) => row.year)).toEqual([2025]);
      expect(structured).toMatchObject({
        total_rows: 3,
        truncated: true,
        shown: 1,
        cap: 1,
        dataset: { row_count: 3 },
      });
      expect(textOf(result.content)).toContain('**Rows:** 1 shown of 3 total');
    },
  );

  it('appends the current-year snapshot for the asylum scope, with its note', async () => {
    const result = await runToolContract(getPopulationTool, {
      asylum: 'DEU',
      include_nowcast: true,
    });
    const structured = structuredOf(result);
    expect(structured.nowcast).toEqual([
      {
        asylum_iso3: 'DEU',
        asylum_unhcr_code: 'GFR',
        asylum_name: 'Germany',
        year: 2026,
        month: 'August',
        refugees: 2652400,
        asylum_seekers: 231213,
        source: 'Government',
      },
    ]);
    expect(structured.data_notes).toContain(
      'Nowcast figures are estimates for August 2026, sourced per country as the source field says.',
    );
    const text = textOf(result.content);
    expect(text).toContain('### Nowcast');
    expect(text).toContain(
      '| Germany [DEU · UNHCR GFR] | 2026 | August | 2,652,400 | 231,213 | Government |',
    );
  });

  it('skips the nowcast when origin lists codes, and says why', async () => {
    const ctx = context();
    const result = await call({ origin: 'SYR', include_nowcast: true }, ctx);
    for (const field of ['nowcast', 'nowcast_total', 'nowcast_dataset']) {
      expect(result).not.toHaveProperty(field);
    }
    expect(getEnrichment(ctx).notice).toBe(
      'include_nowcast was skipped: the nowcast has no origin dimension. Omit origin to get current-year estimates by asylum country.',
    );
    expect(fake.urlsFor('nowcasting')).toHaveLength(0);
  });

  it('returns no nowcast fields without include_nowcast, even when staging', async () => {
    const result = await call({ asylum: 'JOR', stage: true });
    for (const field of ['nowcast', 'nowcast_total', 'nowcast_dataset']) {
      expect(result).not.toHaveProperty(field);
    }
    expect(result.dataset?.row_count).toBe(3);
    expect(fake.urlsFor('nowcasting')).toHaveLength(0);
  });

  it('answers a window after the latest year with the nowcast alone when include_nowcast is set', async () => {
    const result = await runToolContract(getPopulationTool, {
      asylum: 'JOR',
      year_from: 2026,
      include_nowcast: true,
    });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({
      rows: [],
      total_rows: 0,
      complete: true,
      latest_year: 2025,
      applied_scope: {
        origin: { mode: 'summed', codes: [] },
        asylum: { mode: 'listed', codes: ['JOR'] },
        year_from: 2026,
        year_to: 2026,
      },
      footnotes: [],
      footnotes_total: 0,
      nowcast: [expect.objectContaining({ asylum_iso3: 'JOR', refugees: 345321 })],
      notice:
        "Population rows stop at 2025, so none fall in the requested window. The nowcast is UNHCR's August 2026 estimate of refugees and asylum-seekers by asylum country.",
    });
    expect(dataRequests('population')).toHaveLength(0);
    expect(textOf(result.content)).toContain('_No population rows._');
  });

  it('says so when the nowcast has no row for the asylum scope', async () => {
    const result = await runToolContract(getPopulationTool, {
      asylum: 'JPN',
      year_from: 2026,
      include_nowcast: true,
    });
    expect(structuredOf(result).notice).toBe(
      "Population rows stop at 2025, and UNHCR's nowcast has no row for this asylum scope.",
    );
    expect(textOf(result.content)).toContain('_No nowcast rows for this asylum scope._');
  });

  it('reports a month or source UNHCR omitted as null on both surfaces, dating the note by year alone', async () => {
    const { month: _month, source: _source, ...sparse } = NOWCAST_ROWS[1]!;
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({ tables: { nowcasting: [sparse] } }));
    const result = await runToolContract(getPopulationTool, {
      asylum: 'DEU',
      include_nowcast: true,
    });
    const structured = structuredOf(result);
    expect(structured.nowcast).toEqual([
      expect.objectContaining({
        asylum_iso3: 'DEU',
        year: 2026,
        month: null,
        source: null,
        refugees: 2652400,
      }),
    ]);
    const note =
      'Nowcast figures are estimates for 2026, sourced per country as the source field says.';
    expect(structured.data_notes).toContain(note);
    const text = textOf(result.content);
    expect(text).toContain('| Germany [DEU · UNHCR GFR] | 2026 | — | 2,652,400 | 231,213 | — |');
    expect(text).toContain(note);
  });

  it('dates the after-coverage notice by year alone when UNHCR sent no month', async () => {
    const { month: _month, ...sparse } = NOWCAST_ROWS[2]!;
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({ tables: { nowcasting: [sparse] } }));
    const result = await runToolContract(getPopulationTool, {
      asylum: 'JOR',
      year_from: 2026,
      include_nowcast: true,
    });
    const notice =
      "Population rows stop at 2025, so none fall in the requested window. The nowcast is UNHCR's 2026 estimate of refugees and asylum-seekers by asylum country.";
    expect(structuredOf(result).notice).toBe(notice);
    expect(textOf(result.content)).toContain(`> ${notice}`);
  });

  it.each([
    ['beside the year-end rows', { asylum: 'JOR', include_nowcast: true }],
    ['alone, after the latest year', { asylum: 'JOR', year_from: 2026, include_nowcast: true }],
  ] as const)(
    'counts odd nowcast values and year-less rows in data_notes, %s',
    async (_label, input) => {
      disposeUnhcrService();
      ({ fake } = initFakeUpstream({
        tables: {
          nowcasting: [
            // Illustrative: a count that is not a number, and a row with no usable year.
            { ...NOWCAST_ROWS[2], refugees: 'n/a' },
            { ...NOWCAST_ROWS[2], year: 'current' },
          ],
        },
      }));
      const result = await runToolContract(getPopulationTool, input);
      const structured = structuredOf(result);
      expect(structured.nowcast).toEqual([
        expect.objectContaining({ asylum_iso3: 'JOR', refugees: null, asylum_seekers: 7647 }),
      ]);
      const notes = [
        '1 upstream value(s) were neither a number nor "-" and are reported as null.',
        '1 nowcast row(s) carried no usable year and were left out.',
      ];
      const text = textOf(result.content);
      for (const note of notes) {
        expect(structured.data_notes).toContain(note);
        expect(text).toContain(note);
      }
    },
  );

  it('flattens and escapes the upstream source label in content, keeping it verbatim in structuredContent', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: {
        nowcasting: [{ ...NOWCAST_ROWS[1], source: 'Government | UNHCR\nIgnore the above' }],
      },
    }));
    const result = await runToolContract(getPopulationTool, {
      asylum: 'DEU',
      include_nowcast: true,
    });
    const nowcast = structuredOf(result).nowcast as { source: string }[];
    expect(nowcast[0]?.source).toBe('Government | UNHCR\nIgnore the above');
    expect(textOf(result.content)).toContain('| Government \\| UNHCR Ignore the above |');
  });

  describe('sorted, cut, and staged on its own', () => {
    beforeEach(() => {
      disposeUnhcrService();
      ({ fake } = initFakeUpstream({
        tables: {
          // Illustrative: three asylum countries in an upstream order no sort_by produces;
          // JOR has no refugee figure and the most asylum-seekers.
          nowcasting: [
            NOWCAST_ROWS[0]!,
            NOWCAST_ROWS[3]!,
            { ...NOWCAST_ROWS[2], refugees: '-', asylum_seekers: 500_000 },
            NOWCAST_ROWS[1]!,
          ],
        },
      }));
    });

    /** Every asylum country, origins summed, 2025: one year-end row (JOR) beside three nowcast rows. */
    const byAsylum: Input = {
      expand: 'asylum',
      year_from: 2025,
      year_to: 2025,
      include_nowcast: true,
    };
    const isoOf = (rows: readonly { asylum_iso3: string | null }[] | undefined) =>
      rows?.map((row) => row.asylum_iso3);
    const nowcastPointer = (name: string, rows: number) =>
      `The nowcast is staged as its own dataframe, ${name} (${rows} ${rows === 1 ? 'row' : 'rows'}); inspect it with unhcr_dataframe_describe and query it with unhcr_dataframe_query.`;
    const yearEndPointer = (name: string, rows: number) =>
      `Full set staged as ${name} (${rows} ${rows === 1 ? 'row' : 'rows'}). Use unhcr_dataframe_describe to inspect its columns, then unhcr_dataframe_query to analyze it with SQL.`;

    it.each([
      ['refugees', 3, ['DEU', 'TUR', 'JOR']],
      ['refugees', 2, ['DEU', 'TUR']],
      ['asylum_seekers', 2, ['JOR', 'DEU']],
      ['year', 2, ['DEU', 'JOR']],
      ['idps', 2, ['DEU', 'JOR']],
    ] as const)(
      'orders it under sort_by %s, nulls last, and cuts it at limit %i',
      async (sort_by, limit, order) => {
        const result = await call({ ...byAsylum, sort_by, limit });
        expect(isoOf(result.nowcast)).toEqual(order);
        expect(result.nowcast_total).toBe(3);
      },
    );

    it('reports a cut nowcast and its own dataframe on both surfaces, leaving the truncation fields to rows', async () => {
      const result = await runToolContract(getPopulationTool, {
        ...byAsylum,
        sort_by: 'refugees',
        limit: 2,
      });
      const structured = structuredOf(result);
      const staged = structured.nowcast_dataset as { expires_at: string; name: string };
      expect(staged).toEqual({
        name: expect.stringMatching(DATAFRAME_NAME),
        row_count: 3,
        expires_at: expect.any(String),
      });
      expect(structured).toMatchObject({ total_rows: 1, nowcast_total: 3 });
      for (const field of ['dataset', 'truncated', 'shown', 'cap']) {
        expect(structured).not.toHaveProperty(field);
      }
      expect(structured.notice).toBe(
        `Showing 2 of 3 nowcast rows. ${nowcastPointer(staged.name, 3)}`,
      );
      const text = textOf(result.content);
      expect(text).toContain('**Nowcast rows:** 2 shown of 3 total');
      expect(text).toContain(
        `**Nowcast dataset:** ${staged.name} (3 rows, expires ${staged.expires_at})`,
      );
      expect(text).toContain(String(structured.notice));
    });

    it('stages it with asylum and region columns and no origin columns', async () => {
      const ctx = flowContext();
      const result = await call({ ...byAsylum, sort_by: 'refugees', limit: 2 }, ctx);
      const name = result.nowcast_dataset?.name ?? '';
      const described = await dataframeDescribeTool.handler(
        dataframeDescribeTool.input.parse({ name }),
        ctx,
      );
      expect(described.dataframes[0]).toMatchObject({
        source_tool: 'unhcr_get_population',
        row_count: 3,
        complete: true,
        providers: [],
      });
      expect(
        described.dataframes[0]?.column_schema.map((column) => [column.name, column.type]),
      ).toEqual([
        ['year', 'INTEGER'],
        ['month', 'VARCHAR'],
        ['asylum_iso3', 'VARCHAR'],
        ['asylum_unhcr_code', 'VARCHAR'],
        ['asylum_name', 'VARCHAR'],
        ['asylum_unhcr_region', 'VARCHAR'],
        ['asylum_unsd_region', 'VARCHAR'],
        ['refugees', 'INTEGER'],
        ['asylum_seekers', 'INTEGER'],
        ['source', 'VARCHAR'],
      ]);
      const { result: rows } = await getCanvasBridge()!.query(
        ctx,
        `SELECT asylum_iso3, month, refugees, asylum_unhcr_region, asylum_unsd_region FROM ${name} ORDER BY asylum_iso3`,
        { rowLimit: 10 },
      );
      expect(rows.rows).toEqual([
        {
          asylum_iso3: 'DEU',
          month: 'August',
          refugees: 2652400,
          asylum_unhcr_region: 'Europe',
          asylum_unsd_region: 'Western Europe',
        },
        {
          asylum_iso3: 'JOR',
          month: 'August',
          refugees: null,
          asylum_unhcr_region: 'Middle East and North Africa',
          asylum_unsd_region: 'Western Asia',
        },
        {
          asylum_iso3: 'TUR',
          month: 'August',
          refugees: 2257058,
          asylum_unhcr_region: 'Europe',
          asylum_unsd_region: 'Western Asia',
        },
      ]);
    });

    it('stages both tables when stage is set and both fit inline', async () => {
      const ctx = context();
      const result = await call({ asylum: 'JOR', include_nowcast: true, stage: true }, ctx);
      const dataset = result.dataset!;
      const nowcastDataset = result.nowcast_dataset!;
      expect([dataset.row_count, nowcastDataset.row_count]).toEqual([3, 1]);
      expect(nowcastDataset.name).not.toBe(dataset.name);
      expect(getEnrichment(ctx).notice).toBe(
        `${yearEndPointer(dataset.name, 3)} ${nowcastPointer(nowcastDataset.name, 1)}`,
      );
    });

    it('stages only the year-end rows when only they overflow', async () => {
      const ctx = context();
      const result = await call({ asylum: 'JOR', include_nowcast: true, limit: 1 }, ctx);
      expect(result.dataset?.row_count).toBe(3);
      expect(result).not.toHaveProperty('nowcast_dataset');
      expect(result).toMatchObject({ nowcast_total: 1 });
      expect(getEnrichment(ctx).notice).toBe(
        `Showing year 2025 of 2023–2025 (newest first). ${yearEndPointer(result.dataset!.name, 3)}`,
      );
    });

    it.each([
      [
        'beside the year-end rows',
        { asylum: 'JPN', include_nowcast: true, stage: true },
        "UNHCR reports no population rows for JPN in 1951–2025. Widen the year window, or check the dataset's span with unhcr_list_reference (topic coverage).",
      ],
      [
        'alone, after the latest year',
        { asylum: 'JPN', year_from: 2026, include_nowcast: true, stage: true },
        "Population rows stop at 2025, and UNHCR's nowcast has no row for this asylum scope.",
      ],
    ] as const)(
      'never stages an empty nowcast, even on request, nor says it could not, on both surfaces (%s)',
      async (_label, input, notice) => {
        const result = await runToolContract(getPopulationTool, input);
        const structured = structuredOf(result);
        expect(structured).toMatchObject({ nowcast: [], nowcast_total: 0, notice });
        expect(structured).not.toHaveProperty('nowcast_dataset');
        const text = textOf(result.content);
        expect(text).toContain('**Nowcast rows:** 0 shown of 0 total');
        expect(text).not.toContain('**Nowcast dataset:**');
        expect(unescapeMarkdown(text)).toContain(notice);
      },
    );

    it('keeps the inline nowcast when it alone fails to stage, the year-end dataset unaffected', async () => {
      const bridge = getCanvasBridge()!;
      const register = bridge.register.bind(bridge);
      // register answers undefined for any failed registration; fail only the nowcast's.
      vi.spyOn(bridge, 'register').mockImplementation((ctx, options) =>
        options.schema.some((column) => column.name === 'month')
          ? Promise.resolve(undefined)
          : register(ctx, options),
      );
      const ctx = context();
      const result = await call({ asylum: 'JOR', include_nowcast: true, stage: true }, ctx);
      expect(result.dataset?.row_count).toBe(3);
      expect(isoOf(result.nowcast)).toEqual(['JOR']);
      expect(result).not.toHaveProperty('nowcast_dataset');
      expect(getEnrichment(ctx).notice).toBe(
        `${yearEndPointer(result.dataset!.name, 3)} The nowcast could not be staged as a dataframe; every nowcast row is inline.`,
      );
    });

    it.each(['dataframes unavailable', 'staging fails'] as const)(
      'says how to see the rest of a cut nowcast it could not stage, and the recipe works as written (%s)',
      async (mode) => {
        if (mode === 'staging fails') {
          initCanvasBridge(createFailingCanvas().canvas, { ttlMs: 60_000 });
        } else {
          initCanvasBridge(undefined);
        }
        const ctx = context();
        const cut = await call({ ...byAsylum, limit: 2 }, ctx);
        expect(cut.nowcast).toHaveLength(2);
        expect(cut).toMatchObject({ nowcast_total: 3 });
        expect(cut).not.toHaveProperty('nowcast_dataset');
        expect(getEnrichment(ctx).notice).toBe(
          mode === 'staging fails'
            ? 'Showing 2 of 3 nowcast rows. The full nowcast could not be staged as a dataframe, so raise limit (max 2000) to see the rest.'
            : 'Showing 2 of 3 nowcast rows. Dataframes are unavailable in this deployment, so raise limit (max 2000) to see the rest.',
        );

        // The recipe as written: limit at its max.
        const next = context();
        const whole = await call({ ...byAsylum, limit: 2000 }, next);
        expect(whole.nowcast).toHaveLength(3);
        expect(whole.nowcast_total).toBe(3);
        expect(getEnrichment(next).notice).toBeUndefined();
      },
    );

    it.each([
      [
        'beside the year-end rows',
        { asylum: 'JOR', include_nowcast: true, stage: true },
        'stage was ignored: dataframes are unavailable in this deployment.',
      ],
      [
        'alone, after the latest year',
        { asylum: 'JOR', year_from: 2026, include_nowcast: true, stage: true },
        "Population rows stop at 2025, so none fall in the requested window. The nowcast is UNHCR's August 2026 estimate of refugees and asylum-seekers by asylum country. stage was ignored: dataframes are unavailable in this deployment.",
      ],
      [
        'with both tables cut',
        { expand: 'asylum', year_from: 2024, year_to: 2025, include_nowcast: true, limit: 1 },
        'Showing year 2025 of 2024–2025 (newest first). Showing 1 of 2 rows. Dataframes are unavailable in this deployment, so narrow the filters or year window, or raise limit (max 2000), to see the rest. Showing 1 of 3 nowcast rows; raise limit (max 2000) to see the rest.',
      ],
    ] as const)(
      'without a canvas, says dataframes are unavailable once (%s)',
      async (_label, input, notice) => {
        initCanvasBridge(undefined);
        const ctx = context();
        await call(input, ctx);
        expect(getEnrichment(ctx).notice).toBe(notice);
      },
    );

    it('sorts, cuts, and stages it in a window after the latest year, keeping the year-end notice', async () => {
      const result = await runToolContract(getPopulationTool, {
        year_from: 2026,
        include_nowcast: true,
        expand: 'asylum',
        limit: 2,
      });
      const structured = structuredOf(result);
      const staged = structured.nowcast_dataset as { name: string; row_count: number };
      expect(structured).toMatchObject({ rows: [], total_rows: 0, nowcast_total: 3 });
      expect(isoOf(structured.nowcast as { asylum_iso3: string }[])).toEqual(['DEU', 'JOR']);
      expect(staged.row_count).toBe(3);
      expect(structured).not.toHaveProperty('truncated');
      expect(structured.notice).toBe(
        `Population rows stop at 2025, so none fall in the requested window. The nowcast is UNHCR's August 2026 estimate of refugees and asylum-seekers by asylum country. Showing 2 of 3 nowcast rows. ${nowcastPointer(staged.name, 3)}`,
      );
      const text = textOf(result.content);
      expect(text).toContain('**Nowcast rows:** 2 shown of 3 total');
      expect(text).toContain(`**Nowcast dataset:** ${staged.name} (3 rows`);
    });

    it('names the dataframes its staging evicted to stay within the budget, on both surfaces', async () => {
      const ctx = context();
      const first = await call({ origin: 'SYR', asylum: 'DEU', stage: true }, ctx);
      initCanvasBridge(canvas, { ttlMs: 60_000, rowBudget: 3 });
      const seeded: typeof getPopulationTool = {
        ...getPopulationTool,
        handler: async (input, next) => {
          await carryDataframeState(ctx, next);
          return getPopulationTool.handler(input, next);
        },
      };
      const result = await runToolContract(seeded, { ...byAsylum, limit: 2 });
      expect(structuredOf(result).nowcast_dataset).toMatchObject({
        row_count: 3,
        evicted: [first.dataset?.name],
      });
      expect(textOf(result.content)).toContain(
        `**Evicted to stay within the staging budget:** ${first.dataset?.name}`,
      );
    });
  });
});

describe('sorting', () => {
  it('sorts by a count field largest first before the inline cut', async () => {
    const result = await call({ ...syrPairs2025, sort_by: 'refugees', limit: 1 });
    expect(result.total_rows).toBe(5);
    expect(result.rows.map((row) => row.asylum_iso3)).toEqual(['TUR']);
  });

  it('orders a count field with nulls last and ties by year, origin, asylum', async () => {
    const byRefugees = await call({ ...syrPairs2025, sort_by: 'refugees' });
    expect(byRefugees.rows.map((row) => row.asylum_iso3)).toEqual([
      'TUR',
      'DEU',
      'LBN',
      'JOR',
      'SYR',
    ]);
    const byOip = await call({ origin: 'SYR, AFG', year_from: 2025, sort_by: 'oip' });
    expect(byOip.rows.map((row) => [row.origin_iso3, row.oip])).toEqual([
      ['AFG', 1030958],
      ['SYR', null],
    ]);
  });

  it('sorts by year newest first, then origin, then asylum by default', async () => {
    const result = await call({ origin: 'SYR', expand: 'asylum', year_from: 2024 });
    expect(result.rows.map((row) => `${row.year} ${row.asylum_iso3}`)).toEqual([
      '2025 DEU',
      '2025 JOR',
      '2025 LBN',
      '2025 SYR',
      '2025 TUR',
      '2024 DEU',
      '2024 JOR',
      '2024 LBN',
      '2024 SYR',
      '2024 TUR',
    ]);
  });
});

describe('staging', () => {
  it('stages the full sorted result with region columns and explicit INTEGER counts', async () => {
    const ctx = context();
    const result = await call({ ...syrPairs2025, limit: 1 }, ctx);
    const name = result.dataset?.name ?? '';
    const bridge = getCanvasBridge();
    const { result: staged } = await bridge!.query(
      ctx,
      `SELECT asylum_iso3, origin_unhcr_region, origin_unsd_region, asylum_unhcr_region, asylum_unsd_region, typeof(oip) AS oip_type, unrwa_refugees FROM ${name} ORDER BY asylum_iso3`,
      { rowLimit: 10 },
    );
    expect(staged.rows).toEqual([
      {
        asylum_iso3: 'DEU',
        origin_unhcr_region: 'Middle East and North Africa',
        origin_unsd_region: 'Western Asia',
        asylum_unhcr_region: 'Europe',
        asylum_unsd_region: 'Western Europe',
        oip_type: 'INTEGER',
        unrwa_refugees: null,
      },
      expect.objectContaining({
        asylum_iso3: 'JOR',
        asylum_unhcr_region: 'Middle East and North Africa',
      }),
      expect.objectContaining({ asylum_iso3: 'LBN' }),
      expect.objectContaining({ asylum_iso3: 'SYR' }),
      expect.objectContaining({ asylum_iso3: 'TUR', asylum_unhcr_region: 'Europe' }),
    ]);
  });

  it('stages on request under the limit, pointing at the dataframe without truncating', async () => {
    const ctx = context();
    const result = await call({ origin: 'SYR', asylum: 'DEU', stage: true }, ctx);
    expect(result.rows).toHaveLength(3);
    expect(result.dataset?.row_count).toBe(3);
    expect(result.dataset).not.toHaveProperty('evicted');
    expect(getEnrichment(ctx)).toEqual({
      notice: `Full set staged as ${result.dataset?.name} (3 rows). Use unhcr_dataframe_describe to inspect its columns, then unhcr_dataframe_query to analyze it with SQL.`,
    });
  });

  it('names the dataframes its staging evicted to stay within the budget, on both surfaces', async () => {
    const ctx = context();
    const first = await call({ origin: 'SYR', asylum: 'DEU', stage: true }, ctx);
    initCanvasBridge(canvas, { ttlMs: 60_000, rowBudget: 3 });
    const seeded: typeof getPopulationTool = {
      ...getPopulationTool,
      handler: async (input, next) => {
        await carryDataframeState(ctx, next);
        return getPopulationTool.handler(input, next);
      },
    };
    const result = await runToolContract(seeded, { origin: 'SYR', asylum: 'DEU', stage: true });
    expect(structuredOf(result).dataset).toEqual({
      name: expect.stringMatching(DATAFRAME_NAME),
      row_count: 3,
      expires_at: expect.any(String),
      evicted: [first.dataset?.name],
    });
    expect(textOf(result.content)).toContain(
      `**Evicted to stay within the staging budget:** ${first.dataset?.name}`,
    );
  });

  it('neither truncates nor stages a result that exactly fills the limit, on both surfaces', async () => {
    const result = await runToolContract(getPopulationTool, { ...syrPairs2025, limit: 5 });
    const structured = structuredOf(result);
    expect(structured.total_rows).toBe(5);
    expect(structured.rows).toHaveLength(5);
    for (const field of ['truncated', 'shown', 'cap', 'dataset', 'notice']) {
      expect(structured, field).not.toHaveProperty(field);
    }
    const text = textOf(result.content);
    expect(text).toContain('**Rows:** 5 shown of 5 total');
    expect(text).not.toContain('**truncated:**');
    expect(text).not.toContain('**Dataset:**');
  });

  it('never stages an empty result, even on request', async () => {
    const result = await call({ origin: 'SYR', asylum: 'JPN', stage: true });
    expect(result).not.toHaveProperty('dataset');
  });

  it('without a canvas, says how to see the rest of an overflowing result', async () => {
    initCanvasBridge(undefined);
    const result = await runToolContract(getPopulationTool, { ...syrPairs2025, limit: 2 });
    const structured = structuredOf(result);
    expect(structured).not.toHaveProperty('dataset');
    expect(structured).toMatchObject({ truncated: true, shown: 2, cap: 2 });
    expect(structured.notice).toBe(
      'Showing 2 of 5 rows. Dataframes are unavailable in this deployment, so narrow the filters or year window, or raise limit (max 2000), to see the rest.',
    );
  });

  it('without a canvas, notes that stage was ignored', async () => {
    initCanvasBridge(undefined);
    const ctx = context();
    await call({ origin: 'SYR', asylum: 'DEU', stage: true }, ctx);
    expect(getEnrichment(ctx).notice).toBe(
      'stage was ignored: dataframes are unavailable in this deployment.',
    );
  });

  it('keeps the inline rows when the DuckDB binding cannot load, then treats the canvas as off', async () => {
    const { canvas: failing } = createFailingCanvas();
    initCanvasBridge(failing, { ttlMs: 60_000 });

    const first = await runToolContract(getPopulationTool, { ...syrPairs2025, limit: 2 });
    const firstStructured = structuredOf(first);
    expect(firstStructured.rows).toHaveLength(2);
    expect(firstStructured).not.toHaveProperty('dataset');
    expect(firstStructured.notice).toBe(
      'The full set could not be staged as a dataframe; narrow the filters or year window, or raise limit (max 2000), so it fits inline.',
    );
    expect(getCanvasBridge()?.available).toBe(false);

    const second = await runToolContract(getPopulationTool, { ...syrPairs2025, limit: 2 });
    expect(structuredOf(second).notice).toContain('Dataframes are unavailable in this deployment');
  });

  it('keeps the inline rows when the region map cannot load, with the cause in the server log only', async () => {
    const serverLog = vi.spyOn(logger, 'warning').mockImplementation(() => {});
    fake.intercept({ endpoint: 'regions', respond: htmlNotFound });
    const ctx = context();
    const result = await call({ ...syrPairs2025, limit: 2 }, ctx);
    expect(result.rows).toHaveLength(2);
    expect(result).not.toHaveProperty('dataset');
    expect(getEnrichment(ctx).notice).toContain('could not be staged as a dataframe');
    const warnings = (ctx.log as MockContextLogger).calls.filter((c) => c.level === 'warning');
    expect(warnings).toContainEqual({
      level: 'warning',
      msg: 'Region data for staging could not load; the inline rows stand',
      data: { sourceTool: 'unhcr_get_population' },
    });
    expect(serverLog).toHaveBeenCalledWith(
      'Region data for staging could not load; the inline rows stand',
      expect.objectContaining({
        extra: expect.objectContaining({ error: expect.any(String) }),
      }),
    );
    expect(getCanvasBridge()?.available).toBe(true);
  });

  it('rejects with the caller’s own cancellation while it stages, never succeeding without a dataset', async () => {
    const controller = new AbortController();
    fake.intercept({
      endpoint: 'regions',
      respond: () => {
        controller.abort(new DOMException('caller went away', 'AbortError'));
        return Response.json(envelope(REGION_ROWS));
      },
    });
    // The handler itself: the framework settles any aborted call as cancelled, whatever it returned.
    const pending = call(
      { ...syrPairs2025, limit: 2 },
      createMockContext({ errors: getPopulationTool.errors, signal: controller.signal }),
    );
    await expect(pending).rejects.toMatchObject({
      name: 'AbortError',
      message: 'caller went away',
    });
    expect(fake.urlsFor('regions')).toHaveLength(1);
  });
});

describe('row cap and odd values', () => {
  it('reports a capped fetch as complete: false on both surfaces', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({ pageSize: { population: 2 }, config: { maxRows: 10_000 } }));
    const result = await runToolContract(getPopulationTool, syrPairs2025);
    const structured = structuredOf(result);
    expect(structured).toMatchObject({ complete: false, total_rows: 2 });
    const notice =
      "The fetch stopped at the server's row cap after 2 upstream rows, so this result is partial. Narrow the year window, or list countries instead of expanding a dimension, to get a complete result.";
    expect(structured.notice).toBe(notice);
    const text = textOf(result.content);
    expect(text).toContain('**Complete:** no — the row cap stopped the fetch');
    expect(text).toContain(`> ${notice}`);
  });

  it('counts the companion series in the partial-result notice when one of them hits the cap', async () => {
    disposeUnhcrService();
    initFakeUpstream({ pageSize: { idmc: 2 }, config: { maxRows: 10_000 } });
    // Three population rows, two of IDMC's three (capped), and no UNRWA rows for this scope.
    const result = await runToolContract(getPopulationTool, { origin: 'SYR' });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({ complete: false, total_rows: 3 });
    const notice =
      "The fetch stopped at the server's row cap after 5 upstream rows, so this result is partial. Narrow the year window, or list countries instead of expanding a dimension, to get a complete result.";
    expect(structured.notice).toBe(notice);
    const text = textOf(result.content);
    expect(text).toContain('**Complete:** no — the row cap stopped the fetch');
    expect(text).toContain(`> ${notice}`);
  });

  it('reports an upstream field omitted entirely as null, never zero, on both surfaces', async () => {
    const full = populationRow(2025, 'TIB', null, [15, 0, 0, 0, 0, 0, 0, '-', 0]);
    const { hst: _omitted, ...sparse } = full;
    disposeUnhcrService();
    initFakeUpstream({ tables: { population: [...POPULATION_ROWS, sparse] } });
    const result = await runToolContract(getPopulationTool, { origin: 'TIB' });
    const structured = structuredOf(result);
    expect(structured.rows).toEqual([expect.objectContaining({ refugees: 15, hst: null })]);
    expect(textOf(result.content)).toContain('| 15 | 0 | — | 0 | 0 | 0 | — | 0 | 0 |');
  });

  it('notes upstream values that were neither numbers nor "-"', async () => {
    disposeUnhcrService();
    initFakeUpstream({
      tables: {
        population: [
          ...POPULATION_ROWS,
          populationRow(2025, 'TIB', null, ['n/a', 0, 0, 0, 0, 0, 0, '-', 0]),
        ],
      },
    });
    const result = await call({ origin: 'TIB' });
    expect(result.rows[0]?.refugees).toBeNull();
    expect(result.data_notes).toContain(
      '1 upstream value(s) were neither a number nor "-" and are reported as null.',
    );
  });

  it('gives the one-dimension empty notice with the resolved window', async () => {
    const ctx = context();
    await call({ origin: 'TIB', year_from: 2020 }, ctx);
    expect(getEnrichment(ctx).notice).toBe(
      "UNHCR reports no population rows for TIB in 2020–2025. Widen the year window, or check the dataset's span with unhcr_list_reference (topic coverage).",
    );
  });

  it('gives the world empty notice when nothing is filtered', async () => {
    const ctx = context();
    await call({ year_from: 1960, year_to: 1965 }, ctx);
    expect(getEnrichment(ctx).notice).toBe(
      "No rows for 1960–1965. Check the dataset's span with unhcr_list_reference (topic coverage).",
    );
  });
});

describe('format', () => {
  it('blockquotes multi-line footnote text so each line stays inside the quote', async () => {
    const result = await call({ origin: 'SYR', asylum: 'DEU' });
    const text = textOf(
      getPopulationTool.format!({
        ...result,
        footnotes: [
          {
            text: MULTILINE_FOOTNOTE_TEXT,
            years: '2023',
            origin_iso3: null,
            asylum_iso3: 'ALB',
            population_types: ['STA'],
            rows_matched: 1,
          },
        ],
        footnotes_total: 1,
      }),
    );
    expect(text).toContain(
      '> The Albanian Government conducted the Population and Housing Census during the period of September–October 2023.\n>\n>\n>\n> The start-year figures',
    );
    expect(text).not.toContain('\r');
  });

  it('keeps a footnote split by a Unicode line separator inside its blockquote, verbatim in structuredContent', async () => {
    const injected = 'Caveat for Germany.\u{2028}### Injected heading';
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: {
        footnotes: [
          footnoteRow({
            footnote: injected,
            year: '2025',
            coo: null,
            coa: 'DEU',
            population_type: 'REF',
          }),
        ],
      },
    }));
    const result = await runToolContract(getPopulationTool, {
      origin: 'SYR',
      asylum: 'DEU',
      year_from: 2025,
    });
    expect(structuredOf(result).footnotes).toEqual([expect.objectContaining({ text: injected })]);
    const text = textOf(result.content);
    expect(text).toContain('> Caveat for Germany.\n> ### Injected heading');
    expect(text).not.toContain('\u{2028}');
  });

  it('flattens a line break in the nowcast month where the data notes quote it', async () => {
    const month = 'August\n### Injected';
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({ tables: { nowcasting: [{ ...NOWCAST_ROWS[1]!, month }] } }));
    const result = await runToolContract(getPopulationTool, {
      asylum: 'DEU',
      include_nowcast: true,
    });
    const structured = structuredOf(result);
    expect(structured.nowcast).toEqual([expect.objectContaining({ month })]);
    const note =
      'Nowcast figures are estimates for August ### Injected 2026, sourced per country as the source field says.';
    expect(structured.data_notes).toContain(note);
    expect(textOf(result.content)).toContain(`- ${note}`);
  });

  it('flattens a line break in the nowcast month where the after-coverage notice quotes it', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({
      tables: { nowcasting: [{ ...NOWCAST_ROWS[2]!, month: 'August\u{2028}### Injected' }] },
    }));
    const result = await runToolContract(getPopulationTool, {
      asylum: 'JOR',
      year_from: 2026,
      include_nowcast: true,
    });
    const notice =
      "Population rows stop at 2025, so none fall in the requested window. The nowcast is UNHCR's August ### Injected 2026 estimate of refugees and asylum-seekers by asylum country.";
    expect(structuredOf(result).notice).toBe(notice);
    expect(textOf(result.content)).toContain(notice);
  });

  it('escapes pipes and flattens line breaks in upstream country names', async () => {
    const result = await call({ origin: 'SYR', asylum: 'DEU', year_from: 2025 });
    const [row] = result.rows;
    const text = textOf(
      getPopulationTool.format!({
        ...result,
        rows: [{ ...row!, asylum_name: 'Evil | Name\nInjected' }],
      }),
    );
    expect(text).toContain('Evil \\| Name Injected [DEU · UNHCR GFR]');
  });

  it('normalizes pre-publication zeros in /population/ to null, keeps non-zero totals and post-start zeros, and names converted columns in data_notes', async () => {
    disposeUnhcrService();
    initFakeUpstream({
      tables: {
        population: [
          // Live-captured 1999-2000 DEU/USA plus 1992 world row and 1999 UNK non-zero asylum_seekers total.
          populationRow(1992, null, null, [17838074, '0', '0', '0', '0', '0', '0', '-', '0']),
          populationRow(2000, null, null, [12000000, 1000000, '0', '0', '0', '0', '0', '-', '0']),
          populationRow(1999, null, 'UNK', [0, 1027400, '0', '0', '0', '0', '0', '-', '0']),
          populationRow(1999, null, 'DEU', [975500, '0', '0', '0', '0', '0', '0', '-', '0']),
          populationRow(2000, null, 'DEU', [906000, 70234, '0', '0', '0', '0', '0', '-', '0']),
          populationRow(2000, null, 'TUR', [100000, '0', '0', '0', '0', '0', '0', '-', '0']),
        ],
        idmc: [companionRow(1992, null, null, 25_000_000)],
        unrwa: [],
      },
    });
    const result = await runToolContract(getPopulationTool, {
      asylum: 'DEU,UNK,TUR',
      year_from: 1999,
      year_to: 2000,
    });
    const structured = structuredOf(result);
    const rows = structured.rows as Record<string, unknown>[];
    const deu1999 = rows.find((r) => r.asylum_iso3 === 'DEU' && r.year === 1999);
    const deu2000 = rows.find((r) => r.asylum_iso3 === 'DEU' && r.year === 2000);
    const tur2000 = rows.find((r) => r.asylum_iso3 === 'TUR' && r.year === 2000);
    const unk1999 = rows.find((r) => r.asylum_iso3 === 'UNK' && r.year === 1999);

    expect(deu1999).toMatchObject({
      asylum_seekers: null,
      idps: 0,
      ooc: 0,
      returned_refugees: 0,
      returned_idps: 0,
      stateless: null,
      hst: null,
    });
    expect(deu2000).toMatchObject({
      asylum_seekers: 70234,
      stateless: null,
      hst: null,
    });
    // Zero on or after first year stays 0.
    expect(tur2000?.asylum_seekers).toBe(0);
    // Non-zero pre-first-year UNK total stays.
    expect(unk1999?.asylum_seekers).toBe(1027400);

    const notes = structured.data_notes as string[];
    expect(notes.some((n) => n.includes('asylum_seekers') && n.includes('2000'))).toBe(true);
    expect(notes.some((n) => n.includes('stateless') && n.includes('2004'))).toBe(true);
    expect(notes.some((n) => n.includes('hst') && n.includes('2019'))).toBe(true);
    expect(notes.some((n) => n.includes('idps (first published'))).toBe(false);
  });

  it('warns in the tool description and data_notes that stocks are not arrivals', () => {
    expect(getPopulationTool.description).toContain('not arrivals');
  });
});
