# denmark-legislation-mcp-server - Directory Structure

Generated on: 2026-12-27 16:18:46

```text
denmark-legislation-mcp-server/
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
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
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
│   └── tool-defs-analysis/
│       └── SKILL.md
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
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── denmark-legislation-guide/
│       └── SKILL.md
├── src/
│   ├── mcp-server/
│   │   └── tools/
│   │       └── definitions/
│   │           ├── compare-versions.tool.ts
│   │           ├── get-document.tool.ts
│   │           ├── get-provisions.tool.ts
│   │           ├── get-relations.tool.ts
│   │           ├── list-reference.tool.ts
│   │           ├── list-versions.tool.ts
│   │           ├── lookup-citation.tool.ts
│   │           ├── search-documents.tool.ts
│   │           └── track-changes.tool.ts
│   ├── services/
│   │   ├── changes/
│   │   │   ├── change-feed.ts
│   │   │   └── publications.ts
│   │   ├── document/
│   │   │   ├── document-metadata.ts
│   │   │   ├── document-result.ts
│   │   │   └── load-document-text.ts
│   │   ├── document-text/
│   │   │   ├── compare-versions.ts
│   │   │   ├── content-tree.ts
│   │   │   ├── document-text-service.ts
│   │   │   ├── find-text.ts
│   │   │   ├── inline-text.ts
│   │   │   ├── legacy-html.ts
│   │   │   ├── lex-dania.ts
│   │   │   └── provision-address.ts
│   │   ├── eli/
│   │   │   ├── calendar.ts
│   │   │   ├── consolidation-lineage.ts
│   │   │   ├── document-summary.ts
│   │   │   ├── identifier.ts
│   │   │   ├── metadata-text.ts
│   │   │   ├── metadata.ts
│   │   │   ├── number-search.ts
│   │   │   ├── resolve.ts
│   │   │   └── xml.ts
│   │   ├── graph/
│   │   │   ├── graph-page.ts
│   │   │   ├── relations.ts
│   │   │   ├── version-fallback.ts
│   │   │   ├── versions.ts
│   │   │   ├── website-references.ts
│   │   │   └── website-timeline.ts
│   │   ├── reference/
│   │   │   ├── change-reasons.ts
│   │   │   ├── document-types.ts
│   │   │   ├── match-names.ts
│   │   │   ├── media.ts
│   │   │   ├── ministries.ts
│   │   │   └── reference.ts
│   │   ├── retsinformation-http/
│   │   │   ├── public-dns.ts
│   │   │   └── source.ts
│   │   └── website/
│   │       ├── advanced-search.ts
│   │       ├── document.ts
│   │       ├── search-filters.ts
│   │       ├── search-operators.ts
│   │       └── search.ts
│   └── index.ts
├── tests/
│   ├── discovery/
│   │   ├── advanced-search.test.ts
│   │   ├── changes.test.ts
│   │   ├── citation.test.ts
│   │   ├── http-fixture.ts
│   │   ├── optional-controls.test.ts
│   │   ├── running-citations.test.ts
│   │   ├── search-reference.test.ts
│   │   └── source.test.ts
│   ├── document-graph/
│   │   ├── address-unicode.test.ts
│   │   ├── compare-versions.test.ts
│   │   ├── document-context.test.ts
│   │   ├── document.test.ts
│   │   ├── eli-metadata.test.ts
│   │   ├── find.test.ts
│   │   ├── graph.test.ts
│   │   ├── provision-address.test.ts
│   │   ├── publisher-fixture.ts
│   │   └── rendering.test.ts
│   ├── smoke/
│   │   └── initialize.test.ts
│   ├── source-recovery/
│   │   └── validated-source.test.ts
│   └── dns-fixture.ts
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
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
