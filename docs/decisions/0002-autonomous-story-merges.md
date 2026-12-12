# Agents merge story PRs into staging after QA-PP (#315)

- **Status:** decided by the owner, 12 Dec 2026
- **Story:** #315. Source: the owner in the Professional Portfolio project thread, 12 Dec 2026: "I don't want the approval requirements. The work should have been moved to starting by time I woke up."

## Decision
In this repository, story work no longer waits for the owner's sign-off:
- An agent picks up `Ready` stories (those with a Plan) and starts them without being asked.
- The agent runs QA-PP itself (`.github/agents/qa.agent.md`) and records the result on the PR.
- When CI, commit policy and QA-PP pass, the agent merges the story PR into `staging`.

## What still needs the owner
- Release PRs into `main` (production) are outside this decision.
- Credentials, secrets, Actions variables, production data and destructive operations keep their approval rule.

## Why
Work sat open overnight waiting for a sign-off the owner doesn't want to give for each story. QA-PP and the required checks still gate every merge.

## Where else this must change
The managed shared block at the top of `AGENTS.md` comes from GemsForge/platform and still lists merging under human approval. The project section names this override; the shared block changes only through a GemsForge/platform PR and a re-install.
