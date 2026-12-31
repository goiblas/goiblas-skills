#!/usr/bin/env node
// Applies a review written by the review skill to its PR.
//
// Usage:
//   review.mjs decide  --file <review.json> [--dry-run --session <id>]
//   review.mjs publish --file <review.json> --session <id>
//   review.mjs watch   --file <review.json> --minutes <n>
//   review.mjs merge   --file <review.json> --session <id> [--method squash|merge|rebase] [--confirmed]
//
// decide only reads. With --dry-run it is the end of the review, so it records the events.
// publish comments what the user has to look at and stops the apps the session has left running,
// because the answer can take hours.
// merge decides again with the live state, merges only if nothing blocks it, and comments the summary.
// watch waits until the user answers in the PR, merges it or closes it, and prints which.
// --confirmed is for an explicit yes from the user: it waives questions, never broken checks.
//
// Exit codes: 0 done, 1 error, 2 refused to merge.

import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { stopApps } from "./lib/apps.mjs";
import { suiteComes } from "./lib/batches.mjs";
import { passedOn, prepare } from "./lib/checks.mjs";
import { MARKER, mediaPaths, renderComment } from "./lib/comment.mjs";
import { canMergeWithConfirmation, decide, validateReview } from "./lib/decision.mjs";
import { gh, runGh } from "./lib/gh.mjs";
import { lock } from "./lib/lock.mjs";
import { updatePanel } from "./lib/panel.mjs";
import { forgetFindings, openStore, recordEvent } from "./lib/store.mjs";

const PR_FIELDS =
  "state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefOid,baseRefName,isCrossRepository,author,url";

function readChecks({ pr, repo }) {
  // Exits with an error when a check fails or is pending, but still prints them.
  const { stdout, stderr } = runGh(["pr", "checks", String(pr), "-R", repo, "--json", "name,bucket"]);
  if (stdout) return JSON.parse(stdout);
  if (/no checks reported/i.test(stderr)) return [];
  throw new Error(`cannot read the CI checks: ${stderr}`);
}

/** The local checks that `checks.mjs` saw pass on the files of that commit. */
async function readPassedChecks({ repo }, sha) {
  const tree = gh(["api", `repos/${repo}/git/commits/${sha}`, "--jq", ".tree.sha"]);
  return passedOn(prepare(await openStore()), tree);
}

async function readPullRequest(review) {
  const pr = JSON.parse(gh(["pr", "view", String(review.pr), "-R", review.repo, "--json", PR_FIELDS]));
  const range = `${encodeURIComponent(pr.baseRefName)}...${pr.headRefOid}`;
  const checks = readChecks(review);
  return {
    ...pr,
    headSha: pr.headRefOid,
    isExternal: pr.isCrossRepository || pr.author.login !== gh(["api", "user", "--jq", ".login"]),
    behindBy: Number(gh(["api", `repos/${review.repo}/compare/${range}`, "--jq", ".behind_by"])),
    checks,
    passedChecks: checks.length === 0 && !review.hasCi ? await readPassedChecks(review, pr.headRefOid) : [],
    suiteComes: suiteComes(review),
  };
}

function comment(review, decision) {
  const target = ["pr", "comment", String(review.pr), "-R", review.repo, "--body-file", "-"];
  const files = mediaPaths(review);
  if (files.length > 0) {
    const missing = files.filter((file) => !existsSync(file));
    if (missing.length > 0) throw new Error(`missing media: ${missing.join(", ")}`);
    const attached = runGh([...target, ...files.flatMap((file) => ["--attach", file])], renderComment(review, decision));
    if (attached.status === 0) return attached.stdout;
    // Without its files the question still reaches the user. A lost comment does not.
    console.error(`Warning: media not uploaded (needs gh 2.99 or later): ${attached.stderr.split("\n")[0]}`);
  }
  return gh(target, renderComment(review, decision, { withMedia: files.length === 0 }));
}

function mergeMethod(repo, wanted) {
  const allowed = JSON.parse(
    gh(["repo", "view", repo, "--json", "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"]),
  );
  const methods = { squash: allowed.squashMergeAllowed, merge: allowed.mergeCommitAllowed, rebase: allowed.rebaseMergeAllowed };
  if (wanted && !methods[wanted]) throw new Error(`the repo does not allow the "${wanted}" merge method`);
  const method = wanted ?? Object.keys(methods).find((name) => methods[name]);
  if (!method) throw new Error("the repo allows no merge method");
  return method;
}

async function record(review, session, events) {
  try {
    const db = await openStore();
    if (events.some(({ type }) => type === "review.decided")) forgetFindings(db, { session, project: review.repo, pr: review.pr });
    for (const { type, data } of events) {
      recordEvent(db, { type, session, project: review.repo, task: review.task ?? null, data: { pr: review.pr, ...data } });
    }
  } catch (error) {
    console.error(`Warning: event not recorded: ${error.message}`);
  }
}

function decisionEvents(review, decision, extra = {}) {
  return [
    ...review.findings.map(({ severity, category, status, rounds, foundBy, proven, missedBy }) => ({
      type: "review.finding",
      data: { severity, category, status, foundBy, proven, ...(rounds && { rounds }), ...(missedBy && { missedBy }) },
    })),
    ...review.probes.map(({ name, result, findings = 0 }) => ({
      type: "review.probe",
      data: { probe: name, result, findings },
    })),
    ...(review.followups ?? []).map(({ kind, delayMinutes }) => ({
      type: "review.followup",
      data: { kind, delayMinutes },
    })),
    {
      type: "review.decided",
      data: {
        ...(review.taskType && { taskType: review.taskType }),
        outcome: decision.outcome,
        reasons: [...new Set(decision.blockers.map((blocker) => blocker.reason))],
        rounds: review.rounds,
        criteria: review.criteria.length,
        criteriaProven: review.criteria.filter((criterion) => criterion.evidence !== "none").length,
        uiChanged: review.ui.changed,
        viewports: review.ui.viewports,
        media: mediaPaths(review).length,
        ...extra,
      },
    },
  ];
}

/** What the user has to look at, in the side panel too. */
function showPoints(review, session) {
  try {
    updatePanel(session, {
      needs: review.points.map(({ title, question, where }) => [`${title}.`, question, where && `(${where})`].filter(Boolean).join(" ")),
      ...(review.tryIt?.url && { links: [{ label: "Versión de prueba", url: review.tryIt.url }] }),
    });
  } catch (error) {
    console.error(`Warning: panel not updated: ${error.message}`);
  }
}

/** The app of the task and the one of the reviewer's copy: several tasks waiting use up the memory. */
async function freeMemory(session) {
  try {
    console.log((await stopApps(session)).message);
  } catch (error) {
    console.error(`Warning: apps not stopped: ${error.message}`);
  }
}

/** Resolves when the user has done something with the PR since the last review comment. */
async function watch({ pr, repo }, minutes) {
  const me = gh(["api", "user", "--jq", ".login"]);
  const deadline = Date.now() + minutes * 60_000;
  for (;;) {
    try {
      const live = JSON.parse(gh(["pr", "view", String(pr), "-R", repo, "--json", "state,comments,reviews"]));
      if (live.state !== "OPEN") return { event: live.state.toLowerCase() };
      const asked = live.comments.findLast((item) => item.body.includes(MARKER))?.createdAt ?? "";
      const answers = [
        ...live.comments.map((item) => ({ ...item, at: item.createdAt })),
        ...live.reviews.map((item) => ({ ...item, at: item.submittedAt ?? "" })),
      ]
        // What the workflow writes also carries the user's name: only the marker tells it apart.
        .filter((item) => item.author?.login === me && item.at > asked && item.body && !item.body.includes("<!-- factory-"))
        .sort((a, b) => a.at.localeCompare(b.at));
      if (answers.length > 0) return { event: "answered", answers: answers.map((item) => item.body) };
    } catch (error) {
      console.error(`Warning: ${error.message}`); // a network cut must not end a two-hour wait
    }
    if (Date.now() >= deadline) return { event: "timeout" };
    await sleep(Number(process.env.FACTORY_POLL_MS ?? 60_000));
  }
}

let step = "input";
let review;
let values;
let release = () => {};
try {
  const parsed = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" },
      session: { type: "string" },
      method: { type: "string" },
      minutes: { type: "string", default: "115" },
      confirmed: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });
  values = parsed.values;
  const [command] = parsed.positionals;
  if (!["decide", "publish", "watch", "merge"].includes(command)) {
    throw new Error("Usage: review.mjs <decide|publish|watch|merge>");
  }
  if (!values.file) throw new Error("--file is required");
  if ((["publish", "merge"].includes(command) || values["dry-run"]) && !values.session) throw new Error("--session is required");
  const content = JSON.parse(readFileSync(values.file, "utf8"));
  validateReview(content);
  review = content;

  // From the last look at the PR until it is merged, no other session merges in this repo: if
  // one did, this PR would go in without having been checked with those changes.
  if (command === "merge") release = lock(`${review.repo}-merge`, 5 * 60_000);

  step = "read";
  const pr = command === "watch" ? null : await readPullRequest(review);
  const decision = pr && decide(review, pr);

  if (command === "watch") {
    console.log(JSON.stringify(await watch(review, Number(values.minutes)), null, 2));
  } else if (command === "decide") {
    console.log(JSON.stringify(decision, null, 2));
    if (values["dry-run"]) await record(review, values.session, decisionEvents(review, decision, { dryRun: true }));
  } else if (command === "publish") {
    if (!["confirm", "human-review"].includes(decision.outcome)) {
      throw new Error(`nothing to ask the user: the outcome is "${decision.outcome}"`);
    }
    step = "comment";
    console.log(comment(review, decision));
    await record(review, values.session, decisionEvents(review, decision));
    showPoints(review, values.session);
    await freeMemory(values.session);
  } else {
    const allowed = decision.outcome === "merge" || (values.confirmed && canMergeWithConfirmation(decision));
    if (!allowed) {
      console.error(`Not merged (${decision.outcome}):`);
      for (const blocker of decision.blockers) console.error(`- ${blocker.message}`);
      process.exitCode = 2;
    } else {
      step = "merge";
      const method = mergeMethod(review.repo, values.method);
      gh(["pr", "merge", String(review.pr), "-R", review.repo, `--${method}`, "--match-head-commit", review.headSha]);
      const { state, mergeCommit } = JSON.parse(gh(["pr", "view", String(review.pr), "-R", review.repo, "--json", "state,mergeCommit"]));
      release();
      if (state !== "MERGED") throw new Error(`GitHub accepted the merge but the PR is still ${state}`);
      console.log(`Merged ${pr.url}`);
      const events = [{ type: "review.merged", data: { confirmed: decision.outcome !== "merge", ...(mergeCommit && { sha: mergeCommit.oid }) } }];
      if (decision.outcome === "merge") {
        events.unshift(...decisionEvents(review, decision));
        try {
          comment(review, decision);
        } catch (error) {
          console.error(`Warning: merged, but the summary was not posted: ${error.message}`);
        }
      }
      await record(review, values.session, events);
    }
  }
} catch (error) {
  console.error(`Review error (${step} step): ${error.message}`);
  if (review && values?.session) await record(review, values.session, [{ type: "review.failed", data: { step } }]);
  process.exitCode = 1;
} finally {
  release();
}
