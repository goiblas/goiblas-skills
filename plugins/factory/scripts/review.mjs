#!/usr/bin/env node
// Applies a review written by the review skill to its PR.
//
// Usage:
//   review.mjs decide  --file <review.json>
//   review.mjs publish --file <review.json> --session <id>
//   review.mjs merge   --file <review.json> --session <id> [--method squash|merge|rebase] [--confirmed]
//
// decide only reads. publish comments what the user has to look at. merge decides again with the
// live state, merges only if nothing blocks it, and comments the summary.
// --confirmed is for an explicit yes from the user: it waives questions, never broken checks.
//
// Exit codes: 0 done, 1 error, 2 refused to merge.

import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { mediaPaths, renderComment } from "./lib/comment.mjs";
import { canMergeWithConfirmation, decide, validateReview } from "./lib/decision.mjs";
import { gh, runGh } from "./lib/gh.mjs";
import { openStore, recordEvent } from "./lib/store.mjs";

const PR_FIELDS =
  "state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefOid,baseRefName,isCrossRepository,author,url";

function readChecks({ pr, repo }) {
  // Exits with an error when a check fails or is pending, but still prints them.
  const { stdout, stderr } = runGh(["pr", "checks", String(pr), "-R", repo, "--json", "name,bucket"]);
  if (stdout) return JSON.parse(stdout);
  if (/no checks reported/i.test(stderr)) return [];
  throw new Error(`cannot read the CI checks: ${stderr}`);
}

function readPullRequest(review) {
  const pr = JSON.parse(gh(["pr", "view", String(review.pr), "-R", review.repo, "--json", PR_FIELDS]));
  const range = `${encodeURIComponent(pr.baseRefName)}...${pr.headRefOid}`;
  return {
    ...pr,
    headSha: pr.headRefOid,
    isExternal: pr.isCrossRepository || pr.author.login !== gh(["api", "user", "--jq", ".login"]),
    behindBy: Number(gh(["api", `repos/${review.repo}/compare/${range}`, "--jq", ".behind_by"])),
    checks: readChecks(review),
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
    for (const { type, data } of events) {
      recordEvent(db, { type, session, project: review.repo, task: review.task ?? null, data: { pr: review.pr, ...data } });
    }
  } catch (error) {
    console.error(`Warning: event not recorded: ${error.message}`);
  }
}

function decisionEvents(review, decision) {
  return [
    ...review.findings.map(({ severity, category, status, rounds }) => ({
      type: "review.finding",
      data: { severity, category, status, ...(rounds && { rounds }) },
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
      },
    },
  ];
}

let step = "input";
let review;
let values;
try {
  const parsed = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" },
      session: { type: "string" },
      method: { type: "string" },
      confirmed: { type: "boolean", default: false },
    },
  });
  values = parsed.values;
  const [command] = parsed.positionals;
  if (!["decide", "publish", "merge"].includes(command)) throw new Error("Usage: review.mjs <decide|publish|merge>");
  if (!values.file) throw new Error("--file is required");
  if (command !== "decide" && !values.session) throw new Error("--session is required");
  const content = JSON.parse(readFileSync(values.file, "utf8"));
  validateReview(content);
  review = content;

  step = "read";
  const pr = readPullRequest(review);
  const decision = decide(review, pr);

  if (command === "decide") {
    console.log(JSON.stringify(decision, null, 2));
  } else if (command === "publish") {
    if (!["confirm", "human-review"].includes(decision.outcome)) {
      throw new Error(`nothing to ask the user: the outcome is "${decision.outcome}"`);
    }
    step = "comment";
    console.log(comment(review, decision));
    await record(review, values.session, decisionEvents(review, decision));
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
      const { state } = JSON.parse(gh(["pr", "view", String(review.pr), "-R", review.repo, "--json", "state"]));
      if (state !== "MERGED") throw new Error(`GitHub accepted the merge but the PR is still ${state}`);
      console.log(`Merged ${pr.url}`);
      const events = [{ type: "review.merged", data: { confirmed: decision.outcome !== "merge" } }];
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
}
