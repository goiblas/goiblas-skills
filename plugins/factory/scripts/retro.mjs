#!/usr/bin/env node
// The data side of the weekly retro. The judgement is in skills/retro/SKILL.md.
//
// Usage:
//   retro.mjs collect
//   retro.mjs report   [--weeks 1] [--before 4]
//   retro.mjs prices   --data '{"claude-opus-5":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0}}'
//   retro.mjs schedule --cwd <folder> [--day sunday] [--time 09:30] | unschedule
//
// collect asks GitHub what became of the PRs already reviewed: merged, closed, reverted.
// report prints the numbers of the last weeks next to the ones before. prices saves the dollars
// per million tokens; without them the cost is only in tokens. schedule needs the timer.
//
// Exit codes: 0 done, 1 error, 2 the timer is not installed, so nothing was scheduled.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { CLOSING } from "./lib/catalog.mjs";
import { gh } from "./lib/gh.mjs";
import { harnessOf } from "./lib/harness.mjs";
import { buildRuns, costOf, measure, split, TOKEN_KINDS, trialOf } from "./lib/metrics.mjs";
import { pricesPath, readPrices } from "./lib/prices.mjs";
import { removeSchedule, saveSchedule } from "./lib/schedule.mjs";
import { openStore, replacePrEvent } from "./lib/store.mjs";
import { isInstalled } from "./lib/timer.mjs";
import { TASKS_PER_ARM } from "./lib/trial.mjs";

const DAY = 86_400_000;
const WATCHED_DAYS = 60; // a PR older than this is no longer followed
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

/** PRs that a later one undid, with the date: by GitHub's button or by `git revert`. */
function findReverts(repo, bySha) {
  const reverts = new Map();
  const note = (pr, date) => reverts.has(pr) || reverts.set(pr, date);
  const merged = JSON.parse(gh(["pr", "list", "-R", repo, "--state", "merged", "--limit", "200", "--json", "body,mergedAt"]));
  for (const { body, mergedAt } of merged) {
    for (const [, other, pr] of (body ?? "").matchAll(/^Reverts (?:([\w.-]+\/[\w.-]+))?#(\d+)/gm)) {
      if (!other || other.toLowerCase() === repo.toLowerCase()) note(Number(pr), mergedAt);
    }
  }
  const commits = JSON.parse(gh(["api", `repos/${repo}/commits?per_page=100&since=${ago(WATCHED_DAYS)}`]));
  for (const { commit } of commits) {
    for (const [, sha] of commit.message.matchAll(/This reverts commit ([0-9a-f]{7,40})/g)) {
      const pr = [...bySha].find(([known]) => known.startsWith(sha))?.[1];
      if (pr) note(pr, commit.committer.date);
    }
  }
  return reverts;
}

function collect(db) {
  const reviewed = db
    .prepare("SELECT DISTINCT project, data ->> 'pr' AS pr FROM events WHERE type = 'review.decided' AND data ->> 'dryRun' IS NULL AND ts > ?")
    .all(ago(WATCHED_DAYS));
  let count = 0;
  for (const repo of new Set(reviewed.map((row) => row.project))) {
    try {
      const prs = reviewed
        .filter((row) => row.project === repo)
        .map(({ pr }) => ({ pr, ...JSON.parse(gh(["pr", "view", String(pr), "-R", repo, "--json", "state,createdAt,closedAt,mergedAt,mergeCommit"])) }));
      const reverts = findReverts(repo, new Map(prs.filter((item) => item.mergeCommit).map((item) => [item.mergeCommit.oid, item.pr])));
      for (const { pr, state, createdAt, closedAt, mergedAt } of prs) {
        const revertedAt = reverts.get(pr);
        replacePrEvent(db, {
          type: "pr.outcome",
          session: "collect",
          project: repo,
          data: {
            pr,
            state: state.toLowerCase(),
            hoursOpen: Math.round((Date.parse(closedAt ?? new Date().toISOString()) - Date.parse(createdAt)) / 3_600_000),
            ...(closedAt && { closedAt }),
            reverted: Boolean(revertedAt),
            ...(revertedAt && { revertedAt }),
            ...(revertedAt && mergedAt && { revertDays: Math.floor((Date.parse(revertedAt) - Date.parse(mergedAt)) / DAY) }),
          },
        });
        count += 1;
      }
    } catch (error) {
      console.error(`Warning: ${repo} not read: ${error.message}`); // the other repos still count
    }
  }
  return count;
}

function report(db, weeks, before) {
  const prices = readPrices();
  const rows = db
    .prepare("SELECT * FROM events ORDER BY id")
    .all()
    .map((row) => ({ ...row, data: JSON.parse(row.data), usage: row.usage && JSON.parse(row.usage) }))
    .map((row) => ({ ...row, cost: costOf(row.usage, prices?.models) }));
  const runs = buildRuns(rows, prices?.models, CLOSING);
  const now = new Date().toISOString();
  const start = ago(weeks * 7);
  const changes = rows.filter((row) => row.type === "retro.proposed").map(({ ts, data }) => ({ ts, ...data }));
  const flows = [];
  for (const { ts, flow_version: version } of rows) if (flows.at(-1)?.version !== version) flows.push({ version, since: ts });
  return {
    firstEvent: rows[0]?.ts ?? null,
    pricesFrom: prices?.savedAt ?? null,
    current: measure(runs, rows, { from: start, to: now }),
    before: { weeks: before, ...measure(runs, rows, { from: ago((weeks + before) * 7), to: start }) },
    trial: { tasksPerArm: TASKS_PER_ARM, arms: trialOf(runs, rows) },
    byFlowVersion: split(runs, "flow"),
    flowVersions: flows.slice(-10),
    claudeVersions: [...new Set(rows.slice(-500).map((row) => row.claude_version).filter(Boolean))],
    changes: changes.map((change) => ({
      ...change,
      measured: rows.filter((row) => row.type === "retro.measured" && row.data.change === change.change).map(({ ts, data }) => ({ ts, value: data.value, result: data.result })),
    })),
  };
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      weeks: { type: "string", default: "1" },
      before: { type: "string", default: "4" },
      data: { type: "string" },
      day: { type: "string", default: "sunday" },
      time: { type: "string", default: "09:30" },
      cwd: { type: "string" },
    },
  });
  const [command] = positionals;
  if (command === "collect") {
    console.log(`Updated ${collect(await openStore())} PRs`);
  } else if (command === "report") {
    const [weeks, before] = [values.weeks, values.before].map(Number);
    if (!(weeks > 0 && before > 0)) throw new Error("--weeks and --before must be positive numbers");
    console.log(JSON.stringify(report(await openStore(), weeks, before), null, 2));
  } else if (command === "prices") {
    const models = JSON.parse(values.data ?? "null");
    if (!models || Object.keys(models).length === 0) throw new Error("--data is required");
    for (const [model, price] of Object.entries(models)) {
      for (const kind of TOKEN_KINDS) {
        if (!(price[kind] >= 0)) throw new Error(`${model} needs ${kind}, in dollars per million tokens`);
      }
    }
    writeFileSync(pricesPath(), `${JSON.stringify({ savedAt: new Date().toISOString(), models }, null, 2)}\n`);
    console.log("Saved");
  } else if (command === "schedule") {
    if (!isInstalled()) {
      console.error("The timer is not installed: nothing scheduled");
      process.exitCode = 2;
    } else {
      if (!values.cwd) throw new Error("--cwd is required");
      saveSchedule({ day: values.day, time: values.time, cwd: resolve(values.cwd), harness: harnessOf() });
      console.log(`Every ${values.day} at ${values.time}`);
    }
  } else if (command === "unschedule") {
    removeSchedule();
    console.log("Unscheduled");
  } else {
    throw new Error("Usage: retro.mjs <collect|report|prices|schedule|unschedule>");
  }
} catch (error) {
  console.error(`Retro error: ${error.message}`);
  process.exitCode = 1;
}
