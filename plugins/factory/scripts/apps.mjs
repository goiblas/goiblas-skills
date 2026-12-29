#!/usr/bin/env node
// Stops the apps a session has left running, so a task that waits for the user takes no memory.
//
// Usage, from any folder of the project:
//   apps.mjs stop --session <id>
//
// Only what that session started, in the main folder or in any worktree of the project. Not what the
// user or another session started, and not containers: those are stopped with the project's own command.
// It only stops processes: databases, files and `.env` stay, so the app can be started again.
// `review.mjs publish` does the same by itself.
//
// Exit codes: 0 done, 1 error or something still running.

import { parseArgs } from "node:util";

import { stopApps } from "./lib/apps.mjs";

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { session: { type: "string" } } });
  if (positionals[0] !== "stop" || !values.session) throw new Error("Usage: apps.mjs stop --session <id>");
  const { message, left } = await stopApps(values.session);
  console.log(message);
  if (left.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(`Apps error: ${error.message}`);
  process.exitCode = 1;
}
