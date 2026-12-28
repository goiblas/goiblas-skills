// The trial of a cheaper builder: which tasks are in it, how they are shared out and how they are compared.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { chooseArm, TASKS_PER_ARM } from "../scripts/lib/trial.mjs";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));

function setup() {
  const home = mkdtempSync(join(tmpdir(), "factory-trial-"));
  const transcripts = join(home, "claude", "projects", "-app");
  mkdirSync(transcripts, { recursive: true });
  const env = { ...process.env, FACTORY_HOME: join(home, "data"), CLAUDE_CONFIG_DIR: join(home, "claude"), NODE_NO_WARNINGS: "1", CLAUDE_EFFORT: "high" };
  const run = (script, ...args) => spawnSync(process.execPath, [join(scripts, script), ...args], { encoding: "utf8", env });
  const record = (session, type, data = {}, ...args) => run("event.mjs", "record", type, "--session", session, "--data", JSON.stringify(data), ...args);
  const answer = (id, model, output = 10) => ({ type: "assistant", timestamp: new Date(Date.now() + 1000).toISOString(), message: { id, model, content: [], usage: { input_tokens: 1, output_tokens: output } } });
  const write = (path, entries) => writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n"));
  /** A task up to the moment its builder is chosen. */
  const start = (task, { route = "quick", mode = "persistent", model = "claude-opus-5-6", session = `s${task}` } = {}) => {
    record(session, "implement.started", { taskType: "bug" }, "--project", "acme/app", ...(task ? ["--task", String(task)] : []), "--mode", mode);
    // The advisor writes more than the session, in fewer answers.
    write(join(transcripts, `${session}.jsonl`), [answer("a", model), answer("b", model), answer("c", "claude-fable-5-2", 900)]);
    record(session, "implement.routed", { reason: "obvious-change" }, "--route", route);
    return session;
  };
  const builder = (session) => JSON.parse(run("implement.mjs", "builder", "--session", session).stdout);
  const agent = (session, id, kind, model) => {
    const folder = join(transcripts, session, "subagents", "workflows", "w1");
    mkdirSync(folder, { recursive: true });
    write(join(folder, `agent-${id}.jsonl`), [answer(id, model)]);
    writeFileSync(join(folder, `agent-${id}.meta.json`), JSON.stringify({ agentType: kind }));
  };
  const trial = () => JSON.parse(run("retro.mjs", "report").stdout).trial;
  return { env, run, record, start, builder, agent, trial };
}

const SONNET = { model: "sonnet", effort: "high" };

test("goes to the arm with fewer tasks and ends when both are full", () => {
  assert.equal(chooseArm({}), "session");
  assert.equal(chooseArm({ session: 1 }), "sonnet");
  assert.equal(chooseArm({ session: 3, sonnet: 3 }), "session");
  assert.equal(chooseArm({ session: TASKS_PER_ARM, sonnet: TASKS_PER_ARM - 1 }), "sonnet");
  assert.equal(chooseArm({ session: TASKS_PER_ARM, sonnet: TASKS_PER_ARM }), null);
  assert.equal(chooseArm({}, 0), null);
});

test("tasks take turns, and one that starts again keeps its builder", () => {
  const { start, builder, trial } = setup();
  assert.deepEqual([1, 2, 3].map((task) => builder(start(task))), [null, SONNET, null]);
  assert.deepEqual(builder("s2"), SONNET);
  assert.deepEqual(builder(start(2, { session: "again" })), SONNET);
  assert.deepEqual(Object.values(trial().arms).map((arm) => arm.assigned), [2, 1]);
});

test("only quick tasks without anybody there, from a session with Opus", () => {
  const { start, builder, trial } = setup();
  for (const other of [{ route: "normal" }, { mode: "interactive" }, { model: "claude-sonnet-5-6" }]) builder(start(1, other));
  builder(start(null));
  builder("nobody");
  assert.deepEqual(trial().arms, {});
});

test("tasks that ask at the same time are shared out evenly", async () => {
  const { env, start, trial } = setup();
  const sessions = [1, 2, 3, 4].map((task) => start(task));
  await Promise.all(
    sessions.map((session) => new Promise((done) => spawn(process.execPath, [join(scripts, "implement.mjs"), "builder", "--session", session], { env }).on("close", done))),
  );
  assert.deepEqual(Object.values(trial().arms).map((arm) => arm.assigned), [2, 2]);
});

test("a store that fails does not stop the work", () => {
  const { env } = setup();
  writeFileSync(env.FACTORY_HOME, "not a folder");
  const result = spawnSync(process.execPath, [join(scripts, "implement.mjs"), "builder", "--session", "s1"], { encoding: "utf8", env });
  assert.deepEqual([result.status, result.stdout.trim()], [0, "null"]);
  assert.match(result.stderr, /not in the trial/);
});

test("compares what each arm took and what the reviews found, once reviewed", () => {
  const { record, start, builder, agent, trial } = setup();
  const finding = (severity, status) => ({ pr: 12, severity, category: "bug", status });
  for (const [task, model] of [[1, "claude-opus-5-6"], [2, "claude-sonnet-5-6"]]) {
    const session = start(task);
    builder(session);
    agent(session, `b${task}`, "factory:builder", model);
    agent(session, `r${task}`, "factory:reviewer", "claude-opus-5-6");
    record(session, "implement.finding", { severity: "important", category: "bug", status: "fixed" });
    record(session, "implement.finished", { stop: "clean", additions: 10 * task, deletions: 1 });
    record(session, "review.started", { pr: 10 + task }, "--project", "acme/app", "--task", String(task));
  }
  for (const [severity, status] of [["important", "fixed"], ["minor", "open"], ["critical", "discarded"]]) record("s2", "review.finding", finding(severity, status));
  assert.equal(trial().arms.sonnet.reviewed, 0);
  for (const task of [1, 2]) record(`s${task}`, "review.decided", { pr: 10 + task, outcome: "merge" });
  record("s9", "implement.started", { taskType: "bug" }, "--project", "acme/app", "--task", "9");
  record("s9", "bug.escaped", { causePr: 12, missedBy: "review" });

  const { session, sonnet } = trial().arms;
  assert.deepEqual([session.builtBy, sonnet.builtBy], [{ "claude-opus-5-6": 1 }, { "claude-sonnet-5-6": 1 }], "the reviewer does not count");
  assert.deepEqual([session.lines, sonnet.lines], [11, 21]);
  assert.deepEqual([session.implementFindingsPerTask, sonnet.implementFindingsPerTask], [1, 1]);
  assert.deepEqual([session.reviewFindingsPerTask, sonnet.reviewFindingsPerTask], [0, 1]);
  assert.deepEqual([session.escapedBugs, sonnet.escapedBugs], [0, 1]);
  assert.equal(sonnet.notClean, 0);
  assert.notEqual(sonnet.buildMinutes, null);
});
