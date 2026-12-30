// The queue and the timer, with fake gh, Herdr and launchctl.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/followup.mjs", import.meta.url));
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d+/, "");
const ID = "acme-app-7-1";

const review = {
  pr: 7,
  repo: "acme/app",
  headSha: "abc",
  rounds: 1,
  hasCi: true,
  localChecks: { lint: "pass", typecheck: "pass", test: "pass" },
  stuck: false,
  reversible: true,
  mergePolicy: "auto",
  summary: "s",
  criteria: [{ text: "AC", evidence: "test", proof: "a.test.ts" }],
  ui: { changed: false, viewports: [] },
  findings: [],
  probes: [],
  points: [],
  followups: [{ kind: "performance", title: "Carga rápido; $(touch hacked)", check: "LCP < 2,5 s", delayMinutes: 10 }],
};

function setup() {
  const home = mkdtempSync(join(tmpdir(), "factory-followup-"));
  const bin = join(home, "bin");
  mkdirSync(bin);
  const answers = join(home, "answers.json");
  const github = (changes) => writeFileSync(answers, JSON.stringify({ deployments: [], statuses: {}, compare: "behind", ...changes }));
  github({});
  const fake = (name, body) => {
    writeFileSync(join(bin, name), `#!${process.execPath}\nconst fs = require("node:fs"); const args = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(home)} + "/${name}.log", JSON.stringify(args) + "\\n");\n${body}`);
    chmodSync(join(bin, name), 0o755);
  };
  fake(
    "gh",
    `const a = JSON.parse(fs.readFileSync(${JSON.stringify(answers)}));
     if (a.offline) { console.error("no network"); process.exit(1); }
     if (args[0] === "pr" && args[1] === "view") console.log(JSON.stringify({ state: "MERGED", mergeCommit: { oid: "abc" }, mergedAt: "${ago(60)}", url: "u" }));
     else if (args[0] === "pr") fs.writeFileSync(${JSON.stringify(home)} + "/comment.md", fs.readFileSync(0));
     else if (args[1].includes("/statuses")) console.log(JSON.stringify(a.statuses[args[1].match(/deployments\\/(\\d+)/)[1]] ?? []));
     else if (args[1].includes("/compare/")) console.log(JSON.stringify({ status: a.compare }));
     else console.log(JSON.stringify(a.deployments));`,
  );
  fake("herdr-app", `if (process.env.HERDR_CLOSED) process.exit(1); console.log('{"space":"s9","tab":"b9","terminal":"t9"}');`);
  fake("launchctl", "");
  fake("terminal-notifier", "");
  fake("codex", 'console.log("--no-daemon")');
  writeFileSync(join(home, "review.json"), JSON.stringify(review));

  const { HERDR_ENV: _, HC_TERMINAL_ID: __, CODEX_THREAD_ID: ___, ...inherited } = process.env;
  const run = (args, { env = {}, input = "" } = {}) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      input,
      env: { ...inherited, HOME: home, PATH: bin + delimiter + process.env.PATH, FACTORY_HOME: join(home, "data"), FACTORY_PLATFORM: "darwin", NODE_NO_WARNINGS: "1", ...env },
    });
  const add = (deploy = { kind: "github" }) =>
    run(["add", "--file", join(home, "review.json"), "--cwd", home, "--deploy", JSON.stringify(deploy)]);
  const log = (name) => (existsSync(join(home, `${name}.log`)) ? readFileSync(join(home, `${name}.log`), "utf8").trim().split("\n").map(JSON.parse) : []);
  const saved = (id = ID) => JSON.parse(readFileSync(join(home, "data", "followups", `${id}.json`), "utf8"));
  const age = (changes) => writeFileSync(join(home, "data", "followups", `${ID}.json`), JSON.stringify({ ...saved(), ...changes }));
  return { home, run, add, github, log, saved, age };
}

const production = (id, sha, minutes) => ({ id, sha, environment: "Production", production_environment: false, created_at: ago(minutes) });
const success = (minutes) => [{ state: "in_progress", created_at: ago(minutes + 1) }, { state: "success", created_at: ago(minutes) }];

test("without the timer nothing is queued, and it says so", () => {
  const { add, home } = setup();
  assert.equal(add().status, 2);
  assert.equal(existsSync(join(home, "data", "followups")), false);
});

test("install writes a LaunchAgent that runs a copy, and uninstall removes it", () => {
  const { run, home, log } = setup();
  assert.equal(run(["install"]).status, 0);
  const dir = join(home, "Library", "LaunchAgents");
  const plist = readFileSync(join(dir, readdirSync(dir)[0]), "utf8");
  assert.match(plist, /<integer>300<\/integer>/);
  assert.ok(plist.includes(join(home, "data", "timer", "followup.mjs")));
  assert.ok(plist.includes(join(home, "bin")), "keeps the PATH");
  assert.equal(log("launchctl").at(-1)[0], "bootstrap");
  const copied = spawnSync(process.execPath, [join(home, "data", "timer", "followup.mjs"), "tick"], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, FACTORY_HOME: join(home, "data") },
  });
  assert.equal(copied.status, 0, copied.stderr);
  assert.equal(run(["uninstall"]).status, 0);
  assert.deepEqual(readdirSync(dir), []);
});

test("only installs on macOS", () => {
  const { run } = setup();
  assert.equal(run(["install"], { env: { FACTORY_PLATFORM: "linux" } }).status, 1);
});

test("waits for the deployment and then for its time", () => {
  const { run, add, github, log, saved } = setup();
  run(["install"]);
  assert.equal(add().status, 0);
  assert.match(add().stdout, /already queued/);

  run(["tick"]);
  assert.equal(saved().state, "waiting-deploy");

  github({ deployments: [production(1, "abc", 6)], statuses: { 1: success(5) } });
  run(["tick"]);
  assert.equal(saved().state, "waiting-time");
  assert.deepEqual(log("herdr-app"), []);

});

test("opens Claude in the main folder with only the id in the command", () => {
  const { run, add, github, log, saved, home } = setup();
  run(["install"]);
  add();
  github({ deployments: [production(1, "abc", 40)], statuses: { 1: success(30) } });
  run(["tick"]);
  run(["tick"]);
  assert.equal(saved().state, "opened");
  const calls = log("herdr-app");
  assert.equal(calls.length, 1);
  const { folder, argv, focus } = JSON.parse(calls[0][2]);
  assert.deepEqual([folder, focus], [home, false]);
  assert.deepEqual(argv, ["sh", "-c", `claude --permission-mode auto '/factory:followup ${ID}'`]);
});

test("what was queued or scheduled from Codex opens in Codex", () => {
  const { run, add, github, log, saved, age, home } = setup();
  run(["install"]);
  add();
  age({ harness: "codex" });
  github({ deployments: [production(1, "abc", 40)], statuses: { 1: success(30) } });
  writeFileSync(join(home, "data", "schedule.json"), JSON.stringify({ day: "sunday", time: "09:30", cwd: home, harness: "codex", lastRun: ago(8 * 24 * 60) }));
  run(["tick"]);
  assert.equal(saved().state, "opened");
  const commands = log("herdr-app").map((call) => JSON.parse(call[2]).argv.at(-1));
  assert.equal(commands.length, 2);
  assert.match(commands[0], new RegExp(`^codex --no-daemon --approve-for-me .* '\\$factory:followup ${ID}'$`));
  assert.match(commands[1], / '\$factory:retro'$/);
  run(["tick"]);
  assert.equal(log("herdr-app").length, 2, "and only once");
});

test("a later deployment that carries the commit counts, a preview or an older one does not", () => {
  const { run, add, github, saved } = setup();
  run(["install"]);
  add();
  github({ deployments: [{ ...production(1, "abc", 40), environment: "Preview" }, production(2, "old", 90)], statuses: { 1: success(30), 2: success(80) } });
  run(["tick"]);
  assert.equal(saved().state, "waiting-deploy");
  github({ deployments: [production(3, "def", 40)], statuses: { 3: success(30) }, compare: "diverged" });
  run(["tick"]);
  assert.equal(saved().state, "waiting-deploy");
  github({ deployments: [production(3, "def", 40)], statuses: { 3: [...success(30), { state: "inactive", created_at: ago(1) }] }, compare: "ahead" });
  run(["tick"]);
  assert.equal(saved().state, "opened");
});

test("a failed deployment is not a deployment", () => {
  const { run, add, github, saved } = setup();
  run(["install"]);
  add();
  github({ deployments: [production(1, "abc", 40)], statuses: { 1: [{ state: "failure", created_at: ago(30) }] } });
  run(["tick"]);
  assert.equal(saved().state, "waiting-deploy");
});

test("a project can give a command, or not deploy at all", () => {
  const { run, add, saved, home } = setup();
  run(["install"]);
  add({ kind: "command", command: `test "$FACTORY_SHA" = abc && test -f "${home}/live"` });
  run(["tick"]);
  assert.equal(saved().state, "waiting-deploy");
  writeFileSync(join(home, "live"), "");
  run(["tick"]);
  assert.equal(saved().state, "waiting-time");

  const other = setup();
  other.run(["install"]);
  other.add({ kind: "merge" });
  other.run(["tick"]);
  assert.equal(other.saved().state, "opened");
});

test("offline or with Herdr closed it tries again later", () => {
  const { run, add, github, saved, age } = setup();
  run(["install"]);
  add();
  age({ createdAt: ago(60 * 48) });
  github({ offline: true });
  run(["tick"]);
  assert.equal(saved().state, "waiting-deploy", "no network is not a missing deployment");
  github({ deployments: [production(1, "abc", 40)], statuses: { 1: success(30) } });
  run(["tick"], { env: { HERDR_CLOSED: "1" } });
  assert.equal(saved().state, "waiting-time");
  run(["tick"]);
  assert.equal(saved().state, "opened");
});

test("gives up after a day without a deployment, and says so", () => {
  const { run, add, saved, age, log } = setup();
  run(["install"]);
  add();
  age({ createdAt: ago(60 * 25) });
  run(["tick"]);
  assert.equal(saved().state, "expired");
  assert.deepEqual(log("terminal-notifier").map((args) => args.slice(-2)), [["-open", "u"]], "a click opens the PR");
});

test("start gives the check and finish comments it once", () => {
  const { run, add, saved, home, log } = setup();
  run(["install"]);
  add({ kind: "merge" });
  run(["tick"]);
  assert.equal(JSON.parse(run(["start", ID, "--session", "s1"]).stdout).check, "LCP < 2,5 s");
  const finish = () => run(["finish", ID, "--session", "s1", "--outcome", "ok", "--close"], { input: "Va bien" });
  assert.equal(finish().status, 0);
  finish();
  assert.match(readFileSync(join(home, "comment.md"), "utf8"), /factory-followup[\s\S]*Va bien/);
  assert.equal(log("gh").filter((args) => args[1] === "comment").length, 1);
  assert.equal(saved().outcome, "ok");
  const events = spawnSync(process.execPath, [join(script, "..", "event.mjs"), "list"], {
    encoding: "utf8",
    env: { ...process.env, FACTORY_HOME: join(home, "data"), NODE_NO_WARNINGS: "1" },
  }).stdout;
  assert.match(events, /followup\.started.*"lateMinutes":50/);
  assert.match(events, /followup\.finished.*"outcome":"ok"/);
});

test("rejects ids that are not its own", () => {
  const { run } = setup();
  assert.equal(run(["start", "../../etc/x", "--session", "s1"]).status, 1);
});
