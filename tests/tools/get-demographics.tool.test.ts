/**
 * @fileoverview Tests for unhcr_get_demographics over the fake UNHCR upstream
 * (recorded `ptype_show=true` rows) and a real in-memory DuckDB canvas: both
 * output surfaces on an under-cap, a zero-result, and an over-cap page;
 * `ptype_show` on the wire; band nulling where UNHCR publishes "0" in every
 * band of a row it has no breakdown for; `disaggregated` and the rounded
 * disaggregation share; the population_types filter with its own empty-result
 * notice and the footnotes that follow it; sorting; staged column types; every
 * declared error reason; and form-client blanks.
 * @module tests/tools/get-demographics.tool.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  getEnrichment,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDemographicsTool } from '@/mcp-server/tools/definitions/get-demographics.tool.js';
import { getCanvasBridge, initCanvasBridge } from '@/services/canvas-bridge/canvas-bridge.js';
import { disposeUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import {
  DEMOGRAPHICS_ROWS,
  demographicsRow,
  FOOTNOTE_ROWS,
  footnoteRow,
  NO_BREAKDOWN,
} from '../fixtures/unhcr.js';
import type { FakeTables, FakeUnhcr } from '../helpers/fake-unhcr.js';
import { errorOf, structuredOf, textOf } from '../helpers/results.js';
import { createTestCanvas, initFakeUpstream, shutdownCanvas } from '../helpers/services.js';

type Input = z.input<typeof getDemographicsTool.input>;

let canvas: DataCanvas;
let fake: FakeUnhcr;

const upstream = (tables?: FakeTables) => {
  disposeUnhcrService();
  ({ fake } = initFakeUpstream(tables && { tables }));
};

beforeAll(() => {
  canvas = createTestCanvas();
});

afterAll(async () => {
  await shutdownCanvas(canvas);
});

beforeEach(() => {
  upstream();
  initCanvasBridge(canvas, { ttlMs: 60_000 });
});

afterEach(() => {
  disposeUnhcrService();
});

const context = () => createMockContext({ errors: getDemographicsTool.errors });

const call = (input: Input, ctx = context()) =>
  getDemographicsTool.handler(getDemographicsTool.input.parse(input), ctx);

const dataRequests = () =>
  fake.urlsFor('demographics').filter((url) => url.searchParams.has('yearFrom'));

type Row = Awaited<ReturnType<typeof call>>['rows'][number];

/** The fourteen band columns, female first. */
const BAND_FIELDS = ['female', 'male'].flatMap((sex) =>
  ['0_4', '5_11', '12_17', '18_59', '60_plus', 'unknown_age', 'total'].map(
    (band) => `${sex}_${band}` as keyof Row,
  ),
);

const bandsOf = (row: Row) => BAND_FIELDS.map((field) => row[field]);

/** Origin SYR, every asylum country summed, 2025: seven types, four without a breakdown. */
const syr2025: Input = { origin: 'SYR', year_from: 2025 };

describe('success, both surfaces', () => {
  it.each([2_001])('discloses a clamped display request of %s on both surfaces', async (limit) => {
    const result = await runToolContract(getDemographicsTool, { origin: 'SYR', limit });
    const structured = structuredOf(result);
    expect(structured.notice).toContain(`Requested limit ${limit}; effective limit 2000.`);
    expect(textOf(result.content)).toContain(String(structured.notice));
    expect(structured).not.toHaveProperty('truncated');
  });
  it('returns an under-cap page through the production enrichment parse', async () => {
    const result = await runToolContract(getDemographicsTool, { origin: 'SYR', asylum: 'DEU' });
    const structured = structuredOf(result);
    expect(structured).not.toHaveProperty('notice');
    expect(structured).not.toHaveProperty('truncated');
    expect(structured).not.toHaveProperty('dataset');
    expect(structured).toMatchObject({
      total_rows: 4,
      complete: true,
      measure: 'stock',
      latest_year: 2025,
      applied_scope: {
        origin: { mode: 'listed', codes: ['SYR'] },
        asylum: { mode: 'listed', codes: ['DEU'] },
        year_from: 2001,
        year_to: 2025,
      },
      attribution: { providers: [] },
    });
    const rows = structured.rows as Row[];
    // Upstream sends ASY before REF; rows follow newest year first, then population_types code order.
    expect(rows.map((row) => [row.year, row.population_type])).toEqual([
      [2025, 'REF'],
      [2025, 'ASY'],
      [2024, 'REF'],
      [2024, 'ASY'],
    ]);
    expect(rows[2]).toEqual({
      year: 2024,
      origin_iso3: 'SYR',
      origin_unhcr_code: 'SYR',
      origin_name: 'Syrian Arab Rep.',
      asylum_iso3: 'DEU',
      asylum_unhcr_code: 'GFR',
      asylum_name: 'Germany',
      population_type: 'REF',
      total: 725102,
      female_0_4: 22781,
      female_5_11: 52613,
      female_12_17: 35793,
      female_18_59: 146543,
      female_60_plus: 11326,
      female_unknown_age: 25,
      female_total: 269081,
      male_0_4: 24484,
      male_5_11: 56340,
      male_12_17: 46846,
      male_18_59: 313633,
      male_60_plus: 13979,
      male_unknown_age: 97,
      male_total: 455379,
      disaggregated: true,
      sex_disaggregated_share: 0.9991,
      age_disaggregated_share: 0.9989,
    });
    expect(rows[3]).toMatchObject({
      female_unknown_age: 0,
      male_unknown_age: 0,
      sex_disaggregated_share: 0.9943,
    });
    // The Germany refugees caveat counts the 2025 REF row, not the ASY row beside it;
    // the Syria returns caveat stays off, since no row here is a returns type.
    expect(structured.footnotes).toEqual([
      expect.objectContaining({ asylum_iso3: 'DEU', years: '2025', rows_matched: 1 }),
    ]);
    expect(structured.footnotes_total).toBe(1);

    const text = textOf(result.content);
    for (const expected of [
      '**Scope:** origin listed SYR · asylum listed DEU · years 2001–2025',
      '**Measure:** stock · **Latest year:** 2025 · **Rows:** 4 shown of 4 total · **Complete:** yes',
      '| 2024 | Syrian Arab Rep. [SYR · UNHCR SYR] | Germany [DEU · UNHCR GFR] | REF Refugees | 725,102 | yes | 99.91% | 99.89% | 22,781 | 52,613 | 35,793 | 146,543 | 11,326 | 25 | 269,081 | 24,484 | 56,340 | 46,846 | 313,633 | 13,979 | 97 | 455,379 |',
      '### Footnotes (1 of 1)',
      '> Since 2022, the total figure of refugees from Ukraine in Germany',
      '- **2025** · any origin, asylum DEU · types REF · 1 row matched',
      'Source: UNHCR Refugee Population Statistics Database (CC BY 4.0)',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Return figures for Syria');
    for (const note of structured.data_notes as string[]) expect(text).toContain(note);
  });

  it('returns a zero-result page with the both-dimensions notice through the production enrichment parse', async () => {
    const result = await runToolContract(getDemographicsTool, { origin: 'SYR', asylum: 'CUW' });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({
      rows: [],
      total_rows: 0,
      complete: true,
      footnotes: [],
      footnotes_total: 0,
    });
    expect(structured.notice).toContain('origin SYR in asylum CUW');
    const text = textOf(result.content);
    expect(text).toContain('**Footnotes:** none match (0 total)');
    expect(text).toContain(String(structured.notice));
  });

  it('returns an over-cap page with the truncation fields and the staged dataframe pointer', async () => {
    const result = await runToolContract(getDemographicsTool, {
      origin: 'SYR',
      expand: 'asylum',
      limit: 4,
    });
    const structured = structuredOf(result);
    const dataset = structured.dataset as { name: string; row_count: number };
    expect(dataset.row_count).toBe(26);
    expect(structured).toMatchObject({ total_rows: 26, truncated: true, shown: 4, cap: 4 });
    expect(
      (structured.rows as Row[]).map((row) => [row.year, row.asylum_iso3, row.population_type]),
    ).toEqual([
      [2025, 'AUS', 'REF'],
      [2025, 'AUS', 'ASY'],
      [2025, 'AUT', 'REF'],
      [2025, 'AUT', 'ASY'],
    ]);
    expect(structured.notice).toContain(dataset.name);
    expect(textOf(result.content)).toContain('**Rows:** 4 shown of 26 total');
  });
});

describe('breakdowns', () => {
  it('keeps published zero bands for a zero female total and a male breakdown', async () => {
    const [row] = (await call({ ...syr2025, asylum: 'UKR', population_types: ['ASY'] })).rows;
    expect(row).toMatchObject({ disaggregated: true, sex_disaggregated_share: 1 });
    expect(bandsOf(row!)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 9]);
    expect(row?.age_disaggregated_share).toBe(1);
  });

  it('keeps a missing unknown-age count unknown even when both sex totals are zero', async () => {
    const { m_other: _missing, ...row } = demographicsRow(
      2025,
      'SYR',
      'JPN',
      'ASY',
      100,
      NO_BREAKDOWN,
    );
    upstream({ demographics: [...DEMOGRAPHICS_ROWS, row] });
    const result = await call({ ...syr2025, asylum: 'JPN', population_types: ['ASY'] });
    expect(result.rows[0]).toMatchObject({
      age_disaggregated_share: null,
      sex_disaggregated_share: 0,
    });
    expect(bandsOf(result.rows[0]!)).toEqual(BAND_FIELDS.map(() => null));
  });

  it('asks UNHCR for one row per type with ptype_show=true, on the data request only', async () => {
    await call(syr2025);
    const [data, ...more] = dataRequests();
    expect(more).toHaveLength(0);
    expect(data?.searchParams.get('ptype_show')).toBe('true');
    expect(data?.searchParams.get('cf_type')).toBe('ISO');
    expect(data?.searchParams.get('coo')).toBe('SYR');
    const probes = fake.urlsFor('demographics').filter((url) => !url.searchParams.has('yearFrom'));
    expect(probes.length).toBeGreaterThan(0);
    for (const probe of probes) expect(probe.searchParams.has('ptype_show')).toBe(false);
  });

  it('nulls every band of a row UNHCR has no breakdown for, where it publishes "0"', async () => {
    const result = await runToolContract(getDemographicsTool, syr2025);
    const rows = structuredOf(result).rows as Row[];
    expect(rows.map((row) => [row.population_type, row.disaggregated])).toEqual([
      ['REF', true],
      ['ASY', true],
      ['IDP', false],
      ['OOC', true],
      ['HST', false],
      ['RET', false],
      ['RDP', false],
    ]);
    for (const row of rows.filter((candidate) => !candidate.disaggregated)) {
      expect(bandsOf(row), String(row.population_type)).toEqual(BAND_FIELDS.map(() => null));
      expect(row.sex_disaggregated_share).toBe(0);
      expect(row.age_disaggregated_share).toBe(0);
      expect(row.total).toBeGreaterThan(0);
    }
    expect(rows.find((row) => row.population_type === 'HST')?.total).toBe(16504958);
    expect(textOf(result.content)).toContain(
      `| 2025 | Syrian Arab Rep. [SYR · UNHCR SYR] | all (summed) | HST Host community | 16,504,958 | no | 0.00% | 0.00% | ${BAND_FIELDS.map(() => '—').join(' | ')} |`,
    );
  });

  it('nulls the age bands when all 7,501 Syrians in this UK row have unknown age', async () => {
    const [asylumSeekers] = (
      await call({ origin: 'SYR', asylum: 'GBR', year_from: 2025, population_types: ['ASY'] })
    ).rows;
    expect(asylumSeekers).toMatchObject({
      disaggregated: true,
      sex_disaggregated_share: 1,
      age_disaggregated_share: 0,
      female_0_4: null,
      female_18_59: null,
      female_unknown_age: 1132,
      male_60_plus: null,
      male_unknown_age: 6369,
      male_total: 6369,
    });
  });

  it('keeps the eight boys with known age in the Haiti–Brazil refugee row on both surfaces and in SQL', async () => {
    upstream({
      demographics: [
        ...DEMOGRAPHICS_ROWS.filter((row) => row.coo_iso === '-'),
        {
          ...demographicsRow(2024, null, null, 'REF', 93748, {
            f: ['0', '0', '0', '0', '0', 51551, 51551],
            m: ['0', 8, '0', '0', '0', 42189, 42197],
          }),
          coo_iso: 'HTI',
          coo: 'HAI',
          coo_name: 'Haiti',
          coo_id: 81,
          coa_iso: 'BRA',
          coa: 'BRA',
          coa_name: 'Brazil',
          coa_id: 27,
        },
      ],
    });
    const input: Input = {
      expand: 'both',
      year_from: 2024,
      year_to: 2024,
      population_types: ['REF'],
    };
    const result = await runToolContract(getDemographicsTool, input);
    const [row] = structuredOf(result).rows as Row[];
    expect(row).toMatchObject({ age_disaggregated_share: 0.0001, sex_disaggregated_share: 1 });
    expect(bandsOf(row!)).toEqual([
      null,
      null,
      null,
      null,
      null,
      51551,
      51551,
      0,
      8,
      0,
      0,
      0,
      42189,
      42197,
    ]);
    expect(textOf(result.content)).toContain(
      '| 93,748 | yes | 100.00% | 0.01% | — | — | — | — | — | 51,551 | 51,551 | 0 | 8 |',
    );
    const ctx = context();
    const { dataset } = await call({ ...input, stage: true }, ctx);
    const { result: staged } = await getCanvasBridge()!.query(
      ctx,
      `SELECT female_0_4, male_0_4, male_5_11, age_disaggregated_share, typeof(age_disaggregated_share) AS age_type FROM ${dataset?.name}`,
      { rowLimit: 10 },
    );
    expect(staged.rows).toEqual([
      {
        female_0_4: null,
        male_0_4: 0,
        male_5_11: 8,
        age_disaggregated_share: 0.0001,
        age_type: 'DOUBLE',
      },
    ]);
  });

  it.each([
    [{ f_total: '-' }, null],
    [{ m_total: '-' }, null],
    [{ total: '-' }, null],
    [{ total: 6 }, null],
    [{ m_other: '-' }, 1],
    [{ m_other: 10 }, 1],
    [{ f_other: 1 }, 1],
    [{ m_other: -1 }, 1],
    [{ m_other: 9 }, 1],
  ] as const)(
    'preserves counts but leaves age coverage unknown for inconsistent or sparse counts %j',
    async (change, sexShare) => {
      const recorded = demographicsRow(2025, 'SYR', 'JPN', 'ASY', 9, {
        f: NO_BREAKDOWN.f,
        m: [0, 0, 0, 9, 0, 0, 9],
      });
      upstream({ demographics: [...DEMOGRAPHICS_ROWS, { ...recorded, ...change }] });
      const result = await runToolContract(getDemographicsTool, {
        ...syr2025,
        asylum: 'JPN',
        population_types: ['ASY'],
      });
      expect(structuredOf(result).rows).toMatchObject([
        { male_18_59: 9, age_disaggregated_share: null, sex_disaggregated_share: sexShare },
      ]);
      expect(textOf(result.content)).toContain(
        `| ${sexShare === null ? '—' : '100.00%'} | — | 0 |`,
      );
    },
  );

  it('rounds the disaggregation share to four decimal places', async () => {
    const result = await call(syr2025);
    const share = (type: string) =>
      result.rows.find((row) => row.population_type === type)?.sex_disaggregated_share;
    expect(share('OOC')).toBe(0.3668);
    expect(share('REF')).toBe(0.993);
    expect(share('ASY')).toBe(0.9861);
    expect(textOf(getDemographicsTool.format!(result))).toContain(
      '| OOC Others of concern | 5,940 | yes | 36.68% |',
    );
  });

  it('leaves the share null when the total is zero, keeping the zero bands', async () => {
    upstream({
      demographics: [
        ...DEMOGRAPHICS_ROWS,
        // Illustrative: a row whose total is zero.
        demographicsRow(2025, 'SYR', 'JPN', 'ASY', '0', NO_BREAKDOWN),
      ],
    });
    const [row] = (
      await call({ origin: 'SYR', asylum: 'JPN', year_from: 2025, population_types: ['ASY'] })
    ).rows;
    expect(row).toMatchObject({
      total: 0,
      disaggregated: false,
      sex_disaggregated_share: null,
      age_disaggregated_share: null,
    });
    expect(bandsOf(row!)).toEqual(BAND_FIELDS.map(() => 0));
  });

  it('reports a band upstream omitted as null, never zero, and counts it', async () => {
    const baseline = await call({ origin: 'SYR', asylum: 'TUR', year_from: 2025 });
    const recorded = DEMOGRAPHICS_ROWS.find(
      (raw) => raw.coo_iso === 'SYR' && raw.coa_iso === 'TUR' && raw.year === 2025,
    );
    const { f_60: _omitted, ...sparse } = recorded!;
    upstream({ demographics: [...DEMOGRAPHICS_ROWS.filter((raw) => raw !== recorded), sparse] });
    const result = await call({ origin: 'SYR', asylum: 'TUR', year_from: 2025 });
    expect(result.rows[0]).toMatchObject({
      female_60_plus: null,
      female_18_59: 558194,
      female_total: 1135265,
      age_disaggregated_share: 1,
      disaggregated: true,
    });
    const added = result.data_notes.filter((note) => !baseline.data_notes.includes(note));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/\b1\b/);
  });
});

describe('paging and the row cap', () => {
  it('propagates caller cancellation instead of reporting partial coverage', async () => {
    const result = await runToolContract(getDemographicsTool, syr2025, {
      context: { signal: AbortSignal.abort() },
    });
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.RequestCancelled);
  });

  const syrPairs: Input = { origin: 'SYR', expand: 'asylum', limit: 500 };

  it('walks every page with ptype_show=true and keeps each type row', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({ pageSize: { demographics: 3 } }));
    const result = await call(syrPairs);
    expect(result).toMatchObject({ complete: true, total_rows: 26 });
    const pages = dataRequests();
    expect(pages.map((url) => Number(url.searchParams.get('page')))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    for (const page of pages) expect(page.searchParams.get('ptype_show')).toBe('true');
    const syrSyr = result.rows.filter((row) => row.asylum_iso3 === 'SYR');
    expect(syrSyr.map((row) => row.population_type)).toEqual(['IDP', 'HST', 'RET', 'RDP']);
  });

  it('reports a fetch the row cap stopped as complete: false on both surfaces', async () => {
    disposeUnhcrService();
    ({ fake } = initFakeUpstream({ pageSize: { demographics: 3 }, config: { maxRows: 10_000 } }));
    const result = await runToolContract(getDemographicsTool, syrPairs);
    const structured = structuredOf(result);
    expect(structured).toMatchObject({ complete: false, total_rows: 3 });
    expect(structured.notice).toEqual(expect.any(String));
    expect(textOf(result.content)).toContain('**Complete:** no');
    expect(dataRequests()).toHaveLength(1);
  });

  it('names the upstream rows the capped fetch returned when population_types narrows them, on both surfaces', async () => {
    disposeUnhcrService();
    initFakeUpstream({ pageSize: { demographics: 3 }, config: { maxRows: 10_000 } });
    const result = await runToolContract(getDemographicsTool, {
      ...syrPairs,
      population_types: ['REF'],
    });
    const structured = structuredOf(result);
    expect(structured.complete).toBe(false);
    expect(structured.total_rows).toBeLessThan(3);
    const notice = String(structured.notice);
    expect(notice).toContain(
      "The fetch stopped at the server's row cap after 3 upstream rows, so this result is partial.",
    );
    expect(textOf(result.content)).toContain(`> ${notice}`);
  });
});

describe('population_types and footnotes', () => {
  it('filters types locally and case-insensitively over the full result', async () => {
    const result = await call({ ...syr2025, population_types: ['ref', ' Asy '] });
    expect(result.rows.map((row) => row.population_type)).toEqual(['REF', 'ASY']);
    expect(dataRequests()).toHaveLength(1);
    expect(dataRequests()[0]?.searchParams.has('columns')).toBe(false);
  });

  it('reads population_types sent as a string as the array of its codes, on both surfaces', async () => {
    const string = await runToolContract(getDemographicsTool, {
      ...syr2025,
      population_types: 'ref, Asy' as unknown as [],
    });
    const rows = structuredOf(string).rows as { population_type: string }[];
    expect(rows.map((row) => row.population_type)).toEqual(['REF', 'ASY']);
    expect(textOf(string.content)).toContain('| ASY Asylum-seekers | ');
    expect(string).toEqual(
      await runToolContract(getDemographicsTool, { ...syr2025, population_types: ['REF', 'ASY'] }),
    );
  });

  it('logs population_types sent as a string under this tool’s name', async () => {
    const ctx = context();
    await call({ ...syr2025, population_types: 'ref' as unknown as [] }, ctx);
    const lines = (ctx.log as MockContextLogger).calls.filter(
      (line) => line.msg === 'List input normalized',
    );
    expect(lines.map((line) => line.data)).toEqual([
      { tool: 'unhcr_get_demographics', field: 'population_types', effective: ['REF'] },
    ]);
  });

  it('gives the filter its own notice when it empties rows UNHCR returned', async () => {
    const result = await runToolContract(getDemographicsTool, {
      ...syr2025,
      population_types: ['STA', 'oip'],
    });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({ rows: [], total_rows: 0, footnotes: [] });
    const notice = String(structured.notice);
    expect(notice).toContain('population_types');
    expect(notice).toContain('STA, OIP');
    expect(notice).not.toContain('UNHCR reports no');
    expect(textOf(result.content)).toContain(notice);
  });

  it('keeps the scope notice when UNHCR returned nothing, even with a filter', async () => {
    const ctx = context();
    await call({ origin: 'SYR', asylum: 'CUW', population_types: ['REF'] }, ctx);
    const notice = String(getEnrichment(ctx).notice);
    expect(notice).toContain('origin SYR in asylum CUW');
    expect(notice).not.toContain('population_types');
  });

  it('matches footnotes on the filtered types, so a returns caveat stays off a refugees-only answer', async () => {
    const returnsCaveat = (result: Awaited<ReturnType<typeof call>>) =>
      result.footnotes.find((note) => note.population_types.join() === 'RET,RDP');

    // Seven type rows, of which RET and RDP carry the caveat's types.
    const unfiltered = await call(syr2025);
    expect(returnsCaveat(unfiltered)).toMatchObject({ origin_iso3: 'SYR', rows_matched: 2 });

    const refugees = await call({ ...syr2025, population_types: ['REF'] });
    expect(returnsCaveat(refugees)).toBeUndefined();
    expect(refugees.footnotes_total).toBe(0);
    expect(refugees.data_notes).toContainEqual(expect.stringContaining('summed over asylum'));
    expect(textOf(getDemographicsTool.format!(refugees))).toContain('expand to "asylum"');

    const returns = await call({ ...syr2025, population_types: ['RET'] });
    expect(returnsCaveat(returns)).toMatchObject({ rows_matched: 1 });

    const germany = await call({ origin: 'SYR', asylum: 'DEU', population_types: ['ASY'] });
    expect(germany.footnotes.some((note) => note.asylum_iso3 === 'DEU')).toBe(false);
  });

  it('brings the folded types along: ROC with REF, IOC with IDP', async () => {
    upstream({
      footnotes: [
        ...FOOTNOTE_ROWS,
        // Illustrative: caveats naming only a type folded into another column.
        footnoteRow({
          footnote: 'Refugee-like figures for Syrians are estimates.',
          year: '2025',
          coo: 'SYR',
          coa: null,
          population_type: 'ROC',
        }),
        footnoteRow({
          footnote: 'IDP-like figures for Syria are estimates.',
          year: '2025',
          coo: 'SYR',
          coa: null,
          population_type: 'IOC',
        }),
      ],
    });
    const texts = async (types: Input['population_types']) =>
      (await call({ ...syr2025, population_types: types })).footnotes.map((note) => note.text);

    expect(await texts(['REF'])).toEqual(['Refugee-like figures for Syrians are estimates.']);
    expect(await texts(['IDP'])).toEqual(['IDP-like figures for Syria are estimates.']);
    expect(await texts(['ASY'])).toEqual([]);
  });

  it('attaches a caveat only to rows of its own types, on both surfaces', async () => {
    upstream({
      footnotes: [
        ...FOOTNOTE_ROWS,
        // Illustrative: an asylum-named stateless caveat, where no STA row exists.
        footnoteRow({
          footnote: 'Many stateless persons have been naturalized since 2011.',
          year: '2025',
          coo: null,
          coa: 'SYR',
          population_type: 'STA',
        }),
      ],
    });
    // SYR→SYR 2025 has IDP, HST, RET, and RDP rows only.
    const result = await runToolContract(getDemographicsTool, {
      origin: 'SYR',
      asylum: 'SYR',
      year_from: 2025,
    });
    const structured = structuredOf(result);
    expect(structured).toMatchObject({
      total_rows: 4,
      footnotes: [
        {
          text: 'Return figures for Syria combine government and UNHCR operational estimates.',
          origin_iso3: 'SYR',
          population_types: ['RET', 'RDP'],
          rows_matched: 2,
        },
      ],
      footnotes_total: 1,
    });

    const text = textOf(result.content);
    expect(text).toContain('### Footnotes (1 of 1)');
    expect(text).toContain(
      '- **2024 - 2025** · origin SYR, any asylum · types RET, RDP · 2 rows matched',
    );
    expect(text).not.toContain('stateless persons have been naturalized');
  });

  it('keeps the inline row’s caveat ahead of the cap that caveats past the cut would fill, on both surfaces', async () => {
    const syriaNote = (type: string, footnote: string) =>
      footnoteRow({ footnote, year: '2025', coo: null, coa: 'SYR', population_type: type });
    upstream({
      // Illustrative: 21 IDP caveats, listed ahead of one host-community caveat.
      footnotes: [
        ...Array.from({ length: 21 }, (_, i) => syriaNote('IDP', `IDP caveat ${i}.`)),
        syriaNote('HST', 'Host-community caveat.'),
      ],
    });
    // SYR→SYR 2025 sorted by total: the HST row is first and the only one inline,
    // although the type order the rows arrive in puts IDP first.
    const result = await runToolContract(getDemographicsTool, {
      origin: 'SYR',
      asylum: 'SYR',
      year_from: 2025,
      sort_by: 'total',
      limit: 1,
    });
    const structured = structuredOf(result);
    expect((structured.rows as Row[]).map((row) => row.population_type)).toEqual(['HST']);
    expect(structured.footnotes_total).toBe(22);
    expect((structured.footnotes as { text: string }[]).map((note) => note.text)).toEqual([
      'Host-community caveat.',
      ...Array.from({ length: 19 }, (_, i) => `IDP caveat ${i}.`),
    ]);
    const text = textOf(result.content);
    expect(text).toContain('### Footnotes (20 of 22)');
    expect(text).toContain('> Host-community caveat.');
    expect(text).not.toContain('IDP caveat 19.');
  });

  it('cuts the footnote groups at the effective limit after the clamp, logging the clamp under this tool’s name', async () => {
    const refugeeNote = (asylum: string | null, footnote: string) =>
      footnoteRow({ footnote, year: '2025', coo: null, coa: asylum, population_type: 'REF' });
    upstream({
      demographics: [
        ...DEMOGRAPHICS_ROWS.filter((raw) => raw.coo_iso === '-' && raw.coa_iso === '-'),
        ...Array.from({ length: 2_000 }, (_, i) =>
          demographicsRow(2025, 'SYR', 'DEU', 'REF', 10_000 + i, NO_BREAKDOWN),
        ),
        demographicsRow(2025, 'SYR', 'TUR', 'REF', 1, NO_BREAKDOWN),
      ],
      footnotes: [refugeeNote('TUR', 'Türkiye caveat.'), refugeeNote(null, 'Global caveat.')],
    });
    const ctx = context();
    const result = await call(
      { origin: 'SYR', expand: 'asylum', year_from: 2025, sort_by: 'total', limit: 2_001 },
      ctx,
    );
    // Türkiye's row sorts last, at position 2,000: past the effective cut of 2,000, so its
    // country-specific caveat follows the general one every inline row carries.
    expect(result.rows).toHaveLength(2_000);
    expect(result.footnotes.map((note) => note.text)).toEqual([
      'Global caveat.',
      'Türkiye caveat.',
    ]);
    const clampLines = (ctx.log as MockContextLogger).calls.filter(
      (line) => line.msg === 'Count input clamped',
    );
    expect(clampLines.map((line) => line.data)).toEqual([
      { tool: 'unhcr_get_demographics', field: 'limit', requested: 2_001, effective: 2_000 },
    ]);
  });

  it('treats blank and empty filters as unset', async () => {
    for (const population_types of ['', '  ', ',', []] as unknown as Input['population_types'][]) {
      const result = await call({ ...syr2025, population_types });
      expect(result.total_rows).toBe(7);
    }
  });

  it.each([
    ['a type folded into another column', ['ROC']],
    ['a type demographics does not break down', ['RST']],
    ['an unknown code', ['XYZ']],
    ['a string with an unknown code', 'REF,XYZ'],
  ])('rejects %s as invalid params before any upstream request', async (_label, types) => {
    const result = await runToolContract(getDemographicsTool, {
      ...syr2025,
      population_types: types as Input['population_types'],
    });
    expect(errorOf(result).code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('sorting', () => {
  it('orders by year, origin, asylum, then population type by default', async () => {
    const result = await call({ origin: 'SYR', expand: 'asylum', year_from: 2025, limit: 10 });
    expect(result.rows.map((row) => `${row.asylum_iso3} ${row.population_type}`)).toEqual([
      'AUS REF',
      'AUS ASY',
      'AUT REF',
      'AUT ASY',
      'DEU REF',
      'DEU ASY',
      'EGY REF',
      'GBR REF',
      'GBR ASY',
      'IRQ REF',
    ]);
  });

  it('sorts by total largest first before the cut', async () => {
    const result = await call({ ...syr2025, sort_by: 'total', limit: 3 });
    expect(result.total_rows).toBe(7);
    expect(result.rows.map((row) => [row.population_type, row.total])).toEqual([
      ['HST', 16504958],
      ['IDP', 5542227],
      ['REF', 4865764],
    ]);
  });

  it('treats form-client blanks as unset', async () => {
    const result = await runToolContract(getDemographicsTool, {
      origin: '',
      asylum: '',
      expand: ' ' as 'none',
      year_from: '' as unknown as number,
      year_to: '' as unknown as number,
      sort_by: '' as 'year',
    });
    const structured = structuredOf(result);
    expect(structured.applied_scope).toMatchObject({
      origin: { mode: 'summed' },
      asylum: { mode: 'summed' },
      year_from: 2001,
      year_to: 2025,
    });
    expect((structured.rows as Row[]).map((row) => row.year)).toEqual([
      ...Array(9).fill(2025),
      ...Array(6).fill(2001),
    ]);
  });
});

describe('staging', () => {
  it('stages disaggregated as BOOLEAN, the share as DOUBLE, the type as VARCHAR, and bands as INTEGER', async () => {
    const ctx = context();
    const result = await call({ ...syr2025, stage: true }, ctx);
    expect(result.dataset?.row_count).toBe(7);
    const { result: staged } = await getCanvasBridge()!.query(
      ctx,
      `SELECT population_type, total, female_0_4, disaggregated, sex_disaggregated_share,
         typeof(population_type) AS type_type, typeof(female_0_4) AS band_type,
         typeof(disaggregated) AS flag_type, typeof(sex_disaggregated_share) AS share_type
       FROM ${result.dataset?.name} WHERE population_type IN ('OOC', 'HST') ORDER BY total`,
      { rowLimit: 10 },
    );
    const types = {
      type_type: 'VARCHAR',
      band_type: 'INTEGER',
      flag_type: 'BOOLEAN',
      share_type: 'DOUBLE',
    };
    expect(staged.rows).toEqual([
      {
        population_type: 'OOC',
        total: 5940,
        female_0_4: 128,
        disaggregated: true,
        sex_disaggregated_share: 0.3668,
        ...types,
      },
      {
        population_type: 'HST',
        total: 16504958,
        female_0_4: null,
        disaggregated: false,
        sex_disaggregated_share: 0,
        ...types,
      },
    ]);
  });
});

describe('declared errors, by reason', () => {
  it('resolves UK to GBR and fails unknown_country_code for an unrecognized name', async () => {
    const ok = await runToolContract(getDemographicsTool, { asylum: 'UK', year_from: 2025 });
    expect(structuredOf(ok).applied_scope).toMatchObject({
      asylum: { mode: 'listed', codes: ['GBR'] },
      normalized: [{ input: 'UK', iso3: 'GBR' }],
    });
    const error = errorOf(await runToolContract(getDemographicsTool, { asylum: 'Atlantis' }));
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({ reason: 'unknown_country_code', codes: ['ATLANTIS'] });
    expect(error.data?.recovery?.hint).toContain('unhcr_list_reference');
  });

  it('fails invalid_year_window without any upstream request', async () => {
    const error = errorOf(
      await runToolContract(getDemographicsTool, { year_from: 2024, year_to: 2020 }),
    );
    expect(error.data).toMatchObject({ reason: 'invalid_year_window' });
    expect(fake.calls).toHaveLength(0);
  });

  it('fails year_out_of_coverage for a window before 2001, naming the demographics span', async () => {
    const error = errorOf(await runToolContract(getDemographicsTool, { year_to: 2000 }));
    expect(error.data).toMatchObject({
      reason: 'year_out_of_coverage',
      coverage: { first_year: 2001, latest_year: 2025 },
    });
    expect(error.data?.recovery?.hint).toContain('2001–2025');
    expect(dataRequests()).toHaveLength(0);
  });

  it('clamps a window reaching before the data, and says so', async () => {
    const ctx = context();
    const result = await call({ origin: 'SYR', asylum: 'DEU', year_from: 1995 }, ctx);
    expect(result.applied_scope).toMatchObject({ year_from: 2001, year_to: 2025 });
    expect(getEnrichment(ctx).notice).toContain('1995');
  });

  it('fails conflicting_scope without any upstream request', async () => {
    const error = errorOf(
      await runToolContract(getDemographicsTool, { origin: 'SYR', expand: 'origin' }),
    );
    expect(error.data).toMatchObject({ reason: 'conflicting_scope', conflicts: ['origin'] });
    expect(fake.calls).toHaveLength(0);
  });

  it('fails upstream_busy with a retryAfter when UNHCR answers 429 on the data request', async () => {
    // A Retry-After past the 45 s call budget fails fast instead of waiting to retry.
    fake.intercept({
      endpoint: 'demographics',
      matches: (params) => params.has('yearFrom'),
      respond: () => new Response('', { status: 429, headers: { 'retry-after': '75' } }),
    });
    const error = errorOf(await runToolContract(getDemographicsTool, { origin: 'SYR' }));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'upstream_busy', retryable: true, retryAfter: 75 },
    });
    expect(error.data?.recovery?.hint).toBe(
      getDemographicsTool.errors?.find((entry) => entry.reason === 'upstream_busy')?.recovery,
    );
  });
});

describe('declared surface', () => {
  it('declares the six shared reasons, upstream_busy retryable, and read-only open-world annotations', () => {
    expect(getDemographicsTool.errors?.map((entry) => entry.reason).sort()).toEqual([
      'conflicting_scope',
      'invalid_year_window',
      'too_many_country_codes',
      'unknown_country_code',
      'upstream_busy',
      'year_out_of_coverage',
    ]);
    expect(
      getDemographicsTool.errors?.find((entry) => entry.reason === 'upstream_busy')?.retryable,
    ).toBe(true);
    expect(getDemographicsTool.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: true,
    });
  });

  it('never routes callers to the drop tool, which is off by default', () => {
    const prose = JSON.stringify([
      getDemographicsTool.description,
      getDemographicsTool.errors,
      z.toJSONSchema(getDemographicsTool.input),
      z.toJSONSchema(getDemographicsTool.output),
    ]);
    expect(prose).not.toContain('unhcr_dataframe_drop');
  });
});
