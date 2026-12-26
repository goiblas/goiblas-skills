#!/usr/bin/env node
// Called by hooks/hooks.json when a session stops without anyone asking it to.
//
// Usage: hook.mjs <cause> < hook input
//
// It runs in every session of every project, so it does nothing unless that session has a run of
// this workflow open. It never prints nor fails: a hook must not disturb the session.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./lib/paths.mjs";

try {
  const { session_id: session, tool_name: tool } = JSON.parse(readFileSync(0, "utf8"));
  if (session && existsSync(join(dataDir(), "events.db"))) {
    const { openRun, openStore, recordEvent } = await import("./lib/store.mjs");
    const { isAsking } = await import("./lib/usage.mjs");
    const db = await openStore();
    // A question to the user also comes as a permission, and it is not an interruption.
    if (openRun(db, session) && !(process.argv[2] === "permission" && isAsking(session))) {
      // Only the name of the tool. What it was going to do can hold private data.
      recordEvent(db, { type: "run.interrupted", session, data: { cause: process.argv[2], ...(tool && { tool: tool.slice(0, 60) }) } });
    }
  }
} catch {
  // see above
}
