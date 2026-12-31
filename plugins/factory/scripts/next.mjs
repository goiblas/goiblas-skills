#!/usr/bin/env node
// Works through a batch of tasks: several at once, each in its own session in Herdr,
// of Claude or of Codex: the one the user started the batch from.
//
// Usage:
//   next.mjs start  --session <id> < batch.json    saves the batch and opens its queue in Herdr
//   next.mjs run    <batch>                        the queue: looks every minute until it is done
//   next.mjs tick   <batch>                        one look
//   next.mjs status [<batch>]                      without one, the queue of this project and every other going
//   next.mjs stop   [<batch>]                      starts no more, of this project if none is given. What is running goes on
//   next.mjs resume [<batch>]                      opens again a queue whose space was closed
//   next.mjs watch  <batch>                        warns if the queue dies and, once it is over, follows its tasks. Started by run, outside Herdr
//   next.mjs follow <batch>                        one look at the tasks of a queue that is over
//   next.mjs sidebar [off]                         puts in the sidebar of Herdr who waits for the user, or takes it away
//   next.mjs suite  <batch>                        what the full suite has to cover, as JSON, for the session that passes it
//   next.mjs suite-done <batch> --data '<json>'   how it went. In green, closes its space
//   next.mjs view                                  the queue of the current project, as JSON for the side panel
//
// Keys of batch.json: repo, cwd (main folder), parallel, maxWaiting, permissionMode,
// tasks [{issue, title, after: [issues]}] and, optional, model, effort and finalSuite: the slow
// checks are passed whole once, over what has been merged, and not in each task.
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

import { CLOSING, validateEvent } from "./lib/catalog.mjs";
import { sessionOf } from "./lib/codex-sessions.mjs";
import { gh } from "./lib/gh.mjs";
import { codexCommand, harnessOf } from "./lib/harness.mjs";
import { closeHerdr, markSpaces, openForAMoment, openInHerdr, outsideEnv, paneState, pin, sendToPane } from "./lib/herdr.mjs";
import { installMod, refreshMod, uninstallMod } from "./lib/herdr-mod.mjs";
import { lock } from "./lib/lock.mjs";
import { buildRuns } from "./lib/metrics.mjs";
import { notify } from "./lib/notify.mjs";
import { closingText, nudgeText } from "./lib/nudge.mjs";
import { updatePanel } from "./lib/panel.mjs";
import { dataDir } from "./lib/paths.mjs";
import { afterSuite, awakeSince, canStillMove, closingOf, createBatch, isFinished, isFixing, isLeftOpen, isRecheck, isReviewing, isSuiteCut, markOf, MARKS, mergedSince, needsUser, stateOf, suiteDue, suiteNeedsUser, suitePending, toLaunch, update } from "./lib/queue.mjs";
import { queueOf, queuesToShow, queueView, STOPS, suiteText } from "./lib/queue-view.mjs";
import { noteFailures, openStore, recordEvent } from "./lib/store.mjs";
import { isAsking, lastActivity } from "./lib/usage.mjs";

const MINUTE = 60_000;
const TICK_LIMIT = 5 * MINUTE; // a call that never comes back must not hold the queue
const WATCH_MS = Number(process.env.FACTORY_WATCH_MS ?? 5 * MINUTE);
const POLL_MS = Number(process.env.FACTORY_POLL_MS ?? MINUTE);
const FOLLOW_LIMIT = 7 * 24 * 60 * MINUTE;
const PUSH_SECONDS = Number(process.env.FACTORY_PUSH_SECONDS ?? 180); // for Claude to start and send one notification
// The session tells the user by itself, so the notification opens the place to answer.
const TELL_THE_USER =
  "Trabajas en una cola y el usuario no está delante. Cuando vayas a parar porque necesitas algo de él, avísale una vez con PushNotification: una línea con el número de la tarea y qué tiene que decidir. No la uses para nada más.";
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

function openQueue(batch) {
  const script = join(root(), batch.id, "plugin", "scripts", "next.mjs").replaceAll("'", `'\\''`);
  openInHerdr({ cwd: batch.cwd, label: `Cola · ${batch.repo.split("/")[1]}`, command: `node '${script}' run ${batch.id}` });
}

function start(input, session) {
  if (!session) throw new Error("--session is required");
  const id = `${now().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}-${randomUUID().slice(0, 4)}`;
  // Where the user launched it, to take them back when it ends.
  const batch = { ...createBatch(input, { id, session, now: now(), harness: harnessOf(session) }), terminal: process.env.HC_TERMINAL_ID };
  const busy = all().find((item) => item.repo === batch.repo && !item.finishedAt);
  if (busy) throw new Error(`${busy.repo} already has a queue going: ${busy.id}`);
  save(batch);
  // A copy, because the plugin's own folder can change with an update halfway through the night.
  const plugin = fileURLToPath(new URL("..", import.meta.url));
  const copy = join(root(), id, "plugin");
  cpSync(plugin, copy, { recursive: true, filter: (path) => !path.startsWith(join(plugin, "tests") + sep) });
  try {
    openQueue(batch);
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
  // Only the number of the task: its text never goes through a shell.
  const pane = openInHerdr({
    cwd: batch.cwd,
    label: `${MARKS.running} #${task.issue} ${task.title}`.slice(0, 60),
    command: sessionCommand(batch, session, `#${task.issue}`, `factory:implement ${task.issue} --persistent --worktree${batch.suite ? " --suite-later" : ""}`),
  });
  return { ...task, state: "running", session, pane, launchedAt: now(), mark: MARKS.running };
}

/** The session that passes the full suite. It belongs to the queue, not to a task. */
function launchSuite(batch) {
  const session = randomUUID();
  const pane = openInHerdr({
    cwd: batch.cwd,
    label: `${MARKS.running} Suite completa · ${batch.repo.split("/")[1]}`,
    command: sessionCommand(batch, session, "suite", `factory:next suite ${batch.id}`),
  });
  // The last one that got to the end is where this one starts from.
  const { state, startedAt, rounds, undecided, failedPanes = [] } = batch.suite;
  const since = ["pass", "fail"].includes(state) ? startedAt : batch.suite.since;
  const recheck = isRecheck(batch, since);
  return {
    ...batch,
    suite: {
      state: "running",
      session,
      pane,
      startedAt: now(),
      ...(since && { since }),
      ...(recheck && { recheck, rounds, undecided, failedPanes: state === "fail" ? [...failedPanes, batch.suite.pane] : failedPanes }),
    },
  };
}

/** `skill` ends up in a command line: only numbers, ids and flags. */
function sessionCommand(batch, session, name, skill) {
  if (batch.harness === "codex") {
    // Codex picks the id of its sessions, so until this one says which it is, it goes by the one given here.
    const { permissionMode, model, effort } = batch;
    return codexCommand(`$${skill}`, { permissionMode, model, effort, env: { FACTORY_LAUNCH: session } });
  }
  const flags = [
    `--session-id ${session}`,
    `--permission-mode ${batch.permissionMode}`,
    `--remote-control '${batch.repo.split("/")[1]} ${name}'`,
    `--append-system-prompt '${TELL_THE_USER}'`,
    ...(batch.model ? [`--model '${batch.model}'`] : []),
    ...(batch.effort ? [`--effort ${batch.effort}`] : []),
  ].join(" ");
  return `claude ${flags} '/${skill}'`;
}

const eventsOf = (db, session) =>
  db
    .prepare("SELECT type, data FROM events WHERE session_id = ? AND type != 'agent.finished' ORDER BY id")
    .all(session)
    .map(({ type, data }) => ({ type, data: JSON.parse(data) }));

/** What is known right now of a launched task. */
function look(batch, task, db) {
  const session = sessionOf(task.session) ?? task.session;
  noteFailures(db, session);
  const events = eventsOf(db, session);
  const pr = events.findLast((event) => event.data.pr && event.type.startsWith("review."))?.data.pr ?? task.pr;
  const live = pr ? JSON.parse(gh(["pr", "view", String(pr), "-R", batch.repo, "--json", "state"])).state : undefined;
  const last = lastActivity(session);
  const minutesSince = (ms) => (Date.now() - ms) / MINUTE;
  const quiet = last === null ? null : minutesSince(last);
  const awake = awakeSince(batch, now());
  const pane = paneState(task.pane);
  return {
    ...stateOf({
      events,
      pr: live,
      // Herdr does not always see a question. Reading the transcript is slow, so only when it is quiet.
      pane: pane === "open" && quiet > 1 && isAsking(session) ? "blocked" : pane,
      quietMinutes: quiet,
      launchedMinutes: minutesSince(Date.parse(task.launchedAt)),
      nudgedMinutes: task.nudgedAt ? minutesSince(Date.parse(task.nudgedAt)) : null,
      ...(awake && { awakeMinutes: minutesSince(Date.parse(awake)) }),
    }),
    reviewing: isReviewing(events),
    gone: pane === "gone",
    ...(pr && { pr }),
    ...(session !== task.session && { session }),
  };
}

/** Notices a full suite that has died, and starts one if there is something merged to pass it over. */
function moveSuite(batch, db) {
  let next = batch;
  if (next.suite?.state === "running") {
    try {
      const session = sessionOf(next.suite.session) ?? next.suite.session;
      const last = lastActivity(session);
      const minutesSince = (ms) => (Date.now() - ms) / MINUTE;
      const awake = awakeSince(next, now());
      const cut = isSuiteCut({
        pane: paneState(next.suite.pane),
        quietMinutes: last === null ? null : minutesSince(last),
        launchedMinutes: minutesSince(Date.parse(next.suite.startedAt)),
        ...(awake && { awakeMinutes: minutesSince(Date.parse(awake)) }),
      });
      if (cut) {
        next = { ...next, suite: { ...next.suite, state: "cut" } };
        recordSuite(db, next, { result: "cut" });
        if (next.finishedAt || !isFinished(next)) tellSuite(next);
      }
    } catch (error) {
      warn("full suite not looked at", error);
    }
  }
  if (suiteDue(next, now())) {
    try {
      next = launchSuite(next);
    } catch (error) {
      warn("full suite not started", error); // the next look tries again
    }
  }
  return next;
}

function recordSuite(db, batch, data) {
  const { session, startedAt, since } = batch.suite;
  try {
    const merged = mergedSince(batch, since).filter((task) => task.settledAt <= startedAt).length;
    const minutes = Math.round((Date.now() - Date.parse(startedAt)) / MINUTE);
    recordEvent(db, { type: "next.suite", session: sessionOf(session) ?? session, project: batch.repo, data: { ...data, merged, minutes } });
  } catch (error) {
    warn("event not recorded", error);
  }
}

/** Only what went wrong. While the queue goes on, its last notification says it. */
function tellSuite(batch) {
  const text = `Suite completa: ${suiteText(batch)}`;
  tell(batch, { title: text, body: batch.repo.split("/")[1], push: text, terminal: batch.suite.pane });
}

const RESULTS = ["pass", "fail", "blocked"];
const MAX_FIXES = 3;

/** The open tasks for what the suite has found, with the title they have in GitHub. */
function fixesOf(repo, issues) {
  if (!Array.isArray(issues) || issues.length > MAX_FIXES || !issues.every((issue) => Number.isInteger(issue) && issue > 0)) {
    throw new Error(`tasks must be up to ${MAX_FIXES} issue numbers`);
  }
  return [...new Set(issues)].map((issue) => {
    let title;
    try {
      title = JSON.parse(gh(["issue", "view", String(issue), "-R", repo, "--json", "title"])).title;
    } catch (error) {
      warn(`title of #${issue} not read`, error); // if the task is not there either, it is skipped when its turn comes
    }
    return { issue, title: title || "Fallo de la suite completa" };
  });
}

async function suiteDone(id, { needsUser, tasks = [], ...data }) {
  if (!RESULTS.includes(data.result)) throw new Error(`result must be one of: ${RESULTS.join(", ")}`);
  if (needsUser !== undefined && typeof needsUser !== "boolean") throw new Error("needsUser must be true or false");
  validateEvent("next.suite", data);
  const fixes = fixesOf(read(id).repo, tasks);
  let round;
  const batch = change(id, (current) => {
    if (current.suite?.state !== "running") throw new Error("that queue has no full suite going");
    round = current.suite.rounds ?? 0;
    return afterSuite(current, { result: data.result, needsUser, fixes });
  });
  recordSuite(await openStore(), batch, { ...data, round });
  if (data.result === "pass") {
    const { state, failedPanes = [] } = batch.suite;
    try {
      if (state === "pass" && failedPanes.length > 0) markSpaces(Object.fromEntries(failedPanes.map((pane) => [pane, MARKS.merged])), Object.values(MARKS));
    } catch (error) {
      warn("color not changed in Herdr", error);
    }
    return closeHerdr();
  }
  try {
    markSpaces({ [batch.suite.pane]: suiteNeedsUser(batch.suite) ? MARKS.waiting : MARKS.noted }, Object.values(MARKS));
  } catch (error) {
    warn("color not changed in Herdr", error);
  }
  if (isFixing(batch) && !suiteNeedsUser(batch.suite)) return; // the queue goes on, and its end says how it went
  if (batch.finishedAt || !isFinished(batch)) tellSuite(batch);
}

function suiteScope(id) {
  const { repo, cwd, suite, ...batch } = read(id);
  if (!suite) throw new Error("that queue has no full suite");
  return { repo, cwd, recheck: Boolean(suite.recheck), merged: mergedSince(batch, suite.since).map(({ issue, title, pr }) => ({ issue, title, pr })) };
}

const countOf = (batch, state) => batch.tasks.filter((task) => task.state === state).length;

function summary(batch) {
  const totals = ["running", "queued", "waiting", "merged", "failed", "closed", "skipped"]
    .filter((state) => countOf(batch, state) > 0)
    .map((state) => `${NAMES[state]}: ${countOf(batch, state)}`);
  return [
    `${batch.finishedAt ? "Terminada" : "En marcha"} · ${totals.join(" · ")}`,
    ...(batch.stopped ? [`No empieza más: ${STOPS[batch.stopped]}`] : []),
    ...(batch.suite ? [`Suite completa: ${suiteText(batch)}`] : []),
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

/** The queue going in this project: never the one of another. */
function mine() {
  const [batches, cwd] = here();
  const batch = queueOf(batches, cwd);
  if (batch && !batch.finishedAt) return batch.id;
  const others = batches.filter((item) => !item.finishedAt).map((item) => `${item.repo} (${item.id})`);
  throw new Error(`this project has no queue going. Others going: ${others.join(", ") || "none"}`);
}

function resume(id = mine()) {
  const batch = read(id);
  if (batch.finishedAt) throw new Error("that queue is over");
  if (sinceLastLook(id) < 3 * MINUTE) throw new Error("that queue is still going");
  openQueue(batch);
  return titled(batch);
}

function stop(id = mine()) {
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
  const waiting = batch.tasks.filter(needsUser);
  updatePanel(batch.session, {
    title: `Cola de ${batch.repo.split("/")[1]}`,
    step: `${countOf(batch, "running")} en marcha, ${countOf(batch, "queued")} en cola, ${countOf(batch, "merged")} fusionadas`,
    needs: waiting.map((task) => `#${task.issue} ${task.title}: ${task.reason}`),
    links: waiting.filter((task) => task.pr).map((task) => ({ label: `PR #${task.pr}`, url: `https://github.com/${batch.repo}/pull/${task.pr}` })),
    ...(batch.stopped && { last: `No empieza más: ${STOPS[batch.stopped]}` }),
  });
}

/** Shows in Herdr the state each task has now, and pins the ones that wait for the user. */
function showMarks(batch) {
  const moved = batch.tasks.filter((task) => task.pane && markOf(task) !== null && markOf(task) !== task.mark);
  if (moved.length === 0) return batch;
  try {
    markSpaces(Object.fromEntries(moved.map((task) => [task.pane, markOf(task)])), Object.values(MARKS));
    const tasks = batch.tasks.map((task) => {
      if (!moved.includes(task)) return task;
      const pinned = needsUser(task);
      // Only what the queue pinned is let go: the rest are the user's.
      if (pinned !== Boolean(task.pinned)) pin(task.pane, pinned);
      return { ...task, mark: markOf(task), pinned };
    });
    return { ...batch, tasks };
  } catch (error) {
    warn("colors not changed in Herdr", error); // the next look tries again
    return batch;
  }
}

const warn = (what, error) => console.error(`Warning: ${what}: ${error.message}`);

const sinceLastLook = (id) => Date.now() - statSync(pathOf(id)).mtimeMs;

/**
 * On the Mac and, with `push`, on the phone. Only Claude can write to its own app, so that opens a
 * session that does nothing else. `push` ends up in a command line: never the text of a task.
 * A click on the Mac shows `terminal`.
 */
function tell(batch, { title, body, push, terminal = batch.terminal }) {
  notify(title, body, { terminal });
  if (!push || (batch.harness === "codex" && spawnSync("claude", ["--version"]).error)) return;
  const project = batch.repo.split("/")[1];
  const message = `${project}: ${push}`.replaceAll("'", "");
  try {
    openForAMoment({
      cwd: batch.cwd,
      label: `Aviso · ${project}`,
      // Without the variable, Claude Code takes a session that has just opened for the user being there, and sends nothing.
      command: `CLAUDE_CODE_DISABLE_NOTIFICATION_PRESENCE_CHECK=1 claude --remote-control 'Aviso · ${project}' --tools PushNotification --allowedTools PushNotification --model haiku 'Llama una vez a PushNotification con este mensaje, tal cual, y termina: ${message}'`,
      seconds: PUSH_SECONDS,
    });
  } catch (error) {
    warn("phone not told", error);
  }
}

/** Tells the sessions that have gone quiet to go on. */
function nudge(batch, seen) {
  const tasks = batch.tasks.map((task) => {
    if (!seen[task.issue]?.nudge) return task;
    try {
      sendToPane(task.pane, nudgeText(Math.round((Date.now() - lastActivity(task.session)) / MINUTE)));
      return { ...task, nudgedAt: now(), nudges: (task.nudges ?? 0) + 1 };
    } catch (error) {
      warn(`#${task.issue} not nudged`, error); // the next look tries again
      return task;
    }
  });
  return { ...batch, tasks };
}

/** Tells a session that is over but never closed to finish closing. Once: the queue never closes it. */
function wrapUp(batch, db) {
  const awake = awakeSince(batch, now());
  const tasks = batch.tasks.map((task) => {
    if (!isLeftOpen(task)) return task;
    try {
      const session = sessionOf(task.session) ?? task.session;
      const last = lastActivity(session);
      const quietMinutes = last === null ? null : (Date.now() - last) / MINUTE;
      const pane = paneState(task.pane);
      const next = closingOf({
        events: eventsOf(db, session),
        // The same as in `look`: Herdr does not always see a question.
        pane: pane === "open" && quietMinutes > 1 && isAsking(session) ? "blocked" : pane,
        quietMinutes,
        ...(awake && { awakeMinutes: (Date.now() - Date.parse(awake)) / MINUTE }),
      });
      if (next === "wait") return task;
      if (next === "nudge") sendToPane(task.pane, closingText(Math.round(quietMinutes)));
      return { ...task, wrapped: true };
    } catch (error) {
      warn(`#${task.issue} not told to close`, error); // the next look tries again
      return task;
    }
  });
  return { ...batch, tasks };
}

function lookAll(batch, tasks, db) {
  const seen = {};
  for (const task of tasks) {
    try {
      seen[task.issue] = look(batch, task, db);
    } catch (error) {
      warn(`#${task.issue} not looked at`, error); // GitHub down is not a failed task
    }
  }
  return seen;
}

/** A queue that is over starts and nudges nothing, but its tasks go on when the user answers. */
async function follow(id) {
  const db = await openStore();
  change(id, (current) => {
    if (!current.finishedAt) return current;
    const seen = lookAll(current, current.tasks.filter(canStillMove), db);
    const next = wrapUp({ ...update(current, seen, now()), stopped: current.stopped }, db);
    save(next); // the same as in `tick`: a message is never sent twice
    return showMarks(moveSuite(next, db));
  });
}

async function tick(id) {
  const db = await openStore();
  let before;
  const batch = change(id, (current) => {
    before = current;
    if (current.finishedAt) return current;
    const seen = lookAll(current, current.tasks.filter((item) => item.state === "running" || needsUser(item)), db);
    let next = wrapUp(nudge(update(current, seen, now()), seen), db);
    save(next); // a nudge is never sent twice, whatever happens next
    for (const task of toLaunch(next)) {
      try {
        const launched = launch(next, task);
        next = { ...next, tasks: next.tasks.map((item) => (item.issue === task.issue ? launched : item)) };
      } catch (error) {
        warn(`#${task.issue} not started`, error); // the next look tries again
      }
      save(next); // a launched session is never forgotten, whatever happens next
    }
    next = showMarks(moveSuite(next, db));
    save(next); // the same for the session of the full suite
    return isFinished(next) && !suiteDue(next, now()) ? { ...next, finishedAt: now() } : next;
  });

  try {
    showInPanel(batch);
  } catch (error) {
    warn("panel not updated", error);
  }
  for (const task of batch.tasks) {
    const was = before.tasks.find((item) => item.issue === task.issue).state;
    if (task.state !== was && needsUser(task)) {
      const title = `#${task.issue} te necesita`;
      tell(batch, { title, body: `${task.title}. ${task.reason}`, push: (task.silent || batch.harness === "codex") && `${title}. ${task.reason}`, terminal: task.pane });
    }
  }
  if (batch.finishedAt && !before.finishedAt) {
    const totals = `${countOf(batch, "merged")} fusionadas, ${countOf(batch, "waiting")} te esperan, ${countOf(batch, "failed")} fallidas${batch.suite && batch.suite.state !== "waiting" ? `. Suite completa ${suiteText(batch)}` : ""}`;
    tell(batch, { title: "Cola terminada", body: totals, push: `cola terminada. ${totals}` });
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
          nudged: batch.tasks.filter((task) => task.nudges).length,
          nudgedMerged: batch.tasks.filter((task) => task.nudges && task.state === "merged").length,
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
  // Outside this terminal, so it goes on when the space of the queue is closed.
  spawn(process.execPath, [fileURLToPath(import.meta.url), "watch", id], { cwd: "/", env: outsideEnv(), detached: true, stdio: "ignore" }).unref();
  let shown = "";
  for (;;) {
    // In another process: each look reads the transcripts again, and an error does not end the queue.
    const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "tick", id], { encoding: "utf8", timeout: TICK_LIMIT });
    if (stderr) console.error(stderr.trim());
    const batch = read(id);
    const text = summary(batch);
    if (status === 0 && text !== shown) {
      console.log(`\n${new Date().toLocaleTimeString()}  ${text}`);
      shown = text;
    }
    if (batch.finishedAt) break;
    // While something is running, the Mac does not go to sleep by itself.
    if (process.platform === "darwin" && (countOf(batch, "running") > 0 || batch.suite?.state === "running")) {
      spawn("caffeinate", ["-i", "-t", "120"], { stdio: "ignore" }).on("error", () => {});
    }
    await sleep(POLL_MS);
  }
  release();
}

/**
 * A dead queue tells nobody. This looks from outside if it still saves the batch, as it does every
 * minute. Once the queue is over, it keeps up to date the tasks that were left waiting for the user.
 */
async function watch(id) {
  const release = lock(`watch-${id}`, 0);
  let last = Date.now();
  for (;;) {
    await sleep(WATCH_MS);
    const slept = Date.now() - last > 2 * WATCH_MS; // the queue needs its time to wake up too
    last = Date.now();
    const batch = read(id);
    if (batch.finishedAt) break;
    if (slept || sinceLastLook(id) < 2 * WATCH_MS) continue;
    if (batch.stopped !== "user" || countOf(batch, "running") > 0) {
      const what = `Para seguir: ${batch.harness === "codex" ? "$" : "/"}factory:next resume`;
      tell(batch, { title: "La cola se ha parado", body: `${batch.repo.split("/")[1]}. ${what}`, push: `la cola se ha parado. ${what}` });
    }
    break;
  }
  for (;;) {
    const batch = read(id);
    if (!batch.finishedAt || !(batch.tasks.some((task) => canStillMove(task) || isLeftOpen(task)) || suitePending(batch)) || Date.now() - Date.parse(batch.finishedAt) > FOLLOW_LIMIT) break;
    spawnSync(process.execPath, [fileURLToPath(import.meta.url), "follow", id], { stdio: "ignore", timeout: TICK_LIMIT });
    await sleep(POLL_MS);
  }
  release();
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { session: { type: "string" }, data: { type: "string" } } });
  const [command, id] = positionals;
  if (command === "start") {
    const batch = start(JSON.parse(readFileSync(0, "utf8")), values.session);
    try {
      refreshMod();
    } catch (error) {
      warn("block of the sidebar not updated", error);
    }
    console.log(`Queue ${batch.id} started: ${batch.tasks.length} tasks, ${batch.parallel} at once`);
  } else if (command === "run") {
    await run(id);
  } else if (command === "tick") {
    await tick(id);
  } else if (command === "follow") {
    await follow(id);
  } else if (command === "status") {
    console.log(status(id));
  } else if (command === "resume") {
    console.log(resume(id));
  } else if (command === "watch") {
    await watch(id);
  } else if (command === "sidebar" && id === "off") {
    uninstallMod();
    console.log("Block taken away");
  } else if (command === "sidebar" && id === undefined) {
    console.log(`Block shown in the layout "${installMod()}" of Herdr`);
  } else if (command === "suite") {
    console.log(JSON.stringify(suiteScope(id), null, 2));
  } else if (command === "suite-done") {
    await suiteDone(id, JSON.parse(values.data ?? "{}"));
  } else if (command === "view") {
    console.log(JSON.stringify(await view()));
  } else if (command === "stop") {
    console.log(stop(id));
  } else {
    throw new Error("Usage: next.mjs <start|run|tick|status|stop|resume|sidebar|watch|follow|suite|suite-done|view>");
  }
} catch (error) {
  console.error(`Next error: ${error.message}`);
  process.exitCode = 1;
}
