#!/usr/bin/env node
// Runs a command in the main folder of a repo while no other session does the same there.
//
// Usage: lock.mjs <owner/repo> -- <command> [args]
//
// Exit code: the one of the command, or 1 if it could not run or the wait was too long.

import { spawnSync } from "node:child_process";

import { lock } from "./lib/lock.mjs";

const WAIT_MS = 15 * 60_000;

try {
  const [repo, separator, command, ...args] = process.argv.slice(2);
  if (!repo || separator !== "--" || !command) throw new Error("Usage: lock.mjs <owner/repo> -- <command> [args]");
  const release = lock(`${repo}-folder`, WAIT_MS);
  try {
    const result = spawnSync(command, args, { stdio: "inherit" });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    release();
  }
} catch (error) {
  console.error(`Lock error: ${error.message}`);
  process.exitCode = 1;
}
