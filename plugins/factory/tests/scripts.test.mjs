import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const SESSION = "11111111-2222-3333-4444-555555555555";
let home;
let env;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "factory-"));
  // Stands in for gh: logs its arguments and the body, and fails on demand.
  writeFileSync(
    join(home, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const body = args.includes("--body-file") ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(process.env.GH_LOG, JSON.stringify({ args, body }) + "\\n");
if (process.env.GH_FAIL === args[0]) { console.error(process.env.GH_ERROR ?? "boom"); process.exit(1); }
if (args[0] === "issue") console.log("https://github.com/acme/app/issues/42");
`,
  );
  chmodSync(join(home, "gh"), 0o755);
  env = {
    ...process.env,
    PATH: home + delimiter + process.env.PATH,
    GH_LOG: join(home, "gh.log"),
    FACTORY_HOME: join(home, "data"),
    CLAUDE_CONFIG_DIR: join(home, "claude"),
    NODE_NO_WARNINGS: "1",
  };
});

const run = (script, args, options = {}) =>
  spawnSync(process.execPath, [join(scripts, script), ...args], {
    encoding: "utf8",
    input: options.input ?? "",
    env: { ...env, ...options.env },
  });
const record = (type, ...args) => run("event.mjs", ["record", type, "--session", SESSION, ...args]);
const create = (args = [], options = {}) =>
  run(
    "create-task.mjs",
    ["--session", SESSION, "--repo", "acme/app", "--type", "bug", "--title", "It's `broken` $HOME", ...args],
    { input: "## Contexto\n\n- [ ] uno\n- [ ] dos\n", ...options },
  );

async function events() {
  const sqlite = await import("node:sqlite");
  const db = new (sqlite.Database ?? sqlite.DatabaseSync)(join(home, "data", "events.db"));
  return db
    .prepare("SELECT * FROM events ORDER BY id")
    .all()
    .map((row) => ({ ...row, data: JSON.parse(row.data), usage: row.usage && JSON.parse(row.usage) }));
}
const ghCalls = () => readFileSync(env.GH_LOG, "utf8").trim().split("\n").map(JSON.parse);

test("creates the issue and records it in the run that started", async () => {
  record("task.started", "--project", "acme/app", "--data", '{"source":"argument"}');
  const result = create(["--label", "type:bug", "--data", '{"revisions":1,"revisedParts":["criteria"]}']);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "https://github.com/acme/app/issues/42");
  const [call] = ghCalls();
  assert.ok(call.args.includes("It's `broken` $HOME"));
  assert.match(call.body, /^## Contexto/);

  const [started, created] = await events();
  assert.equal(created.type, "task.created");
  assert.equal(created.run_id, started.run_id);
  assert.equal(created.flow_version, started.flow_version);
  assert.equal(created.task, 42);
  assert.ok(created.duration_ms >= 0);
  assert.deepEqual(created.data.revisedParts, ["criteria"]);
  assert.equal(created.data.criteriaCount, 2);
});

test("marks a task as ready, also when the repo already has the label", async () => {
  const exists = { GH_FAIL: "label", GH_ERROR: 'label with name "ready" already exists; use `--force` to update' };
  const result = create(["--label", "type:bug", "--ready", "ready", "--data", '{"readySuggested":true}'], { env: exists });
  assert.equal(result.status, 0, result.stderr);
  const issue = ghCalls().find((call) => call.args[0] === "issue");
  assert.deepEqual(issue.args.filter((_, i) => issue.args[i - 1] === "--label"), ["type:bug", "ready"]);
  const [created] = await events();
  assert.equal(created.data.ready, true);

  assert.equal(create(["--ready", "ready"], { env: { GH_FAIL: "label" } }).status, 1, "any other failure stops it");
});

test("creates a missing label only when asked", () => {
  create(["--label", "type:bug", "--create-label"]);
  assert.deepEqual(ghCalls().map((call) => call.args[0]), ["label", "issue"]);
});

test("a gh failure creates nothing and records the step", async () => {
  const result = create(["--label", "type:bug", "--create-label"], { env: { GH_FAIL: "label" } });
  assert.equal(result.status, 1);
  assert.equal(ghCalls().length, 1);
  const [failed] = await events();
  assert.equal(failed.type, "task.failed");
  assert.equal(failed.data.step, "label");
});

test("invalid data stops before touching GitHub", () => {
  assert.equal(create(["--data", '{"nope":1}']).status, 1);
  assert.throws(ghCalls);
});

test("a broken store does not undo or hide a created issue", () => {
  writeFileSync(join(home, "file"), "");
  const result = create([], { env: { FACTORY_HOME: join(home, "file", "x") } });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /issues\/42/);
  assert.match(result.stderr, /event not recorded/);
});

test("rejects unknown events and long texts", () => {
  assert.equal(record("task.nope").status, 1);
  assert.equal(record("task.discarded", "--data", JSON.stringify({ reason: "x".repeat(61) })).status, 1);
});

test("counts tokens since the run started, once per response, with subagents", async () => {
  record("task.started");
  const dir = join(home, "claude", "projects", "-app");
  mkdirSync(join(dir, SESSION, "subagents"), { recursive: true });
  const line = (id, model, output, timestamp) =>
    JSON.stringify({
      type: "assistant",
      timestamp,
      message: { id, model, usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 10 } },
    });
  const now = new Date(Date.now() + 1000).toISOString();
  writeFileSync(
    join(dir, `${SESSION}.jsonl`),
    [line("old", "opus", 999, "2020-01-01T00:00:00Z"), line("a", "opus", 5, now), line("a", "opus", 7, now), "{half"].join("\n"),
  );
  writeFileSync(join(dir, SESSION, "subagents", "agent-1.jsonl"), line("b", "haiku", 3, now));
  record("task.drafted");

  const drafted = (await events())[1];
  assert.deepEqual(drafted.usage, {
    opus: { responses: 1, input: 1, output: 7, cacheRead: 10, cacheWrite: 0, cacheWrite1h: 0 },
    haiku: { responses: 1, input: 1, output: 3, cacheRead: 10, cacheWrite: 0, cacheWrite1h: 0 },
  });
});

test("counts the advisor under its own model", async () => {
  record("task.started");
  const dir = join(home, "claude", "projects", "-app");
  mkdirSync(dir, { recursive: true });
  const usage = {
    input_tokens: 1,
    output_tokens: 7,
    iterations: [
      { type: "message", input_tokens: 1, output_tokens: 7 },
      { type: "advisor_message", model: "fable", input_tokens: 20, output_tokens: 30 },
    ],
  };
  const timestamp = new Date(Date.now() + 1000).toISOString();
  writeFileSync(join(dir, `${SESSION}.jsonl`), JSON.stringify({ type: "assistant", timestamp, message: { id: "a", model: "opus", usage } }));
  record("task.drafted");
  const spent = (await events())[1].usage;
  assert.equal(spent.opus.output, 7);
  assert.equal(spent.fable.output, 30);
});

test("gives the folder of a run, inside FACTORY_HOME", () => {
  const { stdout } = run("event.mjs", ["dir", "runs", "acme-app-42"]);
  assert.equal(stdout.trim(), join(home, "data", "runs", "acme-app-42"));
  assert.ok(existsSync(stdout.trim()));
  assert.equal(run("event.mjs", ["dir", "runs", "../x"]).status, 1);
});

test("a task created by a review belongs to that review", async () => {
  record("review.started", "--data", '{"pr":1}');
  record("task.created", "--data", '{"source":"review"}');
  const [started, created] = await events();
  assert.equal(created.run_id, started.run_id);
  assert.notEqual(created.duration_ms, null);
});

test("a bug found by a review does not take the place of its task", async () => {
  record("review.started", "--project", "acme/app", "--task", "12", "--data", '{"pr":9}');
  create(["--data", '{"source":"review"}']);
  record("review.round", "--data", '{"pr":9,"round":1}');
  assert.deepEqual((await events()).map((row) => row.task), [12, 42, 12]);
});

test("unknown usage is stored as null, not as zero", async () => {
  record("task.started");
  record("task.drafted");
  assert.equal((await events())[1].usage, null);
});

test("lists the latest events, oldest first, and filters by project", () => {
  record("task.started", "--project", "acme/app");
  record("task.discarded", "--data", '{"reason":"vague"}');
  record("task.started", "--project", "acme/web");
  const lines = (...args) => run("event.mjs", ["list", ...args]).stdout.trim().split("\n");
  assert.equal(lines().length, 3);
  assert.match(lines("--limit", "1")[0], /acme\/web/);
  const filtered = lines("--project", "acme/app");
  assert.equal(filtered.length, 2);
  assert.match(filtered[1], /task\.discarded/);
});
