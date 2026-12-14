/** Read-only project delivery data for the existing Worker snapshot. */
import { field, list, num, safeUrl, str } from "./owner-dashboard.ts";
import { BudgetExceeded, githubToken, jsonRequest, type Budget, type Fetcher, type SourceEnv } from "./owner-dashboard-sources.ts";
import { PROJECT_DASHBOARDS, type ProjectDelivery, type RepoDelivery } from "./owner-dashboard-projects.ts";

const query = `query($owner:String!,$repo:String!,$stage:String!,$live:String!){
  repository(owner:$owner,name:$repo){
    staging:ref(qualifiedName:$stage){name}
    production:ref(qualifiedName:$live){name}
    done:issues(states:CLOSED){totalCount}
    stories:issues(states:OPEN,first:60,orderBy:{field:UPDATED_AT,direction:ASC}){
      totalCount nodes{title url updatedAt labels(first:20){nodes{name}}}
    }
    pulls:pullRequests(states:OPEN,first:60){totalCount nodes{title url headRefName baseRefName isDraft}}
  }
}`;

/** One budgeted GitHub request per unique repo. Preserve prior records on failure, visibly marked. */
export async function readProjectDelivery(fetcher: Fetcher, budget: Budget, env: SourceEnv, now: Date, prior?: ProjectDelivery): Promise<ProjectDelivery> {
  const repos: Record<string, RepoDelivery> = { ...prior?.repos };
  const errors: Record<string, string> = {};
  const visited = new Set<string>();
  for (const project of PROJECT_DASHBOARDS) for (const repo of project.githubRepos) {
    if (visited.has(repo)) continue;
    visited.add(repo);
    const [owner, name] = repo.split("/");
    try {
      const result = await jsonRequest(fetcher, budget, "https://api.github.com/graphql", githubToken(env, owner), {
        method: "POST", body: { query, variables: { owner, repo: name, stage: `refs/heads/${project.releaseLanes?.staging ?? "staging"}`, live: `refs/heads/${project.releaseLanes?.production ?? "master"}` } },
      });
      const row = field(result.data, "repository");
      const stories = field(row, "stories"), pulls = field(row, "pulls");
      const openIssues = num(field(stories, "totalCount")), openPulls = num(field(pulls, "totalCount"));
      const closedIssues = num(field(field(row, "done"), "totalCount"));
      if (openIssues === null || openPulls === null || closedIssues === null) throw new Error("GitHub did not return repository counts.");
      repos[repo] = {
        repo, at: now.toISOString(), openIssues, closedIssues, openPulls,
        staging: str(field(field(row, "staging"), "name")), production: str(field(field(row, "production"), "name")),
        issues: list(field(stories, "nodes")).flatMap((issue) => {
          const url = safeUrl(issue.url);
          return url ? [{ title: str(issue.title), url, at: str(issue.updatedAt), labels: list(field(issue.labels, "nodes")).map((label) => str(label.name).toLowerCase()) }] : [];
        }),
        pulls: list(field(pulls, "nodes")).flatMap((pull) => {
          const url = safeUrl(pull.url);
          return url ? [{ title: str(pull.title), url, head: str(pull.headRefName), base: str(pull.baseRefName), draft: pull.isDraft !== false }] : [];
        }),
      };
    } catch (error) {
      errors[repo] = error instanceof BudgetExceeded ? "Waiting for a refresh with enough request budget." : "GitHub could not refresh this repository.";
    }
  }
  return { repos, errors };
}
