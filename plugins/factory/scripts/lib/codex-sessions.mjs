// What Codex does not say about its sessions, written down by this plugin: which agents each one
// launched, and which session came out of each task of the queue, because Codex picks its own id.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";

const isId = (text) => /^[\w-]+$/.test(text ?? "");

function pathOf(kind, id) {
  const dir = join(dataDir(), "codex", kind);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, id);
}

/** Notes that `session` launched `agent`. Continuing it does not make it another one. */
export function noteAgent(session, { agent, kind }) {
  if (!isId(session) || agentsOf(session).some((known) => known.agent === agent)) return;
  appendFileSync(pathOf("agents", session), `${JSON.stringify({ agent, kind })}\n`);
}

/** [{ agent, kind }] */
export function agentsOf(session) {
  const path = join(dataDir(), "codex", "agents", session ?? "");
  if (!isId(session) || !existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

/** Called by the session itself: it is the only one that knows both ids. */
export function linkLaunch(session) {
  const { FACTORY_LAUNCH: launch, CODEX_THREAD_ID: thread } = process.env;
  if (isId(launch) && session === thread) writeFileSync(pathOf("launches", launch), session);
}

/** The session that came out of a launch, or null if it has not said so yet. */
export function sessionOf(launch) {
  const path = join(dataDir(), "codex", "launches", launch ?? "");
  return isId(launch) && existsSync(path) ? readFileSync(path, "utf8") : null;
}
