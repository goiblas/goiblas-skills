#!/usr/bin/env node
// Stops the apps a session has left running, so a task that waits for the user takes no memory, and
// says whether there is room for one more.
//
// Usage, from any folder of the project:
//   apps.mjs stop --session <id>
//   apps.mjs room
//
// `room` answers `yes`, or `no` and why. Nothing is reserved: ask right before starting the app.
//
// `stop`: only what that session started, in the main folder or in any worktree of the project. Not what the
// user or another session started, and not containers: those are stopped with the project's own command.
// It only stops processes: databases, files and `.env` stay, so the app can be started again.
// `review.mjs publish` does the same by itself.
//
// Exit codes: 0 done, 1 error or something still running.

import { parseArgs } from "node:util";

import { stopApps } from "./lib/apps.mjs";
import { measure, whyNoRoom } from "./lib/room.mjs";

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { session: { type: "string" } } });
  const [command] = positionals;
  if (command === "room") {
    const reason = whyNoRoom(measure());
    console.log(reason ? `no: ${reason}` : "yes");
  } else if (command === "stop" && values.session) {
    const { message, left } = await stopApps(values.session);
    console.log(message);
    if (left.length > 0) process.exitCode = 1;
  } else throw new Error("Usage: apps.mjs stop --session <id> | room");
} catch (error) {
  console.error(`Apps error: ${error.message}`);
  process.exitCode = 1;
}
