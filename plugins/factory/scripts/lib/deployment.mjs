// When did the merged commit reach production? Returns an ISO date, or null if it has not yet.
//
// Vercel, Railway and GitHub Actions (jobs with `environment`) all report to GitHub as
// deployments, so one check covers the three. A project without that gives a command instead.

import { spawnSync } from "node:child_process";

import { gh } from "./gh.mjs";

const COMMAND_TIMEOUT = 60_000;

export function validateDeploy(deploy) {
  const { kind, environment, command } = deploy ?? {};
  if (!["github", "command", "merge"].includes(kind)) throw new Error('deploy.kind must be "github", "command" or "merge"');
  if (kind === "command" && !command) throw new Error("deploy.command is required");
  if (environment !== undefined && typeof environment !== "string") throw new Error("deploy.environment must be a string");
}

const api = (path) => JSON.parse(gh(["api", path]));

function fromGitHub({ repo, sha, mergedAt, deploy: { environment } }) {
  const filter = environment ? `environment=${encodeURIComponent(environment)}&` : "";
  const deployments = api(`repos/${repo}/deployments?${filter}per_page=100`)
    .filter((item) => item.created_at >= mergedAt)
    .filter((item) => environment || item.production_environment || /prod/i.test(item.environment))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  for (const deployment of deployments) {
    // Two merges in a row can be deployed together: a later commit also carries this one.
    const includesIt =
      deployment.sha === sha || api(`repos/${repo}/compare/${sha}...${deployment.sha}`).status === "ahead";
    if (!includesIt) continue;
    // Not only the latest status: a newer deployment turns this one `inactive`.
    const successes = api(`repos/${repo}/deployments/${deployment.id}/statuses?per_page=100`)
      .filter((status) => status.state === "success")
      .map((status) => status.created_at)
      .sort();
    if (successes.length > 0) return successes[0];
  }
  return null;
}

export function deployedAt(followup) {
  const { deploy, cwd, sha, mergedAt } = followup;
  if (deploy.kind === "merge") return mergedAt;
  if (deploy.kind === "github") return fromGitHub(followup);
  const result = spawnSync("sh", ["-c", deploy.command], {
    cwd,
    timeout: COMMAND_TIMEOUT,
    stdio: "ignore",
    env: { ...process.env, FACTORY_SHA: sha },
  });
  if (result.error) throw result.error;
  return result.status === 0 ? new Date().toISOString() : null;
}
