// Where the user can try the app of a task: on this machine and in the preview of its PR.
//
// Vercel, Railway and GitHub Actions (jobs with `environment`) report each deployment to GitHub
// with its address, so one check covers the three.

import { connect } from "node:net";

import { gh } from "./gh.mjs";
import { patchPanel, readPanel } from "./panel.mjs";

const CONNECT_TIMEOUT = 2000;
const api = (path) => JSON.parse(gh(["api", path]));
const isProduction = (item) => item.production_environment || /prod/i.test(item.environment);

/** The previews of the last commit of the PR: one of an older commit would show another version. */
export function previewsOf(repo, pr) {
  const { head } = api(`repos/${repo}/pulls/${pr}`);
  const deployments = api(`repos/${repo}/deployments?sha=${head.sha}&per_page=100`)
    .filter((item) => !isProduction(item))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const found = new Map(); // a repo with several apps has an environment for each
  for (const { id, environment } of deployments) {
    if (found.has(environment)) continue;
    // Not only the latest status: a deployment of another PR turns this one `inactive`.
    const status = api(`repos/${repo}/deployments/${id}/statuses?per_page=100`).find(
      (item) => item.state === "success" && /^https?:\/\//.test(item.environment_url ?? ""),
    );
    if (status) found.set(environment, status.environment_url);
  }
  return [...found].map(([environment, url]) => ({
    label: found.size > 1 ? `Versión de prueba (${environment})` : "Versión de prueba",
    url,
  }));
}

/** Whether something listens there. It asks for no page: compiling one can take a long time. */
export function answers(url) {
  const { hostname, port, protocol } = new URL(url);
  const host = hostname.endsWith(".localhost") ? "localhost" : hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve) => {
    const socket = connect({ host, port: Number(port) || (protocol === "https:" ? 443 : 80), timeout: CONNECT_TIMEOUT });
    const end = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.once("connect", () => end(true)).once("timeout", () => end(false)).once("error", () => end(false));
  });
}

/** Brings the links of a session up to date. What cannot be known stays as it was. */
export async function refreshTryLinks(session) {
  const before = readPanel(session);
  if (!before || before.done) return;
  const patch = {};
  if (before.local) patch.isLocalUp = await answers(before.local);
  if (before.project && before.pr) {
    try {
      patch.previews = previewsOf(before.project, before.pr);
    } catch {
      // offline, or a repo whose deployments cannot be read
    }
  }
  const now = readPanel(session);
  // Meanwhile the task may have changed, and these links would be of the one before.
  if (now?.pr !== before.pr || now?.project !== before.project || now?.local !== before.local) return;
  const isNew = Object.entries(patch).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(now[key]));
  if (isNew) patchPanel(session, patch);
}
