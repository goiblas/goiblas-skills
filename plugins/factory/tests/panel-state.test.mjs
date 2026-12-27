import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const SESSION = "11111111-2222-3333-4444-555555555555";
let home;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "factory-panel-"));
});

const run = (script, args, input = "") =>
  spawnSync(process.execPath, [join(scripts, script), ...args], {
    encoding: "utf8",
    input,
    env: { ...process.env, FACTORY_HOME: home, CLAUDE_CONFIG_DIR: join(home, "claude"), NODE_NO_WARNINGS: "1" },
  });
const file = () => join(home, "panels", `${SESSION}.json`);
const panel = () => JSON.parse(readFileSync(file(), "utf8"));
const set = (data) => run("panel.mjs", ["set", "--session", SESSION], JSON.stringify(data));
const record = (type, data = {}, ...args) => {
  const result = run("event.mjs", ["record", type, "--session", SESSION, "--data", JSON.stringify(data), ...args]);
  assert.equal(result.status, 0, result.stderr);
};
const labels = () => panel().links.map((link) => link.label);

test("the events alone say where the task is, from the start to the closing", () => {
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  assert.equal(panel().phase, "Implementando");
  assert.deepEqual(labels(), ["Issue #42"]);
  set({ title: "Cupones", plan: ["Uno", "Dos"], decisions: [{ text: "Por línea", doubtful: true }] });
  assert.equal(panel().at, 1);
  run("panel.mjs", ["at", "2", "--session", SESSION]);
  assert.equal(panel().at, 2);

  set({ needs: ["Pruébalo"] });
  record("implement.finished", { stop: "clean" });
  assert.deepEqual(panel().needs, ["Pruébalo"]);

  // The review goes on in the same panel.
  record("review.started", { pr: 7 }, "--project", "acme/app", "--task", "42");
  assert.equal(panel().title, "Cupones");
  assert.deepEqual(panel().needs, []);
  assert.deepEqual(labels(), ["Issue #42", "PR #7"]);
  record("review.round", { pr: 7, round: 2, opened: 3, fixed: 2, stillOpen: 1 });
  assert.equal(panel().round, 2);
  assert.equal(panel().maxRounds, 10);
  record("run.interrupted", { cause: "rate-limit" });
  assert.match(panel().last.text, /límite de uso/);
  record("review.closed", { pr: 7 });
  assert.equal(panel().done, true);
  assert.equal(panel().decisions.length, 1);
});

test("another task starts clean, and a task being created opens nothing", () => {
  record("task.started", { source: "argument" });
  assert.equal(existsSync(file()), false);
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  set({ title: "Cupones", plan: ["Uno"] });
  record("review.started", { pr: 9 }, "--project", "acme/app", "--task", "50");
  assert.equal(panel().title, undefined);
  assert.equal(panel().plan, undefined);
  assert.deepEqual(labels(), ["Issue #50", "PR #9"]);
});

test("the whole plan keeps its lines, and its steps mean that it is being built", () => {
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  record("implement.routed", {}, "--route", "normal");
  set({ planText: "## Qué cambia\r\n\r\n- Uno\u001b[31m\n\t- Dos" });
  assert.equal(panel().planText, "## Qué cambia\n\n- Uno [31m\n\t- Dos");
  assert.equal(panel().step, "planificando");
  set({ plan: ["Uno"] });
  assert.equal(panel().step, "construyendo");
  assert.match(panel().planText, /Qué cambia/);
  record("implement.started", {}, "--project", "acme/app", "--task", "43");
  assert.equal(panel().planText, undefined);
});

test("it is private, cuts long texts and says what is wrong", () => {
  assert.equal(set({ title: `a\n${"x".repeat(900)}` }).status, 0);
  assert.equal(panel().title.length, 240);
  assert.equal(panel().title.includes("\n"), false);
  assert.equal(statSync(file()).mode & 0o777, 0o600);
  for (const [data, message] of [
    [{ titel: "x" }, /Unknown key/],
    [{ plan: "x" }, /must be a list/],
    [{ links: [{ label: "x", url: "javascript:alert(1)" }] }, /http url/],
    [{ decisions: ["x"] }, /needs text/],
  ]) {
    const result = set(data);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
  assert.equal(run("panel.mjs", ["set", "--session", "../../x"], "{}").status, 1);
});

test("a panel that cannot be written does not lose the event", () => {
  record("implement.started");
  const broken = spawnSync("sh", ["-c", `rm -r "$1/panels" && touch "$1/panels"`, "sh", home]);
  assert.equal(broken.status, 0);
  record("implement.finished", { stop: "clean" });
  assert.match(run("event.mjs", ["list"]).stdout, /implement\.finished/);
});
