// Factory inside Codex: what it needs to be loaded, its agents and workflows, and its sessions.
// With a made-up `codex` and rollouts with the shape that versions 0.149.1 and 0.180.0 write.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os, { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { strictSchema, withoutNulls } from "../scripts/lib/codex-agent.mjs";
import { codexCommand, harnessOf } from "../scripts/lib/harness.mjs";
import { ofSession } from "../scripts/lib/processes.mjs";
import { restartSpans } from "../scripts/lib/time-spans.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const START = Date.parse("2026-12-30T09:00:00.000Z");
const at = (minutes) => new Date(START + minutes * 60_000).toISOString();

/** The lines of a rollout. The first thing in each is the minute it was written. */
const lines = {
  meta: (minute) => ({ timestamp: at(minute), type: "session_meta", payload: { cli_version: "0.180.0" } }),
  turn: (minute, reviewer = "auto_review") => ({ timestamp: at(minute), type: "turn_context", payload: { model: "gpt-x", effort: "high", approvals_reviewer: reviewer } }),
  user: (minute, text) => ({ timestamp: at(minute), type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: [{ type: "text", text }] } } }),
  added: (minute, text) => ({ timestamp: at(minute), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }),
  count: (minute, total, last) => ({ timestamp: at(minute), type: "event_msg", payload: { type: "token_count", info: last && { total_token_usage: { total_tokens: total }, last_token_usage: last } } }),
  call: (minute, name, call_id) => ({ timestamp: at(minute), type: "response_item", payload: { type: "function_call", name, call_id } }),
  output: (minute, call_id) => ({ timestamp: at(minute), type: "response_item", payload: { type: "function_call_output", call_id } }),
  tokens: (minute, id, input, cached, output) => ({
    timestamp: at(minute),
    type: "token_usage_record",
    payload: { response_id: id, model: "gpt-x", usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output } },
  }),
  end: (minute, error) => ({ timestamp: at(minute), type: "event_msg", payload: { type: "task_complete", ...(error && { error: { codex_error_info: error } }) } }),
};

function setup() {
  const home = mkdtempSync(join(tmpdir(), "factory-codex-"));
  const bin = join(home, "bin");
  const day = join(home, "codex/sessions/2026/12/30");
  for (const dir of [bin, day]) mkdirSync(dir, { recursive: true });
  // It answers what is in answers.json for the first word of the instructions of the agent.
  writeFileSync(
    join(bin, "codex"),
    `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const prompt = readFileSync(0, "utf8");
const count = readFileSync("${home}/calls.jsonl", "utf8").split("\\n").length;
const schema = args.includes("--output-schema") ? JSON.parse(readFileSync(args[args.indexOf("--output-schema") + 1], "utf8")) : null;
appendFileSync("${home}/calls.jsonl", JSON.stringify({ args, prompt, schema, launch: process.env.FACTORY_LAUNCH }) + "\\n");
const answers = JSON.parse(readFileSync("${home}/answers.json", "utf8"));
const answer = answers[Object.keys(answers).find((key) => prompt.startsWith("# " + key))] ?? answers.default;
const resumed = args.includes("resume") ? args.at(-2) : null;
console.log(JSON.stringify({ type: "thread.started", thread_id: resumed ?? "agent-" + count }));
if (answer === "FAIL") { console.log(JSON.stringify({ type: "turn.failed", error: { message: "limit" } })); process.exit(1); }
writeFileSync(args[args.indexOf("-o") + 1], typeof answer === "string" ? answer : JSON.stringify(answer));
`,
  );
  chmodSync(join(bin, "codex"), 0o755);
  writeFileSync(join(home, "calls.jsonl"), "");
  const env = {
    ...process.env,
    HOME: home,
    PATH: bin + delimiter + process.env.PATH,
    FACTORY_HOME: join(home, "data"),
    CODEX_HOME: join(home, "codex"),
    CLAUDE_CONFIG_DIR: join(home, "claude"),
    CODEX_THREAD_ID: "main",
    FACTORY_BOOTED_AT: "0",
    NODE_NO_WARNINGS: "1",
  };
  delete env.CLAUDE_EFFORT;
  delete env.HC_TERMINAL_ID;
  const run = (args, { input = "", more = {} } = {}) => spawnSync(process.execPath, [join(root, "scripts", args[0]), ...args.slice(1)], { encoding: "utf8", input, env: { ...env, ...more } });
  return {
    home,
    run,
    answer: (answers) => writeFileSync(join(home, "answers.json"), JSON.stringify(answers)),
    calls: () => readFileSync(join(home, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    rollout: (id, ...entries) => writeFileSync(join(day, `rollout-2026-12-30T09-00-00-${id}.jsonl`), entries.map((entry) => `${JSON.stringify(entry)}\n`).join("")),
    /** Runs an expression with lib/usage.mjs as `u`, codex-usage.mjs as `c` and an open database as `db`. */
    ask(code) {
      const lib = (name) => `await import(${JSON.stringify(join(root, "scripts/lib", name))})`;
      const script = `const u = ${lib("usage.mjs")}; const c = ${lib("codex-usage.mjs")}; const s = ${lib("store.mjs")}; const db = await s.openStore(); console.log(JSON.stringify(${code}))`;
      const { stdout, stderr, status } = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env });
      assert.equal(status, 0, stderr);
      return JSON.parse(stdout);
    },
  };
}

test("Codex finds what it needs in the plugin", () => {
  const manifest = JSON.parse(read(".codex-plugin/plugin.json"));
  const claude = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.deepEqual([manifest.name, manifest.description, manifest.version], [claude.name, claude.description, undefined]);
  // It rejects the whole file of Claude Code, because of the side panel.
  const { hooks, ...rest } = JSON.parse(read(manifest.hooks));
  assert.deepEqual([Object.keys(hooks), Object.keys(rest)], [["PermissionRequest"], ["description"]]);

  for (const skill of readdirSync(join(root, "skills"))) {
    assert.match(read(`skills/${skill}/agents/openai.yaml`), /^policy:\n {2}allow_implicit_invocation: false$/m, `${skill} is only launched by hand`);
    const link = read(`skills/${skill}/SKILL.md`).match(/^\*\*Solo en Codex:\*\* .*`(\.\.\/[^`]+)`/m)?.[1];
    assert.ok(link && existsSync(join(root, "skills", skill, link)), `${skill} does not say where the instructions are`);
  }
});

test("the instructions cover the tools of Claude Code that the skills use", () => {
  const guide = read("codex/instructions.md");
  const skills = readdirSync(join(root, "skills"))
    .flatMap((skill) => readdirSync(join(root, "skills", skill)).filter((file) => file.endsWith(".md")).map((file) => read(`skills/${skill}/${file}`)))
    .join("\n");
  for (const tool of ["AskUserQuestion", "ExitPlanMode", "SendMessage", "TaskStop", "Explore", "Workflow", "deep-research", "panel.mjs", "claude --resume"]) {
    assert.ok(skills.includes(tool), `${tool} is no longer used`);
    assert.ok(guide.includes(tool), `${tool} is not in the guide`);
  }
  for (const [variable] of skills.matchAll(/\$\{CLAUDE_\w+\}/g)) assert.ok(guide.includes(variable), variable);
});

test("a schema of the workflows becomes one that OpenAI accepts, and its answer comes back", () => {
  const schema = {
    type: "object",
    required: ["name"],
    properties: { name: { enum: ["a", "b"] }, tries: { type: "integer" }, cause: { enum: ["x"] }, list: { type: "array", items: { type: "object", required: [], properties: { note: { type: "string" } } } } },
  };
  assert.deepEqual(strictSchema(schema), {
    type: "object",
    required: ["name", "tries", "cause", "list"],
    additionalProperties: false,
    properties: {
      name: { type: "string", enum: ["a", "b"] },
      tries: { type: ["integer", "null"] },
      cause: { type: ["string", "null"], enum: ["x", null] },
      list: { type: ["array", "null"], items: { type: "object", required: ["note"], additionalProperties: false, properties: { note: { type: ["string", "null"] } } } },
    },
  });
  assert.deepEqual(withoutNulls({ name: "a", tries: null, list: [{ note: null }, { note: "n" }] }), { name: "a", list: [{}, { note: "n" }] });
});

test("an agent runs with its instructions and the model of the session, and can go on", () => {
  const { run, answer, calls, rollout } = setup();
  rollout("main", lines.meta(0), lines.turn(0));
  answer({ Reviewer: "todo bien", default: "sigo" });
  const first = run(["codex.mjs", "agent", "reviewer", "--cwd", root, "--model", "sonnet"], { input: "MODE: full", more: { FACTORY_LAUNCH: "l1" } });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /\nAgente agent-1 en marcha/);
  assert.match(first.stdout, /\ntodo bien\n$/);
  const [{ args, prompt, launch }] = calls();
  assert.equal(args[args.indexOf("-m") + 1], "gpt-x", "a model of Claude does not exist there");
  assert.ok(args.includes("model_reasoning_effort=high") && args.includes("--approve-for-me"));
  assert.equal(args[0], "exec", "a -c after it hides the ones before");
  assert.ok(args.some((arg) => arg.startsWith("projects={") && arg.includes("trusted")), "or the configuration of the user would change");
  assert.match(prompt, /^# Reviewer[\s\S]*MODE: full$/);
  assert.equal(launch, undefined, "an agent is not the session of the task");

  run(["codex.mjs", "agent", "reviewer", "--cwd", root, "--resume", "agent-1"], { input: "RONDA 1" });
  assert.deepEqual([calls()[1].prompt, calls()[1].args.slice(-2)], ["RONDA 1", ["agent-1", "-"]]);

  assert.match(run(["codex.mjs", "agent", "nobody", "--cwd", root], { input: "x" }).stderr, /no agent "nobody"/);
  answer({ default: "FAIL" });
  const failed = run(["codex.mjs", "agent", "general", "--cwd", root], { input: "x" });
  assert.deepEqual([failed.status, /did not finish: limit/.test(failed.stderr)], [1, true]);
});

test("a workflow runs outside Claude Code, and goes on where it was cut", () => {
  const { home, run, answer, calls } = setup();
  const file = join(home, "build.json");
  writeFileSync(file, JSON.stringify({ workdir: home, baseSha: "a", task: "t", checks: {}, persistent: true, plan: { summary: "", files: [], phases: [{ title: "Una" }], decisions: [] } }));
  const built = { status: "done", blocker: "", checks: [{ name: "lint", result: "pass", attempts: 1, cause: null }], decisions: [], dependencies: [], outsidePlan: [], tests: [], unchecked: [] };
  const result = () => JSON.parse(readFileSync(join(home, "build.result.json"), "utf8"));

  answer({ Builder: built, Reviewer: "FAIL" });
  const cut = run(["codex.mjs", "workflow", "build", "--file", file]);
  assert.deepEqual([cut.status, /No ha terminado: Un revisor/.test(cut.stderr)], [3, true]);
  assert.match(cut.stdout, /^AVISO: esta sesión no ha registrado su inicio/);
  run(["event.mjs", "record", "implement.started", "--session", "main"]);
  assert.equal(result().stop, "blocked", "an agent that fails is not a clean review");

  answer({ Builder: "FAIL", Reviewer: { findings: [], criteria: [], doubts: [] } });
  const again = run(["codex.mjs", "workflow", "build", "--file", file, "--resume"]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout.includes("AVISO"), false);
  assert.deepEqual([result().stop, result().checks], ["clean", [{ name: "lint", result: "pass", attempts: 1 }]]);
  assert.equal(calls().filter(({ prompt }) => prompt.startsWith("# Builder")).length, 1, "what was built is not built again");
  assert.match(run(["codex.mjs", "workflow", "../x", "--file", file]).stderr, /no workflow/);
});

test("the spending and the waiting of a session come from its rollout, with its agents", () => {
  const { home, rollout, ask } = setup();
  mkdirSync(join(home, "data/codex/agents"), { recursive: true });
  writeFileSync(join(home, "data/codex/agents/main"), '{"agent":"a1","kind":"factory:builder"}\n');
  rollout(
    "main",
    lines.meta(0),
    lines.turn(0),
    lines.user(0, "$factory:implement 1"),
    lines.added(20, "<skill>"),
    lines.tokens(5, "r1", 1000, 400, 50),
    lines.tokens(5, "r1", 1000, 400, 50),
    lines.end(10),
    lines.user(30, "sí"),
    lines.call(31, "request_user_input", "q"),
    lines.output(36, "q"),
    lines.end(40),
    lines.user(70, "Aviso automático de la cola de factory, no lo escribe el usuario"),
    lines.call(71, "exec_command", "c"),
  );
  rollout("a1", lines.meta(1), lines.user(1, "MODE: full"), lines.tokens(3, "r2", 100, 0, 10), lines.call(75, "exec_command", "c"));
  const read = ask(`u.readSession("main", "${at(1)}")`);
  assert.deepEqual(read.usage, { "gpt-x": { responses: 2, input: 700, output: 60, cacheRead: 400, cacheWrite: 0, cacheWrite1h: 0 } });
  assert.equal(read.waitingMs, 25 * 60_000, "the turn that ended and the question, not the nudge");
  assert.deepEqual([read.startedAt, read.version, read.effort], [START, "codex 0.180.0", "high"]);
  assert.deepEqual(read.agents.map(({ agent, kind }) => [agent, kind]), [["a1", "factory:builder"]]);
  assert.equal(ask('u.lastActivity("main")'), START + 75 * 60_000, "an agent that works is activity");
  assert.equal(ask('u.isAsking("main")'), false);
  rollout("main", lines.call(1, "request_user_input", "q"));
  assert.equal(ask('u.isAsking("main")'), true);
  assert.equal(ask('u.readSession("nobody", new Date().toISOString())'), null);
});

test("the tokens of the versions that do not write one record per response", () => {
  const { home, rollout, ask } = setup();
  mkdirSync(join(home, "data/codex/agents"), { recursive: true });
  writeFileSync(join(home, "data/codex/agents/main"), '{"agent":"a1","kind":"factory:builder"}\n');
  const last = { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 };
  rollout("main", lines.meta(0), lines.turn(0), lines.user(1, "hola"), lines.count(1, 0, null), lines.count(1, 110, last), lines.count(2, 110, last), lines.count(3, 220, last));
  rollout("a1", lines.meta(2), lines.turn(2), lines.count(3, 220, last));
  assert.deepEqual(ask(`u.readSession("main", "${at(1)}").usage`), { "gpt-x": { responses: 3, input: 180, output: 30, cacheRead: 120, cacheWrite: 0, cacheWrite1h: 0 } });
});

test("a turn that breaks off is recorded once, and a permission only if the user has to answer", () => {
  const { run, rollout, ask } = setup();
  const later = (Date.now() - START) / 60_000 + 1;
  assert.equal(run(["event.mjs", "record", "implement.started", "--session", "main"]).status, 0);
  rollout("main", lines.meta(0), lines.turn(0), lines.end(1, "server_overloaded"), lines.end(later, { response_stream_disconnected: { http_status_code: null } }), lines.end(later + 1, "usage_limit_exceeded"));
  const causes = () => ask(`(s.noteFailures(db, "main"), db.prepare("SELECT data FROM events WHERE type = 'run.interrupted' ORDER BY id").all().map(({ data }) => JSON.parse(data).cause))`);
  assert.deepEqual(causes(), ["server-error", "rate-limit"], "not the one from before the run");
  assert.deepEqual(causes(), ["server-error", "rate-limit"]);

  const permission = () => run(["hook.mjs", "permission"], { input: JSON.stringify({ session_id: "main", tool_name: "Bash" }) });
  permission();
  assert.equal(causes().length, 2, "its reviewer answers");
  rollout("main", lines.meta(0), lines.turn(0, "user"));
  permission();
  assert.equal(causes().at(-1), "permission");
});

test("knows which program runs a session, and how to open another", () => {
  const before = { ...process.env };
  try {
    delete process.env.CLAUDECODE;
    process.env.CODEX_THREAD_ID = "t1";
    process.env.FACTORY_HOME = "/data";
    process.env.PATH = "/nowhere"; // no codex to ask for its flags
    assert.deepEqual([harnessOf("t1"), harnessOf("other"), harnessOf()], ["codex", "claude", "codex"]);
    process.env.CLAUDECODE = "1";
    assert.equal(harnessOf(), "claude");
    delete process.env.CODEX_THREAD_ID;
    assert.equal(harnessOf("t1"), "claude");
    assert.equal(
      codexCommand("$factory:implement 1", { model: "gpt-x", env: { FACTORY_LAUNCH: "l1" } }),
      "FACTORY_LAUNCH='l1' codex --approve-for-me --add-dir /data -c sandbox_workspace_write.network_access=true -c check_for_update_on_startup=false -m gpt-x '$factory:implement 1'",
    );
    assert.match(codexCommand("x", { permissionMode: "manual" }), /--sandbox workspace-write --ask-for-approval on-request/);
  } finally {
    for (const key of ["CLAUDECODE", "CODEX_THREAD_ID", "FACTORY_HOME", "PATH"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("what its agents left running is of the session too", () => {
  const all = ["main", "a1", "other"].map((thread, index) => ({ pid: index + 10, ppid: 1, command: "vite", withEnv: `vite CODEX_THREAD_ID=${thread}` }));
  const cwds = new Map(all.map(({ pid }) => [pid, "/app"]));
  assert.deepEqual(ofSession(all, { session: "main", agents: ["a1"], folders: ["/app"], cwds, self: 1 }).map(({ pid }) => pid), [10, 11]);
});

test("outside the app of Herdr nobody waits for the answer in the PR, and it says so", () => {
  const { run } = setup();
  assert.equal(run(["codex.mjs", "watch", "--file", "review.json"]).status, 2);
});

test("the answer in the PR reaches the session, without its text in the terminal", async () => {
  const { home, run } = setup();
  const fake = (name, body) => {
    writeFileSync(join(home, "bin", name), `#!${process.execPath}\n${body}`);
    chmodSync(join(home, "bin", name), 0o755);
  };
  const comments = [{ author: { login: "me" }, createdAt: at(1), body: "Fusiona $(touch x)" }];
  fake("gh", `console.log(process.argv[2] === "api" ? "me" : JSON.stringify({ state: "OPEN", reviews: [], comments: ${JSON.stringify(comments)} }))`);
  fake("hc", `require("node:fs").writeFileSync("${home}/hc.json", JSON.stringify(process.argv.slice(2)))`);
  const file = join(home, "review.json");
  const review = {
    pr: 7, repo: "acme/app", headSha: "abc", rounds: 1, hasCi: true, localChecks: { lint: "pass" }, stuck: false, reversible: true, mergePolicy: "auto", summary: "s",
    criteria: [{ text: "AC", evidence: "test", proof: "a" }], ui: { changed: false, viewports: [] }, findings: [], probes: [], points: [], followups: [],
  };
  writeFileSync(file, JSON.stringify(review));
  const { status, stderr } = run(["codex.mjs", "watch", "--file", file], { more: { HC_TERMINAL_ID: "t7" } });
  assert.equal(status, 0, stderr);
  for (let tries = 0; tries < 100 && !existsSync(join(home, "hc.json")); tries += 1) await sleep(50);
  const [command, terminal, text] = JSON.parse(readFileSync(join(home, "hc.json"), "utf8"));
  assert.deepEqual([command, terminal, text.includes("touch")], ["send", "t7", false]);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "review.answer.json"), "utf8")).answers, ["Fusiona $(touch x)"]);
});

test("the sandbox does not say when the machine started, and the rest is still measured", () => {
  const { uptime } = os;
  const { FACTORY_BOOTED_AT: booted } = process.env;
  delete process.env.FACTORY_BOOTED_AT;
  os.uptime = () => {
    throw new Error("uv_uptime returned EPERM");
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(restartSpans([1, Date.now()]), []);
  } finally {
    os.uptime = uptime;
    syncBuiltinESMExports();
    if (booted !== undefined) process.env.FACTORY_BOOTED_AT = booted;
  }
});
