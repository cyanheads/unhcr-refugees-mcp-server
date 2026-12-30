/**
 * @fileoverview Read UNHCR's packaged flows and sum reported components at
 * the requested grain. The source has one row per year and country pair.
 * @module services/unhcr/displacement-flows
 */

import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { z } from '@cyanheads/mcp-ts-core';
import release from './displacement-release.json' with { type: 'json' };
import type { DataRow, DatasetQuery } from './types.js';

const COMPONENTS = ['refugees', 'asylum_seekers', 'refugee_like', 'oip'] as const;
/** Count fields in source order, followed by their derived total. */
export const FLOW_FIELDS = [...COMPONENTS, 'newly_displaced'] as const;
type FlowRow = DataRow<(typeof FLOW_FIELDS)[number]>;

const code = z.string().length(3);
const name = z.string().min(1);
const count = z.int().nonnegative().nullable();
const snapshot = z
  .array(
    z.tuple([
      z.int().min(release.firstYear).max(release.latestYear),
      name,
      code,
      code,
      name,
      code,
      code,
      count,
      count,
      count,
      count,
    ]),
  )
  .length(release.rowCount);

// Immutable across requests. Concurrent readers share the load, never a caller's signal.
let loaded: Promise<z.infer<typeof snapshot>> | undefined;
async function loadSnapshot() {
  const data = await readFile(new URL('../../../data/displacement-flows.json.gz', import.meta.url));
  const json = await promisify(gunzip)(data);
  return snapshot.parse(JSON.parse(json.toString('utf8')));
}

/** Sum only recorded figures. An entirely missing column stays null, including the total. */
export async function displacementFlows(
  query: DatasetQuery,
  signal: AbortSignal,
): Promise<FlowRow[]> {
  signal.throwIfAborted();
  loaded ??= loadSnapshot().catch((error: unknown) => {
    loaded = undefined;
    throw error;
  });
  const rows = await loaded;
  signal.throwIfAborted();
  const origins = new Set(query.origin.codes);
  const asylums = new Set(query.asylum.codes);
  const groups = new Map<string, FlowRow>();
  for (const row of rows) {
    signal.throwIfAborted();
    const year = row[0];
    if (year < query.yearFrom || year > query.yearTo) continue;
    const [
      ,
      originName,
      originCode,
      origin,
      asylumName,
      asylumCode,
      asylum,
      refugees,
      asylum_seekers,
      refugee_like,
      oip,
    ] = row;
    if (origins.size && !origins.has(origin)) continue;
    if (asylums.size && !asylums.has(asylum)) continue;
    const from = query.origin.mode === 'summed' ? null : origin;
    const to = query.asylum.mode === 'summed' ? null : asylum;
    const key = `${year}|${from}|${to}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        year,
        origin_iso3: from,
        origin_unhcr_code: from && originCode,
        origin_name: from && originName,
        asylum_iso3: to,
        asylum_unhcr_code: to && asylumCode,
        asylum_name: to && asylumName,
        refugees: null,
        asylum_seekers: null,
        refugee_like: null,
        oip: null,
        newly_displaced: null,
      };
      groups.set(key, group);
    }
    const counts = { refugees, asylum_seekers, refugee_like, oip };
    for (const field of COMPONENTS) {
      const value = counts[field];
      if (value === null) continue;
      group[field] = (group[field] ?? 0) + value;
      group.newly_displaced = (group.newly_displaced ?? 0) + value;
    }
  }
  return [...groups.values()];
}
