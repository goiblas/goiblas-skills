#!/usr/bin/env node
// Writes in the side panel of a session what only Claude knows: the plan, the decisions, what it
// needs from the user. The phase, the rounds and the links to the issue and the PR come from the events.
//
// Usage:
//   panel.mjs set --session <id> < data.json
//   panel.mjs at  --session <id> <n>            the plan is at step n, counting from 1
//   panel.mjs links --session <id>              looks for where the app can be tried: hooks/panel.js runs it
//
// Keys of the data, all optional: title, step, round, maxRounds, worktree, local (where the app runs
// on this machine), runnable (the change can be tried in the app, although it is not running), last,
// needs, plan (its steps), planText (the whole plan, in Markdown; hooks/panel.js sends the one the
// user approves), decisions [{text, doubtful}] and links [{label, url}]. Lists replace the ones
// there were, but links are added.
//
// Exit codes: 0 done, 1 error. A caller must never stop its work because this failed.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { updatePanel } from "./lib/panel.mjs";
import { refreshTryLinks } from "./lib/try-links.mjs";

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { session: { type: "string" } } });
  const [command, step] = positionals;
  if (command === "set") updatePanel(values.session, JSON.parse(readFileSync(0, "utf8")));
  else if (command === "at" && /^[1-9]\d*$/.test(step ?? "")) updatePanel(values.session, { at: Number(step) });
  else if (command === "links") await refreshTryLinks(values.session);
  else throw new Error("Usage: panel.mjs <set|at <n>|links> --session <id>");
  console.log("Panel updated");
} catch (error) {
  console.error(`Panel error: ${error.message}`);
  process.exitCode = 1;
}
