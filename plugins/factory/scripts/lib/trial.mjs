// A trial of a cheaper model: in quick tasks nobody attends, half of them are built and fixed by
// `sonnet` and the other half by the model of the session. Everything else stays the same, the
// reviews included. It ends by itself. To stop it before, set TASKS_PER_ARM to 0.

import { recordEvent } from "./store.mjs";

export const TASKS_PER_ARM = 10;
export const ARMS = ["session", "sonnet"];

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** The arm with fewer tasks, or null when both are full. `counts` goes from arm to tasks. */
export function chooseArm(counts, limit = TASKS_PER_ARM) {
  const arm = ARMS.toSorted((a, b) => (counts[a] ?? 0) - (counts[b] ?? 0))[0];
  return (counts[arm] ?? 0) < limit ? arm : null;
}

/** The model that has answered the most times: the advisor writes a lot, but in few answers. */
const mainModel = (usage) => Object.entries(usage ?? {}).sort(([, a], [, b]) => b.responses - a.responses)[0]?.[0] ?? null;

/** The arm of the task a session is implementing, or null if it is not for the trial. A task keeps its arm. */
function armOf(db, session) {
  const run = db
    .prepare("SELECT project, task, route, mode, usage FROM events WHERE session_id = ? AND type = 'implement.routed' ORDER BY id DESC LIMIT 1")
    .get(session);
  if (!run?.project || run.task === null || run.route !== "quick" || run.mode !== "persistent") return null;
  // Against another model it would be another comparison.
  if (!mainModel(JSON.parse(run.usage ?? "null"))?.startsWith("claude-opus")) return null;

  const tasks = db.prepare("SELECT project, task, data ->> 'arm' AS arm FROM events WHERE type = 'implement.trial' ORDER BY id").all();
  const before = tasks.find((row) => row.project === run.project && row.task === run.task);
  if (before) return before.arm;
  const counts = Object.fromEntries(ARMS.map((arm) => [arm, tasks.filter((row) => row.arm === arm).length]));
  const arm = chooseArm(counts);
  if (arm) recordEvent(db, { type: "implement.trial", session, data: { arm } });
  return arm;
}

/** What `factory:build` needs to know: the model and effort of who builds and fixes, or null for those of the session. */
export function assignBuilder(db, session, effort = process.env.CLAUDE_EFFORT) {
  if (armOf(db, session) !== "sonnet") return null;
  // An agent on another model does not take the effort of the session: without it, it is another comparison.
  return { model: "sonnet", ...(EFFORTS.includes(effort) && { effort }) };
}
