/**
 * @fileoverview Country filters and resolution notices through the MCP contract.
 * @module tests/tools/country-filters.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getPopulationTool } from '@/mcp-server/tools/definitions/get-population.tool.js';
import { buildToolDefinitions } from '@/mcp-server/tools/definitions/index.js';
import { disposeUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import { COUNTRY_ROWS, USA_COUNTRY_ROW } from '../fixtures/unhcr.js';
import { errorOf, structuredOf, textOf, unescapeMarkdown } from '../helpers/results.js';
import { initFakeUpstream } from '../helpers/services.js';

beforeEach(() => {
  initFakeUpstream({
    tables: {
      countries: [
        ...COUNTRY_ROWS,
        USA_COUNTRY_ROW,
        { code: 'COB', iso: 'COG', iso2: 'CG', name: 'Congo' },
        { code: 'COD', iso: 'COD', iso2: 'CD', name: 'Dem. Rep. of the Congo' },
        { code: 'AND', iso: 'AND', iso2: 'AD', name: 'Andorra' },
        { code: 'TON', iso: 'TON', iso2: 'TO', name: 'Tonga' },
        { code: 'ETH', iso: 'ETH', iso2: 'ET', name: 'Ethiopia' },
        { code: 'IND', iso: 'IND', iso2: 'IN', name: 'India' },
      ],
    },
  });
});

afterEach(() => disposeUnhcrService());

const definitions = buildToolDefinitions({
  clampLimits: true,
  normalizeInputs: true,
  dropEnabled: false,
  rowLimitCap: 10_000,
});

for (const tool of definitions.filter(({ name }) => name.startsWith('unhcr_get_'))) {
  it(`${tool.name} resolves names and connectors on both surfaces`, async () => {
    const result = await runToolContract(tool, {
      origin: 'Congo and Syria',
      asylum: JSON.stringify(['Congo, Dem. Rep.', 'U.S.', 'the UK']),
      year_from: 2024,
      year_to: 2024,
    });
    const structured = structuredOf(result);
    expect(structured.applied_scope).toMatchObject({
      origin: { codes: ['COG', 'SYR'] },
      asylum: { codes: ['COD', 'USA', 'GBR'] },
      normalized: [
        { input: 'Congo', iso3: 'COG' },
        { input: 'Syria', iso3: 'SYR' },
        { input: 'Congo, Dem. Rep.', iso3: 'COD' },
        { input: 'U.S.', iso3: 'USA' },
        { input: 'the UK', iso3: 'GBR' },
      ],
    });
    for (const surface of [String(structured.notice), textOf(result.content)]) {
      expect(surface).toContain('Congo → COG (Republic of the Congo)');
      expect(surface).toContain('Congo, Dem. Rep. → COD, U.S. → USA, the UK → GBR');
      expect(surface).toContain('For the Democratic Republic of the Congo, pass COD.');
    }
  });

  it(`${tool.name} refuses dangling and multilingual connectors without inserting countries`, async () => {
    const result = await runToolContract(tool, { origin: 'Syria and', asylum: 'Germany et Iraq' });
    expect(errorOf(result).data).toMatchObject({
      reason: 'unknown_country_code',
      codes: ['AND', 'ET'],
    });
    const text = unescapeMarkdown(textOf(result.content));
    expect(text).toContain('origin AND; asylum ET');
    expect(text).toContain('array');
  });

  it(`${tool.name} reports both ambiguous connectors with recovery`, async () => {
    const result = await runToolContract(tool, {
      origin: 'Syria to Turkey',
      asylum: 'Germany in Iraq',
    });
    expect(errorOf(result).data).toMatchObject({
      reason: 'unknown_country_code',
      codes: ['TO', 'IN'],
      recovery: { hint: expect.stringContaining('separate origin and asylum') },
    });
    const text = unescapeMarkdown(textOf(result.content));
    expect(text).toContain('origin TO; asylum IN');
    expect(text).toContain('Ambiguous');
    expect(text).toContain('separate origin and asylum');
    expect(text).toContain('uppercase');
    expect(text).toContain('array');
  });
}

it('keeps UNHCR suggestions and unknown-name lookup alongside connector recovery', async () => {
  const result = await runToolContract(getPopulationTool, {
    origin: 'Syria to Turkey',
    asylum: ['GFR', 'Atlantis'],
  });
  for (const surface of [
    String(errorOf(result).data?.recovery?.hint),
    unescapeMarkdown(textOf(result.content)),
  ]) {
    expect(surface).toContain('separate origin and asylum');
    expect(surface).toContain('pass DEU');
    expect(surface).toContain('For ATLANTIS, find the country with unhcr_list_reference');
  }
});

it.each([
  { origin: 'Congo' },
  { asylum: ['COG', 'congo', 'CONGO'] },
  { origin: 'Syria, CONGO', asylum: 'Congo' },
])('names both Congos once for $origin / $asylum', async (scope) => {
  const result = await runToolContract(getPopulationTool, scope);
  for (const surface of [String(structuredOf(result).notice), textOf(result.content)]) {
    expect(surface).toMatch(/congo → COG \(Republic of the Congo\)/i);
    expect(surface.split('For the Democratic Republic of the Congo, pass COD.')).toHaveLength(2);
  }
});

it('keeps connectors out of both country lists', async () => {
  const result = await runToolContract(getPopulationTool, {
    origin: 'Turkey, Syria, and Iraq',
    asylum: 'Germany and Afghanistan',
  });
  expect(structuredOf(result).applied_scope).toMatchObject({
    origin: { codes: ['TUR', 'SYR', 'IRQ'] },
    asylum: { codes: ['DEU', 'AFG'] },
  });
});

it.each(['COG', 'CG', 'Congo-Brazzaville', 'DRC', 'Congo-Kinshasa'])(
  'does not suggest a different country for %s',
  async (origin) => {
    const result = await runToolContract(getPopulationTool, { origin });
    expect(structuredOf(result).applied_scope).toMatchObject({
      origin: { codes: [origin === 'DRC' || origin === 'Congo-Kinshasa' ? 'COD' : 'COG'] },
    });
    expect(textOf(result.content)).not.toContain('pass COD');
  },
);

it('retains the name rewrite when a code preceded it', async () => {
  const result = await runToolContract(getPopulationTool, { origin: ['COG', 'Congo'] });
  expect(structuredOf(result).applied_scope).toMatchObject({
    origin: { codes: ['COG'] },
    normalized: [{ input: 'Congo', iso3: 'COG' }],
  });
});
