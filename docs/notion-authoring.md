# Notion authoring for portfolio knowledge

**Purpose:** new and revised Notion pages about this repository follow the DevWiki visual authoring standard, so the development record is easy to scan and reuse (#169).

**Source of truth:** the "Notion authoring standard: visual, annotated, and easy to scan" section on the [DevWiki hub page](https://app.notion.com/p/41baeadaba7780d08be4c3906dfe34ce). This file only says when it applies and what to check. If the two disagree, the hub page wins.

## When to apply it

- **Always:** a new or revised page in Portfolio and Projects, the Portfolio Site Product Wiki, a DevWiki Reference Library article, or a cross-link between them.
- **Not:** historical progress entries you aren't otherwise changing. Don't reformat old pages just to match.
- **Claude Code:** load the `devwiki-authoring` skill first. **Codex and other tools:** read the hub section before writing.

**Example:** a story adds a Studio feature. Its Product Wiki entry gets a status callout, a short "How it works" section with one Mermaid flowchart of the real flow, and a link to the merged PR.

## Current vs planned

- **Rule:** every feature row, callout or diagram says whether it is **Live**, **On staging**, **Built, switched off** or **Planned**, and links the PR or issue that proves it.
- **Rule:** never draw a diagram step that isn't built without labelling it *planned*.

**Example:** "Inbox — **Built, switched off** · [#245](https://github.com/GemsForge/professional-portfolio/pull/245)".

## Pre-publish check

Run before delivering any page in scope:

- [ ] **Overview first:** a callout or 1–2 sentence lead says what it is and its status.
- [ ] **Structure:** short descriptive headings, one idea each; tables for comparisons, lists for steps; no prose block over about 60 words.
- [ ] **Visual where it helps:** a diagram, table or example when a sequence or relationship needs one, never decoration.
- [ ] **Status visible:** current and planned states are labelled in words, not colour alone.
- [ ] **Sources and access:** links resolve, facts match GitHub or Drive, images have alt text, no private data.

**Example:** a page that is one long progress list fails "Structure"; add a status table above it before publishing.
