<div align="center">
  <h1>@cyanheads/unhcr-refugees-mcp-server</h1>
  <p><b>Query UNHCR refugee, IDP, and stateless populations, asylum decisions, returns, and resettlement via MCP. STDIO or Streamable HTTP.</b>
  <div>9 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.6.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/unhcr-refugees-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/unhcr-refugees-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/unhcr-refugees-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/unhcr-refugees-mcp-server/releases/latest/download/unhcr-refugees-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22unhcr-refugees-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Funhcr-refugees-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://unhcr-refugees.caseyjhand.com/mcp](https://unhcr-refugees.caseyjhand.com/mcp)

</div>

---

## Overview

[UNHCR Refugee Data Finder](https://api.unhcr.org/docs/refugee-statistics.html) statistics cover refugee, asylum-seeker, IDP and stateless populations since 1951, asylum applications and decisions since 2000, and returns and resettlement since 1959. For people newly forced to flee across borders, the server also ships [UNHCR’s displacement flows](https://www.unhcr.org/refugee-statistics/insights/explainers/forcibly-displaced-flow-data.html) from 1962. Query by origin and asylum country or run SQL over large results. No API key required.

### Tools

| Tool | Description |
|:---|:---|
| `unhcr_list_reference` | Decode countries (ISO3, ISO2, and UNHCR codes, names, regions), regional bureaus, dataset coverage years, population types, and asylum codes |
| `unhcr_get_population` | Year-end displacement stocks by origin and/or asylum country from 1951, with UNRWA and IDMC series alongside and an optional current-year nowcast |
| `unhcr_get_displacement_flows` | People newly forced to flee across borders by origin, asylum country and year, from 1962 |
| `unhcr_get_demographics` | Population by type, sex and age band from 2001, with separate coverage shares for sex and age |
| `unhcr_get_asylum_applications` | Asylum applications lodged per year from 2000, split by application stage by default |
| `unhcr_get_asylum_decisions` | Asylum decisions per year from 2000 by outcome, with the Refugee Recognition Rate and Total Protection Rate |
| `unhcr_get_solutions` | Refugee returns, resettlement, naturalisation, and IDP returns per year from 1959 |
| `unhcr_dataframe_describe` | Describe a staged dataframe by name, or list them all where listing is on, with provenance, expiry, completeness, and column schema |
| `unhcr_dataframe_query` | Run one read-only SQL `SELECT` across staged dataframes, optionally saving the result as a new one |
| `unhcr_dataframe_drop` | Drop a staged dataframe before its TTL — opt-in, absent from `tools/list` by default |

The nine tools above `unhcr_dataframe_drop` are always advertised. Set `UNHCR_DATAFRAME_DROP_ENABLED=true` to enable early removal.

### Dataframe workflow

1. A `unhcr_get_*` call whose full result exceeds `limit`, or that sets `stage: true`, stages every row as a `df_XXXXX_XXXXX` table and returns its handle in `dataset` (`nowcast_dataset` for `unhcr_get_population`'s nowcast).
2. `unhcr_dataframe_describe` lists the staged tables with their columns, source call, and expiry. Listing is off over HTTP with `MCP_AUTH_MODE=none`, so there describe each table by the name in `dataset` or `nowcast_dataset`.
3. `unhcr_dataframe_query` runs one read-only DuckDB `SELECT` across them. `register_as` saves the result as a new table for the next query. If column names still collide after suffixing or a column is named `__proto__`, the query returns `invalid_sql`. Give the columns distinct `AS` aliases.
4. Tables expire after `UNHCR_DATASET_TTL_SECONDS` (24 hours by default). With `UNHCR_DATAFRAME_DROP_ENABLED=true`, `unhcr_dataframe_drop` removes one sooner. Once a tenant's staged rows pass 1,000,000, the oldest tables are evicted first, and the call that pushed the total over names them in `evicted`. A full unauthenticated HTTP pool can reclaim an idle workspace before expiry. If a table is missing, repeat the call that staged it.

Dataframes run on DuckDB's native binding, which the npm and Docker installs carry. The Claude Desktop `.mcpb` bundle ships without it, so there the data tools answer inline only. Set `CANVAS_PROVIDER_TYPE=none` to turn dataframes off anywhere.

### Agent skill

[`skills/unhcr-refugees-guide`](skills/unhcr-refugees-guide/SKILL.md) is a published [Agent Skill](https://agentskills.io/specification). It covers the checks to make before summing or comparing UNHCR figures: which columns a total adds, stateless people under origin `XXA`, the two Palestine refugee series, the nowcast's missing origin, bureau and EU totals in SQL, filters that drop whole countries, units that switch between years, demographic shares, and footnotes. Plugin installs and the `.mcpb` bundle pick it up from the `skills/` folder, and MCP clients that support skills read it as `skill://unhcr-refugees-guide/SKILL.md`.

## Capability reference

The six `unhcr_get_*` tools share the following conventions.

- **Scope.** `origin` and `asylum` each accept up to 250 distinct entries. Use ISO3, ISO2, exact country names or aliases. Use an array for names with commas, such as `["Korea, Rep.", "Egypt, Arab Rep."]`. `applied_scope.normalized` and the notice show the ISO3 rewrites. `Congo` means the Republic of the Congo (`COG`). Use `COD` for the Democratic Republic of the Congo. UNHCR-only codes get an ISO3 hint. Look up partial or ambiguous names with `unhcr_list_reference`. Each listed country gets separate rows. Omitted dimensions are summed unless `expand` lists them (`origin`, `asylum` or `both`). `year_from` and `year_to` default to the dataset’s span and are clamped to it.
- **Lists.** `Turkey, Syria, and Iraq` selects three countries. `Bosnia & Herzegovina` is one name. In a code list, `SYR AND AFG` includes Andorra. Ambiguous phrases such as `Sudan et Chad` and `Syria to` fail with `unknown_country_code`. Use separate `origin` and `asylum` fields for a route. For codes that look like connecting words, use capitals or separate array entries.
- **Rows:** the full result is sorted by `sort_by` (default `year`, newest first), then cut to `limit` (default 25, cap 2,000). When `limit` cuts a year-sorted result spanning multiple years (or an incomplete fetch), the notice names the years shown and the span. A larger `limit` is served at 2,000 with a notice naming the requested and effective values, even for an empty or small result; with `UNHCR_CLAMP_LIMITS=false` it is rejected instead. Where dataframes are on, the full set of a larger result is staged, and `stage: true` stages a result that fits too.
- **Output.** Each result includes `total_rows`, `complete`, `measure` (`stock` or `flow`), `applied_scope`, `latest_year`, `reporting_periods`, `data_notes`, `attribution` and, when staged, `dataset`. `complete` is false if `UNHCR_MAX_ROWS` stopped the upstream fetch.
- **Country caveats.** The five API datasets return up to 20 `footnotes`. `footnotes_total` counts matches before that cap. A caveat naming a country in a summed dimension cannot match that total. Check `data_notes` even when the count is zero, then expand the indicated dimension to see applicable caveats.
- **Errors:** `unknown_country_code`, `invalid_year_window`, `year_out_of_coverage`, `conflicting_scope`, `too_many_country_codes`, and the retryable `upstream_busy`, which carries `retryAfter`.

---

### `unhcr_list_reference` <sub>tool</sub>

- `topic`: `countries`, `regions`, `coverage`, `population_types`, or `asylum_codes`. With `countries`, `name_contains` keeps countries whose names contain every word given, or whose ISO3, ISO2, or UNHCR code equals one; there is no fuzzy matching
- Some common English names UNHCR does not use (`U.S.`, `turkey`, `ivory coast`, `south korea`, `uk`, `burma`) return just their country when given alone, with a notice naming UNHCR's name and the ISO3 (`Read "turkey" as Türkiye (ISO3 TUR), UNHCR's name for the country.`). A period between two single characters joins (`U.K.` reads `uk`); any other period is a space. Initials that match nothing as one word match letter by letter (`F.R. Germany`)
- `coverage` gives each dataset's `first_year`, `latest_year`, and `measure`, plus the month of the current `nowcast`
- The server caches countries, regions and API coverage for 24 hours. Displacement flow coverage comes from the bundled snapshot. Population types and asylum codes are static. Codes without a definition in UNHCR’s methodology carry `documented: false`.

---

### `unhcr_get_population` <sub>tool</sub>

- Year-end stocks `refugees`, `asylum_seekers`, `oip`, `idps`, `stateless`, `ooc`, and `hst`, plus `returned_refugees` and `returned_idps`, which are flows during the year; `sort_by` takes any of them or `year`
- `unrwa_refugees` (Palestine refugees registered with UNRWA) and `idmc_conflict_idps` (IDMC's conflict-IDP estimate) sit beside a row when that series has one and are never added into UNHCR's counts. Matching UNHCR `footnotes` come back too, up to 20, with `footnotes_total`; caveats on the inline rows come first
- `include_nowcast: true` appends UNHCR's current-year monthly estimate of refugees and asylum-seekers by asylum country, sorted by `refugees` or `asylum_seekers` when `sort_by` names one, cut to `limit` with `nowcast_total`, and staged as its own dataframe (`nowcast_dataset`) when it overflows or `stage` is set; it is skipped when `origin` lists codes

---

### `unhcr_get_displacement_flows` <sub>tool</sub>

For “How many people fled Sudan for Chad in 2023?”, use `{"origin":"SDN","asylum":"TCD","year_from":2023,"year_to":2023}`. UNHCR recorded 490,964 refugee arrivals and 471 asylum-seekers, giving `newly_displaced: 491435`. Subtracting the two year-end stocks would give 519,477.

- `newly_displaced` sums the reported `refugees`, `asylum_seekers`, `refugee_like` and `oip` counts. A missing component stays null.
- The [UNHCR refugees package](https://cran.r-project.org/package=refugees) supplies a fixed snapshot. Check the release and `reporting_periods` in the result before comparing years. The API’s latest year can differ.
- Use `unhcr_get_asylum_applications` for procedure stages and units. The flow series includes additional UNHCR registrations from 2021, and U.S. estimates of people per case vary by year.

---

### `unhcr_get_demographics` <sub>tool</sub>

- `population_types` filters to `REF`, `ASY`, `OIP`, `IDP`, `STA`, `OOC`, `HST`, `RET`, or `RDP`, as a list or as a string of codes (`"REF"`, `"ref, idp"`); `sort_by` takes `year` or `total`
- Each row reports `total`, fourteen sex and age fields (`female_0_4` through `female_60_plus`, `female_unknown_age`, `female_total`, and the `male_*` equivalents), `disaggregated` for sex, `sex_disaggregated_share` and `age_disaggregated_share`. The shares measure coverage of the total. When everyone of one sex has unknown age, its five age bands are null and its unknown-age count stays visible. A recorded zero in a breakdown stays zero.
- Totals come from a separate collection and need not match `unhcr_get_population`; matching `footnotes` come back as there

---

### `unhcr_get_asylum_applications` <sub>tool</sub>

- `split_by` names which of `authority`, `stage`, and `decision_level` stay separate rows (default `["stage"]`; `[]` gives one total per year, scope, and unit). `stages` filters before summing, e.g. `["N"]` for new applications (noting countries such as Bulgaria and South Africa report new and repeat claims together as `NR`, and 2000–2005 rows are mostly coded `V`; `data_notes` names dropped countries and comparable codes, and an empty result lists every reported code); `sort_by` takes `year` or `applied`. `split_by` and `stages` also take a string of codes (`"N"`, `"N, R"`), and `split_by` folds case
- Each row lists the `authorities`, `stages`, and `decision_levels` codes summed into it, its `unit` (`persons` or `cases`), and `applied`. Cases are never added to persons
- Matching UNHCR `footnotes` come back as with population, matched on the summed rows after `stages` narrows them. Every row carries type `ASY` whatever its counts. A footnote can narrow the period a row covers, so check the footnotes before comparing years

---

### `unhcr_get_asylum_decisions` <sub>tool</sub>

- `split_by` names which of `authority` and `decision_level` stay separate rows (default `[]`, all summed, as UNHCR does for its rates). `decision_levels` filters before summing, e.g. `["FI"]` for first instance (noting the United States reports under `IN` and `EO`, and countries such as Austria and Bulgaria under `FA`; `data_notes` names dropped countries and comparable codes, and an empty result lists every reported code). Both also take a string of codes (`"FI"`, `"FI, AR"`), and `split_by` folds case
- Each row carries `recognized`, `complementary_protection`, `rejected`, `otherwise_closed`, `total_decisions`, `substantive_decisions`, and a `unit`, plus `refugee_recognition_rate` and `total_protection_rate` as percentages of substantive decisions. A rate is null when that denominator is 0 or null
- `sort_by` takes `year` or a count (`total_decisions`, `substantive_decisions`, `recognized`, `rejected`); rates are not sortable
- Matching UNHCR `footnotes` come back as with population, matched on the summed rows after `decision_levels` narrows them; every row carries type `ASY`, and a footnote can narrow the period a row covers

---

### `unhcr_get_solutions` <sub>tool</sub>

- Flows `returned_refugees`, `resettlement`, `naturalisation`, and `returned_idps`; `sort_by` takes any of them or `year`. Matching `footnotes` come back as with population
- The asylum country means something different per column: the country refugees returned from, the country they were resettled to, the country that naturalised them. IDP returns sit on the origin country itself

---

### `unhcr_dataframe_describe` <sub>tool</sub>

- Optional `name` (`df_XXXXX_XXXXX`); omit it to list every staged table, newest first. Over HTTP with `MCP_AUTH_MODE=none` listing is off and `name` is required
- Each entry gives `source_tool`, `query_params`, `created_at`, `expires_at`, `row_count`, `complete`, `incomplete_sources`, `providers`, and `column_schema`. Saved descendants retain original incomplete-source handles after their ancestors expire or are evicted. Staged tables add `origin_unhcr_region`, `origin_unsd_region`, `asylum_unhcr_region`, and `asylum_unsd_region` columns the inline rows omit

---

### `unhcr_dataframe_query` <sub>tool</sub>

- `sql` is one DuckDB `SELECT` of at most 20,000 characters; joins, aggregates, window functions, and CTEs work. Writes, DDL, `PRAGMA`, `ATTACH`, file references, external-data functions, engine introspection (`current_setting`, `current_schema`, `current_schemas`, `in_search_path`), dynamic table lookup (`query_table`), and system catalogs are rejected with a typed reason; an alias, CTE, or other name spelled like a metadata view (`pg_class`, `duckdb_tables`) is rejected too. `query()` accepts only a single SQL string literal, checked by the same gate
- `json_serialize_plan` and `json_execute_serialized_sql` are unavailable. For `histogram` and `histogram_values`, pass the staged table name directly. Computed names and quoted three-part names are rejected.
- `row_limit` caps the rows the query materializes, and `row_count_capped` flags a capped result. It defaults to 1,000, or to the canvas row cap (`CANVAS_DEFAULT_ROW_LIMIT`, 10,000 by default) when that is lower, and a larger value returns the canvas row cap with a notice naming requested and effective values. `register_as` saves the whole result under a new `df_XXXXX_XXXXX` name with a fresh TTL. It counts toward the 1,000,000-row staging budget, and a result that alone exceeds it fails `register_as_too_large`
- `preview` sets the rows returned inline: default 25, at most 1,500 or `row_limit`, whichever is lower, with the same notice above the cap. `preview: 0` returns the columns and counts with no rows. With `UNHCR_CLAMP_LIMITS=false`, a `row_limit` above the canvas row cap or a `preview` above 1,500 fails validation instead
- `SUM` and `COUNT` values come back as strings (BIGINT). `attribution` credits the third-party series of every table the SQL reads
- With integer or DECIMAL operands, division using `//` and modulo using `%` return `sql_execution_error` on a zero divisor. Wrap the expression in `TRY(...)` to return NULL for those rows
- `complete` and `incomplete_sources` describe upstream coverage independently of display truncation: aggregates, joins and saved descendants remain partial if an original source was partial
- Every returned value is whole on both surfaces. Results with plain labels and cells use Markdown tables; values needing exact whitespace, control characters, nested structures or Markdown syntax use fenced JSON

---

### `unhcr_dataframe_drop` <sub>tool</sub>

- `name` (`df_XXXXX_XXXXX`); returns `dropped: false` when nothing matched, so repeating a call is safe
- Registered only when `UNHCR_DATAFRAME_DROP_ENABLED=true`; otherwise the per-table TTL reclaims staged tables

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

UNHCR-specific:

- Keyless client for the API behind UNHCR's Refugee Data Finder (`api.unhcr.org/population/v1`). The API ignores unknown parameters and lone year bounds rather than rejecting them, so the server sends only allowlisted parameters, always pairs the year bounds, and pins ISO3 country matching (`cf_type=ISO`)
- Shared request queue: paced request starts (`UNHCR_REQUESTS_PER_SECOND`), at most two in flight, a cooldown after a 429, identical requests collapsed into one, a response cache, and a 45-second budget per call
- UNHCR's reading of the numbers: stocks and flows labelled as such, UNHCR's `"-"` returned as null rather than zero, cases never added to persons, recognition rates over UNHCR's substantive-decision denominator
- UNHCR rounds counts below 5 (below 10 for asylum decisions) to the nearest multiple of 5, so small values are approximate
- Every result carrying UNHCR figures cites the "UNHCR Refugee Population Statistics Database" (CC BY 4.0) with a link to UNHCR's [Terms of Use for Datasets](https://www.unhcr.org/what-we-do/data-and-publications/data-and-statistics/terms-use-datasets). UNRWA and IDMC figures are those providers' own series, carried through UNHCR's API; `attribution.providers` credits them whenever they appear, since their own conditions may apply

Agent-friendly output:

- Provenance on every data result: `applied_scope` echoes the codes, year window, and ISO2/country-name rewrites actually sent, alongside `latest_year`, `measure`, `complete`, and `attribution`
- `reporting_periods` names the publication window by series and row year, including mid-year coverage and separately dated UNRWA and IDMC figures. `data_notes` say how to read each result (stock or flow, rounding, what null means), and on the five API datasets matching UNHCR `footnotes` arrive with `rows_matched`
- Typed failures with recovery hints: `unknown_country_code` suggests the ISO3 for a UNHCR code (`GFR is UNHCR's code for Germany; pass DEU.`), `year_out_of_coverage` names the dataset's span, `upstream_busy` carries `retryAfter`
- Nothing trimmed silently: year and limit clamps, empty-result hints, truncation, and where the full set was staged all arrive as a notice in the response

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http unhcr-refugees-mcp-server https://unhcr-refugees.caseyjhand.com/mcp
```

Every caller of the hosted instance shares one UNHCR request queue and one dataframe workspace, so `unhcr_dataframe_describe` takes a table's exact name there; listing is off.

Or run it locally:

```sh
claude mcp add unhcr-refugees-mcp-server -- npx -y @cyanheads/unhcr-refugees-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "unhcr-refugees-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/unhcr-refugees-mcp-server"]
    }
  }
}
```

UNHCR's API is keyless, so no key or account is needed, and every variable under [Configuration](#configuration) is optional. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `UNHCR_REQUESTS_PER_SECOND` | Upstream request starts per second for the whole process (1–10). Every caller of an HTTP instance shares it. | `4` |
| `UNHCR_MAX_ROWS` | Most upstream rows one tool call fetches (10,000–500,000). A larger result stops at the cap and reports `complete: false`. | `150000` |
| `UNHCR_CACHE_MAX_MB` | Response-cache budget in MB; `0` disables it. Reference data (countries, regions, coverage, footnotes) has its own cache, always on. | `64` |
| `UNHCR_DATASET_TTL_SECONDS` | Lifetime of a staged dataframe, in seconds (minimum 60). | `86400` |
| `UNHCR_DATAFRAME_DROP_ENABLED` | Set `true` to register `unhcr_dataframe_drop`. | `false` |
| `UNHCR_CLAMP_LIMITS` | Serves `limit`, `preview`, and `row_limit` above their cap at the cap, with a notice. Set `false` to advertise each cap as a schema `maximum` and reject a larger value. | `true` |
| `UNHCR_NORMALIZE_INPUTS` | Reads `stages`, `decision_levels`, `population_types`, and `split_by` as delimited strings, folds `split_by` to lowercase, and reads canonical number and boolean strings in numeric and boolean inputs. Set `false` to disable these conversions. | `true` |
| `CANVAS_PROVIDER_TYPE` | Dataframe engine: `duckdb`, or `none` to turn dataframes off. | `duckdb` |
| `CANVAS_DEFAULT_ROW_LIMIT` | Most rows one `unhcr_dataframe_query` call materializes; the cap on `row_limit`, and its default when below 1,000. | `10000` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | Opt in to a daily summary of tool-call counts, failure types and latency. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports are **off by default**. To opt in, set `MCP_USAGE_REPORTING=true`. Setting `DO_NOT_TRACK=1` keeps reports off even if you opt in.

When enabled, the server sends tool-call counts, failure types, latency, server and runtime versions, OS and CPU architecture to `https://telemetry.cyanheads.com/v1/reports` daily and at shutdown. A keyed hash of a random ID identifies the installation. Reports never include argument values, results, error messages, environment values or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. See the [full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install:**

  ```sh
  git clone https://github.com/cyanheads/unhcr-refugees-mcp-server.git
  cd unhcr-refugees-mcp-server && bun install
  cp .env.example .env   # optional: every variable has a working default
  ```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck   # Lints, formats, type-checks, and more
  bun run test       # Runs the test suite
  bun run test:live  # Opt-in: re-checks the upstream behaviors the client relies on against api.unhcr.org
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/unhcr-refugees-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/unhcr-refugees-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/unhcr-refugees-mcp-server:latest"]`. To build locally, `docker build -t unhcr-refugees-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: server instructions, tool registration, service setup. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools/definitions` | Tool definitions (`*.tool.ts`) and the registration list that gates `unhcr_dataframe_drop`. |
| `src/mcp-server/tools/shared` | Scope inputs, output schemas, result shaping, and markdown rendering shared by the data tools. |
| `src/services/unhcr` | UNHCR API client — request builder, paced fetch, response cache, reference data, normalization, asylum aggregation, footnote matching. |
| `data/displacement-flows.json.gz` | Packaged flow records. Regenerate with `scripts/generate-displacement-flows.py`. |
| `src/services/canvas-bridge` | Adapter to the framework DataCanvas — dataframe naming, provenance, expiry, and the read-only SQL gate. |
| `skills/` | The published agent skill, served over MCP and shipped in every package. |
| `tests/` | Unit tests mirroring the `src/` and `scripts/` structure, plus the opt-in live suite in `tests/live/`. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools in `buildToolDefinitions()` in `src/mcp-server/tools/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.

The data belongs to UNHCR and is published under CC BY 4.0 and UNHCR's [Terms of Use for Datasets](https://www.unhcr.org/what-we-do/data-and-publications/data-and-statistics/terms-use-datasets). This project is independent of UNHCR and not endorsed by it.

The bundled flow snapshot adapts `data/flows.rda` from [refugees](https://cran.r-project.org/package=refugees), © UNHCR, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The generator converts the data to compressed JSON and maps the source’s unknown and stateless codes to `UNK` and `XXA`.
