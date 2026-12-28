// What the retro reads: transcripts, runs, metrics and schedule.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CLOSING } from "../scripts/lib/catalog.mjs";
import { buildRuns, costOf, measure } from "../scripts/lib/metrics.mjs";
import { isDue } from "../scripts/lib/schedule.mjs";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));

function setup(extra = {}) {
  const home = mkdtempSync(join(tmpdir(), "factory-retro-"));
  const bin = join(home, "bin");
  mkdirSync(bin);
  const transcripts = join(home, "claude", "projects", "-app");
  mkdirSync(join(transcripts, "s1", "subagents", "workflows", "wf1"), { recursive: true });
  const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH, FACTORY_HOME: join(home, "data"), CLAUDE_CONFIG_DIR: join(home, "claude"), NODE_NO_WARNINGS: "1", CLAUDE_EFFORT: "high", ...extra };
  const run = (script, args, input = "") => spawnSync(process.execPath, [join(scripts, script), ...args], { encoding: "utf8", input, env });
  const record = (type, data = {}, ...args) => run("event.mjs", ["record", type, "--session", "s1", "--data", JSON.stringify(data), ...args]);
  const gh = (answers) => {
    writeFileSync(join(bin, "gh"), `#!${process.execPath}\nconst answers = ${JSON.stringify(answers)}; const key = process.argv.slice(2, 4).join(" ");\nconst hit = Object.keys(answers).find((item) => key.startsWith(item));\nif (!hit) process.exit(1); console.log(JSON.stringify(answers[hit]));`);
    chmodSync(join(bin, "gh"), 0o755);
  };
  const events = async () => {
    const sqlite = await import("node:sqlite");
    const db = new (sqlite.Database ?? sqlite.DatabaseSync)(join(home, "data", "events.db"));
    return db.prepare("SELECT * FROM events ORDER BY id").all().map((row) => ({ ...row, data: JSON.parse(row.data), usage: row.usage && JSON.parse(row.usage) }));
  };
  return { home, transcripts, run, record, gh, events };
}

const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const said = (id, seconds, output = 10, content = []) => ({ type: "assistant", version: "2.1.358", timestamp: at(seconds), message: { id, model: "opus", content, usage: { input_tokens: 1, output_tokens: output } } });
const typed = (seconds, content) => ({ type: "user", timestamp: at(seconds), message: { content } });
const lines = (entries) => entries.map((entry) => JSON.stringify(entry)).join("\n");

test("tells the time waiting for the user from the time of background tasks", async () => {
  const { transcripts, record, events } = setup();
  record("implement.started");
  writeFileSync(
    join(transcripts, "s1.jsonl"),
    lines([
      said("a", 10),
      typed(70, "cambia esto"), // 60 s
      said("b", 80, 10, [{ type: "tool_use", id: "t1", name: "AskUserQuestion" }]),
      typed(110, [{ type: "tool_result", tool_use_id: "t1" }]), // 30 s
      said("c", 120, 10, [{ type: "tool_use", id: "t2", name: "Bash" }]),
      typed(500, [{ type: "tool_result", tool_use_id: "t2" }]),
      said("d", 510),
      typed(900, "<task-notification>done</task-notification>"),
      said("e", 910),
      typed(1900, "Another Claude session sent a message:\n<teammate-message>done</teammate-message>"),
      said("f", 1910),
      { ...typed(2900, "done"), origin: { kind: "peer" } },
    ]),
  );
  record("implement.round", { round: 1 });
  const [, round] = await events();
  assert.equal(Math.round(round.waiting_ms / 1000), 90);
  assert.equal(round.claude_version, "2.1.358");
  assert.equal(round.effort, "high");
});

const minutesWaited = async (entries, { agent = [], env = {} } = {}) => {
  const { transcripts, record, events } = setup(env);
  record("review.started", { pr: 1 });
  writeFileSync(join(transcripts, "s1.jsonl"), lines(entries));
  if (agent.length > 0) writeFileSync(join(transcripts, "s1", "subagents", "agent-abc.jsonl"), lines(agent));
  record("review.round", { pr: 1 });
  return Math.round((await events())[1].waiting_ms / 60_000);
};
const MINUTE = 60;
const ended = (id) => `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${id}</tool-use-id>\n</task-notification>`;

test("waiting in the PR for the user counts as waiting, and other background commands do not", async () => {
  const wait = (command) =>
    minutesWaited([
      said("a", 1, 10, [{ type: "tool_use", id: "t1", name: "Bash", input: { command } }]),
      typed(2, [{ type: "tool_result", tool_use_id: "t1" }]),
      said("b", 3),
      typed(115 * MINUTE, ended("t1")),
      said("c", 116 * MINUTE),
      typed(216 * MINUTE, "fusiona"),
    ]);
  assert.equal(await wait('node "/x/scripts/review.mjs" watch --file /y/review.json --minutes 115'), 215);
  assert.equal(await wait("pnpm test"), 100);
});

test("a summary of the conversation does not end the wait", async () => {
  const entries = [said("a", 1), { ...typed(55 * MINUTE, "This session is being continued"), isCompactSummary: true }];
  assert.equal(await minutesWaited([...entries, typed(100 * MINUTE, "sigue")]), 100);
  assert.equal(await minutesWaited([...entries, typed(100 * MINUTE, ended("t9"))]), 0, "it was waiting for a task");
});

test("while an agent works, the user is not keeping it waiting", async () => {
  const main = [said("a", 1), typed(60 * MINUTE, "no veo el panel")];
  assert.equal(await minutesWaited(main, { agent: [said("x", 2), said("y", 50 * MINUTE)] }), 10);
  assert.equal(await minutesWaited(main, { agent: [{ ...main[1], isMeta: true }, said("x", 61 * MINUTE)] }), 60, "its copy of the message is not work");
});

test("the time from a restart of the machine until the session goes on is not work", async () => {
  const env = { FACTORY_BOOTED_AT: String(Date.now() + 40 * MINUTE * 1000) };
  const agent = [said("x", 2), said("y", 30 * MINUTE)];
  const back = [said("a", 1), typed(90 * MINUTE, ended("t9")), typed(90 * MINUTE + 1, "El Mac se reinició")];
  assert.equal(await minutesWaited(back, { agent, env }), 60);
  const answered = [said("a", 1), typed(90 * MINUTE, "El Mac se reinició")];
  assert.equal(await minutesWaited(answered, { agent, env }), 60, "it is not counted twice");
});

test("in persistent mode a cut between the implementation and its review is recorded", async () => {
  const { run, record, events } = setup();
  const hook = () => run("hook.mjs", ["server-error"], JSON.stringify({ session_id: "s1" }));
  record("implement.started", { taskType: "bug" }, "--project", "acme/app", "--task", "3", "--mode", "persistent");
  record("implement.finished");
  hook();
  record("review.started", { pr: 9 });
  record("review.closed", { pr: 9 });
  hook();
  const found = (await events()).filter((row) => row.type === "run.interrupted");
  assert.deepEqual(found.map((row) => [row.phase, row.task]), [["implement", 3]]);
});

test("a permission check that fails by itself is not a denial", async () => {
  const { run, record, events } = setup();
  record("implement.started");
  const deny = (reason) => run("hook.mjs", ["denied"], JSON.stringify({ session_id: "s1", tool_name: "Bash", reason }));
  deny("The server-side auto mode classifier gave no verdict (the response ended before its verdict arrived)");
  deny("[Irreversible Local Destruction]");
  assert.equal((await events()).filter((row) => row.type === "run.interrupted").length, 1);
});

test("writes down each subagent once, even if it is resumed", async () => {
  const { transcripts, record, events } = setup();
  record("review.started", { pr: 1 });
  const file = join(transcripts, "s1", "subagents", "agent-abc.jsonl");
  writeFileSync(file, lines([said("x", 1, 100)]));
  writeFileSync(file.replace(".jsonl", ".meta.json"), '{"agentType":"factory:pr-reviewer"}');
  writeFileSync(join(transcripts, "s1", "subagents", "workflows", "wf1", "agent-def.jsonl"), lines([said("y", 2, 5)]));
  record("review.decided", { pr: 1 });
  writeFileSync(file, lines([said("x", 1, 100), said("z", 9, 50)]));
  record("review.closed", { pr: 1 });
  const agents = (await events()).filter((row) => row.type === "agent.finished");
  assert.equal(agents.length, 2);
  const reviewer = agents.find((row) => row.data.agent === "abc");
  assert.equal(reviewer.data.kind, "factory:pr-reviewer");
  assert.equal(reviewer.usage.opus.output, 150);
  assert.equal(agents.find((row) => row.data.agent === "def").data.kind, "unknown");
});

test("the hook records an interruption only while a run is open, and never fails", async () => {
  const { home, run, record, events } = setup();
  const hook = (session, cause = "rate-limit") => run("hook.mjs", [cause], JSON.stringify({ session_id: session, tool_name: "Bash", tool_input: { command: "secret" } }));
  assert.equal(hook("s1").status, 0);
  assert.equal(existsSync(join(home, "data")), false, "creates nothing by itself");
  record("implement.started", { taskType: "bug" }, "--project", "acme/app", "--task", "3");
  hook("s1");
  hook("other");
  record("implement.finished");
  hook("s1");
  const found = (await events()).filter((row) => row.type === "run.interrupted");
  assert.equal(found.length, 1);
  assert.equal(found[0].phase, "implement");
  assert.equal(found[0].task, 3);
  assert.deepEqual(found[0].data, { cause: "rate-limit", tool: "Bash" });
  assert.equal(run("hook.mjs", ["x"], "not json").status, 0);
});

test("a question to the user is not an interruption, and a permission is", async () => {
  const { transcripts, run, record, events } = setup();
  record("task.started");
  const file = join(transcripts, "s1.jsonl");
  const ask = said("a", 1, 10, [{ type: "tool_use", id: "t1", name: "AskUserQuestion" }]);
  const permission = () => run("hook.mjs", ["permission"], JSON.stringify({ session_id: "s1" }));
  const count = async () => (await events()).filter((row) => row.type === "run.interrupted").length;
  writeFileSync(file, lines([ask]));
  permission();
  assert.equal(await count(), 0);
  writeFileSync(file, lines([ask, typed(2, [{ type: "tool_result", tool_use_id: "t1" }]), said("b", 3, 10, [{ type: "tool_use", id: "t2", name: "Bash" }])]));
  permission();
  assert.equal(await count(), 1);
});

test("a database from before gets the new columns and keeps its rows", async () => {
  const { home, record, events } = setup();
  mkdirSync(join(home, "data"));
  const sqlite = await import("node:sqlite");
  const db = new (sqlite.Database ?? sqlite.DatabaseSync)(join(home, "data", "events.db"));
  db.exec("CREATE TABLE events (id INTEGER PRIMARY KEY, ts TEXT NOT NULL, type TEXT NOT NULL, phase TEXT NOT NULL, run_id TEXT NOT NULL, session_id TEXT NOT NULL, project TEXT, task INTEGER, route TEXT, mode TEXT, flow_version TEXT NOT NULL, duration_ms INTEGER, usage TEXT, data TEXT NOT NULL)");
  db.exec("INSERT INTO events (ts, type, phase, run_id, session_id, flow_version, data) VALUES ('2026-01-01', 'task.started', 'task', 'r', 's', 'v', '{}')");
  db.close();
  assert.equal(record("task.started").status, 0);
  assert.equal((await events()).length, 2);
});

test("a bug points at the PR that brought it", async () => {
  const { run, record, gh, events } = setup();
  gh({ "pr view": { mergedAt: at(-3 * 86_400 - 60) } });
  record("review.started", { pr: 9 }, "--project", "acme/app");
  record("review.decided", { pr: 9 });
  record("implement.started", { taskType: "bug" });
  const escaped = (data) => run("implement.mjs", ["escaped", "--session", "s1", "--repo", "acme/app", "--task", "12", "--pr", "9", "--data", JSON.stringify(data)]);
  assert.equal(escaped({ missedBy: "someone" }).status, 1);
  assert.equal(escaped({ missedBy: "review", probe: "edge-test" }).status, 0);
  const found = (await events()).at(-1);
  assert.deepEqual(found.data, { missedBy: "review", probe: "edge-test", causePr: 9, days: 3, reviewed: true });
});

test("collect finds reverted PRs, and keeps only their latest state", async () => {
  const { run, record, gh, events } = setup();
  record("review.started", { pr: 9 }, "--project", "acme/app");
  record("review.decided", { pr: 9 });
  record("review.decided", { pr: 10 });
  const pr = { state: "MERGED", createdAt: at(-90_000), closedAt: at(-86_400), mergedAt: at(-86_400), mergeCommit: { oid: "abcdef1234567" } };
  gh({ "pr view": pr, "pr list": [{ body: "Reverts acme/app#10", mergedAt: at(0) }], "api repos/acme/app/commits": [] });
  assert.equal(run("retro.mjs", ["collect"]).status, 0);
  run("retro.mjs", ["collect"]);
  const outcomes = (await events()).filter((row) => row.type === "pr.outcome");
  assert.deepEqual(outcomes.map((row) => [row.data.pr, row.data.reverted]), [[9, false], [10, true]]);
  assert.equal(outcomes[1].data.revertDays, 1);
  const { quality } = JSON.parse(run("retro.mjs", ["report"]).stdout).current;
  assert.equal(quality.revertedPrs, 1);
  gh({});
  assert.match(run("retro.mjs", ["collect"]).stderr, /not read/, "GitHub down is a warning");
});

test("prices need every kind of token, and an unknown model gives no cost", () => {
  const usage = { "claude-opus-5-6": { input: 1e6, output: 1e6, cacheRead: 0, cacheWrite: 0 } };
  const price = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6, cacheWrite1h: 10 };
  assert.equal(costOf(usage, { "claude-opus": price }), 30);
  assert.equal(costOf({ "claude-opus-5-6": { ...usage["claude-opus-5-6"], cacheWrite1h: 1e6 } }, { "claude-opus": price }), 40);
  assert.equal(costOf(usage, { "claude-haiku": price }), null);
  const { run, home } = setup();
  mkdirSync(join(home, "data"));
  assert.equal(run("retro.mjs", ["prices", "--data", '{"claude-opus":{"input":5}}']).status, 1);
  assert.equal(run("retro.mjs", ["prices", "--data", JSON.stringify({ "claude-opus": price })]).status, 0);
});

/** Rows as the store gives them. */
function rows(list) {
  return list.map(([type, run, session, changes = {}], index) => ({
    id: index + 1,
    ts: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    type,
    phase: type === "agent.finished" ? "implement" : type.split(".")[0],
    run_id: run,
    session_id: session,
    project: "acme/app",
    task: 3,
    route: null,
    mode: null,
    flow_version: "v1",
    duration_ms: type.endsWith(".started") ? null : 60_000,
    waiting_ms: type.endsWith(".started") ? null : 0,
    usage: null,
    cost: null,
    ...changes,
    data: changes.data ?? {},
  }));
}
const spent = (output) => ({ usage: { opus: { input: 0, output, cacheRead: 0, cacheWrite: 0 } } });

test("running totals are never added up inside a run", () => {
  const list = rows([
    ["implement.started", "r1", "s1"],
    ["implement.round", "r1", "s1", spent(100)],
    ["implement.finished", "r1", "s1", { ...spent(150), data: { stop: "clean" } }],
    ["agent.finished", "r1", "s1", { ...spent(80), data: { kind: "factory:builder", agent: "a" } }],
    ["review.started", "r2", "s1", { data: { pr: 9 } }],
    ["implement.corrected", "r1", "s1", { ...spent(900), data: { correction: "bug" } }], // also counts the review
    ["review.merged", "r2", "s1", { ...spent(50), data: { pr: 9, confirmed: false } }],
    ["review.closed", "r2", "s1", { ...spent(60), data: { pr: 9 } }],
  ]);
  const runs = buildRuns(list, null, CLOSING);
  assert.deepEqual(runs.map((run) => run.output), [150, 60]);
  assert.deepEqual(runs.map((run) => run.ended), [true, true]);
  const result = measure(runs, list, { from: "2026-01-01", to: "2026-01-02" });
  assert.equal(result.merged, 1);
  assert.equal(result.cost.outputTokensPerMergedTask, 210);
  assert.equal(result.cost.dollarsPerMergedTask, null, "no prices, no made-up cost");
  assert.equal(result.cost.byAgent["factory:builder"].outputTokens, 80);
  assert.equal(result.autonomy.mergedAlone, 1);
  assert.deepEqual(result.quality.correctionsByUser, { bug: 1 });
});

test("says how long each task took and which models did it", () => {
  const used = (models) => ({ usage: Object.fromEntries(Object.entries(models).map(([model, output]) => [model, { input: 0, output, cacheRead: 0, cacheWrite: 0 }])) });
  const list = rows([
    ["implement.started", "r1", "s1", { data: { taskType: "bug" } }],
    ["implement.round", "r1", "s1"],
    ["implement.finished", "r1", "s1", { ...used({ haiku: 20, opus: 100 }), route: "fast", effort: "high", waiting_ms: 15_000, data: { stop: "clean", additions: 8, deletions: 2 } }],
    ["review.started", "r2", "s1", { data: { pr: 9 } }],
    ["review.closed", "r2", "s1", { ...used({ opus: 50 }), data: { pr: 9 } }],
    ["implement.started", "r3", "s2", { task: 4 }],
  ]);
  const { tasks, byModel } = measure(buildRuns(list, null, CLOSING), list, { from: "2026-01-01", to: "2026-01-02" });
  assert.deepEqual(tasks[0], {
    task: "acme/app#3",
    taskType: "bug",
    route: "fast",
    effort: ["high"],
    workMinutes: 1.8,
    waitingMinutes: 0.3,
    models: { opus: 150, haiku: 20 },
    lines: 10,
    rounds: 1,
    corrected: false,
    merged: false,
  });
  assert.equal(tasks[1].models, null, "unknown is not zero");
  assert.equal(tasks[1].workMinutes, null);
  assert.deepEqual(Object.keys(byModel), ["opus"]);
});

test("a PR counts in the week it was reverted or closed, not in the one it was looked at", () => {
  const list = rows([
    ["pr.outcome", "x", "collect", { data: { pr: 1, state: "merged", closedAt: "2025-11-01", reverted: true, revertedAt: "2025-11-19" } }],
    ["pr.outcome", "x", "collect", { data: { pr: 2, state: "closed", closedAt: "2025-11-20" } }],
  ]);
  const count = (from, to) => {
    const { quality } = measure([], list, { from, to });
    return [quality.revertedPrs, quality.closedWithoutMerging];
  };
  assert.deepEqual(count("2026-01-01", "2026-01-02"), [0, 0]);
  assert.deepEqual(count("2025-11-15", "2025-12-01"), [1, 1]);
});

test("counts from the message that launches the skill, without taking from the run before", async () => {
  const { transcripts, record, events } = setup();
  const write = (entries) => writeFileSync(join(transcripts, "s1.jsonl"), lines(entries));
  const before = [typed(-900, "otra cosa"), said("old", -800, 1000), typed(-60, "/factory:implement 3"), said("load", -50, 40)];
  write(before);
  record("implement.started");
  write([...before, said("work", 0.001, 5)]);
  record("implement.finished");
  await new Promise((done) => setTimeout(done, 20));
  record("review.started", { pr: 1 });
  write([...before, said("work", -0.5, 5), said("late", 1, 7)]);
  record("review.decided", { pr: 1 });
  const all = await events();
  const finished = all.find((row) => row.type === "implement.finished");
  assert.equal(finished.usage.opus.output, 45);
  assert.equal(Math.round(finished.duration_ms / 1000), 60);
  assert.equal(all.find((row) => row.type === "review.decided").usage.opus.output, 7);
});

test("tells which kinds of product problems the user accepts", async () => {
  const { record, run, events } = setup();
  record("audit.started", { scope: "part", flows: 1 }, "--project", "acme/app");
  for (const decision of ["accepted", "rejected"]) record("audit.finding", { category: "duplicated", impact: "high", decision });
  record("task.created", { source: "audit", taskType: "iterative" });
  assert.equal(record("audit.finished", { accepted: 1 }).status, 0);
  const all = await events();
  assert.equal(new Set(all.map((row) => row.run_id)).size, 1, "the task belongs to the audit");
  assert.deepEqual(JSON.parse(run("retro.mjs", ["report"]).stdout).current.audits, { duplicated: { shown: 2, accepted: 1 } });
  assert.equal(run("event.mjs", ["dir", "audits", "acme-app"]).status, 0);
});

test("an empty database gives a report, not an error", () => {
  const { run } = setup();
  const result = run("retro.mjs", ["report"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).current.merged, 0);
});

test("the schedule fires once a week, also when the Mac was asleep", () => {
  const local = (day, hours, minutes = 0) => new Date(2026, 0, day, hours, minutes); // Sunday is the 4th
  const schedule = (lastRun) => ({ day: "sunday", time: "09:30", lastRun: lastRun.toISOString() });
  assert.equal(isDue(schedule(local(1, 12)), local(4, 9, 29)), false);
  assert.equal(isDue(schedule(local(1, 12)), local(4, 9, 31)), true);
  assert.equal(isDue(schedule(local(4, 9, 31)), local(4, 18)), false);
  assert.equal(isDue(schedule(local(1, 12)), local(6, 8)), true, "missed on Sunday, done on Tuesday");
  assert.equal(isDue(schedule(local(6, 8)), local(11, 9, 31)), true);
});

test("without the timer nothing is scheduled", () => {
  const { run, home } = setup();
  mkdirSync(join(home, "data"));
  assert.equal(run("retro.mjs", ["schedule", "--cwd", home]).status, 2);
  assert.equal(existsSync(join(home, "data", "schedule.json")), false);
  mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(join(home, "Library", "LaunchAgents", "com.goiblas.factory.followups.plist"), "");
  assert.equal(run("retro.mjs", ["schedule", "--cwd", home]).status, 0);
  const saved = JSON.parse(readFileSync(join(home, "data", "schedule.json"), "utf8"));
  assert.deepEqual([saved.day, saved.time], ["sunday", "09:30"]);
});
