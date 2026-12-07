#!/usr/bin/env node
/**
 * Release PR check (#163): a pull request into `main` from a release branch
 * must promote exactly one reviewed `staging` commit and nothing else.
 *
 * Release branches are named `chore/<issue>-release-<label>` (the shared branch
 * policy only accepts issue-numbered names, so the PR cannot come straight from
 * `staging`). The PR body must name the commit with a line
 * `Staging SHA: <40-character sha>`, the PR head must be that exact commit, and
 * the commit must already be on `staging`. That way the production deploy can
 * only ship code that the staging site has already run.
 *
 * Every function except the CLI entry point is pure so tests need no git.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Release branch names: `chore/<issue>-release-<label>`. */
export const RELEASE_BRANCH = /^chore\/\d+-release-[a-z0-9][a-z0-9.-]*$/;

/** The line in the PR body that pins the promoted staging commit. */
export const STAGING_SHA_LINE = /^\s*Staging SHA:\s*`?([0-9a-f]{40})`?\s*$/im;

/**
 * Tells whether a head branch is a release branch the check applies to.
 *
 * @param {string} headRef - The PR's head branch name.
 * @returns {boolean} True for `chore/<issue>-release-<label>`.
 */
export function isReleaseBranch(headRef) {
  return RELEASE_BRANCH.test(headRef ?? "");
}

/**
 * Lists every reason a release PR may not promote its head commit.
 *
 * @param {{ headRef: string, headSha: string, body: string,
 *   onStaging: (sha: string) => boolean }} pr - PR details; `onStaging` tells
 *   whether a commit is reachable from `origin/staging`.
 * @returns {string[]} Problems found; empty when the PR is a valid release.
 */
export function releaseProblems({ headRef, headSha, body, onStaging }) {
  if (!isReleaseBranch(headRef)) return [];
  const match = STAGING_SHA_LINE.exec(body ?? "");
  if (!match) {
    return ["The PR body must include a line `Staging SHA: <40-character commit>` naming the reviewed staging commit."];
  }
  const stagingSha = match[1].toLowerCase();
  const problems = [];
  if (stagingSha !== (headSha ?? "").toLowerCase()) {
    problems.push(`The PR head ${headSha} is not the recorded staging commit ${stagingSha}. Cut the release branch from that commit and add nothing to it.`);
  }
  if (!onStaging(stagingSha)) {
    problems.push(`Commit ${stagingSha} is not on the staging branch, so it has not run on the staging site.`);
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // Runs in GitHub Actions on pull_request events with origin/staging fetched.
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const pr = event.pull_request;
  const onStaging = (sha) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", sha, "origin/staging"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  if (!isReleaseBranch(pr.head.ref)) {
    console.log(`${pr.head.ref} is not a release branch; nothing to check.`);
  } else {
    const problems = releaseProblems({ headRef: pr.head.ref, headSha: pr.head.sha, body: pr.body, onStaging });
    for (const problem of problems) console.error(`::error::${problem}`);
    if (!problems.length) console.log(`Release promotes staging commit ${pr.head.sha}.`);
    process.exitCode = problems.length ? 1 : 0;
  }
}
