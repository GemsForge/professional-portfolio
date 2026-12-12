# Flowchart images for documents

**Purpose:** `public/charts/` serves flowchart images for the owner's Google Docs at unlisted links, `https://www.gemsforge.com/charts/<id>.png` (story #347).

**Decided:** 12 Dec 2026, owner decision card "Choose how flowchart images get into your Google Docs", option "Unlisted link on your Worker". The rule lives in GemsForge/platform `standards/scannability.md` §3.

## Rules

- **Unguessable names:** every file is a 24-character random hex id plus `.png` (`node -e "console.log(require('crypto').randomBytes(12).toString('hex'))"`). `tests/charts.test.mjs` enforces it.
- **No listing:** no index file, no page links to the folder, and `robots.txt` disallows `/charts/`.
- **Never in a chart:** secrets, account ids, client data or personal details. Anyone holding the exact link can see the image.
- **Source kept:** the Mermaid source sits beside the image in Notion or the repo it describes, so the chart can be edited and re-rendered.

## How to add a chart

```mermaid
flowchart LR
  A[Write the Mermaid source] --> B[Render to PNG with mermaid-cli]
  B --> C[Save as public/charts/&lt;random id&gt;.png]
  C --> D[Story PR to staging]
  D --> E[Release to production]
  E --> F[Insert the image URL in the Google Doc]
```

1. **Render:** `npx -p @mermaid-js/mermaid-cli mmdc -i chart.mmd -o chart.png -s 2 -b white` with the brand theme (lines `#365e3c`, fills `#e3ede4`, text `#1f2a22`).
2. **Ship:** commit the PNG in a story PR. It is served once the release reaches production.
3. **Insert:** add the image to the Google Doc from its URL. Docs copies the image in once, so later changes to the file don't change the doc.

## How it connects

- **Trigger:** a request for `/charts/<id>.png`.
- **Reads:** the static file from the Worker's assets (copied from `public/` at build).
- **Writes:** nothing.
- **Live copy:** the deployed portfolio Worker. Merging to `staging` reaches the staging site only; production needs the owner-approved release PR into `master`.
