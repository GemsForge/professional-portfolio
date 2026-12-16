# API integration register

The Studio dashboard's **Limits and access** panel includes a maintained
inventory of provider references and manually verified allowances (#408).
Open **Integration inventory** to inspect a provider or add an allowance.
Record the consuming app, connection method, environment and a short, fictional
or non-identifying account alias. Never enter credentials, emails or private IDs.

## Reading the panel

- Public reference values link to provider documentation. They describe
  published defaults for the stated connection and plan. They do not establish
  the owner's subscription or usage. Apps Script and Forms remain candidates,
  and API.Bible is optional.
- Add separate records for rate, volume, sending, storage and runtime quotas.
  Record the unit, time window, reset timezone and next reset when known.
  Verify the account allowance in its provider console or a trusted report.
  REST and MCP allowances must be recorded separately.
- Enter usage only when the measurement covers the same scope, unit and
  window as the allowance. The verification source and timestamps are saved
  with the record. Unknown usage stays unknown. A reading becomes stale after
  its window or reset, and stale readings do not trigger warnings.
- Use the same shared allowance alias for records drawing from one pool.
  Shared records must have identical units, windows, limits and readings.
  The panel shows the shared pool on each relevant integration and does not
  sum the rows. Editing an existing shared pool updates its common measurement
  fields across all members. Remove obsolete entries with **Remove allowance**.
  Changing the alias moves the edited record out of its previous pool.
- Set three increasing warning percentages in the panel. Defaults are 70, 90
  and 100. Disabled, optional and unavailable records remain visible.

## Storage and refresh

The owner-only endpoint stores the register in its own R2 object under
`owner/dashboard/integration-register.json`. Dashboard refreshes leave it
untouched. Conditional writes reject stale edits with a conflict message.
Reload the register before editing again after a conflict. The existing GitHub
rate and Cloudflare usage readers remain the automatic sources. Other providers
require manual verification until a trustworthy meter is connected.

Dashboard read requests retry a short rate limit at most once within the
existing subrequest budget. Explicit daily or monthly exhaustion stops further
reads in the affected API scope for that refresh. Longer retry instructions
are surfaced to the owner. Writes and token exchanges are never retried here.
