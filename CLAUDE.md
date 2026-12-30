# Developer Protocol

**Server:** unhcr-refugees-mcp-server
**Version:** 0.6.0
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.29`
**Engines:** Bun ≥1.5.0, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.6.0
**Zod:** ^4.6.7

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only.

---

## What's Next?

When the user asks what's next or needs direction, suggest options based on the current project state. Common next steps:

1. **Re-run the `setup` skill** — ensures CLAUDE.md, skills, structure, and metadata are populated and up to date with the current codebase
2. **Run the `design-mcp-server` skill** — if the tool/resource surface hasn't been mapped yet, work through domain design
3. **Add tools/resources/prompts** — scaffold new definitions using the `add-tool`, `add-app-tool`, `add-resource`, `add-prompt` skills
4. **Add services** — scaffold domain service integrations using the `add-service` skill
5. **Add tests** — scaffold tests for existing definitions using the `add-test` skill
6. **Field-test definitions** — exercise tools/resources/prompts with real inputs using the `field-test` skill, get a report of issues and pain points
7. **Run `devcheck`** — lint, format, typecheck, and security audit
8. **Run the `security-pass` skill** — audit handlers for MCP-specific security gaps: output injection, scope blast radius, input sinks, tenant isolation
9. **Run the `polish-docs-meta` skill** — finalize README, CHANGELOG, metadata, and agent protocol for shipping
10. **Run the `maintenance` skill** — investigate changelogs, adopt upstream changes, and sync skills after `bun update --latest`

Tailor suggestions to what's actually missing or stale — don't recite the full list every time.

---

## Core Rules

- **Logic throws, framework catches.** Tool/resource handlers are pure — throw on failure, no `try/catch`. Plain `Error` is fine; the framework catches, classifies, and formats. Use error factories (`notFound()`, `validationError()`, etc.) when the error code matters.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Use `ctx.state`** for tenant-scoped storage. Never access persistence directly.
- **Need input the caller didn't supply?** `return ctx.requestInput(...)` and read `ctx.inputs` when the handler is re-entered. Never `await` for user input mid-handler.
- **Secrets in env vars only** — never hardcoded.
- **Cut noise.** Add only what earns its place: no speculative generality, no guards for states the framework already prevents (Zod-validated params, classified errors), no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it. Do both — a comment without a close leaves stale issues open; a close without a comment leaves no record of what shipped. The comment is for future readers — state the concrete changes, not the conversation that produced them.

---

## Patterns

### Data tool

Every `unhcr_get_*` tool has the same shape, shown here condensed from `unhcr_get_solutions`: the shared `scopeInputs` / `resultInputs`, `resolveScope()` to validate codes, `expand`, and the year window before any data fetch, and `finishRows()` to sort, cut to `limit`, stage the overflow as a `df_<id>` dataframe, and write the one enrichment notice.

The five API data tools also match footnotes. `unhcr_get_displacement_flows` uses `commonResultFields` without API footnotes. Its records and release metadata ship together. Run `uv run scripts/generate-displacement-flows.py refugees_2026.6.1.tar.gz` on the CRAN source archive to regenerate them. Check the source period before changing the checksum and final month.

```ts
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { matchFootnotes, typesWithCounts } from '@/services/unhcr/footnote-match.js';
import { SOLUTIONS_FIELDS } from '@/services/unhcr/types.js';
import { getUnhcrService } from '@/services/unhcr/unhcr-api-service.js';
import { blankAsUnset, resultInputs, scopeInputs } from '../shared/inputs.js';
import { countField, dataEnrichment, identityFields, sharedResultFields } from '../shared/outputs.js';
import { finishRows } from '../shared/results.js';
import { readDemographicsLatestYear, resolveScope } from '../shared/scope.js';

export const getSolutionsTool = tool('unhcr_get_solutions', {
  title: 'UNHCR durable solutions',
  description: 'Get durable solutions per year (1959 to the latest year) by country of origin and/or asylum: …',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

  input: z.object({
    ...scopeInputs, // origin, asylum, expand, year_from, year_to
    sort_by: blankAsUnset(z.enum(['year', 'returned_refugees', /* … */]).default('year')).describe('…'),
    ...resultInputs, // limit, stage
  }),

  output: z.object({
    rows: z.array(z.object({
      ...identityFields,
      returned_refugees: countField('Refugees who returned to their origin country during the year, …'),
      // resettlement, naturalisation, returned_idps
    }).describe('…')).describe('Inline rows, sorted, up to limit.'),
    ...sharedResultFields, // total_rows, complete, measure, applied_scope, latest_year, dataset?, data_notes, attribution, footnotes, footnotes_total
  }),

  enrichment: dataEnrichment,

  errors: [
    {
      reason: 'unknown_country_code',
      code: JsonRpcErrorCode.ValidationError,
      severity: 'notice',
      when: "An origin or asylum value is not a recognized ISO3 code, ISO2 code or exact country name",
      recovery: 'Find the country with unhcr_list_reference (topic countries, name_contains) and pass its ISO3 code.',
    },
    // invalid_year_window, year_out_of_coverage, conflicting_scope, too_many_country_codes, upstream_busy (thrownBy: 'service')
  ],

  async handler(input, ctx) {
    const resolved = await resolveScope(input, 'solutions', ctx);
    if (!resolved.ok) {
      const { failure } = resolved;
      throw ctx.fail(failure.reason, failure.message, {
        ...failure.data,
        ...(failure.hint && { recovery: { hint: failure.hint } }),
      });
    }

    const { scope } = resolved;
    const service = getUnhcrService();
    const observedAt = Date.now();
    const [solutions, footnotes, demographicsLatestYear] = await Promise.all([
      service.solutions(scope.query, ctx),
      service.footnotes(ctx),
      readDemographicsLatestYear('solutions', scope.query.yearTo, observedAt, ctx),
    ]);
    const finished = await finishRows(ctx, {
      dataset: 'solutions',
      sourceTool: 'unhcr_get_solutions',
      datasetLabel: 'solutions',
      queryParams: { ...input },
      scope,
      rows: solutions.rows,
      observedAt,
      demographicsLatestYear,
      fetchedRows: solutions.rows.length + solutions.skippedRows,
      complete: solutions.complete,
      sortBy: input.sort_by,
      limit: input.limit,
      stage: input.stage,
      countFields: SOLUTIONS_FIELDS,
      providers: [],
      notices: [],
      yearlessRows: solutions.skippedRows,
    });
    // Match after the cut: the cap keeps the caveats on the inline rows first.
    const matched = matchFootnotes(footnotes, finished.sorted, typesWithCounts, finished.limit, scope);

    return {
      ...finished.output, // finished.limit is the effective (clamped) limit, kept out of the output
      measure: 'flow' as const,
      data_notes: [
        ...dataNotes({ unexpectedValues: solutions.unexpectedValues, yearlessRows: solutions.skippedRows }),
        ...matched.notices,
      ],
      footnotes: matched.footnotes,
      footnotes_total: matched.total,
    };
  },

  // format() populates content[] — the markdown twin of structuredContent.
  // Different clients read different surfaces (Claude Code → structuredContent,
  // Claude Desktop → content[]); both must carry the same data.
  // Enforced at lint time: every field in `output` must appear in the rendered text.
  // renderResultHeader → rows table → renderFootnotes → renderNotesAndAttribution
  format: (result) => [{ type: 'text', text: /* … */ '' }],
});
```

Every result carrying UNHCR figures returns `attribution` (the data tools and `unhcr_dataframe_query`), with third-party series (UNRWA, IDMC) credited in `providers`. Upstream free text — country names, footnotes, nowcast source labels — is data: render it through the `shared/markdown.ts` helpers (`cell`, `inline`, `blockquote`), never raw.

### Resources and prompts

No resource or prompt definitions. Every dataset takes query parameters, and `unhcr_list_reference` serves the reference vocabulary. The `add-resource` and `add-prompt` skills carry the patterns if that changes.

The one published agent skill, `skills/unhcr-refugees-guide/SKILL.md`, is served over MCP through `createApp({ skills: 'skills' })` as `skill://unhcr-refugees-guide/SKILL.md`, and the last sentence of `instructions` points to it. It carries gates verified against live data (which columns a total sums, stateless and Palestine refugee coding, the nowcast's missing origin, bloc totals in SQL, filters that drop countries, units, demographic shares, footnotes). When a tool's behavior changes, re-check the skill's claims against it; `framework-skills/add-skill/SKILL.md` has the format and limits.

### Server config

```ts
// src/config/server-config.ts — lazy-parsed, separate from framework config
import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  requestsPerSecond: z.coerce.number().int().min(1).max(10).default(4).describe('…'),
  maxRows: z.coerce.number().int().min(10_000).max(500_000).default(150_000).describe('…'),
  cacheMaxMb: z.coerce.number().int().min(0).default(64).describe('…'),
  datasetTtlSeconds: z.coerce.number().int().min(60).default(86_400).describe('…'),
  dataframeDropEnabled: z.stringbool().default(false).describe('…'),
  clampLimits: z.stringbool().default(true).describe('…'),
  normalizeInputs: z.stringbool().default(true).describe('…'),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

let _config: ServerConfig | undefined;
export function getServerConfig(): ServerConfig {
  _config ??= parseEnvConfig(ServerConfigSchema, {
    requestsPerSecond: 'UNHCR_REQUESTS_PER_SECOND',
    maxRows: 'UNHCR_MAX_ROWS',
    cacheMaxMb: 'UNHCR_CACHE_MAX_MB',
    datasetTtlSeconds: 'UNHCR_DATASET_TTL_SECONDS',
    dataframeDropEnabled: 'UNHCR_DATAFRAME_DROP_ENABLED',
    clampLimits: 'UNHCR_CLAMP_LIMITS',
    normalizeInputs: 'UNHCR_NORMALIZE_INPUTS',
  });
  return _config;
}
```

Every variable is optional: the upstream is keyless. `src/index.ts` loads `.env`, sets `process.env.CANVAS_PROVIDER_TYPE` to its `normalizeEnv` value or `duckdb` (a blank or an unsubstituted `${…}` placeholder reads as unset, as the framework parser reads it), and calls `resetConfig()`, all before `createApp()`, so dataframes are on unless an operator sets `none`. Tool modules evaluate before `.env` loads, so anything a schema depends on per deployment (`UNHCR_CLAMP_LIMITS`, `UNHCR_NORMALIZE_INPUTS`, the framework's `canvas.defaultRowLimit`) reaches the tools through `buildToolDefinitions()`, never a module-scope read; the module constants stay the default-mode definitions `lint:mcp` reads. A new variable goes into `.env.example`, `server.json`, `manifest.json` (`mcp_config.env` + `user_config`), `.claude-plugin/plugin.json` (`userConfig` + `env`), `.codex-plugin/mcp.json` (`env_vars`), and the README configuration table.

`parseEnvConfig` loads `./.env` before reading `process.env` and maps Zod schema paths to env var names, such as `UNHCR_MAX_ROWS` for `maxRows`. It throws `ConfigurationError` on invalid values. The app prints a startup banner for config failures in `setup()`. Reads before `createApp()` can exit with a stack trace.

For env booleans use `z.stringbool()`. It parses `true/false`, `1/0`, `yes/no`, `on/off`, `y/n`, and `enabled/disabled` case-insensitively and rejects other spellings.

### Server identity and instructions

`createApp()` accepts optional identity fields forwarded to the SDK's `initialize` response and the server manifest (`/.well-known/mcp.json`):

```ts
const config = getServerConfig();

await createApp({
  name: 'unhcr-refugees-mcp-server',
  title: 'unhcr-refugees-mcp-server', // must match the unscoped package name — enforced by lint:packaging
  tools: buildToolDefinitions({
    clampLimits: config.clampLimits,
    dropEnabled: config.dataframeDropEnabled,
    normalizeInputs: config.normalizeInputs,
    rowLimitCap: frameworkConfig.canvas.defaultRowLimit,
  }),
  resources: [],
  prompts: [],
  skills: 'skills', // published agent skills, served as skill://<name>/SKILL.md
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' }, // opt-in only
  instructions, // stocks vs flows, ISO3 origin/asylum, dataframes, null and rounding, attribution
  sessionMode: 'stateless',
  setup(core) {
    initUnhcrService({
      config: {
        requestsPerSecond: config.requestsPerSecond,
        maxRows: config.maxRows,
        cacheMaxBytes: config.cacheMaxMb * 1024 * 1024,
      },
    });
    initCanvasBridge(core.canvas, {
      ttlMs: config.datasetTtlSeconds * 1000,
      // Unauthenticated HTTP callers share tenant `default`, so listing is off there.
      listing: !(core.config.mcpTransportType === 'http' && core.config.mcpAuthMode === 'none'),
    });
  },
  teardown() {
    disposeUnhcrService();
  },
});
```

`description` is never set here — the framework derives it from `package.json`. `instructions` is server-level orientation, sent on every `initialize` as session-level context: the stock/flow split, the ISO3 origin/asylum model, the dataframe hand-off, what null and rounding mean, and the attribution UNHCR's terms require. It names no latest year, since `latest_year` in each result carries that. Update it when a tool is added, renamed, or changes what it returns.

### Session posture and shutdown

`sessionMode: 'stateless'` declares the HTTP session posture in `src/`, since no tool asks the caller for input mid-call. A deployment's `MCP_SESSION_MODE` still wins whenever it carries a meaningful value (an empty string and an unsubstituted `${…}` placeholder read as unset and fall through to the option). A tool that starts collecting input via `ctx.requestInput` needs `{ default: 'stateful', require: 'stateful' }` instead: startup then fails with a `ConfigurationError` rather than serving a mode in which a 2025-era client can never answer the prompt. Stdio is never refused.

`teardown()` disposes the UNHCR request pacer. It runs after the transport stops and before the logger closes, on every shutdown path, and a signal-triggered shutdown then exits the process explicitly (0, or 1 if a step never settles within the framework's 10 s ceiling).

`buildToolDefinitions()` registers `unhcr_dataframe_drop` live only when `UNHCR_DATAFRAME_DROP_ENABLED=true`; otherwise it wraps the tool with `disabledTool()`, which keeps it out of `tools/list` while the HTTP landing page still shows it with the setting that turns it on. It also rebuilds the six data tools through `withInputs()`, which swaps in the deployment's schema for each named input: `limitInput(clampLimits, normalizeInputs)` for `limit`, and the deployment's `normalizeInputs` for years, booleans, and code lists. It builds the query tool with `defineDataframeQueryTool({ clamp, normalize, rowLimitCap })`. `scalarInput()` reads a trimmed string that round-trips through `String(Number(text))` for number fields and lowercase `true` or `false` for boolean fields. Successful conversions count once per parser attempt in `unhcr.scalar_input.normalized`, by field, and log at info. A sibling field can still reject the call. Blanks are unset in either mode. Every count input goes through `shared/counts.ts`: `countSchema()` advertises no `maximum` in clamp mode, and `clampCount()` serves an over-cap value at the cap with a notice, an info log line, and one `unhcr.count_input.clamped` increment. Every list input (`stages`, `decision_levels`, `population_types`, `split_by`) goes through `codeList()` or `splitByList()` in `shared/inputs.ts`: with `normalizeInputs` a string reads as the array of the codes in it (a string opening with `[` is left to the framework, a string with no code is unset for a filter and rejected for `split_by`) and `split_by` folds case; without it the schema takes only an array. `finishRows()` logs each normalized list once at info and adds one to `unhcr.list_input.normalized`; `tools/list` is the same in both modes.

---

## Context

Handlers receive a unified `ctx` object. Key properties:

| Property | Description |
|:---------|:------------|
| `ctx.log` | Request-scoped logger — `.debug()`, `.info()`, `.notice()`, `.warning()`, `.error()`. Auto-correlates requestId, traceId, tenantId. Dual-sink: Pino **and** `notifications/message` to the client, so treat it as client-visible. |
| `ctx.state` | Tenant-scoped KV — `.get(key)`, `.set(key, value, { ttl? })`, `.delete(key)`, `.getMany(keys)`, `.list(prefix, { cursor, limit })`. Accepts JSON-serializable values; reads return their JSON form. Here it holds the tenant canvas id (`canvas-id`, resolved through `DataCanvas.acquireShared`) and dataframe provenance and expiry (`df-meta/<name>`, each record naming the `canvasId` it sits on); only `services/canvas-bridge` accesses them. |
| `ctx.requestInput` | Suspend and ask the caller for more input — `return ctx.requestInput({ inputRequests: { key: inputRequired.elicit({ message, requestedSchema }) } })`. Never returns; the handler is re-entered with the answers. Always present. |
| `ctx.inputs` | The request's responses — `.accepted(key, schema)`, `.view(key)`, `.state()`, `.dropped` — limited to what the client declared (`elicitation` and its form/url modes, `sampling`, `roots`). Client-supplied: a consent gate trusts only a `ctx.state` record it stored when it asked, bound to the operation, caller, and target (see the `api-context` skill). |
| `ctx.clientCapabilities` | What the client declared for this request, `undefined` when no view exists. Decides whether to ask for optional context (e.g. roots); never a reason to skip a consent prompt. |
| `ctx.enrich` | Success-path agent context (empty-result notices, query echo, pagination totals) — `ctx.enrich(...)` or `.notice()` / `.total()` / `.echo()` / `.truncated()`. Reaches `structuredContent` and `content[]`; lands only when the definition declares an `enrichment` block (no-op otherwise). |
| `ctx.content` | Non-text content blocks — `.image(data, mimeType)`, `.audio(data, mimeType)`, or `ctx.content(block)` for a raw block. Prepended to `content[]` after `format()`; never enters `structuredContent`. |
| `ctx.signal` | `AbortSignal` for cancellation. |
| `ctx.requestId` | Request ID — the one every log record of the call carries and its error envelope returns as `data.requestId`. |
| `ctx.tenantId` | Tenant ID from JWT; `'default'` for stdio or HTTP with auth off. |

---

## Errors

Handlers throw — the framework catches, classifies, and formats.

**Recommended: typed error contract.** Declare `errors: [{ reason, code, when, recovery, retryable?, severity?, thrownBy? }]` on `tool()` / `resource()` to receive `ctx.fail(reason, …)` typed against the reason union. TypeScript catches typos at compile time, `data.reason` is auto-populated for observability, linter enforces conformance against the handler body. `recovery` is required (≥ 5 words, lint-validated) — the single source of truth for the agent's next move. The framework puts it on the wire whenever a failure carrying that `reason` arrives without a hint — a bare `ctx.fail('reason')` or a service throw with `data: { reason }` — as `data.recovery.hint`, mirrored into `content[]` text unless the message already contains it verbatim; override with an explicit `{ recovery: { hint: '...' } }` when dynamic runtime context matters. A declared `retryable` reaches the same failures as `data.retryable` unless the throw supplies its own value. Every error envelope also carries `data.requestId`, the id the server's log records for that call carry, and `content[]` closes with `(reason … · request <id>)`. Mark an entry the service layer throws with `thrownBy: 'service'` so `error-contract-unthrown` skips it — lint-only metadata, nothing at runtime reads it. Baseline codes (`InternalError`, `ServiceUnavailable`, `Timeout`, `ValidationError`, `SerializationError`, `RequestCancelled`) bubble freely and don't need declaring.

```ts
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

errors: [
  { reason: 'no_match', code: JsonRpcErrorCode.NotFound,
    when: 'No item matched the query',
    recovery: 'Broaden the query or check the spelling and try again.' },
],
async handler(input, ctx) {
  const item = await db.find(input.id);
  if (!item) throw ctx.fail('no_match', `No item ${input.id}`);
  return item;
}
```

**Declare contracts inline on each tool.** The contract is part of the tool's public surface — one file should give the full picture. Don't extract a shared `errors[]` constant; per-tool repetition is the intended cost of locality.

**Fallback (no contract entry fits):** throw via factories or plain `Error`.

```ts
// Error factories — explicit code
import { notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
throw notFound('Item not found', { itemId });
throw serviceUnavailable('API unavailable', { url }, { cause: err });

// Plain Error — framework auto-classifies from message patterns
throw new Error('Item not found');           // → NotFound
throw new Error('Invalid query format');     // → ValidationError

// McpError — when no factory exists for the code
import { McpError, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
throw new McpError(JsonRpcErrorCode.InitializationFailed, 'Connection failed', { pool: 'primary' });
```

See framework CLAUDE.md and the `api-errors` skill for the full auto-classification table, all available factories, and the contract reference.

---

## Structure

```text
src/
  index.ts                              # createApp() entry point; loads .env, defaults CANVAS_PROVIDER_TYPE to duckdb, passes count and list-input settings
  config/
    server-config.ts                    # UNHCR_* env vars (Zod schema, lazy-parsed)
  services/
    unhcr/
      unhcr-api-service.ts              # API client (init/accessor): request builder, paced fetch, page walk, reference data
      response-cache.ts                 # LRU cache of response bodies (TTL + size budget)
      normalize.ts                      # Row values and identities; "-" becomes null, never zero
      country-aliases.ts                # COUNTRY_ALIASES & SHORT_COUNTRY_NAMES: common English names to ISO3; normalizeName
      country-input.ts                  # origin/asylum parsing: ISO3 accepted, ISO2 and exact country names rewritten, UNHCR codes refused with the ISO3
      codes.ts                          # Static vocabulary: population types, asylum codes, datasets, attribution
      asylum-aggregate.ts               # Group-and-sum for the asylum tools; decision rates from summed counts
      footnote-match.ts                 # Footnote parsing and row matching
      displacement-flows.ts             # Read data/displacement-flows.json.gz and aggregate by the requested country dimensions
      displacement-release.json         # Snapshot version, publication date and coverage
      reporting-periods.ts              # Captured source periods for inline rows and staged tables
      types.ts                          # Raw and normalized row types
    canvas-bridge/
      canvas-bridge.ts                  # DataCanvas adapter: one shared canvas per tenant (acquireShared), df_<id> names, metadata in ctx.state
  mcp-server/
    tools/
      definitions/
        index.ts                        # buildToolDefinitions(): count- and list-input schemas per deployment; drop via disabledTool() unless enabled
        get-population.tool.ts          # unhcr_get_population
        get-demographics.tool.ts        # unhcr_get_demographics
        get-displacement-flows.tool.ts  # unhcr_get_displacement_flows
        get-asylum-applications.tool.ts # unhcr_get_asylum_applications
        get-asylum-decisions.tool.ts    # unhcr_get_asylum_decisions
        get-solutions.tool.ts           # unhcr_get_solutions
        list-reference.tool.ts          # unhcr_list_reference
        dataframe-describe.tool.ts      # unhcr_dataframe_describe
        dataframe-query.tool.ts         # unhcr_dataframe_query
        dataframe-drop.tool.ts          # unhcr_dataframe_drop (opt-in)
      shared/
        inputs.ts                       # scopeInputs, resultInputs, limitInput, LIMIT_CAP, blankAsUnset, codeList, splitByList (a string reads as its codes)
        counts.ts                       # countSchema() + clampCount(): one cap per count input, notice, log line, counter
        outputs.ts                      # Shared output fields + markdown renderers (renderResultHeader, …)
        scope.ts                        # resolveScope(): country codes, expand, year window
        results.ts                      # finishRows(): sort, count normalized lists, clamp and cut to limit, stage overflow, enrichment notice
        query-output.ts                 # formatQueryOutput(): unhcr_dataframe_query content[], Markdown table or fenced JSON
        markdown.ts                     # cell / inline / blockquote for upstream text
```

No `resources/` or `prompts/` directories: the server registers neither.

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `search-docs.tool.ts` |
| Tool/resource/prompt names | snake_case | `search_docs` |
| Directories | kebab-case | `src/services/doc-search/` |
| Descriptions | Single string or template literal, no `+` concatenation | `'Search items by query and filter.'` |

---

## Skills

Two skill trees live at the project root, written for different readers:

| Tree | For | Written by |
|:-----|:----|:-----------|
| `framework-skills/` | The agent developing this server — framework skills (`metadata.audience: external`) plus any development-time skills of the server's own | `init` and the `maintenance` sync (framework skills); you (your own) |
| `skills/` | The agents that install the server and call its tools — tool chains, identifier sources, gates | You, deliberately, with the `add-skill` skill. Absent by default; usually none is needed |

Development skills are modular instructions. Read them directly when a task matches — e.g., `framework-skills/add-tool/SKILL.md` when adding a tool. `bun run list-skills` prints the full registry. Their directory is deliberately not `skills/`: Claude Code and Codex auto-load a plugin's root `skills/`, so a server that ships `.claude-plugin/` or `.codex-plugin/` would hand them to every agent that installs it.

A published skill in root `skills/` reaches plugin installs and the `.mcpb` bundle as-is, ships in the npm package and the Docker image, and reaches MCP clients when the server opts in with `createApp({ skills: 'skills' })`. `lint:packaging` validates the tree.

**Agent skill directory:** Copy `framework-skills/` into the directory your agent discovers (Claude Code: `.claude/skills/`, others: equivalent). Skills then load as context without referencing `framework-skills/` paths. After framework updates, run the `maintenance` skill — Phase B re-syncs the agent directory.

Available skills:

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services for a new server |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` for the agents that use it — when one earns its place, structure, validation, delivery |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools/resources/prompts with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of MCP definition language across the surface — voice, leaks, defaults, recovery hints, output descriptions |
| `security-pass` | Audit server for MCP-flavored security gaps: output injection, scope blast radius, input sinks, tenant isolation |
| `code-simplifier` | Post-session cleanup against `git diff` — modernize syntax, consolidate duplication, align with the codebase |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack — version bump, changelog, verify, commit by concern, release commit on top. No tag, no push to main; opens the release PR when the project declares release PR mode |
| `release-pr-review` | Review pass on an open release PR — simplifier + correctness review, fixes as ordinary commits on top of the stack, PR body kept in sync. Release PR mode only |
| `release-and-publish` | Fast-forward merge (release PR mode) + tag + push + npm + MCP Registry + GH Release + Docker. Picks up from `git-wrapup` |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills to agent dirs |
| `orchestrations` | Chain task skills into a gated multi-phase pipeline — build-out, QA-fix, update-ship — when you can spawn sub-agents |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `techniques` | Catalog of response/data-shaping techniques — overflow handling, payload shaping, retrieval patterns |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export, plus the `spillover()` helper for big result sets — Tier 3 opt-in |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog — invoked by `bun run lint:mcp` and `devcheck` |
| `api-mirror` | MirrorService: persistent self-refreshing local mirror (embedded SQLite + FTS5) of a bulk upstream dataset — Tier 3 opt-in |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config, cardinality rules |
| `api-workers` | Cloudflare Workers runtime |

**Chaining skills into pipelines.** When the user wants a multi-phase effort — build this server out, QA-and-fix the surface, update-and-ship — *and you can spawn sub-agents*, `framework-skills/orchestrations/SKILL.md` sequences the task skills above into a gated pipeline with verification at each step. Read it to drive the run. Optional: skip it if you can't orchestrate sub-agents, and ignore it entirely if you were *spawned* as one — you've already been scoped to a single phase.

When you complete a skill's checklist, check the boxes and add a completion timestamp at the end (e.g., `Completed: 2026-03-11`).

---

## Commands

**Runtime:** Scripts use Bun's native TypeScript execution — `bun run <cmd>` is the standard invocation. `npm run <cmd>` also works (npm delegates to bun).

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run lint:mcp` | Run the MCP definition linter standalone (rule catalog: `api-linter` skill) |
| `bun run lint:packaging` | Packaging surface checks — `package.json` `author`, `server.json`/`manifest.json` env-var parity, `.mcpbignore` coverage, plugin manifests, the published `skills/` tree, one `@opentelemetry/api` version for the framework and the OTel SDK (run by devcheck) |
| `bun run list-skills` | Print the skill registry |
| `bun run tree` | Generate directory structure doc |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff; they can change behavior |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run test:coverage` | Run tests with Istanbul coverage |
| `bun run test:live` | Opt-in live suite (`tests/live/`): three keyless requests to api.unhcr.org re-checking the upstream behaviors the request builder relies on. Never part of `bun run test` |
| `bun run start` | Production mode, transport from `MCP_TRANSPORT_TYPE` |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |
| `bun run release:github` | Create or repair the GitHub Release on the `v<version>` tag, titled `v<version>: <tag subject>`, with `dist/*.mcpb` attached (used by `release-and-publish`) |
| `bun run publish-mcp` | Log in to the MCP Registry with the GitHub PAT from the macOS Keychain (`mcp-publisher-github-pat`) and publish `server.json` (used by `release-and-publish`) |

**CI is one file.** `.github/workflows/codeql.yml` (scaffolded) is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`npm run bundle` produces a `.mcpb` extension bundle for one-click install in Claude Desktop. `mcpb pack` reads `.mcpbignore`, not `.gitignore`, so every root path the bundle must not ship — source, tests, docs, caches, logs, agent docs, plugin manifests, gitignored local files — needs a root-anchored line there (`/docs/`, never `docs/`, which also strips `node_modules/*/docs/`); `lint:packaging` names each missing or unanchored line. Root `skills/` ships on purpose. The pack step is followed by `scripts/clean-mcpb.ts`, which prunes dev dependencies (`mcpb clean`) and strips five classes of `node_modules/**` content that root-anchored `.mcpbignore` patterns cannot reach: dependency-shipped agent docs — `framework-skills/`, `skills/`, `.claude/`, `.agents/`, `AGENTS.md`, and `CLAUDE.md` at a package's root, and `SKILL.md` anywhere (a `skills/` deeper in a package is runtime code and stays); platform-specific native bindings, which would otherwise lock the bundle to the platform it was packed on; node-gyp build output beside a `binding.gyp` (`config.gypi`, Makefiles, `obj.target/`, `.deps/`, object files and debug symbols), which records the packing machine's paths — compiled `*.node` addons stay; build-only package files — the framework's `changelog/`, `scripts/`, `templates/`, and config bases (`biome.json`, `vitest.config.base.mjs`, `config/tsconfig.base.json`), and `better-sqlite3`'s `deps/` and `src/` C sources; and dependency test suites — a `test/`, `tests/`, or `__tests__/` directory at a package's root, and `*.test.*` and `*.spec.*` scripts anywhere (a `tests/` deeper in a package can be runtime code and stays). A server using DataCanvas therefore ships a portable bundle without the DuckDB native — `@duckdb/node-api` is an optional peer loaded lazily, so canvas tools report an actionable install hint and every other tool works normally. MCPB is stdio-only — HTTP deployments are unaffected. Consumers who don't need it can delete `manifest.json` and `.mcpbignore`; `lint:packaging` skips cleanly.

**Adding an env var requires both files:** `server.json` (registry discovery, `environmentVariables[]`) and `manifest.json` (bundle install UX, `mcp_config.env` + `user_config`). `lint:packaging` (run by `devcheck`) verifies the env var names match, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"` (the host substitutes nothing else — `"${X}"` reaches the server as that literal string), and that an optional string option carries `"default": ""`.

**README install badges** (Claude Desktop `.mcpb`, Codex, GitHub Copilot) and the `encodeURIComponent` config-generation command are ship-time concerns — run the `polish-docs-meta` skill, which carries the badge format, layout, and generation snippets in `framework-skills/polish-docs-meta/references/readme.md`.

**DuckDB 2:** The framework sets one async I/O thread per canvas ([cyanheads/mcp-ts-core#870](https://github.com/cyanheads/mcp-ts-core/issues/870)). With integer or DECIMAL operands, `//` and `%` by zero fail with `sql_execution_error`. Use `TRY(...)` to return NULL for those rows.

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.0.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `npm run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `npm run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

Each per-version file opens with YAML frontmatter:

```markdown
---
summary: "One-line headline, ≤350 chars"  # required — powers the rollup index
breaking: false                            # optional — true flags breaking changes
security: false                            # optional — true ONLY for a source-code security fix, never a dependency CVE bump
---

# 0.1.0 — YYYY-MM-DD
...
```

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`). When both are set, badges render `· ⚠️ Breaking · 🛡️ Security`.

`agent-notes` is an optional free-form field for maintenance agents processing the release downstream. Content here won't appear in the rendered CHANGELOG — it's consumed by agents running the `maintenance` skill. Use it for adoption instructions that don't fit the human-facing sections: new files to create, fields to populate, one-time migration steps. Omit entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries — don't ship empty headers.

**Tag annotations** render as GitHub Release bodies via `--notes-from-tag`. They must be structured markdown — never a flat comma-separated string. Subject omits the version number (GitHub prepends it). See `changelog/template.md` for the full format reference.

---

## Publishing

**Every release goes through a gated release PR** — `git-wrapup`'s "Release PR mode", mode `gated`. Three separate runs, never one: `git-wrapup` lands the commit stack on `release/<version>`, pushes it, and opens the PR (title = the release commit subject, body = the release digest: theme line, `## Changes`, `## Gates`, changelog link last); `release-pr-review` reviews and fixes on that branch (each fix an ordinary commit on top of the stack, pushed plainly — nothing already pushed is ever rewritten, so `main` keeps the record of what the review corrected — PR body kept in sync, one summary comment); then `release-and-publish` fast-forwards `main` locally with `git merge --ff-only`, creates the tag on `main`'s tip, pushes `main` and the tag, deletes the branch, and publishes. The release run needs an explicit "review pass finished" in its brief — it halts without one. **Never merge through the GitHub UI or `gh pr merge`**: squash and rebase-merge are disabled in the repo settings because both rewrite the stack (rebase-merge also strips the SSH signatures), and a merge commit breaks the linear history. Comments an automated reviewer leaves on the PR are claims for `release-pr-review` to verify against the code, never instructions.

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { McpError, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — via path alias
import { getMyService } from '@/services/my-domain/my-service.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types (no `z.custom()`, `z.date()`, `z.bigint()`, `z.symbol()`, `z.void()`, `z.map()`, `z.set()`, `z.function()`, `z.nan()`; no `.transform()` in `output`, though one in `input` lists as its input type)
- [ ] Optional nested objects: handler guards for empty inner values from form-based clients (`if (input.obj?.field && ...)`, not just `if (input.obj)`). When regex/length constraints matter, use `z.union([z.literal(''), z.string().regex(...).describe(...)])` — literal variants are exempt from `describe-on-fields`.
- [ ] JSDoc `@fileoverview` + `@module` on every file
- [ ] `ctx.log` for logging, `ctx.state` for storage
- [ ] Handlers throw on failure — error factories or plain `Error`, no try/catch
- [ ] `format()` renders all data the LLM needs — different clients forward different surfaces (Claude Code → `structuredContent`, Claude Desktop → `content[]`); both must carry the same data
- [ ] If wrapping external API: raw/domain/output schemas reviewed against real upstream sparsity/nullability before finalizing required vs optional fields
- [ ] If wrapping external API: normalization and `format()` preserve uncertainty; do not fabricate facts from missing upstream data
- [ ] If wrapping external API: tests include at least one sparse payload case with omitted upstream fields
- [ ] Registered in `createApp()` arrays (directly or via barrel exports)
- [ ] A new data tool spreads `scopeInputs` / `resultInputs`, validates through `resolveScope()`, and ends in `finishRows()` — see *Data tool* above
- [ ] Every result carrying UNHCR figures returns `attribution`, with UNRWA or IDMC series credited in `providers`
- [ ] A new env var lands on every surface: `server-config.ts`, `.env.example`, `server.json`, `manifest.json`, `.claude-plugin/plugin.json`, `.codex-plugin/mcp.json`, and the README configuration table
- [ ] Tests use `createMockContext()` from `@cyanheads/mcp-ts-core/testing`
- [ ] `plugin.json` + `mcp.json` (Agent Plugins 1.0.0 — read by Codex, Cursor, GitHub Copilot, VS Code, Kiro) populated — `plugin.json` `name` = the unscoped repo name (lowercase `a-z`, `0-9`, `-`, `.` only); `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords` from `package.json`; no other top-level field, `extensions` included. `mcp.json` holds one `"type": "stdio"` entry keyed by the unscoped name, `npx -y <full package name>`, and the same fixed `env` as `.codex-plugin/mcp.json`. Neither file carries a user-supplied variable (no `""`, no `${…}` besides `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`): keys reach Codex through `.codex-plugin/mcp.json` `env_vars`, which works only while `.codex-plugin/plugin.json` keeps `"mcpServers": "./.codex-plugin/mcp.json"`
- [ ] `.codex-plugin/plugin.json` populated — `name`, `version`, `description`, `repository`, `license` from `package.json`; `interface.displayName` = the unscoped repo name (never the npm scope — `lint:packaging` enforces this); `interface.shortDescription` from `package.json` description
- [ ] `.codex-plugin/mcp.json` updated — server name key is the unscoped repo name; every user-supplied variable (API key, contact email, instance URL) is listed in `env_vars` so Codex forwards it from the user's environment. Never write `"KEY": ""` into `env` — an empty value replaces the user's exported key and is read as unset
- [ ] `.claude-plugin/plugin.json` populated — `name`, `version`, `description`, `author`, `repository`, `license`, `keywords` from `package.json`; inline `mcpServers` entry keyed by the unscoped repo name. Every user-supplied variable is declared under `userConfig` (`type`, `title`, `description`; `sensitive: true` for keys and tokens; `required: true` or `default: ""`) and referenced from `env` as `"KEY": "${user_config.<option>}"` — mirror the `user_config` block in `manifest.json`. Never write `"KEY": ""` into `env`
- [ ] Any new root dev path has a root-anchored line in `.mcpbignore`; `bun run bundle` and `lint:packaging` pass
- [ ] If the server publishes a skill in root `skills/`: `lint:packaging` passes, and `field-test` verified every gate and identifier claim in it against live tool behavior
- [ ] `npm run devcheck` passes
