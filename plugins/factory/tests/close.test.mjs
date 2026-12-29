// Real git repositories, with a fake gh and both fake Herdrs.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/close.mjs", import.meta.url));

/** A repo whose PR branch has been squashed into main on the remote. */
function setup({ state = "MERGED" } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "factory-close-")));
  const repo = join(home, "app");
  const git = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (cwd, file) => {
    writeFileSync(join(cwd, file), file);
    git(cwd, "add", file);
    git(cwd, "commit", "-qm", file);
  };
  mkdirSync(repo);
  git(home, "init", "-q", "--bare", "-b", "main", "acme/app.git");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "remote", "add", "origin", join(home, "acme/app.git"));
  writeFileSync(join(repo, ".gitignore"), ".claude/\n");
  git(repo, "add", ".gitignore");
  git(repo, "commit", "-qm", "init");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "switch", "-qc", "feat/x");
  commit(repo, "x.txt");
  const head = git(repo, "rev-parse", "HEAD");
  // The squash, made by "GitHub".
  git(home, "clone", "-q", join(home, "acme/app.git"), "other");
  commit(join(home, "other"), "squashed.txt");
  git(join(home, "other"), "push", "-q", "origin", "main");

  const bin = join(home, "bin");
  mkdirSync(bin);
  const pr = { state, headRefName: "feat/x", headRefOid: head, baseRefName: "main", isCrossRepository: false };
  writeFileSync(join(bin, "gh"), `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(pr)}\nEOF\n`);
  writeFileSync(join(bin, "herdr"), `#!/bin/sh\necho "$@" >> "${home}/herdr.log"\n[ "$1" != "$HERDR_FAILS" ]\n`);
  writeFileSync(join(bin, "lsof"), `#!/bin/sh\ncat "${home}/lsof.txt" 2>/dev/null\n`);
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\nif [ "$1" = ls ]; then cat "${home}/spaces.json"; else echo "$@" >> "${home}/herdr.log"; fi\n`);
  for (const name of ["gh", "herdr", "herdr-app", "lsof"]) chmodSync(join(bin, name), 0o755);

  const run = (command, { cwd = repo, env = {} } = {}) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(HERDR|HC)_/.test(key)));
    const result = spawnSync(process.execPath, [script, command, "--repo", "acme/app", "--pr", "7", "--session", "s1"], {
      cwd,
      encoding: "utf8",
      env: { ...clean, PATH: bin + delimiter + process.env.PATH, FACTORY_HOME: join(home, "data"), FACTORY_CLOSE_DELAY: "0", NODE_NO_WARNINGS: "1", ...env },
    });
    return { ...result, json: command === "clean" && result.status === 0 ? JSON.parse(result.stdout) : null };
  };
  const herdr = async () => {
    for (let i = 0; i < 100 && !existsSync(join(home, "herdr.log")); i += 1) await sleep(50);
    await sleep(100);
    return existsSync(join(home, "herdr.log")) ? readFileSync(join(home, "herdr.log"), "utf8").trim().split("\n") : [];
  };
  return { home, repo, git, commit, run, herdr };
}
const PANE = { HERDR_ENV: "1", HERDR_PANE_ID: "p1", HERDR_WORKSPACE_ID: "w1" };

test("after a merge, back to an updated main without the branch or the reviewer's copy", () => {
  const { repo, git, run } = setup();
  git(repo, "worktree", "add", "-q", "--detach", ".claude/worktrees/review-7", "HEAD");
  writeFileSync(join(repo, ".claude/worktrees/review-7/x.txt"), "broken on purpose");
  const { json } = run("clean");
  assert.deepEqual(json.problems, []);
  assert.equal(json.base, repo);
  assert.equal(git(repo, "branch", "--show-current"), "main");
  assert.ok(existsSync(join(repo, "squashed.txt")));
  assert.equal(git(repo, "branch", "--list", "feat/x"), "");
  assert.ok(!existsSync(join(repo, ".claude/worktrees/review-7")));
});

test("works from inside the reviewer's copy, which it deletes", () => {
  const { repo, git, run } = setup();
  const copy = join(repo, ".claude/worktrees/review-7");
  git(repo, "worktree", "add", "-q", "--detach", copy, "HEAD");
  const result = run("clean", { cwd: copy });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.json.problems, []);
  assert.equal(git(repo, "branch", "--list", "feat/x"), "");
  assert.ok(existsSync(join(repo, "squashed.txt")));
});

test("untracked files do not stop the update, and it says what moved", () => {
  const { repo, git, run } = setup();
  const before = git(repo, "rev-parse", "main");
  git(repo, "switch", "-q", "main");
  writeFileSync(join(repo, "loose.txt"), "suelto");
  const { json } = run("clean");
  assert.deepEqual(json.problems, []);
  assert.equal(json.baseUpdated, true);
  assert.equal(json.from, before);
  assert.equal(json.to, git(repo, "rev-parse", "origin/main"));
  assert.ok(existsSync(join(repo, "loose.txt")));
});

test("an updated base is not a problem even with changes in it", () => {
  const { repo, git, run } = setup();
  git(repo, "switch", "-q", "main");
  git(repo, "pull", "-q", "origin", "main");
  writeFileSync(join(repo, ".gitignore"), "changed");
  const { json } = run("clean");
  assert.deepEqual(json.problems, []);
  assert.equal(json.baseUpdated, true);
});

test("a worktree with something running in it stays", () => {
  const { home, repo, git, run } = setup();
  git(repo, "switch", "-q", "main");
  const tree = join(repo, ".claude/worktrees/x");
  git(repo, "worktree", "add", "-q", tree, "feat/x");
  writeFileSync(join(home, "lsof.txt"), `p1\ncnode\nfcwd\nn${tree}/apps/api\np2\nczsh\nfcwd\nn/tmp\n`);
  const { json } = run("clean");
  assert.match(json.problems.join(), /procesos dentro \(node\)/);
  assert.ok(existsSync(tree));
});

test("does nothing in a folder of another repo", () => {
  const { repo, git, run } = setup();
  git(repo, "remote", "set-url", "origin", "git@github.com:acme/other.git");
  assert.equal(run("clean").status, 1);
  assert.equal(git(repo, "branch", "--show-current"), "feat/x");
});

test("never throws away uncommitted or unpushed work", () => {
  const dirty = setup();
  writeFileSync(join(dirty.repo, "x.txt"), "sin guardar");
  assert.match(dirty.run("clean").json.problems.join(), /sin commitear/);
  assert.equal(readFileSync(join(dirty.repo, "x.txt"), "utf8"), "sin guardar");
  assert.equal(dirty.git(dirty.repo, "branch", "--show-current"), "feat/x");

  const ahead = setup();
  ahead.commit(ahead.repo, "later.txt");
  assert.match(ahead.run("clean").json.problems.join(), /no estaban en la PR/);
  assert.notEqual(ahead.git(ahead.repo, "branch", "--list", "feat/x"), "");
});

test("a PR closed without merging keeps its branch, and an open one stops everything", () => {
  const closed = setup({ state: "CLOSED" });
  assert.deepEqual(closed.run("clean").json.problems, []);
  assert.notEqual(closed.git(closed.repo, "branch", "--list", "feat/x"), "");

  const open = setup({ state: "OPEN" });
  assert.equal(open.run("clean").status, 2);
  assert.equal(open.run("session", { env: PANE }).status, 2);
  assert.equal(open.git(open.repo, "branch", "--show-current"), "feat/x");
});

test("removes the worktree of the PR, unless the session lives in it", async () => {
  const elsewhere = setup();
  const moveOut = ({ repo, git, home }) => {
    git(repo, "switch", "-q", "main");
    git(repo, "worktree", "add", "-q", join(home, "wt"), "feat/x");
    return join(home, "wt");
  };
  const path = moveOut(elsewhere);
  assert.deepEqual(elsewhere.run("clean").json.problems, []);
  assert.ok(!existsSync(path));

  const inside = setup();
  const own = moveOut(inside);
  const { json } = inside.run("clean", { cwd: own, env: PANE });
  assert.deepEqual([json.problems, json.leftForHerdr, json.base], [[], true, inside.repo]);
  assert.ok(existsSync(own));
  assert.equal(inside.git(inside.repo, "branch", "--list", "feat/x"), "");
  inside.run("session", { cwd: own, env: { ...PANE, HERDR_FAILS: "worktree" } });
  assert.deepEqual(await inside.herdr(), ["worktree remove --workspace w1", "pane close p1"]);

  const alone = setup();
  assert.match(alone.run("clean", { cwd: moveOut(alone) }).json.problems.join(), /carpeta de esta sesión/);
});

test("the main folder on a branch of its own stays as it is while main moves on: factory:iterate relies on it", () => {
  const { home, repo, git, commit, run } = setup();
  git(repo, "switch", "-q", "main");
  git(repo, "worktree", "add", "-q", join(home, "wt"), "feat/x");
  git(repo, "switch", "-qc", "chore/tweaks");
  commit(repo, "tweak.txt");
  writeFileSync(join(repo, "tweak.txt"), "half done");
  const head = git(repo, "rev-parse", "HEAD");
  const { json } = run("clean", { cwd: join(home, "wt"), env: PANE });
  assert.deepEqual([json.problems, json.base, json.baseUpdated], [[], null, true]);
  assert.deepEqual([git(repo, "branch", "--show-current"), git(repo, "rev-parse", "HEAD")], ["chore/tweaks", head]);
  assert.equal(readFileSync(join(repo, "tweak.txt"), "utf8"), "half done");
  assert.ok(!existsSync(join(repo, "squashed.txt")));
  assert.equal(git(repo, "rev-list", "--count", "HEAD..main"), "1");
});

test("closes its own Herdr pane, and nothing outside Herdr", async () => {
  const { run, herdr } = setup();
  assert.match(run("session").stdout, /No Herdr pane closed/);
  assert.match(run("session", { env: PANE }).stdout, /Closing the Herdr pane/);
  assert.deepEqual(await herdr(), ["pane close p1"]);
});

test("in the app it closes its own tab, or only its pane if there are more, and removes its folder", async () => {
  const IN_APP = { HC_TERMINAL_ID: "t1" };
  const show = (home, ...terminals) =>
    writeFileSync(join(home, "spaces.json"), JSON.stringify({ spaces: [{ id: "s1", tabs: [{ id: "b1", terminals: terminals.map((terminal) => ({ terminal, pane: `p-${terminal}` })) }] }] }));

  const alone = setup();
  show(alone.home, "t1");
  assert.match(alone.run("session", { env: IN_APP }).stdout, /Closing the Herdr pane/);
  assert.deepEqual(await alone.herdr(), ['do tab.close {"id":"b1","confirmed":true}']);

  const shared = setup();
  show(shared.home, "t1", "t2");
  shared.run("session", { env: IN_APP });
  assert.deepEqual(await shared.herdr(), ['do pane.close {"pane":"p-t1"}']);

  const hidden = setup();
  show(hidden.home, "t2");
  assert.match(hidden.run("session", { env: IN_APP }).stdout, /No Herdr pane closed/);

  for (const dirty of [false, true]) {
    const { home, repo, git, run, herdr } = setup();
    show(home, "t1");
    const own = join(home, "it's mine");
    git(repo, "switch", "-q", "main");
    git(repo, "worktree", "add", "-q", own, "feat/x");
    const { json } = run("clean", { cwd: own, env: IN_APP });
    assert.deepEqual([json.problems, json.leftForHerdr], [[], true]);
    if (dirty) writeFileSync(join(own, "new.txt"), "not saved");
    assert.match(run("session", { cwd: own, env: IN_APP }).stdout, /Closing the Herdr worktree/);
    await herdr();
    for (let i = 0; i < (dirty ? 20 : 100) && existsSync(own); i += 1) await sleep(50);
    assert.equal(existsSync(own), dirty, "work that is not saved is never removed");
  }
});
