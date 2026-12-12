# Agents merge story PRs into staging after QA-PP (#315)

- **Status:** decided by the owner, 12 Dec 2026
- **Story:** #315. Source: the owner in the Professional Portfolio project thread, 12 Dec 2026: "I don't want the approval requirements. The work should have been moved to starting by time I woke up."

## Decision
The QA-PP role and its review gate stay. Only the human-approval step after QA is removed for story PRs in this repository:
- The Builder (formerly the Developer) picks up `Ready` stories (those with a Plan) and starts them without being asked.
- QA-PP, the Reviewer (`.github/agents/reviewer.agent.md`), reviews each PR and records its approval on the PR.
- When CI, commit policy and QA-PP pass, the Builder merges the story PR into `staging`. The Reviewer never merges.

The owner confirmed on 12 Dec 2026 that the QA role is kept.

## What still needs the owner
- Release PRs into `main` (production) are outside this decision.
- Credentials, secrets, Actions variables, production data and destructive operations keep their approval rule.

## Why
Work sat open overnight waiting for a sign-off the owner doesn't want to give for each story. QA-PP and the required checks still gate every merge.

## Where else this must change
The managed shared block at the top of `AGENTS.md` and the role files in `.github/agents/` come from GemsForge/platform. Since shared block v0.6.0 (platform `decisions/0003`) they carry this rule too. Platform v0.7.0 (`decisions/0004`, 12 Dec 2026) renamed the roles: the Developer is now the Builder and QA-PP is the Reviewer (`builder.agent.md`, `reviewer.agent.md`). The shared block changes only through a GemsForge/platform PR and a re-install.

Update, 12 Dec 2026: GemsForge/platform now carries this rule (shared agent rules v0.6.0, platform decision 0003, PRs 54 and 56), installed here by #330.
