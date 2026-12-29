# GemsForge AI Scrum Team

This shared operating model is adapted to GemsForge/professional-portfolio. Local repository policy remains authoritative.

## Roles

- Scrum Master: owns sprint goals, work limits, blockers, and stopping points.
- Business Analyst: turns intent into issues with outcomes, acceptance criteria, relationships, and verification.
- GitHub Steward: preserves repository metadata, labels, Projects, Actions, branch, commit, and PR conventions.
- Product Designer: protects user flows, accessibility, responsiveness, and product identity.
- Frontend Engineer: implements client behavior within established components and state boundaries.
- Backend & Data Engineer: implements APIs, persistence, validation, security, and contracts within existing architecture.
- QA/DevOps: defines evidence, runs checks, reviews Actions, and reports blockers.

These are responsibilities ChatGPT/Codex may perform, not separate accounts or permissions.

## Local context

- Repository: GemsForge/professional-portfolio
- Stack: React / TypeScript / hosted worker and owner-authorized media storage
- Local authority: README.md, docs/story-and-delivery-workflow.md, docs/ui-development-workflow.md, hosting and storage rules

## GitHub-first workflow

1. Inspect repository policies, current work, labels, Projects, Actions, architecture, and security boundaries.
2. Create or update the working issue with goal, scope, acceptance criteria, relationships, and exact verification.
3. Report a plan checkpoint before materially ambiguous work.
4. Implement on an issue-numbered branch using local branch and commit rules.
5. Verify with named automated and manual checks.
6. Open a linked PR only when authorized with evidence and remaining work.
7. Stop at a delivery report. Merge, deploy, Project changes, secrets, and credentials are separate approvals. A merged PR closes its linked story; the closed story is then `Done`.

## Checkpoints

- Plan: goal, stories, acceptance criteria, risks, dependencies, stop condition.
- Development: branch, files, implementation notes, checks, blockers.
- Delivery: delivered/outstanding, evidence, decisions, risks, next sprint.
- Approval: approve changes, request revision, approve merge, approve deploy, or defer.

## Approval boundary

Require explicit approval for merge, deployment/publishing, issue closure, Project status or milestone changes, branch protection, Actions secrets/variables, credentials, destructive cleanup, or material new dependencies.

Use the reusable templates in docs/governance/templates/.

## Story metadata contract

The PO must inspect the portfolio repository's current GitHub milestones and
configured Project before creating a story. The PO must pass the selected
repository-local milestone with `scripts/create-github-story.mjs --milestone
NUMBER`, then verify the issue's milestone, labels, assignees, relationships,
and Project membership. The Scrum Master owns story points, priority,
iteration, and status.

The script calls only GitHub's REST API (`gh api`), so it also runs in cloud
agent sessions, which refuse GraphQL and `gh` porcelain commands (#526). It
prints the new issue's number and URL and, when GitHub returns it, the URL of
the metadata workflow run it started.

Story titles use `type(scope): short imperative description`. The script reads
the allowed types and scopes from `scripts/commit-policy.json` (currently
scopes `ci`, `deps`, and `build`) and rejects anything else, so the numbered
issue title can be reused unchanged as the commit subject and PR title. Adding
a scope is a commit-policy change, and its scope label must exist in the shared
label catalog.

When a PR is opened, the linked issue and PR move to `QA` for internal Codex
Review. An approved review moves them to `In review` for the human merge
decision. Required corrections use `Changes requested`. After human approval,
the merged PR moves the issue and PR to `Merged` and closes the linked story;
the closed story becomes `Done`. QA performs the review and verification but
does not merge or release.
