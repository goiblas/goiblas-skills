#!/usr/bin/env node
// Turns the run.json written by the implement skill into the PR body and the events.
//
// Usage:
//   implement.mjs body   --file <run.json> --out <pr.md> [--session <id>]
//   implement.mjs finish --file <run.json> --session <id> [--workdir <path> --base <sha>]
//   implement.mjs builder --session <id>
//   implement.mjs escaped --session <id> --repo <owner/repo> --task <n> --pr <n> --data '<json>'
//
// builder prints the model and effort of who builds and fixes, as JSON, or null for those of the
// session. It never fails: without an answer, the work goes on as usual.
//
// With --workdir and --base, finish also records the size of the change. escaped records which
// merged PR brought in the bug being fixed; it only reads from GitHub. body also prints how many doubts the PR opens with,
// and with --session it brings the panel up to date.
//
// Exit codes: 0 done, 1 error. An event that cannot be saved is a warning.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { CATCHERS } from "./lib/catalog.mjs";
import { gh } from "./lib/gh.mjs";
import { lock } from "./lib/lock.mjs";
import { updatePanel } from "./lib/panel.mjs";
import { findDoubts, panelOf, parseRun, renderBody, runEvents } from "./lib/run.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";
import { assignBuilder } from "./lib/trial.mjs";

/** Files and lines, or nothing if git cannot tell. Includes what is not committed yet. */
function changeSize(workdir, base) {
  const { status, stdout } = spawnSync("git", ["-C", workdir, "diff", "--numstat", base], { encoding: "utf8" });
  if (status !== 0) return {};
  const lines = stdout.split("\n").filter(Boolean).map((line) => line.split("\t"));
  const sum = (column) => lines.reduce((total, line) => total + (Number(line[column]) || 0), 0); // "-" for binaries
  return { files: lines.length, additions: sum(0), deletions: sum(1) };
}

async function escaped({ session, repo, task, pr, data }) {
  const extra = JSON.parse(data);
  if (!CATCHERS.includes(extra.missedBy)) throw new Error(`missedBy must be one of ${CATCHERS.join(", ")}`);
  const { mergedAt } = JSON.parse(gh(["pr", "view", pr, "-R", repo, "--json", "mergedAt"]));
  if (!mergedAt) throw new Error(`PR ${pr} is not merged`);
  const db = await openStore();
  const reviewed = db
    .prepare("SELECT 1 FROM events WHERE type = 'review.decided' AND project = ? AND data ->> 'pr' = ? LIMIT 1")
    .get(repo, Number(pr));
  recordEvent(db, {
    type: "bug.escaped",
    session,
    project: repo,
    task: task ? Number(task) : null,
    data: { ...extra, causePr: Number(pr), days: Math.floor((Date.now() - Date.parse(mergedAt)) / 86_400_000), reviewed: Boolean(reviewed) },
  });
}

function showInPanel(session, run) {
  try {
    updatePanel(session, panelOf(run));
  } catch (error) {
    console.error(`Warning: panel not updated: ${error.message}`);
  }
}

/** Several tasks can ask at once: one at a time, so both arms of the trial stay even. */
async function builder(session) {
  let release;
  try {
    const db = await openStore();
    release = lock("trial", 10_000);
    return assignBuilder(db, session);
  } catch (error) {
    console.error(`Warning: not in the trial: ${error.message}`);
    return null;
  } finally {
    release?.();
  }
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" },
      out: { type: "string" },
      session: { type: "string" },
      workdir: { type: "string" },
      base: { type: "string" },
      repo: { type: "string" },
      task: { type: "string" },
      pr: { type: "string" },
      data: { type: "string", default: "{}" },
    },
  });
  const [command] = positionals;
  if (!["body", "finish", "builder", "escaped"].includes(command)) throw new Error("Usage: implement.mjs <body|finish|builder|escaped>");
  const usesFile = ["body", "finish"].includes(command);
  if (usesFile && !values.file) throw new Error("--file is required");
  if (command === "body" && !values.out) throw new Error("--out is required");
  if (command !== "body" && !values.session) throw new Error("--session is required");
  if (command === "escaped" && !(values.repo && values.pr)) throw new Error("--repo and --pr are required");
  const run = usesFile ? parseRun(JSON.parse(readFileSync(values.file, "utf8"))) : null;

  if (command === "escaped") {
    await escaped(values);
    console.log("Recorded bug.escaped");
  } else if (command === "builder") {
    console.log(JSON.stringify(await builder(values.session)));
  } else if (command === "body") {
    writeFileSync(values.out, renderBody(run));
    if (values.session) showInPanel(values.session, run);
    console.log(`Doubts: ${findDoubts(run).length}`);
  } else {
    let saved = 0;
    const size = values.workdir && values.base ? changeSize(values.workdir, values.base) : {};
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
          data: type === "implement.finished" ? { ...data, ...size } : data,
        });
        saved += 1;
      }
    } catch (error) {
      console.error(`Warning: some events were not recorded: ${error.message}`);
    }
    showInPanel(values.session, run);
    console.log(`Recorded ${saved} events`);
  }
} catch (error) {
  console.error(`Implement error: ${error.message}`);
  process.exitCode = 1;
}
