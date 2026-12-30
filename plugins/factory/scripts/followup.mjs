#!/usr/bin/env node
// Reviews that have to wait until a merged PR is in production.
//
// Usage:
//   followup.mjs add    --file <review.json> --cwd <main folder> --deploy '<json>'
//   followup.mjs tick
//   followup.mjs start  <id> --session <id>
//   followup.mjs finish <id> --session <id> --outcome ok|problem|inconclusive [--task <n>] [--close] < summary.md
//   followup.mjs list | cancel <id> | install | uninstall
//
// add queues the `followups` of a review. tick, run by the timer, looks if they are deployed and
// opens Claude in Herdr, or Codex if it was queued from there, when it is their time: it costs no
// tokens until then. It also opens the
// weekly retro, if retro.mjs has scheduled it.
// start prints what to check. finish comments the result in the PR and, with --close and nothing
// wrong, closes the Herdr pane.
//
// --deploy says how to know it is in production (see lib/deployment.mjs):
//   {"kind":"github","environment":"Production"}   {"kind":"command","command":"…"}   {"kind":"merge"}
//
// Exit codes: 0 done, 1 error, 2 the timer is not installed, so nothing was queued.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { validateReview } from "./lib/decision.mjs";
import { deployedAt, validateDeploy } from "./lib/deployment.mjs";
import { gh } from "./lib/gh.mjs";
import { codexCommand, harnessOf } from "./lib/harness.mjs";
import { closeHerdr, openInHerdr } from "./lib/herdr.mjs";
import { notify } from "./lib/notify.mjs";
import { updatePanel } from "./lib/panel.mjs";
import { dataDir } from "./lib/paths.mjs";
import { isDue, readSchedule, saveSchedule } from "./lib/schedule.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";
import { install, isInstalled, minutesSinceTick, noteTick, refresh, uninstall } from "./lib/timer.mjs";

const MINUTE = 60_000;
const DEPLOY_LIMIT = 24 * 60 * MINUTE; // without a deployment by then, there will hardly be one
const OPEN_LIMIT = 7 * 24 * 60 * MINUTE; // Herdr closed all this time: the check is no longer worth it
const OUTCOMES = ["ok", "problem", "inconclusive"];

const queueDir = () => join(dataDir(), "followups");

function pathOf(id) {
  if (!/^[\w.-]+$/.test(id ?? "")) throw new Error(`"${id}" is not a followup id`);
  return join(queueDir(), `${id}.json`);
}

function read(id) {
  if (!existsSync(pathOf(id))) throw new Error(`there is no followup "${id}"`);
  return JSON.parse(readFileSync(pathOf(id), "utf8"));
}

function save(followup) {
  mkdirSync(queueDir(), { recursive: true, mode: 0o700 });
  const path = pathOf(followup.id);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(followup, null, 2)}\n`);
  renameSync(`${path}.tmp`, path); // the timer never reads half a file
}

function all() {
  if (!existsSync(queueDir())) return [];
  return readdirSync(queueDir())
    .filter((file) => file.endsWith(".json"))
    .map((file) => read(file.slice(0, -".json".length)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function add({ file, cwd, deploy }) {
  const review = JSON.parse(readFileSync(file, "utf8"));
  validateReview(review);
  validateDeploy(deploy);
  const pr = JSON.parse(gh(["pr", "view", String(review.pr), "-R", review.repo, "--json", "state,mergeCommit,mergedAt,url"]));
  if (pr.state !== "MERGED") throw new Error("the PR is not merged");
  return (review.followups ?? []).map(({ kind, title, check, delayMinutes }, index) => {
    const id = `${review.repo.replace("/", "-")}-${review.pr}-${index + 1}`;
    if (existsSync(pathOf(id))) return `${id}  already queued`;
    save({
      id,
      state: "waiting-deploy", // then waiting-time, opened, started and done. Or expired, cancelled
      repo: review.repo,
      pr: review.pr,
      url: pr.url,
      sha: pr.mergeCommit.oid,
      mergedAt: pr.mergedAt,
      cwd: resolve(cwd),
      deploy,
      kind,
      title,
      check,
      delayMinutes,
      harness: harnessOf(),
      createdAt: new Date().toISOString(),
    });
    return `${id}  ${title}, ${delayMinutes} min after the deployment`;
  });
}

function expire(followup, reason) {
  save({ ...followup, state: "expired", reason });
  console.log(`${new Date().toISOString()} ${followup.id} expired: ${reason}`);
  notify(`Revisión sin hacer: PR #${followup.pr}`, `${followup.title}. ${reason}`, { url: followup.url });
}

/** Moves one followup forward as far as it can go now. */
function advance(followup) {
  const now = Date.now();
  let current = followup;
  if (current.state === "waiting-deploy") {
    const date = deployedAt(current); // on an error it throws, and the next tick tries again
    if (!date) {
      if (now - Date.parse(current.createdAt) > DEPLOY_LIMIT) expire(current, "No se ha visto el despliegue en 24 horas");
      return;
    }
    current = { ...current, state: "waiting-time", deployedAt: date };
    save(current);
  }
  const due = Date.parse(current.deployedAt) + current.delayMinutes * MINUTE;
  if (now < due) return;
  try {
    // The command carries only the id. The text of the review never goes through a shell.
    openInHerdr({
      cwd: current.cwd,
      label: `PR #${current.pr} · ${current.title}`.slice(0, 60),
      command: current.harness === "codex" ? codexCommand(`$factory:followup ${current.id}`) : `claude --permission-mode auto '/factory:followup ${current.id}'`,
    });
  } catch (error) {
    if (now - due > OPEN_LIMIT) return expire(current, "No se ha podido abrir Herdr en 7 días");
    throw error;
  }
  save({ ...current, state: "opened", openedAt: new Date().toISOString() });
  console.log(`${new Date().toISOString()} ${current.id} opened`);
}

function tick() {
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  noteTick();
  for (const followup of all().filter((item) => item.state.startsWith("waiting-"))) {
    try {
      advance(followup);
    } catch (error) {
      console.error(`${new Date().toISOString()} ${followup.id}: ${error.message}`); // the others still go on
    }
  }
  const schedule = readSchedule();
  if (schedule && isDue(schedule)) {
    try {
      const command = schedule.harness === "codex" ? codexCommand("$factory:retro") : "claude --permission-mode auto '/factory:retro'";
      openInHerdr({ cwd: schedule.cwd, label: "Retro semanal", command });
      saveSchedule({ ...schedule, lastRun: new Date().toISOString() });
    } catch (error) {
      console.error(`${new Date().toISOString()} retro: ${error.message}`);
    }
  }
}

async function record(followup, type, session, data = {}) {
  try {
    recordEvent(await openStore(), {
      type,
      session,
      project: followup.repo,
      data: { pr: followup.pr, kind: followup.kind, ...data },
    });
  } catch (error) {
    console.error(`Warning: event not recorded: ${error.message}`);
  }
}

async function finish(followup, { session, outcome, task, close }) {
  if (!OUTCOMES.includes(outcome)) throw new Error(`--outcome must be one of ${OUTCOMES.join(", ")}`);
  const summary = readFileSync(0, "utf8").trim();
  if (!summary) throw new Error("the summary is empty");
  if (followup.state !== "done") {
    gh(["pr", "comment", String(followup.pr), "-R", followup.repo, "--body-file", "-"], `<!-- factory-followup -->\n${summary}\n`);
    save({ ...followup, state: "done", outcome, finishedAt: new Date().toISOString() });
    await record(followup, "followup.finished", session, { outcome, taskCreated: Boolean(task) });
  }
  const closing = close && outcome === "ok" ? closeHerdr() : null;
  return closing ? "Commented. Closing the Herdr pane in a few seconds" : "Commented";
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" },
      cwd: { type: "string" },
      deploy: { type: "string" },
      session: { type: "string" },
      outcome: { type: "string" },
      task: { type: "string" },
      close: { type: "boolean", default: false },
    },
  });
  const [command, id] = positionals;
  const need = (...names) => {
    for (const name of names) if (!values[name]) throw new Error(`--${name} is required`);
  };

  if (command === "add") {
    need("file", "cwd", "deploy");
    if (!isInstalled()) {
      console.error("The timer is not installed: nothing queued");
      process.exitCode = 2;
    } else {
      refresh();
      console.log(add({ ...values, deploy: JSON.parse(values.deploy) }).join("\n") || "Nothing to queue");
      const minutes = minutesSinceTick();
      if (minutes === null || minutes > 15) console.error("Warning: the timer has not run lately. Look at timer.log");
    }
  } else if (command === "tick") {
    tick();
  } else if (command === "start") {
    need("session");
    const followup = read(id);
    save({ ...followup, state: "started" });
    const due = followup.deployedAt && Date.parse(followup.deployedAt) + followup.delayMinutes * MINUTE;
    await record(followup, "followup.started", values.session, due ? { lateMinutes: Math.round((Date.now() - due) / MINUTE) } : {});
    try {
      updatePanel(values.session, { title: followup.title });
    } catch (error) {
      console.error(`Warning: panel not updated: ${error.message}`);
    }
    console.log(JSON.stringify({ ...followup, now: new Date().toISOString() }, null, 2));
  } else if (command === "finish") {
    need("session", "outcome");
    console.log(await finish(read(id), values));
  } else if (command === "cancel") {
    save({ ...read(id), state: "cancelled" });
    console.log(`Cancelled ${id}`);
  } else if (command === "list") {
    const minutes = minutesSinceTick();
    console.log(`Timer: ${isInstalled() ? `installed, last run ${minutes === null ? "never" : `${minutes} min ago`}` : "not installed"}`);
    for (const item of all()) {
      const result = item.outcome ?? item.reason ?? (item.deployedAt ? `deployed ${item.deployedAt}` : "");
      console.log([item.id, item.state, `${item.delayMinutes} min`, item.title, result].join("  "));
    }
  } else if (command === "install") {
    console.log(`Installed ${install()}`);
  } else if (command === "uninstall") {
    console.log(uninstall() ? "Uninstalled" : "It was not installed");
  } else {
    throw new Error("Usage: followup.mjs <add|tick|start|finish|list|cancel|install|uninstall>");
  }
} catch (error) {
  console.error(`Followup error: ${error.message}`);
  process.exitCode = 1;
}
