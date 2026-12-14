# Project dashboard tabs

- **Standard:** [Project status dashboard standard](https://github.com/GemsForge/platform/pull/102).
- **Configuration:** [Project dashboard configuration](../lib/owner-dashboard-projects.ts). Add a slug and source bindings, not layout code.
- **Bookmarks:** Overview opens at `/admin/dashboard`; projects use `?project=aura-logbook` or `?project=ui-library`. Unknown slugs fall back to Overview.
- **Refresh:** The existing progress tick reads project GitHub counts with two budgeted read-only requests. Overview and project pages share the existing owner-gated snapshot.
- **Source states:** An absent binding hides the corresponding card. A failed read marks previously saved details stale. Never use a capped detail list as a complete count.
- **Current limitations:** Unbound project-specific integrations and UI inventory cannot be verified by the initial configuration. Publication isn't inferred from merging or tagging.
