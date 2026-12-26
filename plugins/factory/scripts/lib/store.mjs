// Local event store, shared by every project on this machine.
// It lives in the user's home and not in ${CLAUDE_PLUGIN_DATA}, which is deleted on uninstall.

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { MODES, ROUTES, validateEvent } from "./catalog.mjs";
import { flowVersion } from "./flow-version.mjs";
import { readUsage } from "./usage.mjs";

export function dataDir() {
  return process.env.FACTORY_HOME || join(homedir(), ".goiblas-factory");
}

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
  return db;
}

/**
 * Records one event. A `*.started` event opens a run. Later events of the same phase and
 * session join the latest run, with the time and tokens spent since it started. They keep its
 * project, task, route and mode unless they bring their own.
 */
export function recordEvent(db, { type, session, project = null, task = null, route = null, mode = null, data = {} }) {
  if (!session) throw new Error("session is required");
  const { phase } = validateEvent(type, data);
  if (route !== null && !ROUTES.includes(route)) throw new Error(`Unknown route "${route}". Known: ${ROUTES.join(", ")}`);
  if (mode !== null && !MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Known: ${MODES.join(", ")}`);
  const now = new Date();

  const run = type.endsWith(".started")
    ? undefined
    : db
        .prepare(
          "SELECT run_id, ts, project FROM events WHERE session_id = ? AND phase = ? AND type LIKE '%.started' ORDER BY id DESC LIMIT 1",
        )
        .get(session, phase);
  // The route is chosen after the run starts, so it comes from the latest event that has one.
  const latest = (column) =>
    run &&
    db
      .prepare(`SELECT ${column} AS value FROM events WHERE run_id = ? AND ${column} IS NOT NULL ORDER BY id DESC LIMIT 1`)
      .get(run.run_id)?.value;
  const usage = run ? readUsage(session, run.ts) : null;

  db.prepare(
    `INSERT INTO events (ts, type, phase, run_id, session_id, project, task, route, mode, flow_version, duration_ms, usage, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    now.toISOString(),
    type,
    phase,
    run?.run_id ?? randomUUID(),
    session,
    project ?? run?.project ?? null,
    task ?? latest("task") ?? null,
    route ?? latest("route") ?? null,
    mode ?? latest("mode") ?? null,
    flowVersion(),
    run ? now.getTime() - Date.parse(run.ts) : null,
    usage ? JSON.stringify(usage) : null,
    JSON.stringify(data),
  );
}
