<div align="center">
  <h1>@cyanheads/denmark-legislation-mcp-server</h1>
  <p><b>Search Danish legislation in Retsinformation, resolve citations, read provisions, trace amendments via MCP. STDIO or Streamable HTTP.</b>
  <div>8 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.4.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/denmark-legislation-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/denmark-legislation-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/denmark-legislation-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/denmark-legislation-mcp-server/releases/latest/download/denmark-legislation-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22denmark-legislation-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fdenmark-legislation-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://denmark-legislation.caseyjhand.com/mcp](https://denmark-legislation.caseyjhand.com/mcp)

</div>

---

## Overview

Danish legislation, administrative decisions, Folketing documents, and Ombudsman opinions from Retsinformation, published by Civilstyrelsen. Search in Danish, resolve citations to European Legislation Identifiers (ELIs), read provisions and annexes, trace consolidations and amendments, and follow new publications and source changes. Runs as a stdio process, a local Streamable HTTP server, or the public hosted endpoint above, with no API key.

### Tools

| Tool | Description |
|:---|:---|
| `dklaw_search_documents` | Search by Danish terms, title, exact popular title, parliamentary status, ministry, document type, CELEX identifier, or date |
| `dklaw_get_provisions` | Find a phrase in one revision or read provisions, chapters, annexes, or paged body text by address or selector |
| `dklaw_get_document` | Fetch a document's metadata, source links, pending amendments, and outline with text selectors |
| `dklaw_list_versions` | Trace a law through its consolidations, or list an executive order's amendments |
| `dklaw_compare_versions` | Compare a consolidation with its predecessor or an earlier edition, with an index and before/after text |
| `dklaw_get_relations` | Follow amendment, consolidation, subordinate-rule, decision, Ombudsman, and commencement links |
| `dklaw_lookup_citation` | Resolve dated and number/year citations, bill references, Ombudsman citations, ELIs, accession numbers, and exact popular titles, up to 25 at a time |
| `dklaw_track_changes` | List new publications or source-reported changes over a date window |
| `dklaw_list_reference` | Look up document types, ministries, media, identifier and address syntax, status codes, change reasons, and coverage |

## Capability reference

### `dklaw_search_documents` <sub>tool</sub>

- Optional filters `query` (Danish terms), `title`, `bill_status`, `popular_title`, `ministry`, `document_types`, `classification`, `celex`, `year_from` / `year_to`, and `published_from`; `status` is `current` (default) or `all`, which adds historical records, and `order` is `relevance` (default) or `newest`
- `title` or `bill_status` selects advanced search. Each of `title` and `query` then accepts one word or one double-quoted phrase. A trailing `*` on a title word may give the same results as the word alone. For pending bills, combine `bill_status: "pending"` with `document_types: ["lsfl"]`. Without a type filter, other parliamentary documents can match. Other statuses are `passed`, `rejected`, `lapsed`, `withdrawn`, `split`, and `report`.
- Copy a result row’s type code into `document_types`, or use a routing code or Danish name. `BEK` includes ordinary, amending and commencement orders. `Lov` selects ordinary acts. Search and publication tracking match ministry and type names across differences in case, spacing, accents and common dash characters. Use the Danish letters `æ` and `ø` as written.
- Without `title` or `bill_status`, spaces between terms match any term. Use `AND` to require both terms, `-term` to exclude a word, or double quotes for a phrase. Typographic double quotes and guillemets such as `»behandling af persondata«` work too. See `search_syntax` for examples.
- Zero-based `page` continued via `next_page`, up to 100 rows per page (default 25). Retsinformation pages through only the first 10,000 matches, so narrow broad queries with filters or dates
- Rows carry canonical ELI links. `total` counts all matches, including those beyond the window. The last reachable page sets `next_page` to `null` and explains how to narrow a truncated search.

---

### `dklaw_get_provisions` <sub>tool</sub>

- `document` plus `version`, default `current`, which follows verified consolidation links to the terminal consolidation; `as_given` keeps the cited revision
- `find: "au pair"` locates a literal phrase, including inside compounds. Omit `provisions` and `selector`. `total` counts matching parts. Follow `next_offset` with the same phrase to page through `matches` (default 25, maximum 100). Each row gives an excerpt, occurrence count and selector. To read from the first occurrence, omit `find` and use that row’s `selector` and code-point `offset` on the same revision.
- Address mode: `provisions` such as `["§ 4, stk. 2, nr. 1", "Kapitel 3", "Bilag 1"]`, 10 per call with the rest returned in `remaining_provisions`. Malformed addresses return an `invalid_address` row with the original input and guidance. Labels copied from an outline are accepted (`§ 21 b.`, `Kapitel 3 a`, `Bilag A`, `§§ 166-167.`), and a section the publisher lists only inside a repealed range returns that range. Printed subsection numbers govern selection, including shared blocks like `Stk. 2-5.`. A pair joined by `og` covers just those members. A sentence reference such as `§ 12, stk. 1, 2. pkt.` returns the containing unit with a notice. In an amending act, `§ 1, nr. 3` names a numbered change. Valid addresses return `found`, `not_found`, or `outline` (a long or ambiguous match whose `parts` each carry a `selector`, and a `label` that is the address reading the part where one does, else a candidate's heading path or the source label); a legacy HTML document returns its body as one `legacy_text` page
- Selector mode: `selector` (default `body`) with `offset` and `limit` in Unicode code points (default 12,000). Continue with the returned selector, the canonical ELI as `document`, `version: "as_given"`, and `page.next_offset`; a selector from a changed revision fails as `selector_changed`
- Selectors use a compact revision digest. Older full-length selectors still work on unchanged trees. Refresh them if text normalization changed the revision. In XML and legacy HTML, exponents use `^` (for example `10^(-7)`), and image attachments use publisher URLs when the source identifies the image.

---

### `dklaw_get_document` <sub>tool</sub>

- `document` plus `version`, default `as_given` (the opposite of `dklaw_get_provisions`); `current` follows verified consolidation links. `include: ["bill_history"]` adds the parliamentary history and the publisher's historical cause
- Returns `metadata` (ELI `in_force`, CELEX, signatories, supersession), `pending_amendments`, `relation_counts`, source format `links`, and an `outline` of `kind` `lex_dania` (selectors for sections, annexes, commencement blocks, and the body), `legacy_text`, `unavailable`, or `none`. Request `outline: "none"` to omit it. For individual provision selectors, request `outline: "provisions"`, optionally with a returned `section_selector`; `section_selector`, `offset`, and `limit` apply only there. Keep the first unscoped page for its `outline.sections`. Scoped and continuation pages omit that field. Continue on the same document and revision with `next_offset`.
- `relation_counts` counts distinct ELI targets. The `ombudsman` group includes linked `/eli/fob/` records the website omits. `dklaw_get_relations` can also return website-only rows or several cited provisions for one target. If website references are unavailable, a notice explains that counts use the original ELI predicates.
- Both document and provision reads include `editorial_notes` when the publisher supplies them. Read those notes even on an address miss. A notice identifies historical text, and a verified successor is named when available. `pending_amendments[].paragraph` can list several amending sections. Read each separately on the amending document.

---

### `dklaw_compare_versions` <sub>tool</sub>

- Send `{"document":"/eli/lta/2024/12"}` to compare against the preceding consolidation. For a first consolidation the base can be the original act. To compare nonadjacent revisions, supply an earlier `base` from `dklaw_list_versions`. Both inputs are read as given and need comparable LexDania text.
- The first page includes an `index` of all changed, added and removed addresses. `counts` covers the whole comparison. Page through `differences` with `next_offset` (default 10, maximum 100). Changes in whitespace are ignored. Renumbering appears as removal and addition. Use `dklaw_get_relations` to identify amending acts.

---

### `dklaw_list_versions` <sub>tool</sub>

- `document`, with `offset` / `limit` (default 25, capped at 100). A law is traced to its terminal consolidation and its timeline listed newest first; an executive order lists its direct amendments; any other type returns `found: false` with `reason: "unsupported_document_type"`, listing any documents it amends as `candidates`
- Rows flag `is_current_consolidation` and `is_pending_amendment`. `coverage` gives the `source` and `completeness` (`exact` / `partial`); without the website timeline, the server rebuilds the chain from the ELI graph across calls and fails as `source_unavailable` until it finishes, so repeat the same call to resume

---

### `dklaw_get_relations` <sub>tool</sub>

- `document` read as supplied, without consolidation traversal. `relation` picks one of `changed_by`, `consolidated_by`, `consolidates`, `changes`, `subordinate`, `decision`, `ombudsman`, `basis_for`, `based_on`, `commences`, `commenced_by`, `shares_eu_implementation`, `publication_exemption_reference`, `shares_eu_reference`, `follows_up` or `followed_up_by`. Omit it for every group in that order. `offset` / `limit` default 25, capped at 100
- A decision or Ombudsman record’s `based_on` row includes `provisions` listing every § address the publisher’s legal-basis short name cites, including `jf.` cross-references and each listed subsection or number; a sentence qualifier (`pkt.`) is cut back to its subsection. Follow `followed_up_by` from an Ombudsman opinion, inspection case, or own-initiative inquiry to its follow-up, or `follows_up` to return.
- `status` `current` (default) keeps only current subordinate rules and `basis_for` links; `all` adds historical and unclassified ones. Rows carry `relation`, the amending `paragraph` where reported, and their `source`; `coverage.completeness` turns `partial` when a typed group can't be established, with `relation: "basis_for"` as the fallback

---

### `dklaw_lookup_citation` <sub>tool</sub>

- `citations`: ELI paths with or without the leading slash, Retsinformation URLs, accession numbers, number/year forms such as `LBK 289/2024`, bill references such as `2024/1 LSF 141`, `L 141 (2024-25)` or the split bill `1995/1 LSF 267 A`, dated citations such as `lov nr. 502 af 23. maj 2018 § 1`, `LBK nr 289 af 8-3-2024` or `VEJ nr 9538 af 02/07/2018`, Ombudsman citations such as `FOU nr 2026.2`, or exact popular titles. The first 25 resolve in order; the rest come back in `remaining_citations`
- Exact popular titles resolve current editions first. A title found only in historical records resolves to its edition or returns candidates if several match. Citation lookup also accepts `databeskyttelseslovens § 12` and `§ 12 i databeskyttelsesloven`. A parliamentary year can contain two sessions. Choose the intended ELI from `candidates` when the bill number is ambiguous.
- Each row keeps the cited revision, adds `current_consolidation` when a later consolidation exists, and normalizes a `§` address into `provision`. Misses carry `reason` (`not_found`, `ambiguous` with `candidates`, `invalid_identifier`, or an item-local `source_unavailable`) and `guidance`

---

### `dklaw_track_changes` <sub>tool</sub>

- `from` and `to` as inclusive Copenhagen dates (`YYYY-MM-DD`, ending no later than today), optional `medium`, and `offset` / `limit` (default 25, capped at 100)
- `kind: "published"` (default) lists new publications by publication date and accepts `ministry`, `classification`, and `document_types`; counts that drift while paging fail as `window_changed`, so restart at offset 0
- `kind: "changed"` reads the ELI Atom feed, which keeps only each document's latest change, and accepts `reasons` (default: content changes, metadata-and-content changes, and removals). Read `coverage` (`source`, `completeness`, `date_basis`) before trusting `total`; when the feed is down, recent days come from the daily harvest API with `date_basis: "harvest_window_end"`

---

### `dklaw_list_reference` <sub>tool</sub>

- One `topic`: `document_types`, `media`, `ministries`, `identifiers`, `provisions`, `status`, `change_reasons`, `search_syntax`, or `coverage`, answered offline
- Returns the topic's `entries` and the `source` URL they come from. `coverage` lists approximate corpus counts, the LexDania XML floor (publications after 2007-09-24), and the change-feed scope; Danish court case law lives in the separate Domsdatabasen corpus

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Retsinformation-specific:

- Reads ELI JSON-LD metadata, LexDania XML, website search, document, reference, and timeline data, the ELI Atom change feed, and the daily harvest API
- Requests go only to `www.retsinformation.dk` and `api.retsinformation.dk`, over a fixed set of routes, with redirects not followed and a public-DNS check before each read
- Shared pacing per process: two concurrent website reads, and one harvest request at a time at least 10 s apart. Each tool call runs under one 45 s deadline across its reads and retries
- LexDania XML becomes a content tree with digest-pinned selectors; documents without LexDania text fall back to the website's HTML body
- When the website timeline is unavailable, version chains are rebuilt from the ELI consolidation graph and reported with `partial` coverage

Agent-friendly output:

- Legal-status provenance: `current_text` carries the publisher's current/historical flag, kept separate from the ELI `in_force` term, and `pending_amendments` lists later amendments missing from the selected text, whose commencement clauses decide when they apply
- Coverage on every graph and window result: `coverage.source`, `completeness` (`exact` / `partial`), and notes naming each gap
- Per-item batch results: `dklaw_lookup_citation` and `dklaw_get_provisions` return one outcome per input and hand back the rest as `remaining_citations` / `remaining_provisions`; a document that doesn't resolve returns `found: false` with a typed `reason` and `guidance` instead of an error

**Kilde: Retsinformation (Civilstyrelsen).** Civilstyrelsen's [open data terms](https://www.retsinformation.dk/static/api.html) grant a free, unlimited right to reuse Retsinformation data, commercially or not; photographs and other separately protected works may be reproduced only together with the regulation they belong to. This server is independent of Civilstyrelsen and not endorsed by it.

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http denmark-legislation-mcp-server https://denmark-legislation.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add denmark-legislation-mcp-server -- npx -y @cyanheads/denmark-legislation-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "denmark-legislation-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/denmark-legislation-mcp-server"]
    }
  }
}
```

For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the common framework overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install**:

  ```sh
  git clone https://github.com/cyanheads/denmark-legislation-mcp-server.git
  cd denmark-legislation-mcp-server && bun install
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
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 127.0.0.1:3010:3010 ghcr.io/cyanheads/denmark-legislation-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/denmark-legislation-mcp-server`. It listens on all interfaces with auth off, so the command above publishes the port to loopback only. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/denmark-legislation-mcp-server:latest"]`. To build locally, `docker build -t denmark-legislation-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point; registers the nine tools. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). |
| `src/services/retsinformation-http` | Source reads: fixed hosts and routes, DNS check, pacing, retries, the shared call deadline, and caches. |
| `src/services/eli` | Identifier and citation parsing, ELI JSON-LD metadata, and consolidation traversal. |
| `src/services/website` | Website search and document adapters. |
| `src/services/document` | Document metadata, pending amendments, and text loading. |
| `src/services/document-text` | LexDania XML and legacy HTML parsing, provision addresses, and text selectors. |
| `src/services/graph` | Version timelines, relations, and the ELI-graph version fallback. |
| `src/services/changes` | Publication windows and the Atom and harvest change feeds. |
| `src/services/reference` | Offline vocabulary: document types, ministries, media, change reasons, and coverage. |
| `tests/` | Discovery, document and graph, source-recovery, and smoke tests. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools and resources in the `createApp()` arrays in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields
- Every Retsinformation read goes through `src/services/retsinformation-http/source.ts`, which owns the hosts, pacing, and cancellation

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
