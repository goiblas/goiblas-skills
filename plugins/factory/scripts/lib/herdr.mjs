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

export const HERDR_BUNDLE = "dev.herdr.app";

const quote = (args) => args.map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");

function call(program, ...args) {
  const result = spawnSync(program, args, { encoding: "utf8", timeout: 60_000 });
  if (result.error) throw result.error;
  return result;
}

export function app(...args) {
  const { status, stdout, stderr } = call("herdr-app", ...args);
  if (status !== 0) throw new Error(`herdr-app ${args.slice(0, 2).join(" ")}: ${(stderr || stdout).trim()}`);
  return JSON.parse(stdout);
}

/** Throws if Herdr cannot load the mod of a folder. */
export function checkMod(folder) {
  const { status, stdout, stderr } = call("herdr-app", "check", folder);
  if (status !== 0) throw new Error(`herdr-app check: ${(stderr || stdout).trim()}`);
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
  const steps = [`sleep ${quote([delay])}`];
  if (!linked) steps.push(quote(place.close));
  else if (place.closeWithFolder) steps.push(`${quote(place.closeWithFolder)} || ${quote(place.close)}`);
  // The app does not remove folders. Without --force, git leaves one with changes where it is.
  else steps.push(`${quote(place.close)} && sleep ${quote([delay])} && ${quote(["git", `--git-dir=${common}`, "worktree", "remove", folder])}`);

  spawn("sh", ["-c", steps.join("; ")], { cwd: "/", env: outsideEnv(), detached: true, stdio: "ignore" }).unref();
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

/**
 * Puts a mark at the start of the names of the spaces where these sessions run, in place of the one
 * they had: Herdr draws a leading emoji instead of its own dot. The rest of the name is the user's.
 * `wanted` goes from terminal to mark and `known` has every mark in use. One whose space is gone is ignored.
 */
export function markSpaces(wanted, known) {
  const { spaces } = app("ls");
  for (const [terminal, mark] of Object.entries(wanted)) {
    const space = spaces.find(({ tabs }) => tabs.some((tab) => tab.terminals.some((other) => other.terminal === terminal)));
    if (!space) continue;
    const old = known.find((other) => space.name.startsWith(other));
    const name = `${mark} ${old ? space.name.slice(old.length).trimStart() : space.name}`;
    if (name !== space.name) app("do", "space.rename", JSON.stringify({ id: space.id, name }));
  }
}

/** Keeps a session at the top of the agents of Herdr, or lets it go. */
export function pin(terminal, pinned) {
  if (paneState(terminal) !== "gone") app("do", "terminal.pin", JSON.stringify({ terminal, pinned }));
}

/** This environment without the variables of hc, so it does not take a process for part of the terminal that starts it. */
export const outsideEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("HC_")));

/**
 * Writes a message in a session and sends it. hc refuses if Claude waits for a permission or an
 * answer, so it can never answer for the user. It holds a message for up to a minute while someone
 * is typing: this gives up before, and hc then drops it, instead of sending what they had half written.
 */
export function sendToPane(terminal, text) {
  const { status, stdout, stderr, error } = spawnSync("hc", ["send", terminal, text], { encoding: "utf8", timeout: 45_000, env: outsideEnv() });
  if (error) throw error;
  if (status !== 0) throw new Error(`hc send: ${(stderr || stdout).trim()}`);
}

/** The same for a session that is only needed for a moment: its space closes by itself. */
export function openForAMoment({ seconds, ...options }) {
  const { tab } = openSpace(options);
  const script = 'sleep "$1"; herdr-app do tab.close "$2"';
  spawn("sh", ["-c", script, "sh", String(seconds), JSON.stringify({ id: tab, confirmed: true })], { cwd: "/", env: outsideEnv(), detached: true, stdio: "ignore" }).unref();
}

/** Opens a space in `cwd` without taking the user to it, runs a command in it and returns its terminal. Works from outside Herdr if its window is open. */
export const openInHerdr = (options) => openSpace(options).terminal;

function openSpace({ cwd, label, command }) {
  const opened = app("do", "space.new", JSON.stringify({ name: label, folder: cwd, argv: ["sh", "-c", command], machine: "", focus: false }));
  if (!opened.terminal) throw new Error("herdr-app did not say which terminal it opened");
  return opened;
}

/**
 * The shell command that shows a session in the app. It does not bring the window to the front.
 * It carries this PATH, because whoever runs it later can have almost none.
 */
export const showCommand = (terminal) =>
  `PATH=${quote([process.env.PATH])} ${quote(["herdr-app", "do", "agent.focus", JSON.stringify({ terminal })])}`;
