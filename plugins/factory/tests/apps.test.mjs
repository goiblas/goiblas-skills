// Real processes, with the variables Claude Code gives to the commands it runs.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { ofSession } from "../scripts/lib/processes.mjs";
import { whyNoRoom } from "../scripts/lib/room.mjs";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CLAUDE/.test(key)));
const of = (session) => ({ CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_CHILD_SESSION: "1" });
const started = [];
after(() => started.forEach((child) => child.kill("SIGKILL")));

const home = realpathSync(mkdtempSync(join(tmpdir(), "factory-apps-")));
const main = join(home, "app");
const task = join(home, "app-7");
const copy = join(main, ".claude/worktrees/review-7");
const git = (...args) => execFileSync("git", ["-C", main, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
mkdirSync(main);
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "init");
git("worktree", "add", "-q", "-b", "feat/x", task);
git("worktree", "add", "-q", "--detach", copy);

/** Something that runs until it is stopped, and is already running when this returns. */
async function run(cwd, env, code = "setInterval(() => {}, 1000)") {
  const child = spawn(process.execPath, ["-e", `${code}; console.log("up")`], { cwd, env: { ...clean, ...env }, stdio: ["ignore", "pipe", "ignore"] });
  started.push(child);
  const [line] = await new Promise((done) => child.stdout.once("data", (data) => done(String(data).split("\n"))));
  return { child, line, isUp: () => child.exitCode === null && child.signalCode === null };
}
const stop = (session, cwd = main) => spawnSync(process.execPath, [join(scripts, "apps.mjs"), "stop", "--session", session], { cwd, encoding: "utf8", env: { ...clean, ...of(session), FACTORY_STOP_MS: "1000" } });

test("stops the app of the task and the one of the reviewer, and nothing else", async () => {
  const mine = [await run(task, of("s1")), await run(copy, of("s1"))];
  const others = [
    await run(task, {}), // the user's
    await run(copy, of("s2")), // another task
    await run(home, of("s1")), // not in the project
    await run(main, { CLAUDE_CODE_SESSION_ID: "s1" }), // an MCP server
  ];
  const result = stop("s1", copy);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Stopped 2 processes/);
  await sleep(100);
  assert.deepEqual(mine.map(({ isUp }) => isUp()), [false, false]);
  assert.deepEqual(others.map(({ isUp }) => isUp()), [true, true, true, true]);
  assert.match(stop("s1").stdout, /Nothing of this session/);
});

test("also what was started by it without the variables", async () => {
  const parent = await run(
    task,
    of("s3"),
    `const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: {}, detached: true, stdio: "ignore" }); console.log(c.pid); setInterval(() => {}, 1000)`,
  );
  const child = Number(parent.line);
  assert.ok(child > 0);
  assert.equal(stop("s3").status, 0);
  // Gone, or dead and still in the list until the system clears it.
  assert.match(spawnSync("ps", ["-o", "stat=", "-p", String(child)], { encoding: "utf8" }).stdout, /^\s*(Z.*)?\s*$/);
});

test("a process that ignores the signal is ended, but a database is left alone", async () => {
  const deaf = `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)`;
  const app = await run(task, of("s4"), deaf);
  const database = await run(task, of("s4"), `${deaf}; "redis-server"`);
  const result = stop("s4");
  await sleep(100);
  assert.deepEqual([app.isUp(), database.isUp()], [false, true]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Still running/);
});

test("never itself, what it hangs from or a script of the plugin", () => {
  const env = "CLAUDE_CODE_SESSION_ID=s1 CLAUDE_CODE_CHILD_SESSION=1";
  const row = (pid, ppid, command, withEnv = `${command} ${env}`) => ({ pid, ppid, command, withEnv });
  const all = [
    row(1, 0, "launchd", ""),
    row(2, 1, "claude", "claude"),
    row(3, 2, "zsh -c publish"),
    row(4, 3, "node review.mjs publish"),
    row(5, 2, `node ${scripts}/review.mjs watch`),
    row(6, 1, "next dev"),
    row(7, 6, "next worker", ""),
    row(8, 1, "next dev", "next dev CLAUDE_CODE_SESSION_ID=s11 CLAUDE_CODE_CHILD_SESSION=1"),
  ];
  const cwds = new Map(all.map(({ pid }) => [pid, "/app/web"]));
  const pids = (folders) => ofSession(all, { session: "s1", folders, cwds, self: 4 }).map(({ pid }) => pid);
  assert.deepEqual(pids(["/app"]), [6, 7]);
  assert.deepEqual(pids(["/ap"]), []);
});

test("there is room for one more app only when the computer is at ease", () => {
  const calm = { mac: true, pressure: 1, free: 66, load: 4, cores: 8 };
  assert.equal(whyNoRoom(calm), null);
  assert.match(whyNoRoom({ ...calm, pressure: 2 }), /short of memory/);
  assert.match(whyNoRoom({ ...calm, free: 27 }), /27%/);
  assert.match(whyNoRoom({ ...calm, load: 44 }), /load is 44\.0/);
  assert.match(whyNoRoom({ ...calm, free: undefined }), /cannot be read/);
  assert.equal(whyNoRoom({ load: 1, cores: 8 }), null, "outside macOS only the load is known");
  const result = spawnSync(process.execPath, [join(scripts, "apps.mjs"), "room"], { cwd: home, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^(yes|no: .+)\n$/);
});

test("asks for a session and a project", () => {
  assert.equal(stop("a b").status, 1);
  assert.equal(stop("s1", home).status, 1);
});
