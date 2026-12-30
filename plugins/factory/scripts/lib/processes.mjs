// The processes a session has left running, such as a dev server, and how to stop them.
//
// They are told apart by two variables that Claude Code gives to every command it runs:
// CLAUDE_CODE_SESSION_ID, and CLAUDE_CODE_CHILD_SESSION, which its MCP servers do not get.
// Codex gives CODEX_THREAD_ID, and each of its agents has its own.
// What the user starts in a terminal has none, and another session has another id.

import { spawnSync } from "node:child_process";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

import { agentsOf } from "./codex-sessions.mjs";

const OWN_SCRIPTS = fileURLToPath(new URL("..", import.meta.url));
// Killed halfway, a database can lose what it had not written yet. These only get the polite signal.
const DATABASES = /\b(postgres|mysqld|mariadbd|mongod|redis-server|valkey-server)\b/;

export const isInside = (child, parent) => child === parent || child.startsWith(parent + sep);

function read(command, args) {
  const { error, stdout } = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (error) throw new Error(`cannot run ${command}: ${error.message}`);
  return stdout;
}

/** The folder each process works in, from the output of lsof. */
export function parseFolders(output) {
  const found = [];
  let current = {};
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) current = { pid: Number(line.slice(1)) };
    if (line.startsWith("c")) current.name = line.slice(1);
    if (line.startsWith("n")) found.push({ ...current, cwd: line.slice(1) });
  }
  return found;
}

/** The same for every process of the machine. Empty if lsof is missing. */
export function processFolders() {
  const { stdout } = spawnSync("lsof", ["-a", "-d", "cwd", "-F", "pcn"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return parseFolders(stdout ?? "");
}

const GRACE_MS = Number(process.env.FACTORY_STOP_MS ?? 10_000);
const FORMAT = ["-o", "pid=,ppid=,command="];
const parseRows = (output) =>
  [...output.matchAll(/^ *(\d+) +(\d+) (.*)$/gm)].map(([, pid, ppid, text]) => ({ pid: Number(pid), ppid: Number(ppid), text }));

function processes() {
  const withEnv = parseRows(read("ps", [process.platform === "darwin" ? "-axwwE" : "axeww", ...FORMAT]));
  const texts = new Map(withEnv.map(({ pid, text }) => [pid, text]));
  return parseRows(read("ps", ["-axww", ...FORMAT])).map(({ pid, ppid, text }) => ({ pid, ppid, command: text, withEnv: texts.get(pid) ?? "" }));
}

/**
 * What `session` started inside `folders` and is still running, with everything that came out of
 * it: some tools, like turbo, do not pass the variables on. Never `self` nor what it hangs from,
 * and never a script of this plugin, such as the one that waits for the user's answer.
 */
export function ofSession(all, { session, agents = [], folders, cwds, self }) {
  const parents = new Map(all.map(({ pid, ppid }) => [pid, ppid]));
  const kept = new Set();
  for (let pid = self; pid && !kept.has(pid); pid = parents.get(pid)) kept.add(pid);
  const has = ({ withEnv }, variable) => ` ${withEnv} `.includes(` ${variable} `);
  const skip = ({ pid, command }) => kept.has(pid) || command.includes(OWN_SCRIPTS);

  const found = new Set();
  const add = (item) => {
    if (found.has(item) || skip(item)) return;
    found.add(item);
    all.filter(({ ppid }) => ppid === item.pid).forEach(add);
  };
  all
    .filter(
      (item) =>
        (has(item, `CLAUDE_CODE_SESSION_ID=${session}`) && has(item, "CLAUDE_CODE_CHILD_SESSION=1")) ||
        [session, ...agents].some((thread) => has(item, `CODEX_THREAD_ID=${thread}`)),
    )
    .filter(({ pid }) => folders.some((folder) => cwds.has(pid) && isInside(cwds.get(pid), folder)))
    .forEach(add);
  return [...found];
}

function send(pid, signal) {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false; // already gone
  }
}

/** Stops what the session left running in those folders. Returns the commands stopped and the ones that resist. */
export async function stopSession({ session, folders }) {
  if (!/^[\w-]+$/.test(session ?? "")) throw new Error("the session is not valid");
  const cwds = new Map(processFolders().map(({ pid, cwd }) => [pid, cwd]));
  if (cwds.size === 0) throw new Error("lsof does not say where the processes work");
  const targets = ofSession(processes(), { session, agents: agentsOf(session).map(({ agent }) => agent), folders, cwds, self: process.pid });
  for (const { pid } of targets) send(pid, "SIGTERM");

  // Read again each time: a number that is free can already be another process.
  const alive = () => {
    const now = new Map(parseRows(read("ps", ["-axww", ...FORMAT])).map(({ pid, text }) => [pid, text]));
    return targets.filter(({ pid, command }) => now.get(pid) === command);
  };
  const deadline = Date.now() + GRACE_MS;
  let left = targets.length > 0 ? alive() : [];
  while (left.length > 0 && Date.now() < deadline) {
    await sleep(300);
    left = alive();
  }
  for (const { pid, command } of left) if (!DATABASES.test(command)) send(pid, "SIGKILL");
  if (left.length > 0) {
    await sleep(300);
    left = alive();
  }
  return { stopped: targets.filter((item) => !left.includes(item)).map(({ command }) => command), left: left.map(({ command }) => command) };
}
