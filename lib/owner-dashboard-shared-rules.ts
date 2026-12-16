/** Budgeted, incremental GitHub inventory for the shared-rules tile (#323).
 * Only repository names, versions and public PR links enter the owner snapshot.
 */
import { Budget, githubToken, type Fetcher, type SourceEnv } from "./owner-dashboard-sources.ts";

import { rulesState, rulesVersion, type BranchVersion, type OwnerList, type RulesInventory } from "./shared-rules.ts";

const OWNERS = ["GemsForge", "GemsForge-LLC"] as const;
const DAY = 86_400_000;
const READS_PER_TICK = 12;
const unknown = (): BranchVersion => ({ state: "unavailable", version: null });
const emptyOwner = (): OwnerList => ({ page: 1, complete: false, refreshedAt: null, error: null, names: [] });

/** Refreshes a small batch, carrying the inventory and cursor implied by checkedAt between ticks.
 * A 404 file is confirmed against the branch endpoint so a missing branch is not called a missing file.
 */
export async function loadSharedRules(fetcher: Fetcher, budget: Budget, env: SourceEnv, prior: RulesInventory | null, now: Date): Promise<RulesInventory> {
  const at = now.toISOString();
  const fresh = (date: string | null) => Boolean(date && now.getTime() - Date.parse(date) < DAY && now.getTime() >= Date.parse(date));
  const result: RulesInventory = structuredClone(prior ?? { reference: null, referenceAt: null, referenceError: null, owners: {}, repos: [] });
  let reads = 0;
  const get = async (path: string, owner: string) => {
    const token = githubToken(env, owner);
    if (!token) throw new Error("GitHub access is not configured.");
    if (reads >= READS_PER_TICK) throw new Error("Read budget exhausted.");
    budget.take(); reads++;
    return fetcher(`https://api.github.com${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "GemsForge-Owner-Dashboard" } });
  };
  const version = async (repo: string, branch: string): Promise<BranchVersion> => {
    const owner = repo.split("/")[0];
    const response = await get(`/repos/${repo}/contents/AGENTS.md?ref=${encodeURIComponent(branch)}`, owner);
    if (response.status === 404) {
      const branchResponse = await get(`/repos/${repo}/branches/${encodeURIComponent(branch)}`, owner);
      return { state: branchResponse.ok ? "not installed" : branchResponse.status === 404 ? "no branch" : "unavailable", version: null };
    }
    if (!response.ok) return unknown();
    const body = await response.json() as { content?: string; encoding?: string };
    if (body.encoding !== "base64" || typeof body.content !== "string") return unknown();
    try {
      const text = atob(body.content.replace(/\s/g, ""));
      const installed = rulesVersion(text);
      return { state: installed ? "installed" : "not installed", version: installed };
    } catch { return unknown(); }
  };

  if (!fresh(result.referenceAt)) {
    try {
      const reference = await version("GemsForge/platform", "staging");
      if (reference.state !== "installed") throw new Error("Platform staging rules could not be read.");
      result.reference = reference.version; result.referenceAt = at; result.referenceError = null;
    } catch { result.referenceError = "Platform staging rules could not be read."; }
  }
  for (const owner of OWNERS) {
    const previous = result.owners[owner] ?? emptyOwner();
    // Begin a new listing only after the previous listing finished. Keep old rows until it completes.
    if (previous.complete && !fresh(previous.refreshedAt)) {
      previous.page = 1; previous.complete = false; previous.names = [];
    }
    result.owners[owner] = previous;
    if (previous.complete || reads >= READS_PER_TICK - 6) continue;
    try {
      if (owner === "GemsForge" && previous.page === 1) {
        const who = await get("/user", owner);
        const identity = who.ok ? await who.json() as { login?: string } : {};
        if (identity.login?.toLowerCase() !== owner.toLowerCase()) throw new Error("GitHub access cannot list all owner repositories.");
      }
      const path = owner === "GemsForge"
        ? `/user/repos?affiliation=owner&visibility=all&per_page=100&page=${previous.page}`
        : `/orgs/${owner}/repos?type=all&per_page=100&page=${previous.page}`;
      const response = await get(path, owner);
      if (!response.ok) throw new Error("Repository listing was refused.");
      const rows = await response.json() as { full_name?: string; owner?: { login?: string }; default_branch?: string }[];
      if (!Array.isArray(rows)) throw new Error("Repository listing was unreadable.");
      for (const row of rows) {
        if (!row.full_name || !/^[\w.-]+\/[\w.-]+$/.test(row.full_name) || row.owner?.login?.toLowerCase() !== owner.toLowerCase()) continue;
        if (!previous.names.includes(row.full_name)) previous.names.push(row.full_name);
        if (!result.repos.some(r => r.name.toLowerCase() === row.full_name!.toLowerCase())) {
          result.repos.push({ name: row.full_name, production: row.default_branch ?? "", staging: unknown(), live: unknown(), installPr: null, checkedAt: null });
        } else {
          const repo = result.repos.find(r => r.name.toLowerCase() === row.full_name!.toLowerCase())!;
          repo.production = row.default_branch ?? "";
        }
      }
      previous.error = null;
      if (rows.length < 100) {
        previous.complete = true; previous.refreshedAt = at; previous.page = 1;
        const names = new Set(previous.names.map(name => name.toLowerCase()));
        result.repos = result.repos.filter(repo => repo.name.split("/")[0].toLowerCase() !== owner.toLowerCase() || names.has(repo.name.toLowerCase()));
      } else previous.page++;
    } catch { previous.error = "Repository listing could not be read. Coverage may be incomplete."; }
  }
  const pending = [...result.repos].sort((a, b) => (a.checkedAt ?? "").localeCompare(b.checkedAt ?? "") || a.name.localeCompare(b.name));
  for (const repo of pending) {
    if (reads > READS_PER_TICK - 6 || budget.max - budget.used < 6) break;
    const failed = [repo.staging, repo.live].some(v => v.state === "unavailable");
    const recentFailure = failed && repo.checkedAt && now.getTime() - Date.parse(repo.checkedAt) < 25 * 60_000;
    if ((!failed && fresh(repo.checkedAt)) || recentFailure) continue;
    try {
      repo.staging = await version(repo.name, "staging");
      repo.live = repo.production && repo.production !== "staging" ? await version(repo.name, repo.production) : { state: "no branch", version: null };
      repo.installPr = null;
      if ([repo.staging, repo.live].some(v => ["behind", "not installed"].includes(rulesState(v, result.reference)))) {
        const response = await get(`/repos/${repo.name}/pulls?state=open&per_page=100`, repo.name.split("/")[0]);
        if (response.ok) {
          const pulls = await response.json() as { title?: string; html_url?: string; head?: { ref?: string } }[];
          const found = pulls.find(p => /(?:install|update|sync).*(?:shared.*rules|agent rules|agents\.md)/i.test(p.title ?? "") ||
            /(?:install|update)-agent-rules/i.test(p.head?.ref ?? ""));
          if (found?.html_url?.startsWith(`https://github.com/${repo.name}/pull/`)) repo.installPr = found.html_url;
        }
      }
      repo.checkedAt = at;
    } catch {
      repo.staging = unknown(); repo.live = unknown(); repo.installPr = null; repo.checkedAt = at;
    }
  }
  result.repos.sort((a, b) => a.name.localeCompare(b.name));
  return result;
}
