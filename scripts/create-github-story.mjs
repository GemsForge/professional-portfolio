import { execFileSync } from "node:child_process";
import { policy, validateSubject } from "./commit-policy.mjs";

const usage = `Usage: node scripts/create-github-story.mjs --title "type(scope): ..." [options]

Title types and scopes come from scripts/commit-policy.json, so the issue title
can be reused unchanged as the commit subject and PR title.
  Types:  ${policy.types.join(", ")}
  Scopes: ${policy.scopes.join(", ")}

Options:
  --body TEXT              Markdown issue body
  --labels a,b             Additional labels
  --assignees a,b          GitHub usernames to assign
  --milestone NUMBER       Milestone number
  --parent-issue NUMBER    Not supported yet; link in GitHub after creation
  --blocked-by a,b         Not supported yet; link in GitHub after creation
  --blocking a,b           Not supported yet; link in GitHub after creation
  --repo OWNER/REPOSITORY  Repository (defaults to GITHUB_REPOSITORY)
`;

const valueAfter = (args, index, option) => {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${option} requires a value.`);
  return value;
};
const parseList = (value) => value ? [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))] : [];
/**
 * Repository label applied for each commit-policy type. Every type in
 * `commit-policy.json` must have an entry here; the tests enforce that.
 */
export const typeLabels = new Map([["feat","feature"],["fix","fix"],["refactor","refactor"],["test","testing"],["docs","documentation"],["chore","chore"]]);

/**
 * Validates a story title against the commit policy and returns its labels.
 *
 * Types and scopes are read from `scripts/commit-policy.json` (the same rules
 * `commit-policy.mjs` enforces on commits and PR titles), so any title this
 * accepts can be reused unchanged as a commit subject and PR title. Each scope
 * doubles as the scope label, which must exist in the repository label catalog.
 * Scopes are required for every type, including `docs`, even though the commit
 * policy exempts `docs`, so the inferred scope label is always a known one.
 *
 * @param {string} title - Story title without the issue number, e.g. `fix(build): repair toggle`.
 * @param {string[]} [explicitLabels] - Extra labels appended after the inferred ones.
 * @param {{ types: string[], scopes: string[] }} [rules] - Policy rules; defaults to `commit-policy.json`.
 * @returns {string[]} De-duplicated labels: type label, scope label, then explicit labels.
 * @throws {Error} When the title is malformed, uses a type or scope outside the
 *   policy, or would otherwise fail `validateSubject` once numbered.
 */
export function inferLabels(title, explicitLabels = [], rules = policy) {
  const match = /^([a-z]+)\(([a-z][a-z0-9-]*)\):\s+\S/.exec(title);
  if (!match) throw new Error("Title must use type(scope): short imperative description.");
  if (!rules.types.includes(match[1]) || !typeLabels.has(match[1])) throw new Error(`Unknown story type '${match[1]}'. Allowed types: ${rules.types.join(", ")}.`);
  if (!rules.scopes.includes(match[2])) throw new Error(`Unknown story scope '${match[2]}'. Allowed scopes: ${rules.scopes.join(", ")}.`);
  // Check the numbered form the script will create, with a placeholder issue
  // number, so description rules (lowercase start, no control characters) match too.
  const subjectErrors = validateSubject(title.replace(/^([^:]+):\s+/, `$1: ${policy.key}-1 `), { ...policy, ...rules });
  if (subjectErrors.length) throw new Error(`Title would fail the commit policy: ${subjectErrors.join(" ")}`);
  return [...new Set([typeLabels.get(match[1]), match[2], ...explicitLabels])];
}
/**
 * Parses CLI arguments into story options.
 * @param {string[]} args - Arguments after the script path.
 * @returns {object} Options for `createStory`, or `{ help: true }` for `--help`.
 * @throws {Error} On unknown options, missing values, an invalid title (checked
 *   first, against the commit policy), a missing milestone, or no repository.
 */
export const parseArgs = (args) => {
  const options = { labels: [], assignees: [], blockedBy: [], blocking: [] };
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (option === "--help") return { help: true };
    const valueOptions = new Set(["--title","--body","--labels","--assignees","--milestone","--parent-issue","--blocked-by","--blocking","--repo"]);
    if (!valueOptions.has(option)) throw new Error(`Unknown option: ${option}`);
    const value = valueAfter(args, index, option); index += 1;
    if (option === "--title") options.title = value;
    else if (option === "--body") options.body = value;
    else if (option === "--labels") options.labels = parseList(value);
    else if (option === "--assignees") options.assignees = parseList(value);
    else if (option === "--milestone" || option === "--parent-issue") options[option === "--milestone" ? "milestone" : "parentIssue"] = value;
    else if (option === "--blocked-by") options.blockedBy = parseList(value);
    else if (option === "--blocking") options.blocking = parseList(value);
    else options.repo = value;
  }
  if (!options.title) throw new Error("--title is required.");
  // Validate the title before other required options, so a bad type or scope is
  // reported (with the allowed values) even on a dry check without --milestone.
  inferLabels(options.title);
  if (!options.milestone) throw new Error("--milestone is required; select a milestone from the target repository.");
  options.repo ||= process.env.GITHUB_REPOSITORY;
  if (!options.repo || !/^[^/]+\/[^/]+$/.test(options.repo)) throw new Error("Set GITHUB_REPOSITORY or supply --repo OWNER/REPOSITORY.");
  return options;
};
/**
 * Runs a `gh` command and returns its output.
 * @param {string[]} args - Arguments passed to `gh`.
 * @param {{ json?: boolean }} [options] - `json: false` returns trimmed text for
 *   calls whose answer may be empty or not JSON, such as the workflow dispatch
 *   (no content, or the run's details); otherwise the output is parsed as JSON.
 * @returns {any} Parsed JSON, or the trimmed text output when `json` is false.
 */
export const runGh = (args, { json = true } = {}) => {
  const output = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return json ? JSON.parse(output) : output.trim();
};
export function createStory(options, run = runGh) {
  const labels = inferLabels(options.title, options.labels);
  // The metadata workflow has no inputs for relationships; fail before creating
  // the issue rather than dropping them silently.
  if (options.parentIssue || options.blockedBy?.length || options.blocking?.length) {
    throw new Error("--parent-issue, --blocked-by, and --blocking are not supported by the metadata workflow; link them in GitHub after creation.");
  }
  const issueArgs = ["api", `repos/${options.repo}/issues`, "--method", "POST", "-f", `title=${options.title}`];
  if (options.body) issueArgs.push("-f", `body=${options.body}`);
  for (const label of labels) issueArgs.push("-f", `labels[]=${label}`);
  for (const assignee of options.assignees) issueArgs.push("-f", `assignees[]=${assignee}`);
  if (options.milestone) issueArgs.push("-f", `milestone=${options.milestone}`);
  const issue = run(issueArgs);
  try {
    return finishStory(options, issue, run);
  } catch (error) {
    // The issue exists now: say so, so a rerun doesn't create a duplicate story (#526).
    throw new Error(`Created #${issue.number} (${issue.html_url}), but a later step failed: ${error.message} Don't run the script again; finish that step by hand.`);
  }
}

/** Numbers the new story's title with the project key (PORT-42) and dispatches the metadata workflow; returns the script's result. */
function finishStory(options, issue, run) {
  const numberedTitle = options.title.replace(/^([^:]+):\s+/, `$1: ${policy.key}-${issue.number} `);
  run(["api", `repos/${options.repo}/issues/${issue.number}`, "--method", "PATCH", "-f", `title=${numberedTitle}`]);
  const metadataWorkflow = options.metadataWorkflow || process.env.GITHUB_METADATA_WORKFLOW || "sync-issue-metadata.yml";
  // REST only (#526): `gh repo view` and `gh workflow run` go through GraphQL or gh porcelain,
  // which cloud agent sessions refuse, so the default branch and the dispatch use `gh api`.
  const defaultBranch = process.env.GITHUB_DEFAULT_BRANCH || run(["api", `repos/${options.repo}`]).default_branch || "main";
  const workflowArgs = ["api", `repos/${options.repo}/actions/workflows/${metadataWorkflow}/dispatches`, "--method", "POST",
    "-f", `ref=${defaultBranch}`, "-f", `inputs[issue_number]=${issue.number}`, "-F", "return_run_details=true"];
  if (options.parentIssue) workflowArgs.push("-f", `inputs[parent_issue]=${options.parentIssue}`);
  if (options.blockedBy.length) workflowArgs.push("-f", `inputs[blocked_by]=${options.blockedBy.join(",")}`);
  if (options.blocking.length) workflowArgs.push("-f", `inputs[blocking]=${options.blocking.join(",")}`);
  // The dispatch answers with the run's details (html_url) or, without them, no content at all;
  // read it as text so an empty answer isn't a JSON error.
  const workflowOutput = run(workflowArgs, { json: false });
  const workflowRunURL = typeof workflowOutput === "string" ? workflowOutput.match(/https:\/\/github\.com\/[^\s"]+\/actions\/runs\/\d+/)?.[0] : undefined;
  return { issueNumber: issue.number, issueURL: issue.html_url, workflow: metadataWorkflow, ...(workflowRunURL && { workflowRunURL }) };
}
if (process.argv[1]?.endsWith("create-github-story.mjs")) {
  try { const options = parseArgs(process.argv.slice(2)); if (options.help) console.log(usage); else console.log(JSON.stringify(createStory(options), null, 2)); }
  catch (error) { console.error(`${error.message}\n\n${usage}`); process.exitCode = 1; }
}

