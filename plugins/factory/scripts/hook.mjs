#!/usr/bin/env node
// Called by hooks/hooks.json, and by codex/hooks.json in Codex, when a session stops without anyone asking it to.
//
// Usage: hook.mjs <cause> < hook input
//
// It runs in every session of every project, so it does nothing unless that session has a run of
// this workflow open. It never prints nor fails: a hook must not disturb the session.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./lib/paths.mjs";

try {
  const { session_id: session, tool_name: tool, reason } = JSON.parse(readFileSync(0, "utf8"));
  if (session && existsSync(join(dataDir(), "events.db"))) {
    const { openRun, openStore, recordEvent } = await import("./lib/store.mjs");
    const { isReviewedAlone } = await import("./lib/codex-usage.mjs");
    const { isAsking } = await import("./lib/usage.mjs");
    const db = await openStore();
    // A question to the user also comes as a permission, and it is not an interruption.
    const isQuestion = process.argv[2] === "permission" && isAsking(session);
    // The check of the auto mode failed by itself: nobody denied anything, and Claude tries again.
    const isFailedCheck = process.argv[2] === "denied" && /no verdict/i.test(reason ?? "");
    // Codex also calls when it is its reviewer who answers: nobody has to do anything.
    const isAnswered = process.argv[2] === "permission" && isReviewedAlone(session);
    if (openRun(db, session) && !isAnswered && !isQuestion && !isFailedCheck) {
      // Only the name of the tool. What it was going to do can hold private data.
      recordEvent(db, { type: "run.interrupted", session, data: { cause: process.argv[2], ...(tool && { tool: tool.slice(0, 60) }) } });
    }
  }
} catch {
  // see above
}
