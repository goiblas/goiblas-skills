#!/usr/bin/env node
// Turns the run.json written by the implement skill into the PR body and the events.
//
// Usage:
//   implement.mjs body   --file <run.json> --out <pr.md>
//   implement.mjs finish --file <run.json> --session <id>
//
// Neither talks to GitHub. body also prints how many doubts the PR opens with.
//
// Exit codes: 0 done, 1 error. An event that cannot be saved is a warning.

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { findDoubts, parseRun, renderBody, runEvents } from "./lib/run.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { file: { type: "string" }, out: { type: "string" }, session: { type: "string" } },
  });
  const [command] = positionals;
  if (!["body", "finish"].includes(command)) throw new Error("Usage: implement.mjs <body|finish>");
  if (!values.file) throw new Error("--file is required");
  if (command === "body" && !values.out) throw new Error("--out is required");
  if (command === "finish" && !values.session) throw new Error("--session is required");
  const run = parseRun(JSON.parse(readFileSync(values.file, "utf8")));

  if (command === "body") {
    writeFileSync(values.out, renderBody(run));
    console.log(`Doubts: ${findDoubts(run).length}`);
  } else {
    let saved = 0;
    try {
      const db = await openStore();
      for (const { type, data } of runEvents(run)) {
        recordEvent(db, {
          type,
          session: values.session,
          project: run.repo,
          task: run.task ?? null,
          route: run.route,
          mode: run.mode,
          data,
        });
        saved += 1;
      }
    } catch (error) {
      console.error(`Warning: some events were not recorded: ${error.message}`);
    }
    console.log(`Recorded ${saved} events`);
  }
} catch (error) {
  console.error(`Implement error: ${error.message}`);
  process.exitCode = 1;
}
