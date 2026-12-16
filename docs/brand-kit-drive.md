# Brand guide link and retired Drive updates

**Retired 13 Dec 2026.** The live brand guide is the Google Doc
[BRAND](https://docs.google.com/document/d/1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I/edit)
in Drive › GemsForge Templates. People and agents edit it directly. The old
`BRAND.md` is a superseded history copy.

Studio → Brand kit links to the live Doc. The kit can still download a generated
BRAND.md and brand book. Downloads use the saved kit and do not update the Doc.

## API behavior

The owner-only `GET /api/brand-kit/drive` returns the live Doc's title and URL
with `retired: true`. The retired `POST` returns 410 and the Doc link. It makes
no Google request and needs no Drive service-account credentials.

## Legacy access

The old `GOOGLE_DRIVE_SERVICE_ACCOUNT` Worker secret is no longer read.
An owner may review and remove that secret and the old service-account key
after confirming no other service uses them. This repository performs no
credential changes. The previous setup instructions remain in Git history.
