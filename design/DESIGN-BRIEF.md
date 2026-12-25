# Portfolio and Studio design brief

Read this whole file before designing any portfolio or Studio screen. It overrides default layout habits.

The choices here come from the owner reacting to side-by-side options (`design/picker-*.html`). Words in **bold** are shared vocabulary (see the glossary).

### Decided vs proposed

Only these are the owner's decisions:

| Area | Decision | Owner's words | Picker |
|---|---|---|---|
| Studio home layout | Studio opens on a **Today page**: header counts, then **Your day** (the day strip with times), then the **project stage board**. Tools stay in the side menu. | "I like the project board, especially the numbers stories at their stages with the different light indication. … I also like the your day section with the time." (16 Dec 2026) | `picker-studio-home-round1.html` (L2), `picker-studio-home-round2.html` (M1) |
| Day strip vs day rail | The home uses the **day strip** (`DayTimeline`); the **day rail** stays a library component (`DayRail`, GemsForge/ui#131). | "I like the day strip in place of the day rail, but I'd like to keep the day rail as a component." (16 Dec 2026) | `picker-studio-home-round2.html` (M1, M2) |
| Stage bars | **Never** show project stages as bars. | "I don't like the stage bars for the project. That doesn't really translate well for me." (16 Dec 2026) | `picker-studio-home-round2.html` (M3) |
| Studio frame | Studio uses the shared `AppShell` from `@gemsforge/ui` (sections variant) for its top bar, side menu and full screen, in Studio's forest colours. Supersedes "Keep Studio's menu" (decision card, 16 Dec 2026, #432). | "write a story to move Studio onto the shared frame" (25 Dec 2026, #539) | none |

Everything else in this brief is **proposed**. Treat proposals as defaults the owner may still change; never describe them as the owner's choice.

## 1. What [project] is
Purpose, audience, the main job people come to do.

## 2. Signature elements
The one or two things people should remember. How each one appears on every main screen.

## 3. Mood, in priority order
1.
2.
3.

## 4. Brand
Which theme this project uses: GemsForge brand, a product theme (for example Prism Garden, Gem Life), or a client identity. Product themes map the semantic tokens and never redefine the GemsForge brand layer.

## 5. Tokens
Colour, type, shape and space, motion. Reference token names from `@gemsforge/tokens` (`design/tokens.css`); list only this project's theme values here.

## 6. Layout principles

## 7. Do / Never
### Do
### Never (owner's decisions)
- Stage bars for project stages (16 Dec 2026; see the Decided table).
### Never (proposed)

## 8. References
- `design/picker-studio-home-round1.html` and `design/picker-studio-home-round2.html`: the Studio home pickers (16 Dec 2026), sample data only. Live copy: the "Studio home layout picker" artifact.
- Story: #459. Library parts: GemsForge/ui#131 (`DayRail`, `StageBoard`).

## 9. Glossary
