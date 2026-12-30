// Which checks have passed on which code, so nobody repeats them and nobody has to be believed.
//
// The code is identified by its git tree, uncommitted and untracked files included, not by its
// commit or folder: a commit that changes nothing or another worktree with the same files counts.
// What git ignores (`.env`, `node_modules`, a database) is not part of it.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

function git(cwd, args, env = {}) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

/**
 * The tree of the folder as it is now. Works on a copy of the index and writes nothing in `.git`: the
 * user's is never touched, and the sandbox of Codex does not let anyone write there.
 */
export function currentTree(cwd) {
  const root = git(cwd, ["rev-parse", "--show-toplevel"]);
  const index = resolve(root, git(root, ["rev-parse", "--git-path", "index"]));
  const dir = mkdtempSync(join(tmpdir(), "factory-index-"));
  try {
    const objects = resolve(root, git(root, ["rev-parse", "--git-path", "objects"]));
    const env = {
      GIT_INDEX_FILE: join(dir, "index"),
      GIT_OBJECT_DIRECTORY: join(dir, "objects"),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES].filter(Boolean).join(delimiter),
    };
    mkdirSync(env.GIT_OBJECT_DIRECTORY);
    if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
    git(root, ["add", "-A"], env);
    return git(root, ["write-tree"], env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `owner/repo` of the remote, or null. */
export function projectOf(cwd) {
  try {
    return git(cwd, ["remote", "get-url", "origin"]).match(/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Same command, from the same place, with the same Node. */
export function commandKey(cwd, command) {
  const place = git(cwd, ["rev-parse", "--show-prefix"]);
  return createHash("sha256").update(JSON.stringify([place, command, process.version, process.platform])).digest("hex");
}

export function prepare(db) {
  // `result` is pass, fail or reused. The command is only a hash: it could carry a secret.
  db.exec(`
    CREATE TABLE IF NOT EXISTS checks (
      id          INTEGER PRIMARY KEY,
      ts          TEXT NOT NULL,
      project     TEXT,
      name        TEXT NOT NULL,
      command     TEXT NOT NULL,
      tree        TEXT NOT NULL,
      result      TEXT NOT NULL,
      duration_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS checks_tree ON checks (tree, name);
  `);
  return db;
}

export function saveCheck(db, { project, name, command, tree, result, durationMs }) {
  db.prepare("INSERT INTO checks (ts, project, name, command, tree, result, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    new Date().toISOString(), project, name, command, tree, result, Math.round(durationMs),
  );
}

/** The last real run of that command on that code, if it passed. A later failure cancels it. */
export function lastPass(db, { name, command, tree }) {
  const row = db
    .prepare("SELECT ts, result, duration_ms FROM checks WHERE tree = ? AND name = ? AND command = ? AND result != 'reused' ORDER BY id DESC LIMIT 1")
    .get(tree, name, command);
  return row?.result === "pass" ? row : null;
}

/** Names of the checks whose last real run on that tree passed. */
export function passedOn(db, tree) {
  return db
    .prepare("SELECT name FROM checks WHERE id IN (SELECT MAX(id) FROM checks WHERE tree = ? AND result != 'reused' GROUP BY name) AND result = 'pass'")
    .all(tree)
    .map((row) => row.name);
}

/** What each check has cost in a project since a date, the most expensive first. */
export function checkStats(db, { project, since }) {
  const rows = db.prepare("SELECT name, tree, command, result, duration_ms FROM checks WHERE lower(project) = lower(?) AND ts >= ? ORDER BY id").all(project, since);
  const byName = Map.groupBy(rows, (row) => row.name);
  const minutes = (list) => Math.round(list.reduce((sum, row) => sum + row.duration_ms, 0) / 6000) / 10;
  return [...byName]
    .map(([name, all]) => {
      const ran = all.filter((row) => row.result !== "reused");
      const times = ran.map((row) => row.duration_ms).sort((a, b) => a - b);
      const failed = ran.filter((row) => row.result === "fail");
      // Failed and then passed with the same command and the same code: the test, not the change.
      const flaky = new Set(
        failed
          .filter((fail) => ran.some((row) => row.result === "pass" && row.tree === fail.tree && row.command === fail.command))
          .map((row) => `${row.tree} ${row.command}`),
      );
      return {
        name,
        runs: ran.length,
        minutes: minutes(ran),
        medianSeconds: Math.round((times[Math.floor(times.length / 2)] ?? 0) / 1000),
        failed: failed.length,
        flaky: flaky.size,
        reused: all.length - ran.length,
        savedMinutes: minutes(all.filter((row) => row.result === "reused")),
      };
    })
    .sort((a, b) => b.minutes - a.minutes);
}
