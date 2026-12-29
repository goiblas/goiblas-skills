#!/usr/bin/env node
// Records and lists workflow events.
//
// Usage:
//   event.mjs record <type> --session <id> [--project <owner/repo>] [--task <n>]
//                            [--route quick|normal|deep] [--mode interactive|persistent] [--data '<json>']
//   event.mjs list [--project <owner/repo>] [--limit <n>]
//   event.mjs dir <runs|reviews|retros|audits|tests> <name>   creates the folder for the files of a run and prints it
//
// Exit codes: 0 done, 1 error. A caller must never stop its work because this failed.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { dataDir } from "./lib/paths.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      session: { type: "string" },
      project: { type: "string" },
      task: { type: "string" },
      route: { type: "string" },
      mode: { type: "string" },
      data: { type: "string", default: "{}" },
      limit: { type: "string", default: "20" },
    },
  });
  const [command, type, name] = positionals;

  if (command === "record") {
    const db = await openStore();
    recordEvent(db, {
      type,
      session: values.session,
      project: values.project,
      task: values.task ? Number(values.task) : null,
      route: values.route,
      mode: values.mode,
      data: JSON.parse(values.data),
    });
    console.log(`Recorded ${type}`);
  } else if (command === "list") {
    const db = await openStore();
    const rows = db
      .prepare("SELECT * FROM events WHERE $project IS NULL OR project = $project ORDER BY id DESC LIMIT $limit")
      .all({ $project: values.project ?? null, $limit: Number(values.limit) });
    for (const row of rows.reverse()) {
      const seconds = row.duration_ms === null ? "-" : `${Math.round(row.duration_ms / 1000)}s`;
      const output = row.usage
        ? `${Object.values(JSON.parse(row.usage)).reduce((sum, model) => sum + model.output, 0)} output tokens`
        : "tokens unknown";
      const task = row.task ? `#${row.task}` : "";
      console.log([row.ts, row.type, `${row.project ?? "-"}${task}`, seconds, output, row.data].join("  "));
    }
    if (rows.length === 0) console.log("No events yet.");
  } else if (command === "dir") {
    if (!["runs", "reviews", "retros", "audits", "tests"].includes(type) || !/^\w[\w.-]*$/.test(name ?? "")) {
      throw new Error("Usage: event.mjs dir <runs|reviews|retros|audits|tests> <name>, with letters, numbers, dots and dashes");
    }
    const dir = join(dataDir(), type, name);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    console.log(dir);
  } else {
    throw new Error("Usage: event.mjs <record|list|dir>");
  }
} catch (error) {
  console.error(`Event error: ${error.message}`);
  process.exit(1);
}
