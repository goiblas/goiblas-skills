#!/usr/bin/env node
// Works through a batch of tasks: several at once, each in its own Claude session in Herdr.
//
// Usage:
//   next.mjs start  --session <id> < batch.json    saves the batch and opens its queue in Herdr
//   next.mjs run    <batch>                        the queue: looks every minute until it is done
//   next.mjs tick   <batch>                        one look
//   next.mjs status [<batch>]                      without one, the queue of this project and every other going
//   next.mjs stop   [<batch>]                      starts no more, of this project if none is given. What is running goes on
//   next.mjs view                                  the queue of the current project, as JSON for the side panel
//
// Keys of batch.json: repo, cwd (main folder), parallel, maxWaiting, permissionMode,
// tasks [{issue, title, after: [issues]}] and, optional, model and effort.
//
// The queue is a script and costs no tokens. When to start, wait or give up is in lib/queue.mjs.
//
// Exit codes: 0 done, 1 error.

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { CLOSING } from "./lib/catalog.mjs";
import { gh } from "./lib/gh.mjs";
import { openInHerdr, paneState } from "./lib/herdr.mjs";
import { lock } from "./lib/lock.mjs";
import { buildRuns } from "./lib/metrics.mjs";
import { updatePanel } from "./lib/panel.mjs";
import { dataDir } from "./lib/paths.mjs";
import { createBatch, isFinished, stateOf, toLaunch, update } from "./lib/queue.mjs";
import { queueOf, queuesToShow, queueView, STOPS } from "./lib/queue-view.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";
import { notify } from "./lib/timer.mjs";
import { lastActivity } from "./lib/usage.mjs";

const MINUTE = 60_000;
const NAMES = { queued: "en cola", running: "en marcha", waiting: "te espera", merged: "fusionada", closed: "cerrada", failed: "fallida", skipped: "saltada" };

const root = () => join(dataDir(), "batches");
const now = () => new Date().toISOString();

function pathOf(id) {
  if (!/^[\w.-]+$/.test(id ?? "")) throw new Error(`"${id}" is not a batch`);
  return join(root(), id, "batch.json");
}

function read(id) {
  if (!existsSync(pathOf(id))) throw new Error(`there is no batch "${id}"`);
  return JSON.parse(readFileSync(pathOf(id), "utf8"));
}

function save(batch) {
  mkdirSync(join(root(), batch.id), { recursive: true, mode: 0o700 });
  writeFileSync(`${pathOf(batch.id)}.tmp`, `${JSON.stringify(batch, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${pathOf(batch.id)}.tmp`, pathOf(batch.id));
}

/** Changes the batch with nobody else in the middle: `stop` can arrive during a look. */
function change(id, action) {
  const release = lock(`batch-${id}`, 2 * MINUTE);
  try {
    const batch = action(read(id));
    save(batch);
    return batch;
  } finally {
    release();
  }
}

const all = () => (existsSync(root()) ? readdirSync(root()).filter((id) => existsSync(pathOf(id))).map(read) : []);

function start(input, session) {
  if (!session) throw new Error("--session is required");
  const id = `${now().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}-${randomUUID().slice(0, 4)}`;
  const batch = createBatch(input, { id, session, now: now() });
  const busy = all().find((item) => item.repo === batch.repo && !item.finishedAt);
  if (busy) throw new Error(`${busy.repo} already has a queue going: ${busy.id}`);
  save(batch);
  // A copy, because the plugin's own folder can change with an update halfway through the night.
  const plugin = fileURLToPath(new URL("..", import.meta.url));
  const copy = join(root(), id, "plugin");
  cpSync(plugin, copy, { recursive: true, filter: (path) => !path.startsWith(join(plugin, "tests") + sep) });
  const script = join(copy, "scripts", "next.mjs").replaceAll("'", `'\\''`);
  try {
    openInHerdr({ cwd: batch.cwd, label: `Cola · ${batch.repo.split("/")[1]}`, command: `node '${script}' run ${id}` });
  } catch (error) {
    save({ ...batch, stopped: "user", finishedAt: now() });
    throw error;
  }
  return batch;
}

function launch(batch, task) {
  // Things change between the yes and the turn of the last task.
  const { state } = JSON.parse(gh(["issue", "view", String(task.issue), "-R", batch.repo, "--json", "state"]));
  if (state !== "OPEN") return { ...task, state: "skipped", reason: "La tarea ya estaba cerrada", settledAt: now() };
  const session = randomUUID();
  const flags = [
    `--session-id ${session}`,
    `--permission-mode ${batch.permissionMode}`,
    ...(batch.model ? [`--model '${batch.model}'`] : []),
    ...(batch.effort ? [`--effort ${batch.effort}`] : []),
  ].join(" ");
  // Only the number of the task: its text never goes through a shell.
  const pane = openInHerdr({
    cwd: batch.cwd,
    label: `#${task.issue} ${task.title}`.slice(0, 60),
    command: `claude ${flags} '/factory:implement ${task.issue} --persistent --worktree'`,
  });
  return { ...task, state: "running", session, pane, launchedAt: now() };
}

/** What is known right now of a launched task. */
function look(batch, task, db) {
  const events = db
    .prepare("SELECT type, data FROM events WHERE session_id = ? AND type != 'agent.finished' ORDER BY id")
    .all(task.session)
    .map(({ type, data }) => ({ type, data: JSON.parse(data) }));
  const pr = events.findLast((event) => event.data.pr && event.type.startsWith("review."))?.data.pr ?? task.pr;
  const live = pr ? JSON.parse(gh(["pr", "view", String(pr), "-R", batch.repo, "--json", "state"])).state : undefined;
  const quiet = lastActivity(task.session);
  return {
    ...stateOf({
      events,
      pr: live,
      pane: paneState(task.pane),
      quietMinutes: quiet === null ? null : (Date.now() - quiet) / MINUTE,
      launchedMinutes: (Date.now() - Date.parse(task.launchedAt)) / MINUTE,
    }),
    ...(pr && { pr }),
  };
}

const countOf = (batch, state) => batch.tasks.filter((task) => task.state === state).length;

function summary(batch) {
  const totals = ["running", "queued", "waiting", "merged", "failed", "closed", "skipped"]
    .filter((state) => countOf(batch, state) > 0)
    .map((state) => `${NAMES[state]}: ${countOf(batch, state)}`);
  return [
    `${batch.finishedAt ? "Terminada" : "En marcha"} · ${totals.join(" · ")}`,
    ...(batch.stopped ? [`No empieza más: ${STOPS[batch.stopped]}`] : []),
    "",
    ...batch.tasks.map((task) => {
      const link = task.pr ? `  https://github.com/${batch.repo}/pull/${task.pr}` : "";
      return `${NAMES[task.state].padEnd(10)} #${task.issue} ${task.title}${task.reason ? ` — ${task.reason}` : ""}${link}`;
    }),
  ].join("\n");
}

/** The main folder of the project, also from a worktree. */
function mainFolder() {
  const { status, stdout } = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  return status === 0 ? dirname(stdout.trim()) : process.cwd();
}

/** The tokens each model has written in a session, as of its last event. */
function modelsOf(db, session) {
  const rows = db
    .prepare("SELECT * FROM events WHERE session_id = ? ORDER BY id")
    .all(session)
    .map((row) => ({ ...row, usage: row.usage && JSON.parse(row.usage), data: JSON.parse(row.data) }));
  const total = {};
  for (const run of buildRuns(rows, null, CLOSING)) {
    for (const [model, output] of Object.entries(run.models ?? {})) total[model] = (total[model] ?? 0) + output;
  }
  return total;
}

/** Every batch and the main folder of the project, with links resolved so they can be compared. */
const here = () => [all().map((item) => (existsSync(item.cwd) ? { ...item, cwd: realpathSync(item.cwd) } : item)), realpathSync(mainFolder())];

const titled = (batch) => `${batch.repo} (${batch.id})\n${summary(batch)}`;

function status(id) {
  const batches = id ? [read(id)] : queuesToShow(...here());
  if (batches.length === 0) throw new Error("there is no batch yet");
  return batches.map(titled).join("\n\n");
}

/** Without an id, only the queue of this project: never the one of another. */
function stop(id) {
  if (!id) {
    const [batches, cwd] = here();
    const mine = queueOf(batches, cwd);
    if (!mine || mine.finishedAt) {
      const others = batches.filter((batch) => !batch.finishedAt).map((batch) => `${batch.repo} (${batch.id})`);
      throw new Error(`this project has no queue going. Others going: ${others.join(", ") || "none"}`);
    }
    id = mine.id;
  }
  return titled(change(id, (batch) => ({ ...batch, stopped: batch.finishedAt ? batch.stopped : "user" })));
}

async function view() {
  const batch = queueOf(...here());
  if (!batch) return null;
  const db = await openStore();
  const models = Object.fromEntries(batch.tasks.filter((task) => task.session).map(({ session }) => [session, modelsOf(db, session)]));
  return queueView(batch, { models, savedAt: statSync(pathOf(batch.id)).mtimeMs, now: Date.now() });
}

/** The panel of the session that started the batch, so the user sees from one place who waits for them. */
function showInPanel(batch) {
  const waiting = batch.tasks.filter((task) => ["waiting", "failed"].includes(task.state));
  updatePanel(batch.session, {
    title: `Cola de ${batch.repo.split("/")[1]}`,
    step: `${countOf(batch, "running")} en marcha, ${countOf(batch, "queued")} en cola, ${countOf(batch, "merged")} fusionadas`,
    needs: waiting.map((task) => `#${task.issue} ${task.title}: ${task.reason}`),
    links: waiting.filter((task) => task.pr).map((task) => ({ label: `PR #${task.pr}`, url: `https://github.com/${batch.repo}/pull/${task.pr}` })),
    ...(batch.stopped && { last: `No empieza más: ${STOPS[batch.stopped]}` }),
  });
}

const warn = (what, error) => console.error(`Warning: ${what}: ${error.message}`);

async function tick(id) {
  const db = await openStore();
  let before;
  const batch = change(id, (current) => {
    before = current;
    if (current.finishedAt) return current;
    const seen = {};
    for (const task of current.tasks.filter((item) => ["running", "waiting", "failed"].includes(item.state))) {
      try {
        seen[task.issue] = look(current, task, db);
      } catch (error) {
        warn(`#${task.issue} not looked at`, error); // GitHub down is not a failed task
      }
    }
    let next = update(current, seen, now());
    for (const task of toLaunch(next)) {
      try {
        const launched = launch(next, task);
        next = { ...next, tasks: next.tasks.map((item) => (item.issue === task.issue ? launched : item)) };
      } catch (error) {
        warn(`#${task.issue} not started`, error); // the next look tries again
      }
      save(next); // a launched session is never forgotten, whatever happens next
    }
    return isFinished(next) ? { ...next, finishedAt: now() } : next;
  });

  try {
    showInPanel(batch);
  } catch (error) {
    warn("panel not updated", error);
  }
  for (const task of batch.tasks) {
    const was = before.tasks.find((item) => item.issue === task.issue).state;
    if (task.state !== was && ["waiting", "failed"].includes(task.state)) notify(`#${task.issue} te necesita`, `${task.title}. ${task.reason}`);
  }
  if (batch.finishedAt && !before.finishedAt) {
    notify("Cola terminada", `${countOf(batch, "merged")} fusionadas, ${countOf(batch, "waiting")} te esperan, ${countOf(batch, "failed")} fallidas`);
    try {
      recordEvent(db, {
        type: "next.finished",
        session: batch.session,
        project: batch.repo,
        data: {
          tasks: batch.tasks.length,
          parallel: batch.parallel,
          ...Object.fromEntries(["merged", "waiting", "failed", "queued"].map((state) => [state, countOf(batch, state)])),
          stopped: batch.stopped ?? "none",
          hours: Number(((Date.now() - Date.parse(batch.createdAt)) / 3_600_000).toFixed(1)),
        },
      });
    } catch (error) {
      warn("event not recorded", error);
    }
  }
  return batch;
}

async function run(id) {
  const release = lock(`queue-${id}`, 0); // two queues would start the same task twice
  process.on("SIGINT", () => (release(), process.exit(130)));
  process.on("SIGHUP", () => (release(), process.exit(129)));
  let shown = "";
  for (;;) {
    // In another process: each look reads the transcripts again, and an error does not end the queue.
    const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "tick", id], { encoding: "utf8" });
    if (stderr) console.error(stderr.trim());
    const batch = read(id);
    const text = summary(batch);
    if (status === 0 && text !== shown) {
      console.log(`\n${new Date().toLocaleTimeString()}  ${text}`);
      shown = text;
    }
    if (batch.finishedAt) break;
    // While something is running, the Mac does not go to sleep by itself.
    if (process.platform === "darwin" && countOf(batch, "running") > 0) {
      spawn("caffeinate", ["-i", "-t", "120"], { stdio: "ignore" }).on("error", () => {});
    }
    await sleep(Number(process.env.FACTORY_POLL_MS ?? MINUTE));
  }
  release();
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { session: { type: "string" } } });
  const [command, id] = positionals;
  if (command === "start") {
    const batch = start(JSON.parse(readFileSync(0, "utf8")), values.session);
    console.log(`Queue ${batch.id} started: ${batch.tasks.length} tasks, ${batch.parallel} at once`);
  } else if (command === "run") {
    await run(id);
  } else if (command === "tick") {
    await tick(id);
  } else if (command === "status") {
    console.log(status(id));
  } else if (command === "view") {
    console.log(JSON.stringify(await view()));
  } else if (command === "stop") {
    console.log(stop(id));
  } else {
    throw new Error("Usage: next.mjs <start|run|tick|status|stop|view>");
  }
} catch (error) {
  console.error(`Next error: ${error.message}`);
  process.exitCode = 1;
}
