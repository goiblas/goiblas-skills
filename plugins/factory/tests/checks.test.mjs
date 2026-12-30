// On real git repos: what counts as "the same code" is the whole point.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/checks.mjs", import.meta.url));

function setup() {
  const home = mkdtempSync(join(tmpdir(), "factory-checks-"));
  const repo = join(home, "repo");
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/acme/app.git");
  writeFileSync(join(repo, ".gitignore"), ".env\nout\n");
  writeFileSync(join(repo, "a.txt"), "1");
  git("add", ".");
  git("commit", "-qm", "first");
  const log = join(home, "log");
  writeFileSync(log, "");
  const call = (args, cwd = repo) =>
    spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: { ...process.env, FACTORY_HOME: join(home, "data"), NODE_NO_WARNINGS: "1" } });
  const bash = (code, { cwd, name = "test", force } = {}) => call(["run", name, ...(force ? ["--force"] : []), "--", "bash", "-c", code], cwd);
  return {
    home,
    repo,
    git,
    call,
    bash,
    pass: (options) => bash(`echo x >> ${log}`, options),
    times: () => readFileSync(log, "utf8").length / 2,
    stats: () => JSON.parse(call(["stats", "--project", "Acme/app"]).stdout),
  };
}

test("a check that passed is not repeated until the code changes", () => {
  const { repo, git, pass, times } = setup();
  assert.equal(pass().status, 0);
  const again = pass();
  assert.equal(again.status, 0);
  assert.match(again.stdout, /ya pasó hace/);
  assert.equal(times(), 1);

  writeFileSync(join(repo, ".env"), "ignored");
  pass();
  assert.equal(times(), 1, "what git ignores is not code");

  writeFileSync(join(repo, "new.txt"), "untracked");
  pass();
  assert.equal(times(), 2, "a file nobody has added yet is");
  assert.match(git("status", "--short"), /\?\? new\.txt/, "the user's index is not touched");

  git("add", ".");
  git("commit", "-qm", "second");
  pass();
  assert.equal(times(), 2, "a commit of what was checked is the same code");

  pass({ force: true });
  assert.equal(times(), 3);
});

test("nothing is written in .git, where the sandbox of Codex does not let anyone write", () => {
  const { repo, git, pass, times } = setup();
  writeFileSync(join(repo, "new.txt"), "new");
  const before = git("count-objects", "-v");
  pass();
  assert.equal(git("count-objects", "-v"), before);
  git("add", ".");
  git("commit", "-qm", "second");
  assert.equal(pass().status, 0);
  assert.equal(times(), 1, "and it is the same tree git gives to the commit");
});

test("the same code in another worktree counts, another folder of it does not", () => {
  const { home, repo, git, pass, times } = setup();
  pass();
  const copy = join(home, "copy");
  git("worktree", "add", "-q", "--detach", copy);
  pass({ cwd: copy });
  assert.equal(times(), 1);
  mkdirSync(join(repo, "out"));
  pass({ cwd: join(repo, "out") });
  assert.equal(times(), 2);
});

test("another command with the same name is another check", () => {
  const { bash } = setup();
  assert.equal(bash("true").status, 0);
  assert.equal(bash("exit 3").status, 3);
});

test("a failure keeps its exit code, always runs again and cancels an earlier pass", () => {
  const { home, bash, pass, times, stats } = setup();
  const flag = join(home, "flag");
  const code = `test -e ${flag}`;
  assert.equal(bash(code).status, 1);
  writeFileSync(flag, "");
  assert.equal(bash(code).status, 0, "it did not reuse the failure");
  const [flaky] = stats();
  assert.deepEqual([flaky.runs, flaky.failed, flaky.flaky], [2, 1, 1]);
  execFileSync("rm", [flag]);
  assert.equal(bash(code, { force: true }).status, 1);
  assert.equal(bash(code).status, 1, "the last run failed");
  pass();
  assert.equal(times(), 1);
});

test("a pass is not recorded if the files changed while it ran", () => {
  const { bash } = setup();
  const result = bash("echo 2 > a.txt");
  assert.equal(result.status, 0);
  assert.match(result.stderr, /not recorded/);
  assert.doesNotMatch(bash("echo 2 > a.txt").stdout, /ya pasó/);
});

test("outside a repo the check runs anyway, without a record", () => {
  const { home, pass, times } = setup();
  const result = pass({ cwd: home });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /will not be recorded/);
  pass({ cwd: home });
  assert.equal(times(), 2);
});

test("says what each check costs and what was saved, and never stores the command", () => {
  const { home, bash, pass, stats } = setup();
  bash("sleep 0.1; : hunter2", { name: "slow" });
  pass();
  pass();
  const all = stats();
  assert.deepEqual(all.map(({ name, runs, reused }) => [name, runs, reused]), [["slow", 1, 0], ["test", 1, 1]]);
  assert.ok(!readFileSync(join(home, "data", "events.db")).includes("hunter2"));
});

test("rejects what it cannot understand", () => {
  const { call } = setup();
  for (const args of [[], ["run"], ["run", "test"], ["run", "a b", "--", "true"], ["stats"], ["run", "test", "--", "no-such-command"]]) {
    assert.equal(call(args).status, 1, args.join(" "));
  }
});
