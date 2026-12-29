#!/usr/bin/env node
// Runs a check of the project once per version of the code.
//
// Usage:
//   checks.mjs run <name> [--force] -- <command> [args]   in the folder of the project
//   checks.mjs stats --project <owner/repo> [--days <n>]
//
// If the same command already passed on exactly the same files, in this folder or in another
// worktree, it says so and ends well without running it. A check that failed always runs again.
// The command does not go through a shell: for `&&`, pipes or variables, use `-- bash -c '…'`.
//
// Exit code: the one of the command, or 1 if it could not run.

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

import { checkStats, commandKey, currentTree, lastPass, prepare, projectOf, saveCheck } from "./lib/checks.mjs";
import { openStore } from "./lib/store.mjs";

const USAGE = "Usage: checks.mjs run <name> [--force] -- <command> [args] | stats --project <owner/repo> [--days <n>]";

const ago = (ts) => {
  const minutes = Math.round((Date.now() - Date.parse(ts)) / 60_000);
  return minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} días`;
};

/** Everything the record needs, or null: without it the check still has to run. */
async function openRecord(name, command) {
  try {
    const cwd = process.cwd();
    const db = prepare(await openStore());
    return { db, entry: { project: projectOf(cwd), name, command: commandKey(cwd, command), tree: currentTree(cwd) } };
  } catch (error) {
    console.error(`Warning: this check will not be recorded: ${error.message}`);
    return null;
  }
}

async function run(name, command, force) {
  const record = await openRecord(name, command);
  const before = record && !force && lastPass(record.db, record.entry);
  if (before) {
    saveCheck(record.db, { ...record.entry, result: "reused", durationMs: before.duration_ms });
    console.log(`✓ ${name}: ya pasó hace ${ago(before.ts)} con este mismo código, en ${Math.round(before.duration_ms / 1000)} s. No se repite (--force para repetirlo).`);
    return 0;
  }

  const start = performance.now();
  const result = spawnSync(command[0], command.slice(1), { stdio: "inherit" });
  if (result.error) throw result.error;
  const durationMs = performance.now() - start;
  const status = result.status ?? 1; // null when a signal cut it: not a pass
  if (!record || result.signal) return status;

  try {
    // If a file changed meanwhile, nobody knows which version was checked.
    if (currentTree(process.cwd()) !== record.entry.tree) {
      console.error(`Warning: ${name} is not recorded: files changed while it ran. If the check itself writes them, git should ignore them.`);
    } else {
      saveCheck(record.db, { ...record.entry, result: status === 0 ? "pass" : "fail", durationMs });
    }
  } catch (error) {
    console.error(`Warning: this check was not recorded: ${error.message}`);
  }
  return status;
}

try {
  const args = process.argv.slice(2);
  const separator = args.indexOf("--");
  const { positionals, values } = parseArgs({
    args: separator === -1 ? args : args.slice(0, separator),
    allowPositionals: true,
    options: {
      force: { type: "boolean", default: false },
      project: { type: "string" },
      days: { type: "string", default: "14" },
    },
  });
  const [action, name] = positionals;
  const command = separator === -1 ? [] : args.slice(separator + 1);

  if (action === "run") {
    if (!/^[\w:.-]{1,40}$/.test(name ?? "") || command.length === 0) throw new Error(USAGE);
    process.exitCode = await run(name, command, values.force);
  } else if (action === "stats") {
    const days = Number(values.days);
    if (!values.project || !(days > 0)) throw new Error(USAGE);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    console.log(JSON.stringify(checkStats(prepare(await openStore()), { project: values.project, since }), null, 2));
  } else {
    throw new Error(USAGE);
  }
} catch (error) {
  console.error(`Checks error: ${error.message}`);
  process.exitCode = 1;
}
