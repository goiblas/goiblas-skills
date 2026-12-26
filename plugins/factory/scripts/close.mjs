#!/usr/bin/env node
// Tidies up once a PR is merged or closed.
//
// Usage, from the folder of the session:
//   close.mjs clean   --repo <owner/repo> --pr <n>
//   close.mjs session --repo <owner/repo> --pr <n> --session <id> [--data '<json>'] [--keep]
//
// clean updates the local base branch and removes the worktrees and the branch of the PR. It never
// discards work: anything with changes, or with processes running in it, stays and is listed in
// `problems`. `from` and `to` are the commits the base branch moved between.
// session records how the closing went and closes the Herdr pane it runs in, and with it Claude.
// With --keep, or outside Herdr, it only records it.
//
// Exit codes: 0 done (read `problems`), 1 error, 2 the PR is still open.

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { parseArgs } from "node:util";

import { gh } from "./lib/gh.mjs";
import { lock } from "./lib/lock.mjs";
import { closeHerdr } from "./lib/herdr.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";

function git(cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr.trim().split("\n")[0]}`);
  return result.stdout.trim();
}

function worktrees(cwd) {
  return git(cwd, "worktree", "list", "--porcelain")
    .split("\n\n")
    .filter(Boolean)
    .map((entry) => {
      const field = (name) => entry.match(new RegExp(`^${name} (.*)$`, "m"))?.[1];
      return { path: field("worktree"), branch: field("branch")?.replace("refs/heads/", "") };
    });
}

const isInside = (child, parent) => child === parent || child.startsWith(parent + sep);
const isClean = (path, ...options) => git(path, "status", "--porcelain", ...options) === "";

/** Commands of the processes working in a folder, such as a dev server. Empty if lsof is missing. */
function processesIn(path) {
  const { stdout } = spawnSync("lsof", ["-a", "-d", "cwd", "-F", "pcn"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const found = [];
  let command = "";
  for (const line of (stdout ?? "").split("\n")) {
    if (line.startsWith("c")) command = line.slice(1);
    if (line.startsWith("n") && isInside(line.slice(1), path)) found.push(command);
  }
  return [...new Set(found)];
}

function removeWorktree(main, path, ...options) {
  const running = processesIn(path);
  if (running.length > 0) throw new Error(`${path} no se borra: hay procesos dentro (${running.join(", ")})`);
  git(main, "worktree", "remove", ...options, path);
}

/** The folder has to be the repo of the PR: everything below deletes things. */
function assertRepo(cwd, repo) {
  const origin = git(cwd, "remote", "get-url", "origin").replace(/\.git$/, "").toLowerCase();
  if (!origin.endsWith(`/${repo.toLowerCase()}`) && !origin.endsWith(`:${repo.toLowerCase()}`)) {
    throw new Error(`this folder is not a copy of ${repo}`);
  }
}

function clean(pr, number, repo) {
  const cwd = realpathSync(process.cwd());
  assertRepo(cwd, repo);
  const [main] = worktrees(cwd);
  const { headRefName: branch, baseRefName: base, headRefOid: head, state, isCrossRepository } = pr;
  const done = [];
  const problems = [];
  const attempt = (action) => {
    try {
      action();
    } catch (error) {
      problems.push(error.message);
    }
  };

  // The reviewer's copy is disposable by contract. The other folder is not.
  // The session may be inside it: from here on, only main.path is sure to exist.
  const own = join(main.path, ".claude", "worktrees");
  const copy = join(own, `review-${number}`);
  if (existsSync(copy)) {
    attempt(() => {
      if (isInside(cwd, copy)) process.chdir(main.path); // or this very process would count as running in it
      removeWorktree(main.path, copy, "--force");
      done.push(`borrada ${copy}`);
    });
  }

  attempt(() => git(main.path, "fetch", "origin", base));

  let leftForHerdr = false;
  const holder = isCrossRepository ? undefined : worktrees(main.path).find((tree) => tree.branch === branch);
  if (holder && branch !== base) {
    attempt(() => {
      if (!isClean(holder.path)) throw new Error(`${holder.path} tiene cambios sin commitear: no se toca`);
      if (holder.path === main.path) {
        git(main.path, "switch", base);
        done.push(`${main.path} vuelve a ${base}`);
      } else if (isInside(cwd, holder.path)) {
        // This very session lives here. Herdr removes the folder when it closes the workspace.
        git(holder.path, "switch", "--detach");
        leftForHerdr = Boolean(process.env.HERDR_WORKSPACE_ID);
        if (!leftForHerdr) problems.push(`${holder.path} sigue ahí: es la carpeta de esta sesión`);
      } else {
        removeWorktree(main.path, holder.path);
        done.push(`borrada ${holder.path}`);
      }
    });
  }

  const baseTree = worktrees(main.path).find((tree) => tree.branch === base);
  const at = (ref) => git(main.path, "rev-parse", ref);
  const from = at(`refs/heads/${base}`);
  const to = at(`refs/remotes/origin/${base}`);
  attempt(() => {
    if (from !== to) {
      if (!baseTree) git(main.path, "fetch", "origin", `${base}:${base}`);
      // Untracked files do not matter: git refuses the merge if it would overwrite one.
      else if (!isClean(baseTree.path, "--untracked-files=no")) {
        throw new Error(`${baseTree.path} tiene cambios sin commitear: ${base} no se ha actualizado`);
      } else git(baseTree.path, "merge", "--ff-only", `origin/${base}`);
    }
    done.push(`${base} al día`);
  });
  const baseUpdated = at(`refs/heads/${base}`) === to;

  if (state === "MERGED" && !isCrossRepository && branch !== base && git(main.path, "branch", "--list", branch)) {
    attempt(() => {
      // A squash leaves the branch looking unmerged, so compare it with what GitHub merged.
      if (git(main.path, "rev-parse", `refs/heads/${branch}`) !== head) {
        throw new Error(`la rama ${branch} tiene commits que no estaban en la PR: no se borra`);
      }
      if (worktrees(main.path).some((tree) => tree.branch === branch)) return; // already reported above
      git(main.path, "branch", "-D", branch);
      done.push(`borrada la rama ${branch}`);
    });
  }
  return { state, base: baseTree?.path ?? null, baseUpdated, from, to, done, problems, leftForHerdr };
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { repo: { type: "string" }, pr: { type: "string" }, session: { type: "string" }, data: { type: "string", default: "{}" }, keep: { type: "boolean", default: false } },
  });
  const [command] = positionals;
  if (!["clean", "session"].includes(command)) throw new Error("Usage: close.mjs <clean|session>");
  if (!values.repo || !/^\d+$/.test(values.pr ?? "")) throw new Error("--repo and --pr are required");
  if (command === "session" && !values.session) throw new Error("--session is required");
  const pr = JSON.parse(
    gh(["pr", "view", values.pr, "-R", values.repo, "--json", "state,headRefName,headRefOid,baseRefName,isCrossRepository"]),
  );
  if (pr.state === "OPEN") {
    console.error("Nothing closed: the PR is still open");
    process.exitCode = 2;
  } else if (command === "clean") {
    // Sessions of the same repo share the main folder.
    const release = lock(`${values.repo}-folder`, 15 * 60_000);
    try {
      console.log(JSON.stringify(clean(pr, values.pr, values.repo), null, 2));
    } finally {
      release();
    }
  } else {
    const data = JSON.parse(values.data);
    const closing = values.keep ? null : closeHerdr();
    try {
      recordEvent(await openStore(), {
        type: "review.closed",
        session: values.session,
        project: values.repo,
        data: { ...data, pr: Number(values.pr), herdr: closing ?? "none" },
      });
    } catch (error) {
      console.error(`Warning: event not recorded: ${error.message}`);
    }
    console.log(closing ? `Closing the Herdr ${closing} in a few seconds` : "Recorded. No Herdr pane closed");
  }
} catch (error) {
  console.error(`Close error: ${error.message}`);
  process.exitCode = 1;
}
