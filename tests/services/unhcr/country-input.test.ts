/**
 * @fileoverview Tests for country input normalization against a country
 * table built from recorded `/countries/` rows: ISO3 in any case, ISO2
 * rewritten to ISO3, UNHCR codes and common country names refused with the
 * exact ISO3, and UNHCR's "UK" (Unknown) never read as the United Kingdom.
 * @module tests/services/unhcr/country-input.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildCountryTable,
  type CountryTable,
  parseCodeList,
  resolveCountryCodes,
} from '@/services/unhcr/country-input.js';
import type { Country } from '@/services/unhcr/types.js';
import { disposeUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import { initFakeUpstream } from '../../helpers/services.js';

let table: CountryTable;

/** The value `run` throws, failing the test when it returns instead. */
function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected a throw');
}

beforeAll(async () => {
  // The table is built exactly as production builds it: from recorded /countries/ rows.
  const { service } = initFakeUpstream();
  ({ table } = await service.countries(createMockContext()));
  disposeUnhcrService();
});

describe('buildCountryTable', () => {
  it('indexes by ISO3, ISO2, and UNHCR code, skipping rows with no ISO3', () => {
    expect(table.byIso3.get('DEU')?.unhcrCode).toBe('GFR');
    expect(table.byIso2.get('DE')?.iso3).toBe('DEU');
    expect(table.byUnhcrCode.get('GFR')?.iso3).toBe('DEU');
    expect(table.byUnhcrCode.has('CRB')).toBe(false);
    expect(table.byUnhcrCode.has('SGS')).toBe(false);
    expect([...table.byIso3.keys()]).not.toContain(null);
  });

  it('skips a country without an ISO3 even when it has other codes', () => {
    const built = buildCountryTable([
      {
        unhcrCode: 'XYZ',
        iso3: null,
        iso2: 'XY',
        name: 'Nowhere',
        nameLong: null,
        nameShort: null,
        nameFormal: null,
        nameOrigin: null,
        nationality: null,
        majorArea: null,
        unsdRegion: null,
      },
    ]);
    expect(built.byIso2.size).toBe(0);
    expect(built.byUnhcrCode.size).toBe(0);
  });
});

describe('parseCodeList', () => {
  it('keeps a plain string intact for name resolution and accepts the array form', () => {
    expect(parseCodeList('syr, afg  deu,SYR', 'origin')).toEqual(['syr, afg  deu,SYR']);
    expect(parseCodeList([' syr', 'AFG', 'syr'], 'origin')).toEqual(['syr', 'AFG']);
    expect(parseCodeList('Sri Lanka', 'origin')).toEqual(['Sri Lanka']);
    expect(parseCodeList('Bonaire, Saint Eustatius and Saba', 'origin')).toEqual([
      'Bonaire, Saint Eustatius and Saba',
    ]);
  });

  it('treats blank entries and an empty list as unset', () => {
    expect(parseCodeList(undefined, 'origin')).toEqual([]);
    expect(parseCodeList('', 'origin')).toEqual([]);
    expect(parseCodeList(' , ,', 'origin')).toEqual([]);
    expect(parseCodeList([], 'origin')).toEqual([]);
    expect(parseCodeList(['', '  '], 'origin')).toEqual([]);
  });

  it('accepts 250 distinct codes and fails 251 with too_many_country_codes, alike as a string and a list', () => {
    const codes = Array.from({ length: 251 }, (_, i) => `C${String(i).padStart(3, '0')}`);
    expect(parseCodeList(codes.slice(0, 250).join(','), 'asylum')).toHaveLength(1);
    expect(parseCodeList(codes.slice(0, 250), 'asylum')).toHaveLength(250);
    for (const value of [codes.join(','), codes.join(', '), codes.join(' '), codes]) {
      expect(thrownBy(() => parseCodeList(value, 'asylum'))).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        message: 'asylum lists 251 distinct country codes; the limit is 250.',
        data: {
          reason: 'too_many_country_codes',
          field: 'asylum',
          count: 251,
          max: 250,
          recovery: {
            hint: 'List at most 250 distinct codes in asylum, or leave asylum empty and set expand to list every country.',
          },
        },
      });
    }
  });

  it('counts codes after de-duplication in both forms, so repeats never trip the cap', () => {
    const repeated = Array.from({ length: 251 }, () => 'syr');
    expect(parseCodeList(repeated.join(','), 'origin')).toHaveLength(1);
    expect(parseCodeList(repeated, 'origin')).toEqual(['syr']);
  });

  it('parses JSON-stringified arrays and handles bracketed strings and empty lists', () => {
    expect(parseCodeList('["DEU","AUT"]', 'asylum')).toEqual(['DEU', 'AUT']);
    expect(parseCodeList('["Sri Lanka", "Iran"]', 'origin')).toEqual(['Sri Lanka', 'Iran']);
    expect(parseCodeList('[ "syr" ]', 'origin')).toEqual(['syr']);
    expect(parseCodeList("['syr', 'afg']", 'origin')).toEqual(["['syr', 'afg']"]);
    expect(parseCodeList('[SYR, AFG]', 'origin')).toEqual(['[SYR, AFG]']);
    expect(parseCodeList('[]', 'origin')).toEqual([]);
    expect(parseCodeList('["", " "]', 'origin')).toEqual([]);
  });

  it('applies the cap to a list encoded into a string', () => {
    const codes = Array.from({ length: 251 }, (_, i) => `C${String(i).padStart(3, '0')}`);
    expect(parseCodeList(JSON.stringify(codes.slice(1)), 'asylum')).toHaveLength(250);
    expect(() => parseCodeList(JSON.stringify(codes), 'asylum')).toThrow(
      'asylum lists 251 distinct country codes; the limit is 250.',
    );
  });
});

/**
 * The split runs over caller text, so its CPU cost is held linear against the
 * shapes that break a scanner: a long separator run, an opener repeated with
 * no closer, many tiny tokens, one unbroken token, and many distinct codes for
 * the de-duplication set. Thread CPU time, the least of several runs per size,
 * doubling from 5k to 320k characters; at every step the cost may grow at most
 * 4× faster than the input, so the full 64× span stays under 256×.
 */
describe('parseCodeList CPU cost', () => {
  const SIZES = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 320_000];

  /** The four-letter code numbered `n`, base 26 (AAAA, AAAB, …). */
  const codeAt = (n: number) =>
    Array.from({ length: 4 }, (_, i) =>
      String.fromCharCode(65 + (Math.floor(n / 26 ** (3 - i)) % 26)),
    ).join('');

  /** Least thread CPU time, in µs, of seven parses of `input`. */
  function cpuMicros(input: string): number {
    let least = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 7; run++) {
      const start = process.threadCpuUsage();
      try {
        parseCodeList(input, 'origin');
      } catch {
        // Past the cap: the split and de-duplication have already run.
      }
      const { user, system } = process.threadCpuUsage(start);
      least = Math.min(least, user + system);
    }
    return least;
  }

  it.each([
    ['a separator run', (size: number) => ' ,["\''.repeat(size / 5)],
    ['an opener repeated with no closer', (size: number) => `${'['.repeat(size - 3)}SYR`],
    ['many tiny tokens', (size: number) => 'SY, '.repeat(size / 4)],
    ['one unbroken token', (size: number) => 'A'.repeat(size)],
    [
      'many distinct codes',
      (size: number) =>
        Array.from({ length: size / 5 }, (_, i) => codeAt(i))
          .join(',')
          .padEnd(size, ','),
    ],
  ])('splits %s in linear time from 5k to 320k characters', (_shape, build) => {
    const base = cpuMicros(build(SIZES[0] as number));
    for (const size of SIZES.slice(1)) {
      const growth = (size / (SIZES[0] as number)) * 4;
      expect(cpuMicros(build(size)) / base, `${size} characters`).toBeLessThan(growth);
    }
  });
});

describe('resolveCountryCodes', () => {
  it('accepts ISO3 codes, including UNHCR non-country codes XXA, UNK, and TIB', () => {
    expect(resolveCountryCodes(['SYR', 'XXA', 'UNK', 'TIB'], table)).toEqual({
      ok: true,
      iso3: ['SYR', 'XXA', 'UNK', 'TIB'],
      normalized: [],
    });
  });

  it('reads a colliding code as ISO3: AUS is Australia, not UNHCR’s Austria', () => {
    const result = resolveCountryCodes(['AUS', 'MAR'], table);
    expect(result).toEqual({ ok: true, iso3: ['AUS', 'MAR'], normalized: [] });
    expect(table.byIso3.get('AUS')?.name).toBe('Australia');
    expect(table.byIso3.get('MAR')?.name).toBe('Morocco');
  });

  it('rewrites ISO2 to ISO3 and echoes each rewrite', () => {
    expect(resolveCountryCodes(['DE', 'SY'], table)).toEqual({
      ok: true,
      iso3: ['DEU', 'SYR'],
      normalized: [
        { input: 'DE', iso3: 'DEU' },
        { input: 'SY', iso3: 'SYR' },
      ],
    });
  });

  it('de-duplicates an ISO2 and its ISO3 given together', () => {
    const result = resolveCountryCodes(['SY', 'SYR'], table);
    expect(result).toEqual({ ok: true, iso3: ['SYR'], normalized: [{ input: 'SY', iso3: 'SYR' }] });
  });

  it('accepts every ISO3 and ISO2 code in the table except UK', () => {
    for (const country of table.byIso3.values()) {
      const codes = [country.iso3, country.iso2].filter((code) => code !== null && code !== 'UK');
      expect(resolveCountryCodes(codes as string[], table), country.name).toMatchObject({
        ok: true,
        iso3: [country.iso3],
      });
    }
  });

  it('resolves UK (an alias for GBR) to GBR rather than UNHCR’s Unknown', () => {
    expect(table.byIso2.get('UK')?.iso3).toBe('UNK');
    expect(resolveCountryCodes(['UK'], table)).toEqual({
      ok: true,
      iso3: ['GBR'],
      normalized: [{ input: 'UK', iso3: 'GBR' }],
    });
  });

  it('refuses UK when UNHCR’s list has no GBR, never falling back to Unknown', () => {
    const without = buildCountryTable(
      [...table.byIso3.values()].filter(({ iso3 }) => iso3 !== 'GBR'),
    );
    expect(without.byIso2.get('UK')?.iso3).toBe('UNK');
    expect(resolveCountryCodes(['UK'], without)).toEqual({
      ok: false,
      unknown: ['UK'],
      unresolved: ['UK'],
      suggestions: [],
    });
  });

  it.each([
    ['Turkey', 'TUR'],
    ['TÜRKEY', 'TUR'],
    ['U.K.', 'GBR'],
    ['West Bank and Gaza', 'PSE'],
    ['Afghanistan', 'AFG'],
    ['Syria', 'SYR'],
    ['Germany', 'DEU'],
  ])('resolves exact country name or alias %j to %s', (input, iso3) => {
    expect(resolveCountryCodes([input], table)).toEqual({
      ok: true,
      iso3: [iso3],
      normalized: [{ input, iso3 }],
    });
  });

  it('resolves multi-word names, comma-containing names, mixed lists, and legacy delimiter splits', () => {
    const mk = (iso3: string, name: string, extra: Partial<Country> = {}): Country => ({
      unhcrCode: iso3,
      iso3,
      iso2: null,
      name,
      nameLong: name,
      nameShort: name,
      nameFormal: null,
      nameOrigin: null,
      nationality: null,
      majorArea: null,
      unsdRegion: null,
      ...extra,
    });
    const rich = buildCountryTable([
      ...table.byIso3.values(),
      mk('IRN', 'Iran (Islamic Rep. of)', { nameLong: 'Islamic Republic of Iran' }),
      mk('LKA', 'Sri Lanka'),
      mk('OMN', 'Oman'),
      mk('MLI', 'Mali'),
      mk('NER', 'Niger'),
      mk('SDN', 'Sudan'),
      mk('SSD', 'South Sudan'),
      mk('GIN', 'Guinea'),
      mk('GNB', 'Guinea-Bissau'),
      mk('GNQ', 'Equatorial Guinea'),
      mk('BES', 'Bonaire, Saint Eustatius and Saba'),
      mk('CIV', "Cote d'Ivoire"),
    ]);

    expect(resolveCountryCodes(['Sri Lanka'], rich)).toEqual({
      ok: true,
      iso3: ['LKA'],
      normalized: [{ input: 'Sri Lanka', iso3: 'LKA' }],
    });
    expect(resolveCountryCodes(['Bonaire, Saint Eustatius and Saba'], rich)).toEqual({
      ok: true,
      iso3: ['BES'],
      normalized: [{ input: 'Bonaire, Saint Eustatius and Saba', iso3: 'BES' }],
    });
    expect(resolveCountryCodes(['Turkey, Sri Lanka'], rich)).toEqual({
      ok: true,
      iso3: ['TUR', 'LKA'],
      normalized: [
        { input: 'Turkey', iso3: 'TUR' },
        { input: 'Sri Lanka', iso3: 'LKA' },
      ],
    });
    expect(resolveCountryCodes(["Iran, Côte d'Ivoire"], rich)).toEqual({
      ok: true,
      iso3: ['IRN', 'CIV'],
      normalized: [
        { input: 'Iran', iso3: 'IRN' },
        { input: "Côte d'Ivoire", iso3: 'CIV' },
      ],
    });
    expect(resolveCountryCodes(['SYR AFG'], rich)).toEqual({
      ok: true,
      iso3: ['SYR', 'AFG'],
      normalized: [],
    });
    expect(resolveCountryCodes(["['syr', 'afg']"], rich)).toEqual({
      ok: true,
      iso3: ['SYR', 'AFG'],
      normalized: [],
    });
    expect(resolveCountryCodes(['[SYR, AFG]'], rich)).toEqual({
      ok: true,
      iso3: ['SYR', 'AFG'],
      normalized: [],
    });
    expect(resolveCountryCodes(['syr, afg  deu,SYR'], rich)).toEqual({
      ok: true,
      iso3: ['SYR', 'AFG', 'DEU'],
      normalized: [],
    });
    for (const [name, iso3] of [
      ['Oman', 'OMN'],
      ['Mali', 'MLI'],
      ['Niger', 'NER'],
      ['Sudan', 'SDN'],
      ['Guinea', 'GIN'],
    ] as const) {
      expect(resolveCountryCodes([name], rich), name).toEqual({
        ok: true,
        iso3: [iso3],
        normalized: [{ input: name, iso3 }],
      });
    }
    expect(resolveCountryCodes(['Bissau'], rich)).toEqual({
      ok: false,
      unknown: ['BISSAU'],
      unresolved: ['BISSAU'],
      suggestions: [],
    });
  });

  it('refuses a name that matches two countries in the table', () => {
    const country = (iso3: string, name: string): Country => ({
      unhcrCode: iso3,
      iso3,
      iso2: null,
      name,
      nameLong: null,
      nameShort: null,
      nameFormal: null,
      nameOrigin: null,
      nationality: null,
      majorArea: null,
      unsdRegion: null,
    });
    const colliding = buildCountryTable([country('AAA', 'Twinland'), country('BBB', 'Twinland')]);
    expect(resolveCountryCodes(['Twinland'], colliding)).toEqual({
      ok: false,
      unknown: ['TWINLAND'],
      unresolved: ['TWINLAND'],
      suggestions: [],
    });
  });

  it('keeps an unresolved name apart from a UNHCR code, in input order', () => {
    expect(resolveCountryCodes(['ATLANTIS', 'TURKEY', 'DE', 'GFR', 'TURKEYS'], table)).toEqual({
      ok: false,
      unknown: ['ATLANTIS', 'GFR', 'TURKEYS'],
      unresolved: ['ATLANTIS', 'TURKEYS'],
      suggestions: ["GFR is UNHCR's code for Germany; pass DEU."],
    });
  });

  it('refuses a common name whose country UNHCR’s list lacks', () => {
    expect(table.byIso3.has('SWZ')).toBe(false);
    expect(resolveCountryCodes(['SWAZILAND'], table)).toEqual({
      ok: false,
      unknown: ['SWAZILAND'],
      unresolved: ['SWAZILAND'],
      suggestions: [],
    });
  });

  it('reads a common name that is also a UNHCR code as the UNHCR code, and one that is an ISO3 as the ISO3', () => {
    const country = (iso3: string, unhcrCode: string, name: string): Country => ({
      unhcrCode,
      iso3,
      iso2: null,
      name,
      nameLong: null,
      nameShort: null,
      nameFormal: null,
      nameOrigin: null,
      nationality: null,
      majorArea: null,
      unsdRegion: null,
    });
    const colliding = buildCountryTable([
      country('KOR', 'KOR', 'Rep. of Korea'),
      country('ROU', 'ROK', 'Romania'),
      country('CHN', 'CHI', 'China'),
      country('PRC', 'PRC', 'Elsewhere'),
    ]);
    expect(resolveCountryCodes(['ROK'], colliding)).toMatchObject({
      ok: false,
      suggestions: ["ROK is UNHCR's code for Romania; pass ROU."],
    });
    expect(resolveCountryCodes(['PRC'], colliding)).toEqual({
      ok: true,
      iso3: ['PRC'],
      normalized: [],
    });
  });

  it('suggests nothing for an object-prototype key', () => {
    expect(resolveCountryCodes(['CONSTRUCTOR', '__PROTO__'], table)).toEqual({
      ok: false,
      unknown: ['CONSTRUCTOR', '__PROTO__'],
      unresolved: ['CONSTRUCTOR', '__PROTO__'],
      suggestions: [],
    });
  });

  it('refuses a UNHCR-only code with the exact ISO3 to pass instead', () => {
    expect(resolveCountryCodes(['GFR', 'LEB'], table)).toEqual({
      ok: false,
      unknown: ['GFR', 'LEB'],
      unresolved: [],
      suggestions: [
        "GFR is UNHCR's code for Germany; pass DEU.",
        "LEB is UNHCR's code for Lebanon; pass LBN.",
      ],
    });
  });

  it('refuses unknown names and codes without a suggestion', () => {
    expect(resolveCountryCodes(['ATLANTIS', 'ZZZ'], table)).toEqual({
      ok: false,
      unknown: ['ATLANTIS', 'ZZZ'],
      unresolved: ['ATLANTIS', 'ZZZ'],
      suggestions: [],
    });
  });

  it('fails the whole list when any code is rejected', () => {
    const result = resolveCountryCodes(['SYR', 'DE', 'GFR'], table);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.unknown).toEqual(['GFR']);
  });
});
