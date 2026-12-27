---
name: denmark-legislation-guide
description: Use dklaw_* tools to trace a Danish citation to the right revision and provision, compare editions, check commencement and amendment evidence, or distinguish Retsinformation publication windows from change-feed coverage.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.2.0"
---

## Scope

Retsinformation is keyless and covers Danish legislation, administrative decisions, Folketing documents, and Ombudsman material within the publisher’s corpus. For Danish court judgments, use Domsdatabasen. A Retsinformation search can surface individual records classed as judgments.

## Identifiers

- Copy the canonical ELI from a resolved `dklaw_lookup_citation` result or a `dklaw_search_documents` hit. If the citation includes a § address, take the returned normalized provision address separately. For a bill, copy the complete `short_name` including the session and any split letter. A parliamentary year can span two sessions. When lookup returns candidates for `L 30 (2022-23)`, distinguish them by the session in the returned name.
- Obtain section, annex, and commencement selectors from `dklaw_get_document`. Use its provision outline for exact provision selectors when a label is ambiguous. `dklaw_get_provisions` also returns selectors when text needs paging or an address needs disambiguation.
- Use `dklaw_list_reference` for identifier and provision syntax or to resolve a ministry, publication medium, or document type. Resolve numeric ministry IDs through the ministry vocabulary.

## Gates

- Pin the cited revision for quotations and historical research. `dklaw_get_document` defaults to `as_given`, while `dklaw_get_provisions` defaults to `current`. Use the returned canonical ELI and `as_given` when following an outline or quoting a particular edition.
- Read `editorial_notes` before quoting a provision or reporting a miss. The publisher sometimes explains an omission or supplies corrected wording there. Quote the printed text and the note separately. A historical date alone does not establish repeal.
- Before stating the law applicable on a date, inspect the relevant text, its commencement provisions, and any later amendments that affect the provision. `current` follows verified consolidation links. Pending amendments identify later links to investigate. Read the amending text and any linked commencement instruments for effective dates and transitional rules.
- Check the returned coverage and notices before reporting that a version, relation, publication, or change is absent. A partial graph or feed window limits the conclusion to the source data returned. A legacy body supports reading the publisher’s text, with exact provision addressing unavailable.

## Core chain

Resolve a dated citation, or an Ombudsman citation such as `FOU nr 2026.2`, with `dklaw_lookup_citation`. For a subject search, use Danish terms in `dklaw_search_documents`. Spaces match any term. In ordinary search, join terms with `AND` to narrow the search. With `title` or `bill_status`, use one word or one double-quoted phrase per field. To find pending introduced bills, pair `bill_status: "pending"` with `document_types: ["lsfl"]`. A parliamentary status alone also matches other business. Use the exact popular title path when you know the publisher’s name. If several documents share that title, search by the exact title and select the type and date that fit. Include historical results when trying to recover an older edition.

For a known provision, send its address to `dklaw_get_provisions` on the intended revision. A `pkt.` qualifier selects the containing unit. Read the sentence in context before quoting it. For an ambiguous chapter, annex, or other part, get the outline and copy the selector for the matching heading. For an oversized result, send a part label from its outline back as an address, or read its returned selector in pages. Read an amending act by `§ N` and `§ N, nr. M`. Continue with the returned selector, canonical ELI, `as_given`, and next offset. If the selector changes, fetch a fresh outline or first body page before resuming. For legacy HTML, search or page the body.

## Workflows

- **Locate wording.** Use `find` on the selected revision. Its page offset counts matching parts. To read a hit, drop `find`, copy the row’s selector and offset, and pin the canonical ELI with `as_given`. That offset counts code points within the selector. An excerpt can start mid-sentence.
- **Compare editions.** Pass the newer consolidation’s ELI to `dklaw_compare_versions`. Check the returned base before using the index. For a longer interval, choose an earlier edition from `dklaw_list_versions` as `base`. A removed section may have moved to a new number. Use the amending acts to establish the reason and effective date.
- **Trace amendments or parliamentary history.** Use `dklaw_list_versions` for a principal act or consolidation. If it returns targets for an amending act, select the affected principal instrument and trace that chain. When an amendment lists several paragraphs, send each address separately on the amending act. Use `dklaw_get_relations` for linked commencement instruments and subordinate rules. If typed grouping is partial, inspect the available `basis_for` links and verify the target’s role from its metadata and text. For a bill, request parliamentary history in `dklaw_get_document`, with `outline: "none"` when the outline is not needed, and follow the source links for its individual steps.
- **Track a date window.** Use the published mode of `dklaw_track_changes` for Copenhagen publication dates. To monitor one ministry over a closed window, supply its name or vocabulary ID on each page. The changed mode reports each document’s latest change within the available feed snapshot. A harvest fallback reports by window end. Check the date basis, covered dates and reason filters before comparing totals or treating an empty page as evidence of no change.
