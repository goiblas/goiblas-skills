#!/usr/bin/env node
// Creates the GitHub issue of a confirmed task and records the result. The body comes from stdin.
// Doing both here means a created task always leaves its event.
//
// Usage:
//   create-task.mjs --session <id> --repo <owner/repo> --type <type> --title <title>
//                   [--label <name>] [--create-label] [--data '<json>'] < body.md
//
// Exit codes: 0 issue created (its URL goes to stdout), 1 nothing created.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { TASK_TYPES, validateEvent } from "./lib/catalog.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";

const LABELS = {
  bug: ["d73a4a", "Algo falla"],
  feature: ["a2eeef", "Se sabe qué construir"],
  technical: ["c5def5", "Refactor, dependencias o CI, sin cambios para el usuario"],
  performance: ["fbca04", "Una métrica pasa de X a Y"],
  research: ["d876e3", "Una pregunta que termina en decisión y tareas"],
  iterative: ["0e8a16", "Se define y se trabaja por rondas con una persona"],
};

function gh(args, input) {
  const result = spawnSync("gh", args, { input, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `gh exited with ${result.status}`);
  return result.stdout.trim();
}

let values;
let data;
let body;
try {
  ({ values } = parseArgs({
    options: {
      session: { type: "string" },
      repo: { type: "string" },
      type: { type: "string" },
      title: { type: "string" },
      label: { type: "string" },
      "create-label": { type: "boolean", default: false },
      data: { type: "string", default: "{}" },
    },
  }));
  for (const name of ["session", "repo", "type", "title"]) {
    if (!values[name]) throw new Error(`--${name} is required`);
  }
  if (!TASK_TYPES.includes(values.type)) throw new Error(`--type must be one of: ${TASK_TYPES.join(", ")}`);
  body = readFileSync(0, "utf8");
  if (!body.trim()) throw new Error("the body is empty");
  data = {
    ...JSON.parse(values.data),
    taskType: values.type,
    criteriaCount: (body.match(/^\s*- \[ \]/gm) ?? []).length,
    bodyChars: body.length,
    labelCreated: values["create-label"],
  };
  // Before touching GitHub: a typo in the data must not cost the event of a created issue.
  validateEvent("task.created", data);
} catch (error) {
  console.error(`Nothing created: ${error.message}`);
  process.exit(1);
}

async function record(event) {
  try {
    recordEvent(await openStore(), { session: values.session, project: values.repo, ...event });
  } catch (error) {
    console.error(`Warning: event not recorded: ${error.message}`);
  }
}

let step = "label";
try {
  if (values.label && values["create-label"]) {
    const [color, description] = LABELS[values.type];
    gh(["label", "create", values.label, "-R", values.repo, "--color", color, "--description", description]);
  }
  step = "issue";
  const args = ["issue", "create", "-R", values.repo, "--title", values.title, "--body-file", "-"];
  if (values.label) args.push("--label", values.label);
  const url = gh(args, body);
  console.log(url);
  await record({ type: "task.created", task: Number(url.match(/\/issues\/(\d+)\s*$/)?.[1]) || null, data });
} catch (error) {
  console.error(`Issue not created (${step} step): ${error.message}`);
  await record({ type: "task.failed", data: { step, taskType: values.type } });
  process.exit(1);
}
