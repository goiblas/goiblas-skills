#!/usr/bin/env node
// Writes in the side panel of a session what only Claude knows: the plan, the decisions, what it
// needs from the user. The phase, the rounds and the links to the issue and the PR come from the events.
//
// Usage:
//   panel.mjs set --session <id> < data.json
//   panel.mjs at  --session <id> <n>            the plan is at step n, counting from 1
//
// Keys of the data, all optional: title, step, round, maxRounds, worktree, last, needs, plan (its
// steps), planText (the whole plan, in Markdown; hooks/panel.js sends the one the user approves),
// decisions [{text, doubtful}] and links [{label, url}]. Lists replace the ones there were, but links are added.
//
// Exit codes: 0 done, 1 error. A caller must never stop its work because this failed.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { updatePanel } from "./lib/panel.mjs";

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { session: { type: "string" } } });
  const [command, step] = positionals;
  if (command === "set") updatePanel(values.session, JSON.parse(readFileSync(0, "utf8")));
  else if (command === "at" && /^[1-9]\d*$/.test(step ?? "")) updatePanel(values.session, { at: Number(step) });
  else throw new Error("Usage: panel.mjs <set|at <n>> --session <id>");
  console.log("Panel updated");
} catch (error) {
  console.error(`Panel error: ${error.message}`);
  process.exitCode = 1;
}
