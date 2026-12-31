# Short links with their own preview card

**Purpose:** `https://www.gemsforge.com/go/<name>` shows a GemsForge title and picture in Messages and email previews, then opens the page it stands for (#610).

**Decided:** 31 Dec 2026, owner, in chat. The preview of a guide link in Messages was a blank template from the guide's host, so the owner asked for a gemsforge.com link instead.

## Rules

- **Destinations stay private:** this repository is public, so a link's address, title and client live only in the environment's private R2 bucket, never in code, tests or docs.
- **Only `https`:** a record with another kind of address, or without a title, answers 404.
- **A page, not a redirect:** Messages follows server redirects and would show the destination's card. It reads this page's tags and doesn't run its script ([Apple TN3156](https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages)).
- **Anyone with the link can open it:** `/go/` pages are left out of search results, but they aren't password protected.

## The record

**Where:** `short-links/<name>.json` in the bucket. Names use lowercase letters, numbers and single hyphens, 60 characters at most.

| Field | What it is |
|---|---|
| **url** | The `https` address to open (required) |
| **title** | The preview's title (required) |
| **description** | One short sentence |
| **image** | A 1200 × 630 file under `/assets/social/`. Left out: `link-card.jpg`, the neutral GemsForge picture. For a guide: `guide-card.jpg` |
| **imageAlt** | What the picture shows |

**Example:** `short-links/sample-guide.json`

```json
{
  "url": "https://example.com/sample-guide",
  "title": "Your guide to your new website",
  "description": "Pictures and short steps.",
  "image": "/assets/social/guide-card.jpg",
  "imageAlt": "A laptop and a phone with numbered steps"
}
```

## How it connects

```mermaid
flowchart LR
  A[Someone opens or texts /go/name] --> B[Worker reads the record in R2]
  B --> C[Page with preview tags]
  C --> D[Messages shows the card]
  C --> E[Browser opens the destination]
```

- **Code:** `lib/short-links-server.ts`, called from `build/sites-worker.ts`. It reaches the live site through a release.
- **Records:** staging and production have separate buckets. Saving a production record needs the owner's yes; it works at once, with no release. There is no Studio screen for it yet.
