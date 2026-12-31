// The queue of tasks: its rules, and a whole batch with fake gh, Herdr and transcripts.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { queueOf, queuesToShow, queueView } from "../scripts/lib/queue-view.mjs";
import { afterSuite, awakeSince, canStillMove, closingOf, createBatch, isFinished, isFixing, isLeftOpen, isRecheck, isReviewing, isSuiteCut, markOf, stateOf, suiteDue, suiteNeedsUser, suitePending, toLaunch, update } from "../scripts/lib/queue.mjs";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const NOW = "2026-01-01T10:00:00.000Z";
const later = (minutes) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
const input = (changes = {}) => ({
  repo: "acme/app",
  cwd: "/app",
  parallel: 2,
  maxWaiting: 5,
  permissionMode: "auto",
  tasks: [1, 2, 3, 4].map((issue) => ({ issue, title: `Tarea ${issue}` })),
  ...changes,
});
const create = (changes) => createBatch(input(changes), { id: "b", session: "s", now: NOW });
const numbers = (tasks) => tasks.map((task) => task.issue);
/** The batch after seeing these states, one minute apart. */
const see = (batch, ...steps) => steps.reduce((current, seen, index) => update(current, seen, later(index + 1)), batch);

test("the limit is on the tasks at once, not on the queue", () => {
  const batch = create();
  assert.deepEqual(numbers(toLaunch(batch)), [1, 2]);
  const busy = see(batch, { 1: { state: "running" }, 2: { state: "running" } });
  assert.deepEqual(toLaunch(busy), []);
  assert.deepEqual(numbers(toLaunch(see(busy, { 1: { state: "merged" } }))), [3]);
  assert.deepEqual(numbers(toLaunch(see(busy, { 1: { state: "waiting", reason: "x" } }))), [3], "one that waits for the user leaves its place");
});

test("a task waits for the ones it would clash with", () => {
  const batch = create({ tasks: [{ issue: 1, title: "a" }, { issue: 2, title: "b", after: [1] }, { issue: 3, title: "c" }] });
  assert.deepEqual(numbers(toLaunch(batch)), [1, 3]);
  const waiting = see(batch, { 1: { state: "waiting" }, 3: { state: "merged" } });
  assert.deepEqual(toLaunch(waiting), []);
  assert.equal(isFinished(waiting), false, "it goes on when the user answers");
  assert.deepEqual(numbers(toLaunch(see(waiting, { 1: { state: "merged" } }))), [2]);
  assert.equal(isFinished(see(waiting, { 1: { state: "failed" } })), true);
});

test("it stops starting tasks when it should", () => {
  const two = (state, extra = {}) => ({ 1: { state, ...extra }, 2: { state, ...extra } });
  assert.equal(see(create(), two("failed")).stopped, "failures");
  assert.equal(see(create(), { 1: { state: "failed" } }, { 2: { state: "merged" } }, { 3: { state: "failed" } }).stopped, null, "not in a row");
  assert.equal(update(create(), {}, later(25 * 60)).stopped, "time");
  assert.deepEqual(toLaunch(see(create({ maxWaiting: 2 }), two("waiting"))), []);

  const limit = see(create(), { 1: { state: "waiting", usageLimit: true } });
  assert.equal(limit.stopped, "usage-limit");
  assert.equal(isFinished(limit), false);
  assert.equal(see(limit, { 1: { state: "running" } }).stopped, null, "and goes on when the limit is over");
});

test("the full suite goes once, when there is nothing left to merge", () => {
  const all = (state) => Object.fromEntries([1, 2, 3, 4].map((issue) => [issue, { state }]));
  const merged = see(create({ finalSuite: true }), all("merged"));
  assert.equal(suiteDue(merged, later(1)), true);
  assert.equal(suiteDue(see(create(), all("merged")), later(1)), false, "not asked for");
  assert.equal(suiteDue(see(create({ finalSuite: true }), all("failed")), later(1)), false, "nothing merged");
  assert.equal(suiteDue(see(create({ finalSuite: true }), { ...all("merged"), 4: { state: "running" } }), later(60)), false);
  assert.throws(() => create({ finalSuite: "yes" }), /finalSuite/);

  const going = { ...merged, suite: { state: "running", startedAt: later(2) } };
  assert.deepEqual([isFinished(going), suiteDue(going, later(3)), suitePending(going)], [false, false, true]);
  const over = { ...going, suite: { ...going.suite, state: "pass" } };
  assert.deepEqual([isFinished(over), suiteDue(over, later(90)), suitePending(over)], [true, false, false]);
});

test("a queue that stops halfway still passes the suite, and so does what is merged later", () => {
  const stopped = { ...see(create({ finalSuite: true }), { 1: { state: "merged" }, 2: { state: "merged" } }), stopped: "user" };
  assert.equal(suiteDue(stopped, later(1)), true);

  const tasks = [{ issue: 1, title: "a" }, { issue: 2, title: "b" }, { issue: 3, title: "c", after: [2] }];
  const held = see(create({ finalSuite: true, tasks }), { 1: { state: "merged" }, 2: { state: "waiting" } });
  assert.equal(isFinished(held), false, "it waits for the user");
  assert.deepEqual([suiteDue(held, later(10)), suiteDue(held, later(16))], [false, true]);
  assert.equal(suiteDue(see(held, { 2: { state: "waiting", usageLimit: true } }), later(60)), false, "it could not run");

  const finished = { ...held, finishedAt: later(3), stopped: "time", suite: { state: "pass", startedAt: later(2) } };
  assert.equal(suiteDue(finished, later(60)), false);
  const answered = update(finished, { 2: { state: "merged" } }, later(100));
  assert.deepEqual([suiteDue(answered, later(101)), suitePending(answered), suiteDue(answered, later(115))], [false, true, true]);
});

test("a session with the suite that dies is noticed, and a slow one is left alone", () => {
  const cut = (changes) => isSuiteCut({ pane: "open", quietMinutes: 1, launchedMinutes: 100, ...changes });
  assert.deepEqual([cut({}), cut({ quietMinutes: 60 }), cut({ quietMinutes: 91 }), cut({ quietMinutes: 500, awakeMinutes: 2 })], [false, false, true, false]);
  assert.deepEqual([cut({ pane: "gone" }), cut({ quietMinutes: null }), cut({ quietMinutes: null, launchedMinutes: 2 })], [true, true, false]);
});

test("reads the state of a task from its session", () => {
  const state = (changes) => stateOf({ events: [], pr: undefined, pane: "open", quietMinutes: 1, launchedMinutes: 60, ...changes }).state;
  const asked = [{ type: "review.decided", data: { outcome: "confirm" } }];
  assert.equal(state({}), "running");
  assert.equal(state({ quietMinutes: 50 }), "failed");
  assert.equal(state({ quietMinutes: 50, pr: "OPEN" }), "waiting");
  assert.equal(state({ quietMinutes: null }), "failed");
  assert.equal(state({ quietMinutes: null, launchedMinutes: 2 }), "running");
  assert.equal(state({ pane: "blocked" }), "waiting");
  assert.equal(state({ pane: "gone" }), "failed");
  assert.equal(state({ pane: "gone", pr: "MERGED" }), "merged");
  assert.equal(state({ events: asked, pr: "OPEN" }), "waiting");
  assert.equal(state({ events: [...asked, { type: "review.corrected", data: {} }], pr: "OPEN" }), "running");
  assert.equal(state({ events: [{ type: "review.decided", data: { outcome: "merge" } }], pr: "OPEN" }), "running");
  assert.equal(state({ events: [{ type: "implement.finished", data: { stop: "blocked" } }], quietMinutes: 6 }), "failed");
  assert.equal(stateOf({ events: [{ type: "run.interrupted", data: { cause: "rate-limit" } }], pane: "open", quietMinutes: 6, launchedMinutes: 60 }).usageLimit, true);
});

test("the time of a task leaves out what it waited for the user and the Mac asleep", () => {
  const launched = create();
  launched.tasks[0] = { ...launched.tasks[0], state: "running", session: "s1", launchedAt: NOW };
  const at = (batch, minutes, state) => update(batch, { 1: { state } }, later(minutes));
  const idle = (batch) => (batch.tasks[0].idleMs ?? 0) / 60_000;
  const waiting = at(at(launched, 1, "running"), 2, "waiting");
  const merged = at(at(waiting, 40, "waiting"), 62, "merged");
  assert.equal(idle(merged), 60);
  assert.match(JSON.stringify(queueView(merged, { savedAt: 0, now: 0 }).lines), /"  2 min"/);
  assert.equal(idle(at(at(launched, 1, "running"), 481, "running")), 480, "nobody looked for eight hours");
});

test("the panel shows first who waits for the user, and what each finished task took", () => {
  const batch = create({ tasks: [{ issue: 1, title: "Uno" }, { issue: 2, title: "Dos" }, { issue: 3, title: "Tres" }, { issue: 4, title: "Cuatro", after: [1, 2] }] });
  Object.assign(batch.tasks[0], { state: "merged", session: "s1", launchedAt: NOW, settledAt: later(95), pr: 11 });
  Object.assign(batch.tasks[1], { state: "waiting", session: "s2", launchedAt: NOW, settledAt: later(20), pr: 12, reason: "La PR necesita tu respuesta" });
  Object.assign(batch.tasks[2], { state: "running", session: "s3", launchedAt: later(60) });
  const models = { s1: { "claude-opus-5-6": 900, "claude-fable-5-2": 300, "claude-haiku-4-5-20251001": 10 } };
  const now = Date.parse(later(100));
  const { label, lines } = queueView(batch, { models, savedAt: now, now });
  assert.equal(label, "Cola 1/4");
  assert.match(lines[0][1], /^En marcha desde el .* · 2 a la vez$/);
  assert.deepEqual(lines.slice(1), [
    ["blank", " "],
    ["alert", "Te necesitan (1)"],
    ["item", "• #2 Dos"],
    ["dim", "  La PR necesita tu respuesta"],
    ["link", "  PR #12 · 20 min", "https://github.com/acme/app/pull/12"],
    ["blank", " "],
    ["head", "En marcha (1)"],
    ["item", "• #3 Tres"],
    ["dim", "  40 min"],
    ["blank", " "],
    ["head", "Fusionadas (1)"],
    ["item", "• #1 Uno"],
    ["link", "  PR #11 · 1 h 35 min · Opus 5.6 + Fable 5.2", "https://github.com/acme/app/pull/11"],
    ["blank", " "],
    ["head", "Pendientes (1)"],
    ["item", "• #4 Cuatro"],
    ["dim", "  Tras #2"],
  ]);
  assert.equal(queueView(batch, { savedAt: now - 6 * 60_000, now }).lines[0][0], "alert", "the queue is not running");
});

test("a project shows its unfinished queue, or the last one", () => {
  const of = (id, createdAt, finishedAt = NOW, cwd = "/app") => ({ id, cwd, createdAt, finishedAt });
  assert.equal(queueOf([of("a", later(1), null), of("b", later(2)), of("c", later(3), null, "/other")], "/app").id, "a");
  assert.equal(queueOf([of("a", later(1)), of("b", later(2))], "/app").id, "b");
  assert.equal(queueOf([of("a", later(1))], "/other"), null);
});

test("status shows the queue of the project first, and every other one going", () => {
  const of = (id, minutes, finishedAt, cwd) => ({ id, cwd, createdAt: later(minutes), finishedAt });
  const ids = (batches, cwd) => queuesToShow(batches, cwd).map((batch) => batch.id);
  const batches = [of("app-old", 1, NOW, "/app"), of("app", 2, null, "/app"), of("other", 3, null, "/other"), of("done", 4, NOW, "/done")];
  assert.deepEqual(ids(batches, "/app"), ["app", "other"]);
  assert.deepEqual(ids(batches, "/done"), ["done", "other", "app"], "its last one, even if it is over");
  assert.deepEqual(ids(batches, "/nowhere"), ["other", "app"]);
  assert.deepEqual(ids([batches[0], batches[3]], "/nowhere"), ["done"], "with none going, the last of all");
  assert.deepEqual(ids([], "/app"), []);
});

test("a quiet session gets a nudge first, and the user knows within the hour", () => {
  const look = (changes) => stateOf({ events: [], pr: "OPEN", pane: "open", quietMinutes: 31, launchedMinutes: 300, ...changes });
  assert.deepEqual(look({ quietMinutes: 29 }), { state: "running" });
  assert.deepEqual(look({}), { state: "running", nudge: true });
  assert.equal(look({ nudgedMinutes: 5, quietMinutes: 36 }).nudge, undefined, "it has its time to answer");
  assert.equal(look({ nudgedMinutes: 11, quietMinutes: 42 }).state, "waiting");
  assert.equal(look({ nudgedMinutes: 11, quietMinutes: 42, pr: undefined }).state, "failed");
  assert.equal(look({ nudgedMinutes: 15, quietMinutes: 14 }).state, "running");
  assert.equal(look({ nudgedMinutes: 22, quietMinutes: 21 }).state, "waiting", "it only answered the nudge");
  assert.equal(look({ nudgedMinutes: 90, quietMinutes: 31 }).nudge, true, "it did go on, so it can have another one");
  assert.equal(look({ quietMinutes: 46 }).state, "waiting", "the nudge could not be sent");

  const broken = [{ type: "run.interrupted", data: { cause: "server-error" } }];
  assert.equal(look({ events: broken, quietMinutes: 6 }).nudge, true);

  for (const waits of [
    { pane: "blocked" },
    { events: [{ type: "review.decided", data: { outcome: "human-review" } }] },
    { events: [{ type: "implement.finished", data: { stop: "blocked" } }] },
    { events: [{ type: "run.interrupted", data: { cause: "rate-limit" } }] },
  ]) {
    assert.equal(look(waits).state, "waiting");
    assert.equal(look(waits).nudge, undefined, "nobody answers for the user");
  }
});

test("the time with the Mac asleep is not time without working", () => {
  const batch = see(create(), { 1: { state: "running" } });
  assert.equal(awakeSince(batch, later(2)), null);
  assert.equal(awakeSince(batch, later(400)), later(400));
  const woken = update(batch, {}, later(400));
  assert.equal(awakeSince(woken, later(401)), later(400));
  assert.deepEqual(stateOf({ events: [], pane: "open", quietMinutes: 400, launchedMinutes: 500, awakeMinutes: 1 }), { state: "running" });
});

test("a research ends without a PR, and it is not a failure", () => {
  const events = [{ type: "implement.finished", data: { taskType: "research", stop: "clean" } }];
  const look = (pane) => stateOf({ events, pane, quietMinutes: 90, launchedMinutes: 120 }).state;
  assert.equal(look("open"), "waiting");
  assert.equal(look("gone"), "closed", "it was read, and what waits for it can go on");
});

test("rejects what would be unsafe or never end", () => {
  for (const [changes, message] of [
    [{ tasks: [] }, /at least one/],
    [{ tasks: [{ issue: "1; rm -rf /", title: "x" }] }, /issue number/],
    [{ tasks: [{ issue: 1, title: "a", after: [2] }, { issue: 2, title: "b" }] }, /not before it/],
    [{ tasks: [{ issue: 1, title: "a" }, { issue: 1, title: "a" }] }, /twice/],
    [{ permissionMode: "bypassPermissions" }, /permissionMode/],
    [{ model: "opus'; x" }, /model/],
    [{ parallel: 50 }, /parallel/],
  ]) {
    assert.throws(() => create(changes), message);
  }
});

test("the color of a task tells what it is doing", () => {
  const started = [{ type: "implement.started" }];
  const reviewed = [...started, { type: "review.started" }, { type: "review.decided" }];
  assert.deepEqual([isReviewing([]), isReviewing(started), isReviewing(reviewed), isReviewing([...reviewed, { type: "implement.corrected" }])], [false, false, true, false]);
  assert.equal(markOf({ state: "running", reviewing: false }), "🔵");
  assert.equal(markOf({ state: "running", reviewing: true }), "🟣");
  assert.equal(markOf({ state: "waiting", reviewing: true }), "🔴");
  assert.equal(markOf({ state: "queued" }), null);
});

test("a session that is over but never closed is told once", () => {
  const look = (more) => closingOf({ events: [{ type: "review.merged" }], pane: "open", quietMinutes: 21, ...more });
  assert.equal(look({}), "nudge");
  assert.equal(look({ quietMinutes: 16 }), "wait", "it is still closing");
  assert.equal(look({ awakeMinutes: 2 }), "wait", "the Mac was asleep");
  assert.equal(look({ pane: "blocked" }), "wait", "nobody answers for the user");
  assert.equal(look({ pane: "gone" }), "done");
  assert.equal(look({ events: [{ type: "review.closed" }], quietMinutes: 500 }), "done", "open on purpose");
  assert.deepEqual([{ state: "merged", pane: "t1" }, { state: "merged", pane: "t1", wrapped: true }, { state: "skipped" }, { state: "running", pane: "t1" }].map(isLeftOpen), [true, false, false, false]);
});

test("a full suite with failures only needs the user if they are not in tasks yet", () => {
  assert.equal(suiteNeedsUser({ state: "fail", needsUser: false }), false);
  assert.equal(suiteNeedsUser({ state: "fail", needsUser: true }), true);
  assert.equal(suiteNeedsUser({ state: "fail" }), true, "without saying it, the user looks");
  assert.equal(suiteNeedsUser({ state: "blocked", needsUser: false }), true);
  assert.equal(suiteNeedsUser({ state: "pass" }), false);
});

test("what the full suite finds is fixed in the queue, twice at most", () => {
  const over = { ...see(create({ finalSuite: true, tasks: [{ issue: 1, title: "a" }] }), { 1: { state: "merged", pr: 11 } }), suite: { state: "running", startedAt: later(5) } };
  const fail = (batch, issue, more) => afterSuite(batch, { result: "fail", needsUser: false, fixes: [{ issue, title: "x" }], ...more });
  const first = fail(over, 90);
  assert.deepEqual([first.suite.needsUser, first.suite.rounds, isFixing(first), isFinished(first)], [false, 1, true, false]);
  assert.deepEqual(toLaunch(first).map(({ issue }) => issue), [90]);

  const again = (batch) => ({ ...batch, tasks: batch.tasks.map((task) => ({ ...task, state: "merged", settledAt: task.settledAt ?? later(9) })), suite: { ...batch.suite, state: "running" } });
  const second = fail(again(first), 91);
  assert.deepEqual([second.suite.needsUser, second.suite.rounds], [false, 2]);
  const third = fail(again(second), 92);
  assert.deepEqual([third.suite.needsUser, third.tasks.length, isFixing(third)], [true, 3, false], "now the user looks at it");
  const passed = afterSuite(again(first), { result: "pass" });
  assert.deepEqual([passed.suite.state, passed.suite.rounds], ["pass", undefined]);

  assert.equal(fail(over, 1).tasks.length, 1, "a task of the queue is not taken twice");
  for (const quiet of [{ stopped: "user" }, { finishedAt: later(6) }]) {
    const only = fail({ ...over, ...quiet }, 90);
    assert.deepEqual([only.tasks.length, only.suite.needsUser], [1, false], "a queue that is over starts nothing");
  }
  const mixed = fail(over, 90, { needsUser: true });
  assert.deepEqual([mixed.tasks.length, mixed.suite.needsUser], [2, true]);
  const left = afterSuite(again(mixed), { result: "pass" });
  assert.deepEqual([left.suite.state, left.suite.needsUser], ["fail", true], "the fix is fine, the decision is still there");
});

test("only the fixes are checked again, unless something else has been merged", () => {
  const task = (more) => ({ state: "merged", settledAt: later(9), ...more });
  const since = later(5);
  assert.equal(isRecheck({ tasks: [task({ settledAt: later(1) }), task({ fix: true })] }, since), true);
  assert.equal(isRecheck({ tasks: [task({}), task({ fix: true })] }, since), false);
  assert.equal(isRecheck({ tasks: [task({ fix: true, state: "waiting" })] }, since), false);
});

test("after the queue is over, only what can still change is looked at", () => {
  assert.equal(canStillMove({ state: "waiting" }), true);
  assert.equal(canStillMove({ state: "waiting", gone: true, pr: 1 }), true, "the user can merge it by hand");
  assert.equal(canStillMove({ state: "failed", gone: true }), false);
  assert.equal(canStillMove({ state: "merged" }), false);
});

function setup() {
  const home = mkdtempSync(join(tmpdir(), "factory-next-"));
  const bin = join(home, "bin");
  const projects = join(home, "claude", "projects", "-app");
  mkdirSync(bin);
  mkdirSync(projects, { recursive: true });
  mkdirSync(join(home, "data"));
  const world = join(home, "world.json");
  const set = (changes) => writeFileSync(world, JSON.stringify({ issues: {}, prs: {}, gone: [], ...changes }));
  set({});
  const fake = (name, body) => {
    writeFileSync(join(bin, name), `#!${process.execPath}\nconst fs = require("node:fs"); const args = process.argv.slice(2); const home = ${JSON.stringify(home)};\nconst world = JSON.parse(fs.readFileSync(${JSON.stringify(world)}));\nfs.appendFileSync(home + "/${name}.log", JSON.stringify(args) + "\\n");\n${body}`);
    chmodSync(join(bin, name), 0o755);
  };
  fake("gh", `console.log(JSON.stringify({ state: args[0] === "issue" ? (world.issues[args[2]] ?? "OPEN") : (world.prs[args[2]] ?? "OPEN") }));`);
  fake(
    "herdr-app",
    `if (args[0] === "ls") {
       const { spaces } = world;
       console.log(JSON.stringify({ spaces: (spaces ?? []).map(({ id, name, terminal }) => ({ id, name, tabs: [{ id: "b", terminals: [{ terminal, pane: "p" }] }] })) }));
       process.exit(0);
     }
     const n = fs.readFileSync(home + "/herdr-app.log", "utf8").trim().split("\\n").length; console.log(JSON.stringify({ space: "s" + n, tab: "b" + n, terminal: "t" + n }));`,
  );
  fake(
    "hc",
    `if (world.gone.includes(args[1])) { console.log('{"error":{"kind":"not_found"}}'); process.exit(3); }
     console.log(JSON.stringify({ state: "live", status: { app: "claude-code", state: world.blocked?.includes(args[1]) ? "blocked" : "working" } }));`,
  );
  writeFileSync(
    join(bin, "hc"),
    readFileSync(join(bin, "hc"), "utf8") + '\nif (args[0] === "send" && world.refuses) { console.error("t1 is blocked"); process.exit(9); }',
  );
  fake("terminal-notifier", "");
  fake("codex", 'console.log("--no-daemon")');
  const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH, FACTORY_HOME: join(home, "data"), CLAUDE_CONFIG_DIR: join(home, "claude"), NODE_NO_WARNINGS: "1", HC_TERMINAL_ID: "t-main", FACTORY_POLL_MS: "50", FACTORY_WATCH_MS: "200", FACTORY_PUSH_SECONDS: "0", CODEX_THREAD_ID: "" };
  const run = (script, args, text = "") => spawnSync(process.execPath, [join(scripts, script), ...args], { encoding: "utf8", input: text, env });
  const log = (name) => (existsSync(join(home, `${name}.log`)) ? readFileSync(join(home, `${name}.log`), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const batch = (id) => JSON.parse(readFileSync(join(home, "data", "batches", id, "batch.json"), "utf8"));
  const works = (session, output = 1000, minutesAgo = 0) =>
    writeFileSync(join(projects, `${session}.jsonl`), JSON.stringify({ type: "assistant", timestamp: new Date(Date.now() - minutesAgo * 60_000).toISOString(), message: { id: "a", model: "opus", usage: { input_tokens: 0, output_tokens: output } } }));
  const record = (session, type, data) => run("event.mjs", ["record", type, "--session", session, "--project", "acme/app", "--data", JSON.stringify(data)]);
  return { home, env, set, run, log, batch, works, record };
}

test("a batch from the first task to the summary", () => {
  const { home, set, run, log, batch, works, record } = setup();
  const tasks = [1, 2, 3].map((issue) => ({ issue, title: `Tarea $(touch hacked) ${issue}` }));
  const started = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input({ tasks })));
  assert.equal(started.status, 0, started.stderr);
  const id = started.stdout.match(/Queue (\S+)/)[1];
  assert.ok(existsSync(join(home, "data", "batches", id, "plugin", "skills")), "the copy keeps the version of the flow");
  assert.match(run("next.mjs", ["start", "--session", "main"], JSON.stringify(input())).stderr, /already has a queue/);

  const tick = () => {
    const result = run("next.mjs", ["tick", id]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    return batch(id).tasks;
  };
  const [first, second, third] = tick();
  assert.deepEqual([first.state, second.state, third.state], ["running", "running", "queued"]);
  const spaces = log("herdr-app").map(([, command, options]) => ({ command, ...JSON.parse(options) }));
  assert.ok(spaces.every(({ command, focus, folder }) => command === "space.new" && focus === false && folder === "/app"));
  const commands = spaces.map(({ argv }) => argv.at(-1));
  assert.match(commands[1], /^claude --session-id [\w-]{36} --permission-mode auto --remote-control 'app #1' --append-system-prompt '[^']+' '\/factory:implement 1 --persistent --worktree'$/);
  assert.equal(commands.join().includes("hacked"), false);

  works(first.session);
  works(second.session);
  record(first.session, "review.started", { pr: 11 });
  record(first.session, "review.merged", { pr: 11 });
  record(second.session, "review.started", { pr: 12 });
  record(second.session, "review.decided", { pr: 12, outcome: "confirm" });
  const now = tick();
  assert.deepEqual(now.map((task) => task.state), ["merged", "waiting", "running"]);
  const panel = JSON.parse(readFileSync(join(home, "data", "panels", "main.json"), "utf8"));
  assert.match(panel.needs[0], /^#2 .*necesita tu respuesta/);
  assert.match(panel.links[0].url, /pull\/12$/);
  assert.equal(log("terminal-notifier").length, 1);
  const click = () => log("terminal-notifier").at(-1).at(-1);
  assert.match(click(), new RegExp(`agent\\.focus' '{"terminal":"${second.pane}"}'$`), "a click shows the task that waits");

  set({ prs: { 12: "MERGED" }, gone: ["t4"] }); // the user merges one and the session of the other dies
  assert.deepEqual(tick().map((task) => task.state), ["merged", "merged", "failed"]);
  assert.match(click(), /"terminal":"t-main"/, "and when it ends, the session that launched it");
  assert.match(run("next.mjs", ["status"]).stdout, /^acme\/app \(.+\)\nTerminada · fusionada: 2 · fallida: 1\n/);
  assert.match(run("event.mjs", ["list"]).stdout, /next\.finished.*"merged":2/);
});

test("the queue opens the full suite at the end, and says how it went", () => {
  const { run, log, batch, works, record, set } = setup();
  const start = () => run("next.mjs", ["start", "--session", "main"], JSON.stringify(input({ finalSuite: true, tasks: [{ issue: 1, title: "Secreto" }] }))).stdout.match(/Queue (\S+)/)[1];
  const commands = () => log("herdr-app").filter(([, name]) => name === "space.new").map(([, , options]) => JSON.parse(options).argv.at(-1));
  const id = start();
  const tick = () => assert.equal(run("next.mjs", ["tick", id]).stderr, "");
  tick();
  assert.match(commands().at(-1), /'\/factory:implement 1 --persistent --worktree --suite-later'$/);
  const { session } = batch(id).tasks[0];
  works(session);
  record(session, "review.started", { pr: 11 });
  record(session, "review.merged", { pr: 11 });
  tick();
  assert.ok(commands().at(-1).endsWith(`'/factory:next suite ${id}'`));
  assert.deepEqual([batch(id).suite.state, batch(id).finishedAt], ["running", null]);
  works(batch(id).suite.session);
  tick();
  assert.equal(commands().length, 3, "opened once: the queue, the task and the suite");
  assert.deepEqual(JSON.parse(run("next.mjs", ["suite", id]).stdout), { repo: "acme/app", cwd: "/app", recheck: false, merged: [{ issue: 1, title: "Secreto", pr: 11 }] });

  const done = (data) => run("next.mjs", ["suite-done", id, "--data", JSON.stringify(data)]);
  assert.match(done({ result: "great" }).stderr, /result must be/);
  assert.equal(batch(id).suite.state, "running");
  assert.equal(done({ result: "fail", checks: 3, failed: 1 }).stderr, "");
  assert.match(done({ result: "pass" }).stderr, /no full suite going/);
  assert.equal(log("terminal-notifier").length, 0, "the end of the queue says it");
  tick();
  assert.ok(batch(id).finishedAt);
  assert.match(log("terminal-notifier").at(-1).join(" "), /1 fusionadas.*Suite completa con fallos/);
  assert.match(run("event.mjs", ["list"]).stdout, /next\.suite.*"merged":1/);
  assert.match(run("next.mjs", ["status"]).stdout, /Suite completa: con fallos/);

  const second = start();
  run("next.mjs", ["tick", second]);
  works(batch(second).tasks[0].session);
  record(batch(second).tasks[0].session, "review.merged", { pr: 12 });
  run("next.mjs", ["tick", second]);
  set({ gone: [batch(second).suite.pane] });
  run("next.mjs", ["tick", second]);
  assert.equal(batch(second).suite.state, "cut");
  assert.ok(batch(second).finishedAt, "it does not hold the queue");
});

test("the queue fixes what the full suite finds and repeats what failed", () => {
  const { run, set, batch, works, record, log } = setup();
  const id = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input({ finalSuite: true, tasks: [{ issue: 1, title: "Secreto" }] }))).stdout.match(/Queue (\S+)/)[1];
  const tick = () => assert.equal(run("next.mjs", ["tick", id]).stderr, "");
  const opened = () => log("herdr-app").filter(([, name]) => name === "space.new").map(([, , options]) => JSON.parse(options).argv.at(-1));
  const status = () => run("next.mjs", ["status", id]).stdout;
  const done = (data) => run("next.mjs", ["suite-done", id, "--data", JSON.stringify(data)]);
  const merge = (index) => {
    const { session, issue } = batch(id).tasks[index];
    works(session);
    record(session, "review.merged", { pr: issue + 10 });
    record(session, "review.closed", { pr: issue + 10 });
    tick();
  };
  tick();
  merge(0);
  const suite = batch(id).suite.pane;
  for (const tasks of ["90", [1, 2, 3, 4], ["1; rm -rf /"], [0]]) assert.match(done({ result: "fail", tasks }).stderr, /issue numbers/);
  assert.equal(done({ result: "fail", failed: 1, created: 1, needsUser: false, tasks: [90] }).stderr, "");
  assert.match(status(), /con fallos, arreglándolos/);
  assert.equal(log("terminal-notifier").length, 0, "nobody is needed");
  tick();
  assert.match(opened().at(-1), /'\/factory:implement 90 --persistent --worktree --suite-later'$/);
  assert.equal(batch(id).finishedAt, null);

  merge(1);
  assert.match(opened().at(-1), /factory:next suite/);
  assert.match(status(), /repitiendo lo que falló/);
  const scope = JSON.parse(run("next.mjs", ["suite", id]).stdout);
  assert.deepEqual([scope.recheck, scope.merged.map(({ issue }) => issue)], [true, [90]]);

  set({ spaces: [{ id: "s", name: "🟠 Suite completa · app", terminal: suite }] });
  assert.equal(done({ result: "pass", checks: 1 }).stderr, "");
  const renamed = log("herdr-app").filter(([, name]) => name === "space.rename").map(([, , options]) => JSON.parse(options).name);
  assert.equal(renamed.at(-1), "🟢 Suite completa · app");
  tick();
  assert.ok(batch(id).finishedAt);
  assert.match(status(), /Suite completa: en verde/);
  assert.match(run("event.mjs", ["list"]).stdout, /next\.suite.*"result":"pass".*"round":1/);
});

test("the space of a full suite is red only when it needs the user", () => {
  const { run, set, batch, works, record, log } = setup();
  for (const [extra, mark, text] of [
    [{ needsUser: false }, "🟠", /con fallos, ya en tareas/],
    [{ needsUser: true }, "🔴", /con fallos$/m],
    [{}, "🔴", /con fallos$/m],
  ]) {
    const id = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input({ finalSuite: true, tasks: [{ issue: 1, title: "Secreto" }] }))).stdout.match(/Queue (\S+)/)[1];
    run("next.mjs", ["tick", id]);
    works(batch(id).tasks[0].session);
    record(batch(id).tasks[0].session, "review.merged", { pr: 11 });
    run("next.mjs", ["tick", id]);
    set({ spaces: [{ id: "s", name: "🔵 Suite completa · app", terminal: batch(id).suite.pane }] });
    const done = (data) => run("next.mjs", ["suite-done", id, "--data", JSON.stringify({ result: "fail", failed: 1, created: 1, ...data })]);
    assert.match(done({ needsUser: "no" }).stderr, /true or false/);
    assert.equal(done(extra).stderr, "");
    const renamed = log("herdr-app").filter(([, name]) => name === "space.rename").map(([, , options]) => JSON.parse(options).name);
    assert.equal(renamed.at(-1), `${mark} Suite completa · app`);
    set({});
    run("next.mjs", ["tick", id]);
    assert.match(run("next.mjs", ["status", id]).stdout, text);
  }
});

test("a stopped session is noticed although its file has just been touched", () => {
  const { home, run, batch, works, record } = setup();
  const id = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input())).stdout.match(/Queue (\S+)/)[1];
  run("next.mjs", ["tick", id]);
  const [first, second] = batch(id).tasks;
  works(first.session, 1000, 50);
  record(first.session, "review.started", { pr: 11 });
  works(second.session, 1000, 50);
  const agents = join(home, "claude", "projects", "-app", second.session, "subagents");
  mkdirSync(agents, { recursive: true });
  writeFileSync(join(agents, "agent-a1.jsonl"), JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { id: "b" } }));
  run("next.mjs", ["tick", id]);
  assert.equal(batch(id).tasks[0].state, "waiting");
  assert.match(batch(id).tasks[0].reason, /45 minutos/);
  assert.equal(batch(id).tasks[1].state, "running", "its agent is working");
});

/** A batch with its first task quiet for that long. */
function quietBatch(minutes) {
  const world = setup();
  const id = world.run("next.mjs", ["start", "--session", "main"], JSON.stringify(input({ parallel: 1, tasks: [{ issue: 1, title: "Secreto" }] }))).stdout.match(/Queue (\S+)/)[1];
  world.run("next.mjs", ["tick", id]);
  const { session } = world.batch(id).tasks[0];
  world.works(session, 1000, minutes);
  world.record(session, "review.started", { pr: 11 });
  const transcript = join(world.home, "claude", "projects", "-app", `${session}.jsonl`);
  const write = (entry) => writeFileSync(transcript, `\n${JSON.stringify({ timestamp: new Date().toISOString(), ...entry })}`, { flag: "a" });
  const sent = () => world.log("hc").filter(([command]) => command === "send");
  return { ...world, id, write, sent, task: () => world.batch(id).tasks[0] };
}

test("the nudge is sent once, and it does not count as work", () => {
  const { id, run, sent, task, write, log } = quietBatch(31);
  run("next.mjs", ["tick", id]);
  assert.equal(sent().length, 1);
  const [, pane, text] = sent()[0];
  assert.equal(pane, task().pane);
  assert.match(text, /^Aviso automático de la cola de factory.*31 minutos/);
  assert.equal(text.includes("\n"), false);
  write({ type: "user", message: { content: text } });
  run("next.mjs", ["tick", id]);
  assert.deepEqual([sent().length, task().state, task().nudges, task().nudge], [1, "running", 1, undefined]);
  assert.equal(log("terminal-notifier").length, 0);
});

test("a merged session left open is reminded once, also when the queue is over", () => {
  const { id, run, sent, record, task, batch } = quietBatch(21);
  record(task().session, "review.merged", { pr: 11 });
  run("next.mjs", ["tick", id]);
  assert.ok(batch(id).finishedAt);
  assert.deepEqual([sent().length, task().state, task().wrapped], [1, "merged", true]);
  assert.match(sent()[0][2], /close\.mjs session/);
  assert.equal(sent()[0][2].includes("\n"), false);
  run("next.mjs", ["follow", id]);
  assert.equal(sent().length, 1);

  const recent = quietBatch(2);
  recent.record(recent.task().session, "review.merged", { pr: 11 });
  recent.run("next.mjs", ["tick", recent.id]);
  assert.deepEqual([recent.sent().length, recent.task().wrapped], [0, undefined]);
  recent.works(recent.task().session, 1000, 21);
  recent.run("next.mjs", ["follow", recent.id]);
  assert.deepEqual([recent.sent().length, recent.task().wrapped], [1, true]);
});

test("a question is never answered with a nudge, and one that cannot be sent is tried again", () => {
  const asking = quietBatch(31);
  asking.write({ type: "assistant", timestamp: new Date(Date.now() - 31 * 60_000).toISOString(), message: { id: "q", content: [{ type: "tool_use", id: "1", name: "AskUserQuestion" }] } });
  asking.run("next.mjs", ["tick", asking.id]);
  assert.deepEqual([asking.sent().length, asking.task().state], [0, "waiting"]);

  const refused = quietBatch(31);
  refused.set({ refuses: true });
  assert.match(refused.run("next.mjs", ["tick", refused.id]).stderr, /not nudged.*blocked/);
  assert.deepEqual([refused.task().state, refused.task().nudgedAt], ["running", undefined]);
  refused.set({});
  refused.run("next.mjs", ["tick", refused.id]);
  assert.equal(refused.task().nudges, 1);
});

test("a batch started from Codex opens its tasks there", () => {
  const { home, env, log, batch } = setup();
  const day = join(home, "codex/sessions/2026/12/30");
  mkdirSync(day, { recursive: true });
  const run = (script, args, more = {}, text = "") =>
    spawnSync(process.execPath, [join(scripts, script), ...args], { encoding: "utf8", input: text, env: { ...env, CODEX_HOME: join(home, "codex"), ...more } });
  const started = run("next.mjs", ["start", "--session", "main"], { CODEX_THREAD_ID: "main" }, JSON.stringify(input({ tasks: [{ issue: 1, title: "Secreto" }] })));
  assert.equal(started.status, 0, started.stderr);
  const id = started.stdout.match(/Queue (\S+)/)[1];
  const tick = () => {
    const { status, stderr } = run("next.mjs", ["tick", id]);
    assert.deepEqual([status, stderr], [0, ""]);
    return batch(id).tasks[0];
  };
  const { session: launch } = tick();
  const command = JSON.parse(log("herdr-app").at(-1)[2]).argv.at(-1);
  assert.match(command, /^FACTORY_LAUNCH='[\w-]{36}' codex --no-daemon --approve-for-me .*'\$factory:implement 1 --persistent --worktree'$/);
  assert.ok(command.includes(launch));

  // Codex picks its own id, and the first event of the session says which launch it comes from.
  const own = { CODEX_THREAD_ID: "thread-1", FACTORY_LAUNCH: launch };
  const line = { timestamp: new Date().toISOString(), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "c" } };
  writeFileSync(join(day, "rollout-x-thread-1.jsonl"), JSON.stringify(line));
  const record = (type, data) => run("event.mjs", ["record", type, "--session", "thread-1", "--project", "acme/app", "--data", JSON.stringify(data)], own);
  assert.equal(record("implement.started", {}).status, 0);
  const task = tick();
  assert.deepEqual([task.state, task.session], ["running", "thread-1"]);
  record("review.started", { pr: 11 });
  record("review.decided", { pr: 11, outcome: "confirm" });
  assert.deepEqual([tick().state, batch(id).tasks[0].pr], ["waiting", 11]);
});

test("the phone is told by the session if it can, and by the queue if not", () => {
  const notices = (world) => world.log("herdr-app").filter(([, command]) => command === "space.new").map(([, , options]) => JSON.parse(options).argv.at(-1)).filter((command) => command.includes("PushNotification --allowedTools"));

  const stuck = quietBatch(50);
  stuck.run("next.mjs", ["tick", stuck.id]);
  assert.equal(stuck.log("terminal-notifier").length, 2);
  const [needs, over] = notices(stuck);
  assert.match(needs, /^CLAUDE_CODE_DISABLE_NOTIFICATION_PRESENCE_CHECK=1 claude --remote-control 'Aviso · app' .*: app: #1 te necesita\. Lleva más de 45 minutos sin avanzar'$/);
  assert.match(over, /app: cola terminada\. 0 fusionadas, 1 te esperan, 0 fallidas'$/);
  assert.equal([needs, over].join().includes("Secreto"), false, "the title of a task never goes through a shell");

  const asked = quietBatch(1);
  asked.record(asked.task().session, "review.decided", { pr: 11, outcome: "confirm" });
  asked.run("next.mjs", ["tick", asked.id]);
  assert.equal(asked.task().state, "waiting");
  assert.equal(notices(asked).some((command) => command.includes("te necesita")), false);
});

test("a queue that dies is noticed from outside, and can go on", async () => {
  const { env, id, run, log, home } = quietBatch(1);
  const queue = spawn(process.execPath, [join(scripts, "next.mjs"), "run", id], { env: { ...env, FACTORY_WATCH_MS: "1500" }, stdio: "ignore" });
  await new Promise((done) => setTimeout(done, 2500)); // it has looked at least once
  queue.kill("SIGKILL"); // before any assertion: a queue left alive would never let the tests end
  assert.equal(log("terminal-notifier").length, 0);
  for (let i = 0; i < 100 && log("terminal-notifier").length === 0; i += 1) await new Promise((done) => setTimeout(done, 100));
  assert.match(log("terminal-notifier")[0].join(" "), /La cola se ha parado/);
  assert.match(run("next.mjs", ["resume", id]).stderr, /still going/);
  const file = join(home, "data", "batches", id, "batch.json");
  utimesSync(file, new Date(), new Date(Date.now() - 10 * 60_000));
  assert.match(run("next.mjs", ["resume", id]).stdout, /^acme\/app/);
  // Not the last one: the session that told the phone closes on its own meanwhile.
  const opened = log("herdr-app").filter(([, name, options]) => name === "space.new" && options.includes(`run ${id}`));
  assert.equal(opened.length, 2, "when it started and now");
});

test("the space of a task shows its state, also when the queue is over", () => {
  const { id, run, set, record, task, log, batch } = quietBatch(1);
  const { session, pane } = task();
  const done = (command) => log("herdr-app").filter(([, name]) => name === command).map(([, , options]) => JSON.parse(options));
  const world = (name, more) => set({ spaces: [{ id: "s9", name: "otro", terminal: "t99" }, { id: "s2", name, terminal: pane }], ...more });
  assert.equal(done("space.new").at(-1).name, "🔵 #1 Secreto");

  world("🔵 #1 Mi nombre");
  run("next.mjs", ["tick", id]);
  assert.deepEqual(done("space.rename"), [{ id: "s2", name: "🟣 #1 Mi nombre" }], "the user can rename the rest");
  assert.deepEqual(done("terminal.pin"), []);

  world("🟣 #1 Mi nombre");
  record(session, "review.decided", { pr: 11, outcome: "confirm" });
  run("next.mjs", ["tick", id]);
  assert.equal(done("space.rename").at(-1).name, "🔴 #1 Mi nombre");
  assert.deepEqual(done("terminal.pin"), [{ terminal: pane, pinned: true }]);
  assert.ok(batch(id).finishedAt);
  const looks = () => log("herdr-app").filter(([command]) => command === "ls").length;
  const before = looks();
  run("next.mjs", ["follow", id]);
  assert.equal(looks(), before, "nothing has changed");

  world("🔴 #1 Mi nombre");
  record(session, "review.corrected", { pr: 11 });
  assert.equal(run("next.mjs", ["follow", id]).stderr, "");
  assert.equal(done("space.rename").at(-1).name, "🟣 #1 Mi nombre");
  assert.deepEqual(done("terminal.pin").at(-1), { terminal: pane, pinned: false });

  set({ prs: { 11: "MERGED" }, gone: [pane] });
  run("next.mjs", ["follow", id]);
  assert.equal(task().state, "merged");
});

test("the watcher keeps following what the queue left waiting", async () => {
  const { env, id, run, set, record, task } = quietBatch(1);
  record(task().session, "review.decided", { pr: 11, outcome: "confirm" });
  run("next.mjs", ["tick", id]);
  const watcher = spawn(process.execPath, [join(scripts, "next.mjs"), "watch", id], { env, stdio: "ignore" });
  const ended = new Promise((done) => watcher.on("exit", done));
  set({ prs: { 11: "MERGED" }, gone: [task().pane] });
  const timer = setTimeout(() => watcher.kill("SIGKILL"), 15_000);
  assert.equal(await ended, 0, "it ends when there is nothing left to follow");
  clearTimeout(timer);
  assert.equal(task().state, "merged");
});

test("the queue is seen from any folder of the project, and from no other", () => {
  const { home, env, run, batch, record } = setup();
  const app = join(realpathSync(home), "app");
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: app, encoding: "utf8" }).status, 0);
  mkdirSync(app);
  git("init", "-q");
  git("-c", "user.name=a", "-c", "user.email=a@a", "commit", "-q", "--allow-empty", "-m", "x");
  git("worktree", "add", "-q", join(home, "copy"));
  const id = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input({ cwd: app }))).stdout.match(/Queue (\S+)/)[1];
  run("next.mjs", ["tick", id]);
  record(batch(id).tasks[0].session, "review.started", { pr: 11 });
  const view = (cwd) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(scripts, "next.mjs"), "view"], { cwd, encoding: "utf8", env });
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  };
  assert.equal(view(app).label, "Cola 0/4");
  assert.deepEqual(view(join(home, "copy")), view(app));
  assert.equal(view(home), null);
});

test("with a queue in two projects, stop only touches the one of this folder", () => {
  const { home, env, run, batch } = setup();
  const [app, other, nowhere] = ["app", "other", "nowhere"].map((name) => join(realpathSync(home), name));
  for (const folder of [app, other, nowhere]) mkdirSync(folder);
  const start = (repo, cwd) => run("next.mjs", ["start", "--session", repo.replace("/", "-")], JSON.stringify(input({ repo, cwd }))).stdout.match(/Queue (\S+)/)[1];
  const first = start("acme/app", app);
  const second = start("acme/other", other); // the last one started
  const next = (cwd, ...args) => spawnSync(process.execPath, [join(scripts, "next.mjs"), ...args], { cwd, encoding: "utf8", env });

  const { stdout } = next(app, "status");
  assert.ok(stdout.startsWith(`acme/app (${first})\n`), stdout);
  assert.ok(stdout.includes(`\n\nacme/other (${second})\n`), stdout);

  const lost = next(nowhere, "stop");
  assert.equal(lost.status, 1);
  assert.ok(lost.stderr.includes(`acme/other (${second})`), lost.stderr);
  assert.deepEqual([batch(first).stopped, batch(second).stopped], [null, null]);

  assert.equal(next(app, "stop").status, 0);
  assert.deepEqual([batch(first).stopped, batch(second).stopped], ["user", null]);
  assert.equal(next(app, "stop", second).status, 0);
  assert.equal(batch(second).stopped, "user");
});

test("a closed task is skipped, stop starts no more and GitHub down is not a failure", () => {
  const { home, set, run, batch, works } = setup();
  set({ issues: { 1: "CLOSED" } });
  const id = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input())).stdout.match(/Queue (\S+)/)[1];
  run("next.mjs", ["tick", id]);
  assert.deepEqual(batch(id).tasks.map((task) => task.state), ["skipped", "running", "queued", "queued"]);
  works(batch(id).tasks[1].session);
  assert.match(run("next.mjs", ["stop", id]).stdout, /la has parado tú/);
  run("next.mjs", ["tick", id]);
  assert.deepEqual(batch(id).tasks.map((task) => task.state), ["skipped", "running", "queued", "queued"]);
  assert.equal(batch(id).finishedAt, null);
  const hc = join(home, "bin", "hc");
  const working = readFileSync(hc);
  writeFileSync(hc, "#!/bin/sh\nexit 1\n");
  assert.match(run("next.mjs", ["tick", id]).stderr, /not looked at/);
  assert.equal(batch(id).tasks[1].state, "running");
  writeFileSync(hc, working);
  set({ blocked: [batch(id).tasks[1].pane] });
  run("next.mjs", ["tick", id]);
  assert.match(batch(id).tasks[1].reason, /permiso o una respuesta/);
});

test("the queue ends by itself, and there cannot be two of the same", () => {
  const { set, run } = setup();
  set({ issues: { 1: "CLOSED", 2: "CLOSED", 3: "CLOSED", 4: "CLOSED" } });
  const id = run("next.mjs", ["start", "--session", "main"], JSON.stringify(input())).stdout.match(/Queue (\S+)/)[1];
  const result = run("next.mjs", ["run", id]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Terminada · saltada: 4/);
});

test("letting go of a lock twice does not take it from the next session", () => {
  const { env } = setup();
  const code = `const { lock } = await import(${JSON.stringify(join(scripts, "lib", "lock.mjs"))}); const first = lock("x", 0); first(); lock("x", 0); first(); try { lock("x", 0); } catch { console.log("held"); }`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env }).stdout, "held\n");
});

test("two sessions never touch the main folder at the same time, and a dead one does not block it", async () => {
  const { home, env, run } = setup();
  const slow = spawn(process.execPath, [join(scripts, "lock.mjs"), "acme/app", "--", "sh", "-c", `sleep 1; echo first >> ${home}/order`], { env });
  while (!existsSync(join(home, "data", "locks", "acme-app-folder", "pid"))) await new Promise((done) => setTimeout(done, 20));
  assert.equal(run("lock.mjs", ["acme/app", "--", "sh", "-c", `echo second >> ${home}/order; exit 3`]).status, 3);
  assert.equal(readFileSync(join(home, "order"), "utf8"), "first\nsecond\n");
  slow.kill();
  const abandoned = join(home, "data", "locks", "acme-app-folder");
  mkdirSync(abandoned);
  writeFileSync(join(abandoned, "pid"), "999999999");
  assert.equal(run("lock.mjs", ["acme/app", "--", "true"]).status, 0);
});
