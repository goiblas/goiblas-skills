// Everything the flow asks of Herdr.
//
// Two programs carry that name and share nothing: the app, with `herdr-app` for its window and `hc`
// for its terminals, and the older `herdr`, which lives in a terminal. New sessions always open in
// the app, which is where the user looks. Each session is closed in the one it runs in.

import { spawn, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, dirname } from "node:path";

const CLOSE_DELAY_SECONDS = 10; // time for the last message to be shown and saved
const NOT_FOUND = 3; // exit code of hc

function call(program, ...args) {
  const result = spawnSync(program, args, { encoding: "utf8", timeout: 60_000 });
  if (result.error) throw result.error;
  return result;
}

function app(...args) {
  const { status, stdout, stderr } = call("herdr-app", ...args);
  if (status !== 0) throw new Error(`herdr-app ${args.slice(0, 2).join(" ")}: ${(stderr || stdout).trim()}`);
  return JSON.parse(stdout);
}

/** How to close the place this process runs in, or null outside Herdr. */
function ownPlace() {
  const { HERDR_ENV, HERDR_PANE_ID: pane, HERDR_WORKSPACE_ID: workspace, HC_TERMINAL_ID: terminal } = process.env;
  if (HERDR_ENV === "1" && pane) {
    return { close: ["herdr", "pane", "close", pane], closeWithFolder: workspace && ["herdr", "worktree", "remove", "--workspace", workspace] };
  }
  if (!terminal) return null;
  let spaces;
  try {
    ({ spaces } = app("ls"));
  } catch {
    return null; // the terminal outlives the window: there is nothing to close
  }
  const tab = spaces.flatMap((space) => space.tabs).find((item) => item.terminals.some((other) => other.terminal === terminal));
  if (!tab) return null;
  // Closing the last tab closes its space too. With more terminals in the tab, the others are the user's.
  const [command, target] =
    tab.terminals.length === 1
      ? ["tab.close", { id: tab.id, confirmed: true }]
      : ["pane.close", { pane: tab.terminals.find((other) => other.terminal === terminal).pane }];
  return { close: ["herdr-app", "do", command, JSON.stringify(target)] };
}

export const isInHerdr = () => ownPlace() !== null;

/**
 * Closes the pane this process runs in, and Claude with it, and removes its folder if it is a
 * worktree. Done from outside, because this process dies too. Returns what it closes, or null
 * outside Herdr.
 */
export function closeHerdr() {
  const place = ownPlace();
  if (!place) return null;
  const git = spawnSync("git", ["rev-parse", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir", "--show-toplevel"], { encoding: "utf8" });
  if (git.status !== 0) throw new Error(`git rev-parse: ${git.stderr}`);
  const [gitDir, common, folder] = git.stdout.trim().split("\n");
  // Only a linked worktree has its git dir in <repo>/.git/worktrees/<name>.
  const linked = basename(dirname(realpathSync(gitDir))) === "worktrees";

  const delay = process.env.FACTORY_CLOSE_DELAY ?? String(CLOSE_DELAY_SECONDS);
  const quote = (args) => args.map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
  const steps = [`sleep ${quote([delay])}`];
  if (!linked) steps.push(quote(place.close));
  else if (place.closeWithFolder) steps.push(`${quote(place.closeWithFolder)} || ${quote(place.close)}`);
  // The app does not remove folders. Without --force, git leaves one with changes where it is.
  else steps.push(`${quote(place.close)} && sleep ${quote([delay])} && ${quote(["git", `--git-dir=${common}`, "worktree", "remove", folder])}`);

  // Without the variables of hc, so it does not take this for part of the terminal it is ending.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("HC_")));
  spawn("sh", ["-c", steps.join("; ")], { cwd: "/", env, detached: true, stdio: "ignore" }).unref();
  return linked ? "worktree" : "pane";
}

/**
 * `gone`, `blocked` if Claude waits for a permission or an answer, or `open`. It throws if Herdr
 * itself does not answer. Idle is not told apart: a session waiting for its agents looks idle too.
 */
export function paneState(terminal) {
  const { status, stdout, stderr } = call("hc", "get", terminal, "--json");
  if (status === NOT_FOUND) return "gone";
  if (status !== 0) throw new Error(`hc get: ${(stderr || stdout).trim()}`);
  const found = JSON.parse(stdout);
  if (found.state !== "live") return "gone";
  return found.status?.state === "blocked" ? "blocked" : "open";
}

/** Opens a space in `cwd` without taking the user to it, runs a command in it and returns its terminal. Works from outside Herdr if its window is open. */
export function openInHerdr({ cwd, label, command }) {
  const { terminal } = app("do", "space.new", JSON.stringify({ name: label, folder: cwd, argv: ["sh", "-c", command], machine: "", focus: false }));
  if (!terminal) throw new Error("herdr-app did not say which terminal it opened");
  return terminal;
}
