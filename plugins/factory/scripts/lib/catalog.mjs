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
  "task.created": { phase: "task", keys: [...QUALITY, "criteriaCount", "bodyChars", "labelCreated", "source"] },
  "task.discarded": { phase: "task", keys: [...QUALITY, "reason"] },
  "task.failed": { phase: "task", keys: ["step", "taskType"] },

  "implement.started": { phase: "implement", keys: ["taskType"] },
  // Again with `changed` when the first choice was wrong. The route itself is a column.
  "implement.routed": { phase: "implement", keys: ["reason", "forced", "changed"] },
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
    ],
  },
  // What the user changed afterwards. `topic` matches the one of the decision, if there was one.
  "implement.corrected": { phase: "implement", keys: ["correction", "topic"] },

  "review.started": { phase: "review", keys: ["pr", "taskType", "files", "additions", "deletions"] },
  // One per pass: what the reviewers found and whether the round improved anything.
  "review.round": { phase: "review", keys: ["pr", "round", "opened", "fixed", "discarded", "stillOpen"] },
  // One per finding, when the review ends.
  "review.finding": {
    phase: "review",
    keys: ["pr", "severity", "category", "status", "rounds", "foundBy", "proven"],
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
  "review.merged": { phase: "review", keys: ["pr", "confirmed"] },
  // What the user's answer says about the decision. The most useful event for the retro.
  "review.corrected": { phase: "review", keys: ["pr", "correction", "reason"] },
  "review.closed": { phase: "review", keys: ["pr", "herdr"] },
  "review.failed": { phase: "review", keys: ["pr", "step"] },

  "followup.started": { phase: "followup", keys: ["pr", "kind", "lateMinutes"] },
  // outcome: ok, problem or inconclusive. Says if looking later is worth it.
  "followup.finished": { phase: "followup", keys: ["pr", "kind", "outcome", "taskCreated"] },
};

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
