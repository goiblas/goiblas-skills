// Every event the workflow can record, with the data keys it accepts.
// To add an event, add it here. Nothing else needs to change.
//
// Values must be counts, booleans, identifiers or short labels. Never code,
// conversation text or issue text: the store rejects long strings.

export const TASK_TYPES = ["bug", "feature", "technical", "performance", "research", "iterative"];
export const ROUTES = ["quick", "normal", "deep"];
export const MODES = ["interactive", "persistent"];

const QUALITY = [
  "taskType", // one of TASK_TYPES
  "typeChanged", // the user corrected the type Claude deduced
  "questionsAsked",
  "recommendationsAccepted", // answers that matched the recommended option
  "missing", // what had to be asked: objective, scope, reproduction, metric...
  "assumptions", // decisions left to Claude and written in the task
  "duplicatesShown",
  "revisions", // times the user asked to change the draft
  "revisedParts", // type, title, context, criteria, notes, split
  "splitProposed",
  "splitAccepted",
];

export const EVENTS = {
  "task.started": { phase: "task", keys: ["source"] },
  "task.drafted": { phase: "task", keys: [...QUALITY, "criteriaCount"] },
  "task.created": { phase: "task", keys: [...QUALITY, "criteriaCount", "bodyChars", "labelCreated", "source", "readySuggested", "ready"] },
  "task.discarded": { phase: "task", keys: [...QUALITY, "reason"] },
  "task.failed": { phase: "task", keys: ["step", "taskType"] },

  "implement.started": { phase: "implement", keys: ["taskType"] },
  // Again with `changed` when the first choice was wrong. The route itself is a column.
  "implement.routed": { phase: "implement", keys: ["reason", "forced", "changed"] },
  // Who builds it in the trial of `lib/trial.mjs`: session or sonnet. One per task.
  "implement.trial": { phase: "implement", keys: ["arm"] },
  "implement.round": { phase: "implement", keys: ["round", "opened", "fixed", "discarded", "stillOpen"] },
  "implement.finding": { phase: "implement", keys: ["severity", "category", "status", "rounds"] },
  // One per check that failed at least once.
  "implement.check": { phase: "implement", keys: ["check", "result", "attempts", "cause"] },
  "implement.decision": {
    phase: "implement",
    keys: ["topic", "confidence", "reversible", "asked", "followedRecommendation"],
  },
  "implement.finished": {
    phase: "implement",
    keys: [
      "taskType",
      "stop", // clean, stuck, max-rounds or blocked
      "rounds",
      "criteria",
      "criteriaProven",
      "criteriaChanged", // edited or added midway: the task was not well written
      "decisions",
      "doubts",
      "dependencies",
      "outsidePlan",
      "missing", // asked for and not done. If it is not almost always 0, the tasks are too big
      "undeclared", // found by plan-checker. Always 0: the check is not worth its time
      "files",
      "additions",
      "deletions",
    ],
  },
  // What the user changed afterwards. `topic` matches the one of the decision, if there was one.
  "implement.corrected": { phase: "implement", keys: ["correction", "topic"] },
  // A bug found while fixing it: which PR brought it in, and who should have caught it.
  "bug.escaped": {
    phase: "implement",
    keys: ["causePr", "days", "severity", "category", "missedBy", "probe", "reviewed"],
  },

  "review.started": { phase: "review", keys: ["pr", "taskType", "files", "additions", "deletions"] },
  // One per pass: what the reviewers found and whether the round improved anything.
  "review.round": { phase: "review", keys: ["pr", "round", "opened", "fixed", "discarded", "stillOpen"] },
  // One per finding, when the review ends.
  "review.finding": {
    phase: "review",
    keys: ["pr", "severity", "category", "status", "rounds", "foundBy", "proven", "missedBy"],
  },
  // One per kind of test, also when it was skipped or found nothing: it says which ones pay off.
  "review.probe": { phase: "review", keys: ["pr", "probe", "result", "findings"] },
  "review.followup": { phase: "review", keys: ["pr", "kind", "delayMinutes"] },
  "review.decided": {
    phase: "review",
    keys: [
      "pr",
      "taskType",
      "outcome", // merge, confirm or human-review
      "reasons", // why it did not merge alone
      "rounds",
      "criteria",
      "criteriaProven",
      "uiChanged",
      "viewports",
      "media",
      "dryRun", // it only said what it would do
    ],
  },
  "review.merged": { phase: "review", keys: ["pr", "confirmed", "sha"] },
  // What the user's answer says about the decision. The most useful event for the retro.
  "review.corrected": { phase: "review", keys: ["pr", "correction", "reason"] },
  "review.closed": { phase: "review", keys: ["pr", "herdr", "install", "migrations", "problems"] },
  "review.failed": { phase: "review", keys: ["pr", "step"] },

  "followup.started": { phase: "followup", keys: ["pr", "kind", "lateMinutes"] },
  // outcome: ok, problem or inconclusive. Says if looking later is worth it.
  "followup.finished": { phase: "followup", keys: ["pr", "kind", "outcome", "taskCreated"] },

  // Written by the scripts, not by the skills.
  // One per subagent. Unlike the rest, its tokens and duration are its own and can be added up.
  "agent.finished": { phase: null, keys: ["agent", "kind"] },
  // From the hooks: the session stopped without anyone asking it to.
  "run.interrupted": { phase: null, keys: ["cause", "tool"] },

  "audit.started": { phase: "audit", keys: ["scope", "flows"] },
  // One per problem shown, also the rejected ones: it says which kinds are worth looking for.
  "audit.finding": { phase: "audit", keys: ["category", "impact", "confidence", "decision", "taskType"] },
  // `hintFound`: the user had said what bothers them, and it was found without being told.
  "audit.finished": { phase: "audit", keys: ["flows", "found", "refuted", "shown", "accepted", "hintFound"] },

  "next.started": { phase: "next", keys: ["ready", "filter"] },
  // `removed` and `added` are what the user changed in the proposal: it says if tasks are well chosen.
  "next.queued": { phase: "next", keys: ["proposed", "tasks", "removed", "added", "withUser", "notReady", "parallel"] },
  "next.discarded": { phase: "next", keys: ["reason", "ready"] },
  // Written by the queue when it ends. Says if the limits are the right ones. `nudged` are the tasks
  // that went quiet and were told to go on, and `nudgedMerged` how many of them got there: if few do,
  // the nudge is not worth it, and if there are many, a skill leaves its work halfway.
  "next.finished": {
    phase: "next",
    keys: ["tasks", "parallel", "merged", "waiting", "failed", "queued", "stopped", "hours", "nudged", "nudgedMerged"],
  },

  // The full suite over what a queue has merged. Says if leaving it for the end pays off: how often it
  // fails, and over how many PRs the cause has to be looked for.
  // `round` is how many times its failures had been fixed before: says if fixing them alone works.
  "next.suite": { phase: "next", keys: ["result", "merged", "checks", "failed", "flaky", "created", "minutes", "round"] },

  "retro.started": { phase: "retro", keys: ["weeks"] },
  // What GitHub says about a PR some time later. Only its latest state is kept.
  "pr.outcome": { phase: "retro", keys: ["pr", "state", "hoursOpen", "closedAt", "reverted", "revertedAt", "revertDays"] },
  // One per proposed change. `change` is a short id: the text is in the report of that week.
  "retro.proposed": { phase: "retro", keys: ["change", "area", "metric", "direction", "baseline", "decision", "pr"] },
  // Later: did the metric move as expected? `result` is better, same, worse or unknown.
  "retro.measured": { phase: "retro", keys: ["change", "metric", "baseline", "value", "result"] },
  "retro.finished": { phase: "retro", keys: ["weeks", "merged", "proposed", "accepted"] },
};

// Events that end a run. After one of these the session may go on, but not with that run.
export const CLOSING = {
  task: ["task.created", "task.discarded", "task.failed"],
  implement: ["implement.finished"],
  review: ["review.closed"],
  followup: ["followup.finished"],
  audit: ["audit.finished"],
  next: ["next.discarded", "next.finished"],
  retro: ["retro.finished"],
};

// When to write down what each subagent has spent.
export const AGENTS_AFTER = ["implement.finished", "review.decided", "review.closed", "followup.finished", "audit.finished", "retro.finished"];

// Who should have caught a fault: a vague task, the implementation, the project's own checks or
// the review. `nobody` when it could only be seen in production.
export const CATCHERS = ["task", "implement", "checks", "review", "nobody"];

const MAX_STRING = 60;

function assertShort(key, value) {
  if (typeof value === "string" && value.length > MAX_STRING) {
    throw new Error(`"${key}" is longer than ${MAX_STRING} characters: events hold labels, not text`);
  }
  if (Array.isArray(value)) value.forEach((item) => assertShort(key, item));
  else if (value !== null && typeof value === "object") throw new Error(`"${key}" cannot be an object`);
}

export function validateEvent(type, data) {
  const event = EVENTS[type];
  if (!event) throw new Error(`Unknown event "${type}". Known: ${Object.keys(EVENTS).join(", ")}`);
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("data must be a JSON object");
  }
  for (const [key, value] of Object.entries(data)) {
    if (!event.keys.includes(key)) {
      throw new Error(`Unknown key "${key}" in ${type}. Known: ${event.keys.join(", ")}`);
    }
    assertShort(key, value);
  }
  if (data.taskType !== undefined && !TASK_TYPES.includes(data.taskType)) {
    throw new Error(`Unknown taskType "${data.taskType}". Known: ${TASK_TYPES.join(", ")}`);
  }
  return event;
}
