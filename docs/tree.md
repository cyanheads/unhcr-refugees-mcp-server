# unhcr-refugees-mcp-server - Directory Structure

Generated on: 2026-12-30 07:15:58

```text
unhcr-refugees-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   └── template.md
├── data/
│   └── displacement-flows.json.gz
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-export/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-provider/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   ├── tool-defs-analysis/
│   │   └── SKILL.md
│   └── README.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── generate-displacement-flows.py
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── unhcr-refugees-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── dataframe-describe.tool.ts
│   │       │   ├── dataframe-drop.tool.ts
│   │       │   ├── dataframe-query.tool.ts
│   │       │   ├── get-asylum-applications.tool.ts
│   │       │   ├── get-asylum-decisions.tool.ts
│   │       │   ├── get-demographics.tool.ts
│   │       │   ├── get-displacement-flows.tool.ts
│   │       │   ├── get-population.tool.ts
│   │       │   ├── get-solutions.tool.ts
│   │       │   ├── index.ts
│   │       │   └── list-reference.tool.ts
│   │       └── shared/
│   │           ├── counts.ts
│   │           ├── inputs.ts
│   │           ├── markdown.ts
│   │           ├── outputs.ts
│   │           ├── query-output.ts
│   │           ├── results.ts
│   │           └── scope.ts
│   ├── services/
│   │   ├── canvas-bridge/
│   │   │   └── canvas-bridge.ts
│   │   └── unhcr/
│   │       ├── asylum-aggregate.ts
│   │       ├── codes.ts
│   │       ├── country-aliases.ts
│   │       ├── country-input.ts
│   │       ├── displacement-flows.ts
│   │       ├── displacement-release.json
│   │       ├── footnote-match.ts
│   │       ├── normalize.ts
│   │       ├── reporting-periods.ts
│   │       ├── response-cache.ts
│   │       ├── shared-load.ts
│   │       ├── types.ts
│   │       └── unhcr-api-service.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── fixtures/
│   │   └── unhcr.ts
│   ├── helpers/
│   │   ├── dataframes.ts
│   │   ├── fake-unhcr.ts
│   │   ├── results.ts
│   │   └── services.ts
│   ├── live/
│   │   └── upstream-behavior.test.ts
│   ├── scripts/
│   │   └── mcpb-agent-doc-entry.test.ts
│   ├── services/
│   │   ├── canvas-bridge/
│   │   │   └── canvas-bridge.test.ts
│   │   └── unhcr/
│   │       ├── asylum-aggregate.test.ts
│   │       ├── codes.test.ts
│   │       ├── country-aliases.test.ts
│   │       ├── country-input.test.ts
│   │       ├── footnote-match.test.ts
│   │       ├── normalize.test.ts
│   │       ├── response-cache.test.ts
│   │       └── unhcr-api-service.test.ts
│   ├── tools/
│   │   ├── country-filters.test.ts
│   │   ├── dataframe-describe.tool.test.ts
│   │   ├── dataframe-drop.tool.test.ts
│   │   ├── dataframe-query.tool.test.ts
│   │   ├── definitions.test.ts
│   │   ├── get-asylum-applications.tool.test.ts
│   │   ├── get-asylum-decisions.tool.test.ts
│   │   ├── get-demographics.tool.test.ts
│   │   ├── get-displacement-flows.tool.test.ts
│   │   ├── get-population.tool.test.ts
│   │   ├── get-solutions.tool.test.ts
│   │   ├── list-reference.tool.test.ts
│   │   ├── reference-resilience.test.ts
│   │   ├── reporting-periods.test.ts
│   │   ├── scalar-inputs.test.ts
│   │   ├── shared.test.ts
│   │   └── yearless-rows.test.ts
│   └── index.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
├── vitest.config.ts
└── vitest.live.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
