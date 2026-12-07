# Spike #154: client build pricing and care plan model

**Status:** Recommendation for owner review. Not legal, tax, or financial advice. A real client agreement needs a reviewed template or a local professional.
**Time box:** 1 working session (2026-12-07).
**Decision needed:** a go or no-go recorded on #154.

## Recommendation in one paragraph

Sell each client site as a **fixed-scope build** with a **60-day defect warranty** that is always free. Then offer an **optional, month-to-month care plan** in three tiers, priced for small static and Cloudflare-hosted sites. Hosting-only sites get a cheaper **Hosting & checks** option instead of a plan; that option is provisional until hosting ownership is decided (see "Still unknown"). Every client gets the full handoff kit at launch, whether or not they buy a plan, so they're never locked in. Don't publish prices on the portfolio yet. Add a short "Client builds" offer section next to #153's products once the first client has been delivered under these terms.

## 1. Warranty: defects vs. new work

**Recommendation: 60 days from launch, free, for defects only.**

- 30 days is the most common default in published vendor terms. Longer terms (2–3 months) exist.
- 60 days covers a full billing cycle and a first round of real use. It costs little on small, static, test-covered sites.

| It's a **defect** (fixed free in warranty) | It's a **change request** (quoted or plan hours) |
|---|---|
| Something in the signed-off scope doesn't work as agreed in a supported browser | New pages, sections, features, or integrations |
| A broken link, form, or layout bug the build introduced | Copy, image, or design changes after sign-off |
| An accessibility failure against the agreed WCAG 2.1 AA target | Problems caused by client or third-party edits, plugins, or content entry |
| A deploy or config error in what I set up | Third-party service outages or API changes after launch |
| | Browser or device support beyond the agreed list |

Rules:
- Report defects in writing during the 60 days.
- After 60 days, fixes come out of plan hours or are quoted, except for the shipped-defect case in the next rule.
- Exception: a defect I shipped is still fixed free after the warranty, but only when it's clearly my error in the agreed scope (not a change request, third-party change, or client edit). This keeps the ethical promise in the user outcome.
- Severity sets the response time (see section 5), not the price.

## 2. Care plan tiers

| | **Hosting & checks** (provisional) | **Basic care** | **Standard care** | **Growth care** |
|---|---|---|---|---|
| For | Brochure sites that rarely change | Small sites with occasional edits | Active small businesses | Sites that keep growing |
| Hosting, domain and SSL renewal, uptime check | ✓ | ✓ | ✓ | ✓ |
| Monthly dependency and security updates, backup check | — | ✓ | ✓ | ✓ |
| Work report (see section 5) | Quarterly | Monthly | Monthly | Monthly |
| Included hours (edits, small fixes) | 0 | 1 hr | 3 hrs | 6 hrs |
| Accessibility and performance check | — | Yearly | Quarterly | Monthly |
| Small feature work (counts against hours) | — | — | ✓ | ✓ |
| Strategy or analytics review call | — | — | — | Monthly, 30 min |
| Rough price / month | $15–30 | $50–90 | $150–250 | $300–500 |

**Hosting & checks is provisional.** It assumes I host the site in my Cloudflare account. Section 4 and "Still unknown" leave open whether clients own their hosting from day one. If they do, this tier becomes a checks-only option (uptime check and renewal reminders, no hosting) and its scope and price need revisiting.

**Billed separately in every tier:**
- new features beyond the included hours (quoted, or at the hourly rate)
- redesigns
- third-party licences and paid services
- emergency work outside business hours
- content writing

**Pricing basis:** Published 2026 care-plan pricing for small business sites mostly falls between about $50 and $250 a month. Entry plans start as low as $29–49, and ecommerce runs higher. These sources are agency and vendor rates, often for WordPress. Static and Cloudflare-hosted sites need less upkeep, so the ranges above sit at or below the market middle. Hosting cost is passed through at cost plus a small margin. Set the hourly rate for extra work before quoting.

**Unused hours: they expire monthly, with no rollover.** Rollover builds up a liability that later lands as a surprise block of work. Instead, if hours are unused for 3 months in a row, suggest a lower tier. That's the honest version of the same benefit.

## 3. Pricing the build

**Model:** fixed price per agreed scope, 50% up front and 50% at launch.
- Scope changes go through a written change request with a quote before any work.
- Base the price on pages, integrations, and content readiness, not on hours shown to the client.

**Unknown:** local market rates for a one-person studio. Benchmark them against 3–5 local or remote competitors before the first quote (see follow-ups).

## 4. Ownership and handoff checklist

Every client gets all of this at launch, plan or no plan:

- [ ] Domain registered in the **client's** name and account; I'm added as a delegate only.
- [ ] Hosting and DNS accounts owned by the client, or a documented transfer path if I host on their behalf.
- [ ] All credentials handed over through a password manager share, never by email or chat.
- [ ] Source repository transferred to the client, or a full export (code, content, assets) as a zip.
- [ ] A one-page **site guide**: how to edit content, where things live, who to call, and renewal dates.
- [ ] Analytics and form destinations owned by the client.
- [ ] A list of third-party services, with costs and renewal dates.
- [ ] Final accessibility and performance check results, with the browser and device list.
- [ ] The warranty start and end dates, in writing.

## 5. Terms

- **Cancellation:** month to month, 30 days' notice, no minimum term. A short first term isn't needed when the handoff kit already prevents lock-in. On cancellation, if I host the site, hosting moves to the client's account within 30 days.
- **Response times (business days, no 24/7 promise):**

  | Severity | Example | Response |
  |---|---|---|
  | Site down or forms broken | Outage, broken checkout or contact form | Same business day |
  | Important | Visible bug on a key page | 2 business days |
  | Routine | Edits, small changes | Within 5 business days, scheduled |

  This avoids overpromising, one of #154's risks.
- **Work report** (monthly for care plans; quarterly for Hosting & checks, covering uptime and renewals only):
  - updates applied
  - uptime
  - work done against hours
  - hours left (they expire)
  - anything that needs a decision
- **Payment:** monthly in advance by invoice or card; work pauses after 14 days overdue.

## 6. Fit: when not to sell a plan

Sell only **Hosting & checks** (provisional; see section 2) when all of these are true:
- the site has 5 pages or fewer
- it's static
- it has no CMS or forms beyond one contact form
- the client expects fewer than about 4 edits a year

Quote edits per request instead. Selling such a client a monthly plan would charge them for upkeep that doesn't exist, which is against the user outcome.

## 7. Portfolio tie-in

**Yes, later.** Once the first client site is live under these terms:
- add a "Client builds" offer next to #153's Shipped & Selling section
- show the process and what's included (warranty, handoff kit, optional care), but **not prices**, until rates are benchmarked and the owner approves them

This spike publishes nothing.

## Client agreement outline (for a reviewed template)

1. Parties, project summary, and signed-off scope (attached)
2. Timeline, client responsibilities (content, feedback, access), and delays
3. Price, payment schedule, and change requests
4. Acceptance and launch
5. Warranty (section 1 wording)
6. Ownership and IP: the client owns the deliverables on final payment; I keep reusable tools and libraries under a licence
7. Handoff (section 4)
8. Optional care plan: tier, hours, response times, cancellation
9. Confidentiality, limitation of liability, termination
10. Governing law (needs local review)

## Proposed follow-up stories

1. **Benchmark local build and care rates** (research, 1 session): finalize the price ranges and hourly rate.
2. **Get a reviewed client agreement template** (owner task; needs a legal or template source): turn the outline into a usable contract.
3. **Create the handoff kit templates** (docs): a site guide template and handoff checklist in the Owner Workshop (#166).
4. **Add a Client builds offer to the portfolio** (ui, after the first delivery): depends on #153 and on follow-up 1.
5. **Monthly care report template** (docs/ui): could later feed the owner dashboard (#171).

## Still unknown at the time box

- Local market rates and the owner's target hourly rate.
- Tax treatment of recurring plans and whether sales tax applies (needs a professional).
- Whether to host client sites in the owner's Cloudflare account or require client-owned accounts from day one. The Hosting & checks tier depends on this answer.
- Insurance (professional liability) needs.

## Sources

Vendor and agency pages, used as market signals only:
- [Seahawk Media: WordPress care plans pricing (2026)](https://seahawkmedia.com/wordpress/wordpress-website-care-plans-guide/)
- [Seahawk Media: monthly maintenance packages (2026)](https://seahawkmedia.com/wordpress/wordpress-maintenance-packages/)
- [Pantheon: what WordPress maintenance plans include and cost](https://pantheon.io/learning-center/wordpress/maintenance-plans)
- [WebFX: website maintenance pricing](https://www.webfx.com/web-development/pricing/website-maintenance)
- [Paper Leaf: why is my software warranty only 30 days?](https://paper-leaf.com/insights/software-warranty-guarantee/)
- [Highrise Digital: website warranty terms](https://highrisedigital.github.io/hd-service-terms/website-warranty.html)
- [Umbraco: bug fix warranty guidelines](https://umbraco.com/umbraco-cms-pricing/bug-fix-warranty/)
