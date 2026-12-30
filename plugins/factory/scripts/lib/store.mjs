// Local event store, shared by every project on this machine.

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { AGENTS_AFTER, CLOSING, MODES, ROUTES, validateEvent } from "./catalog.mjs";
import { linkLaunch } from "./codex-sessions.mjs";
import { failuresOf } from "./codex-usage.mjs";
import { flowVersion } from "./flow-version.mjs";
import { panelFromEvent } from "./panel.mjs";
import { dataDir } from "./paths.mjs";
import { readSession } from "./usage.mjs";

export async function openStore() {
  // Imported here so an old Node fails with a catchable error instead of at load time.
  const sqlite = await import("node:sqlite");
  // `Database` is the current name. Older Node versions only have `DatabaseSync`.
  const Database = sqlite.Database ?? sqlite.DatabaseSync;

  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  const db = new Database(join(dataDir(), "events.db"));
  db.exec("PRAGMA busy_timeout = 3000");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id           INTEGER PRIMARY KEY,
      ts           TEXT NOT NULL,
      type         TEXT NOT NULL,
      phase        TEXT NOT NULL,
      run_id       TEXT NOT NULL,
      session_id   TEXT NOT NULL,
      project      TEXT,
      task         INTEGER,
      route        TEXT,
      mode         TEXT,
      flow_version TEXT NOT NULL,
      duration_ms  INTEGER,
      usage        TEXT,
      data         TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_run ON events (run_id);
    CREATE INDEX IF NOT EXISTS events_task ON events (project, task);
    CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
  `);
  // Columns added later. A database from before keeps its rows, with null in them.
  const columns = db.prepare("PRAGMA table_info(events)").all().map((column) => column.name);
  for (const [name, type] of [["waiting_ms", "INTEGER"], ["claude_version", "TEXT"], ["effort", "TEXT"]]) {
    if (!columns.includes(name)) db.exec(`ALTER TABLE events ADD COLUMN ${name} ${type}`);
  }
  return db;
}

function insert(db, row) {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO events (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(row));
}

/**
 * The run a session has open, or null if it has none or the last one ended. In persistent mode the
 * review comes right after the implementation, so until it starts that run is still the open one.
 */
export function openRun(db, session) {
  const run = db
    .prepare("SELECT run_id, phase FROM events WHERE session_id = ? AND type LIKE '%.started' ORDER BY id DESC LIMIT 1")
    .get(session);
  if (!run) return null;
  const events = db.prepare("SELECT type, mode, data ->> 'dryRun' AS dryRun FROM events WHERE run_id = ? AND phase = ?").all(run.run_id, run.phase);
  if (run.phase === "implement" && events.some(({ mode }) => mode === "persistent")) return run;
  return events.some(({ type, dryRun }) => CLOSING[run.phase]?.includes(type) || dryRun) ? null : run;
}

/**
 * Records one event. A `*.started` event opens a run. Later events of the same phase and
 * session join the latest run, with the time and tokens spent since it started: they are
 * running totals, so never add them up. They keep the project, task, route and mode of the run
 * unless they bring their own.
 */
export function recordEvent(db, { type, session, project = null, task = null, route = null, mode = null, data = {}, now = new Date() }) {
  if (!session) throw new Error("session is required");
  const event = validateEvent(type, data);
  if (route !== null && !ROUTES.includes(route)) throw new Error(`Unknown route "${route}". Known: ${ROUTES.join(", ")}`);
  if (mode !== null && !MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Known: ${MODES.join(", ")}`);
  linkLaunch(session);
  if (type !== "run.interrupted") noteFailures(db, session);
  // Without a phase of its own, it is about whatever the session is doing.
  const phase = event.phase ?? openRun(db, session)?.phase ?? "none";

  // A task created halfway through a review belongs to it: its time and tokens are the review's.
  const owner = ["review", "followup", "audit"].includes(data.source) ? data.source : phase;
  const run = type.endsWith(".started")
    ? undefined
    : db
        .prepare(
          "SELECT run_id, ts, project FROM events WHERE session_id = ? AND phase = ? AND type LIKE '%.started' ORDER BY id DESC LIMIT 1",
        )
        .get(session, owner);
  // The route is chosen after the run starts, so it comes from the latest event that has one.
  const latest = (column) =>
    run &&
    db
      // Of its own phase: a bug found by a review has another number, and the review goes on with its own.
      .prepare(`SELECT ${column} AS value FROM events WHERE run_id = ? AND phase = ? AND ${column} IS NOT NULL ORDER BY id DESC LIMIT 1`)
      .get(run.run_id, owner)?.value;
  const previous =
    run &&
    db
      .prepare("SELECT ts FROM events WHERE session_id = ? AND run_id != ? AND ts <= ? ORDER BY id DESC LIMIT 1")
      .get(session, run.run_id, run.ts)?.ts;
  const spent = readSession(session, run?.ts ?? now.toISOString(), previous);

  const row = {
    ts: now.toISOString(),
    type,
    phase,
    run_id: run?.run_id ?? randomUUID(),
    session_id: session,
    project: project ?? run?.project ?? null,
    task: task ?? latest("task") ?? null,
    route: route ?? latest("route") ?? null,
    mode: mode ?? latest("mode") ?? null,
    flow_version: flowVersion(),
    duration_ms: run ? now.getTime() - (spent?.startedAt ?? Date.parse(run.ts)) : null,
    usage: run && spent?.usage ? JSON.stringify(spent.usage) : null,
    data: JSON.stringify(data),
    waiting_ms: run ? (spent?.waitingMs ?? null) : null,
    claude_version: spent?.version ?? latest("claude_version") ?? null,
    effort: spent?.effort ?? (process.env.CLAUDE_EFFORT || null),
  };
  insert(db, row);
  panelFromEvent({ session, type, data, row });
  if (run && AGENTS_AFTER.includes(type)) recordAgents(db, row, spent?.agents ?? []);
}

/**
 * Codex tells no hook that a turn broke off, as Claude Code does, but it is in its files. Each one
 * is recorded once, with its own time, before whatever comes next.
 */
export function noteFailures(db, session) {
  const failures = failuresOf(session);
  if (failures.length === 0 || !openRun(db, session)) return;
  const [{ since }] = db.prepare("SELECT max(ts) AS since FROM events WHERE session_id = ? AND type LIKE '%.started'").all(session);
  const known = db.prepare("SELECT ts FROM events WHERE session_id = ? AND type = 'run.interrupted'").all(session).map(({ ts }) => ts);
  for (const { at, cause } of failures) {
    const now = new Date(at);
    const ts = now.toISOString();
    if (ts >= since && !known.includes(ts)) recordEvent(db, { type: "run.interrupted", session, data: { cause }, now });
  }
}

/** One row per subagent, with its own totals: these can be added up. */
function recordAgents(db, parent, agents) {
  for (const { agent, kind, usage, durationMs } of agents) {
    // The same agent can be resumed after a first count: the new row replaces the old one.
    db.prepare("DELETE FROM events WHERE type = 'agent.finished' AND run_id = ? AND data ->> 'agent' = ?").run(parent.run_id, agent);
    const data = { agent, kind: kind.slice(0, 60) };
    validateEvent("agent.finished", data);
    insert(db, {
      ...parent,
      type: "agent.finished",
      duration_ms: durationMs,
      waiting_ms: null,
      usage: usage ? JSON.stringify(usage) : null,
      data: JSON.stringify(data),
    });
  }
}

/** A PR can be decided several times in a review: each one tells again everything that was found. */
export function forgetFindings(db, { session, project, pr }) {
  db.prepare(`
    DELETE FROM events WHERE type IN ('review.finding', 'review.probe', 'review.followup') AND project = ? AND data ->> 'pr' = ?
    AND run_id = (SELECT run_id FROM events WHERE session_id = ? AND type = 'review.started' ORDER BY id DESC LIMIT 1)
  `).run(project, pr, session);
}

/** Replaces the last event of this type about the same PR: only its latest state matters. */
export function replacePrEvent(db, event) {
  db.prepare("DELETE FROM events WHERE type = ? AND project = ? AND data ->> 'pr' = ?").run(event.type, event.project, event.data.pr);
  recordEvent(db, event);
}
