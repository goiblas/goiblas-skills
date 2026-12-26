import { spawn, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, dirname } from "node:path";

const CLOSE_DELAY_SECONDS = 10; // time for the last message to be shown and saved

/**
 * Closes the pane this process runs in, and Claude with it. Done from outside, because this
 * process dies too. Returns what it closes, or null outside Herdr.
 */
export function closeHerdr() {
  const { HERDR_ENV, HERDR_PANE_ID: pane, HERDR_WORKSPACE_ID: workspace } = process.env;
  if (HERDR_ENV !== "1" || !pane) return null;
  const git = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { encoding: "utf8" });
  if (git.status !== 0) throw new Error(`git rev-parse: ${git.stderr}`);
  // Only a linked worktree has its git dir in <repo>/.git/worktrees/<name>.
  const linked = basename(dirname(realpathSync(git.stdout.trim()))) === "worktrees";
  const script = linked && workspace
    ? 'sleep "$1"; herdr worktree remove --workspace "$3" || herdr pane close "$2"'
    : 'sleep "$1"; herdr pane close "$2"';
  spawn("sh", ["-c", script, "sh", process.env.FACTORY_CLOSE_DELAY ?? String(CLOSE_DELAY_SECONDS), pane, workspace ?? ""], {
    detached: true,
    stdio: "ignore",
  }).unref();
  return linked && workspace ? "worktree" : "pane";
}

function herdr(...args) {
  const result = spawnSync("herdr", args, { encoding: "utf8", timeout: 60_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`herdr ${args[0]} ${args[1]}: ${(result.stderr || result.stdout).trim()}`);
  return result.stdout;
}

/**
 * `gone`, `blocked` if Claude waits for a permission or an answer, or `open`. It throws if Herdr
 * itself does not answer. Idle is not told apart: a session waiting for its agents looks idle too.
 */
export function paneState(pane) {
  herdr("workspace", "list");
  const fails = (...args) => {
    const { error, status } = spawnSync("herdr", args, { encoding: "utf8", timeout: 60_000 });
    if (error) throw error;
    return status !== 0;
  };
  if (fails("pane", "get", pane)) return "gone";
  // It answers at once if the state already is that one, and fails with the timeout if not.
  return fails("agent", "wait", pane, "--until", "blocked", "--timeout", "500") ? "open" : "blocked";
}

/** Opens a workspace in `cwd`, runs a command in it and returns its pane. Works from outside Herdr if it is open. */
export function openInHerdr({ cwd, label, command }) {
  const created = JSON.parse(herdr("workspace", "create", "--cwd", cwd, "--label", label, "--no-focus"));
  const pane = created.result?.root_pane?.pane_id;
  if (!pane) throw new Error("herdr did not say which pane it opened");
  herdr("pane", "run", pane, command);
  return pane;
}
