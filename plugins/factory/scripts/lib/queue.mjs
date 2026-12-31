// Decides how a batch of tasks moves on. Pure: no gh, no Herdr, no disk.
//
// The limit is on the tasks being worked on at once, never on the queue. A task that waits for
// the user leaves its place to the next one.

export const STATES = ["queued", "running", "waiting", "merged", "closed", "failed", "skipped"];
const FINAL = ["merged", "closed", "skipped"];
export const MARKS = { running: "🔵", reviewing: "🟣", waiting: "🔴", failed: "⚫", merged: "🟢", closed: "⚪", noted: "🟠" };
const MAX_FAILURES = 2; // in a row: the cause is probably the same
const MAX_HOURS = 24;
const GAP_MS = 5 * 60_000; // it looks every minute: after this long, the Mac was asleep

const QUIET = 30; // minutes without a word before the nudge
const QUIET_AFTER_ERROR = 5; // it broke off halfway: nothing is running that could wake it up
const UNANSWERED = 10; // minutes given to a nudge
const QUIET_AGAIN = 20; // it answered the nudge and went quiet once more
const TOO_LONG = 45; // the nudge could not be sent. All of these leave the user knowing within the hour
const BACK_TO_WORK = 15; // working this long after a nudge earns another one

const QUIET_CLOSING = 20; // minutes. More than the 15 it can wait for its turn in the main folder

const SUITE_REST_MS = 15 * 60_000; // without a merge: the user often answers several PRs in a row
const FIX_ROUNDS = 2; // of tasks for what the suite finds. After them the user looks at it
const SUITE_QUIET = 90; // minutes. A whole suite writes nothing while it runs

const isIn = (list, text) => typeof text === "string" && list.test(text);

/** Checks what the skill proposes and returns the batch ready to be saved. */
export function createBatch(input, { id, session, now, harness = "claude" }) {
  const { repo, cwd, parallel, maxWaiting, permissionMode, model, effort, finalSuite = false, tasks } = input ?? {};
  const whole = (name, value, max) => {
    if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} must be a whole number from 1 to ${max}`);
  };
  if (!isIn(/^[\w.-]+\/[\w.-]+$/, repo)) throw new Error("repo must be owner/name");
  if (typeof cwd !== "string" || !cwd.startsWith("/")) throw new Error("cwd must be an absolute path");
  whole("parallel", parallel, 6);
  whole("maxWaiting", maxWaiting, 20);
  if (!["auto", "acceptEdits", "manual"].includes(permissionMode)) throw new Error("permissionMode must be auto, acceptEdits or manual");
  // These end up in a command line.
  if (model !== undefined && !isIn(/^[\w.-]+(\[1m\])?$/, model)) throw new Error("model is not valid");
  if (effort !== undefined && !isIn(/^[a-z]+$/, effort)) throw new Error("effort is not valid");
  if (typeof finalSuite !== "boolean") throw new Error("finalSuite must be true or false");
  if (!Array.isArray(tasks) || tasks.length === 0) throw new Error("tasks needs at least one task");

  const issues = tasks.map((task) => task.issue);
  if (new Set(issues).size !== issues.length) throw new Error("the same task is twice");
  tasks.forEach(({ issue, title, after = [] }, index) => {
    if (!Number.isInteger(issue) || issue < 1) throw new Error("every task needs its issue number");
    if (typeof title !== "string" || !title) throw new Error(`#${issue} needs a title`);
    // Only earlier ones, so two tasks can never wait for each other.
    for (const other of after) {
      if (!issues.slice(0, index).includes(other)) throw new Error(`#${issue} waits for #${other}, which is not before it in the list`);
    }
  });
  return {
    id,
    session,
    createdAt: now,
    repo,
    cwd,
    parallel,
    maxWaiting,
    permissionMode,
    ...(model && { model }),
    ...(effort && { effort }),
    ...(harness !== "claude" && { harness }),
    // The full suite, once over what has been merged and not in each task. state: waiting, running, pass, fail, blocked or cut
    ...(finalSuite && { suite: { state: "waiting" } }),
    stopped: null, // why no more tasks start: failures, usage-limit, time or user
    finishedAt: null,
    tasks: tasks.map(({ issue, title, after = [] }) => ({ issue, title, after, state: "queued" })),
  };
}

/**
 * The state of a launched task, from what is known of its session.
 * `events` are its events in order, `pr` is the live state of its PR, `pane` is gone, blocked or
 * open, and `quietMinutes` is how long nothing has been written in its transcripts, or null if
 * there are none yet. `nudgedMinutes` is how long ago the last nudge was sent, or null, and
 * `awakeMinutes` how long the queue has been looking without a break: asleep, nobody moves.
 *
 * `silent` says that the session cannot tell the user by itself.
 * With `nudge` in the result, the session has to be told to go on before the user is.
 */
export function stateOf({ events, pr, pane, quietMinutes, launchedMinutes, nudgedMinutes = null, awakeMinutes = Infinity }) {
  const is = (type) => events.some((event) => event.type === type);
  if (pr === "MERGED" || is("review.merged")) return { state: "merged" };
  if (pr === "CLOSED" || is("review.closed")) return { state: "closed" };

  // A research ends in an answer, not in a PR.
  if (events.some(({ type, data }) => type === "implement.finished" && data.taskType === "research" && data.stop === "clean")) {
    return pane === "gone" ? { state: "closed" } : { state: "waiting", reason: "La investigación ha terminado: lee la respuesta" };
  }

  // With a PR there is something for the user to look at. Without it, the work is lost.
  const stopped = (reason) => ({ state: pr ? "waiting" : "failed", reason });
  const silent = (reason) => ({ ...stopped(reason), silent: true });
  if (pane === "gone") return silent("La sesión se ha cerrado");
  if (pane === "blocked") return { state: "waiting", reason: "Espera un permiso o una respuesta" };
  if (quietMinutes === null) return launchedMinutes > 10 ? silent("No ha arrancado") : { state: "running" };

  const last = events.findLast((event) => ["review.decided", "review.corrected", "review.round", "review.started"].includes(event.type));
  if (last?.type === "review.decided" && last.data.outcome !== "merge") return { state: "waiting", reason: "La PR necesita tu respuesta" };
  const interrupted = events.at(-1)?.type === "run.interrupted" ? events.at(-1).data.cause : null;
  if (["rate-limit", "account"].includes(interrupted) && quietMinutes > 5) {
    return { state: "waiting", reason: "Parada por el límite de uso o la cuenta", usageLimit: true, silent: true };
  }
  const finished = events.at(-1)?.type === "implement.finished" ? events.at(-1).data.stop : null;
  if (finished === "blocked" && quietMinutes > 5) return stopped("No se ha podido hacer: lee el motivo en su chat");

  const quiet = Math.min(quietMinutes, awakeMinutes);
  if (quiet > TOO_LONG) return silent("Lleva más de 45 minutos sin avanzar");
  if (nudgedMinutes !== null && nudgedMinutes - quietMinutes < BACK_TO_WORK) {
    const answered = quietMinutes < nudgedMinutes;
    return (answered ? quiet > QUIET_AGAIN : Math.min(nudgedMinutes, awakeMinutes) > UNANSWERED)
      ? silent("Se ha parado, y con un empujón no sigue")
      : { state: "running" };
  }
  const limit = ["server-error", "max-output"].includes(interrupted) ? QUIET_AFTER_ERROR : QUIET;
  return { state: "running", ...(quiet > limit && { nudge: true }) };
}

/** Whether a session is reviewing its PR, from its events in order. The review follows the implementation in the same session. */
export const isReviewing = (events) =>
  events.findLast(({ type }) => ["implement.started", "implement.corrected", "review.started"].includes(type))?.type === "review.started";

/** The color of a task in Herdr, or null if it has none. */
export function markOf({ state, reviewing }) {
  if (state === "running") return reviewing ? MARKS.reviewing : MARKS.running;
  return MARKS[state] ?? null;
}

/** Someone has to look at it: it goes to the top of the agents of Herdr. */
export const needsUser = (task) => ["waiting", "failed"].includes(task.state);

/** Whether a task can still change once its queue is over: its session is there, or its PR is open. */
export const canStillMove = (task) => (task.state === "running" || needsUser(task)) && (!task.gone || Boolean(task.pr));

/** Whether a task is over but nobody has checked yet that its session has closed. */
export const isLeftOpen = (task) => ["merged", "closed"].includes(task.state) && Boolean(task.pane) && !task.wrapped;

/**
 * What to do with the session of a task that is over: `done`, `wait` or `nudge`. A `review.closed`
 * means that it got to the end, also if it stays open on purpose. Same data as `stateOf`.
 */
export function closingOf({ events, pane, quietMinutes, awakeMinutes = Infinity }) {
  if (pane === "gone" || events.some(({ type }) => type === "review.closed")) return "done";
  if (pane === "blocked" || quietMinutes === null) return "wait";
  return Math.min(quietMinutes, awakeMinutes) > QUIET_CLOSING ? "nudge" : "wait";
}

/** Since when the queue has been looking without a break, or null if it always has. */
export function awakeSince(batch, now) {
  const slept = batch.seenAt && Date.parse(now) - Date.parse(batch.seenAt) > GAP_MS;
  return slept ? now : (batch.awakeSince ?? null);
}

/** Why no more tasks can start, or null. */
function reasonToStop(batch, now) {
  if (batch.stopped === "user") return "user";
  if (batch.tasks.some((task) => task.usageLimit)) return "usage-limit";
  const settled = batch.tasks.filter((task) => task.settledAt && task.state !== "skipped").sort((a, b) => b.settledAt.localeCompare(a.settledAt));
  if (settled.length >= MAX_FAILURES && settled.slice(0, MAX_FAILURES).every((task) => task.state === "failed")) return "failures";
  if (Date.parse(now) - Date.parse(batch.createdAt) > MAX_HOURS * 3_600_000) return "time";
  return null;
}

/** Applies what has been seen of the launched tasks. `seen` goes from issue to the result of stateOf plus its PR. */
export function update(batch, seen, now) {
  const since = Date.parse(now) - Date.parse(batch.seenAt ?? now);
  const tasks = batch.tasks.map((task) => {
    if (!seen[task.issue] || FINAL.includes(task.state)) return task;
    const { reason: _, usageLimit: __, silent: ____, ...rest } = task;
    const { nudge: ___, ...found } = seen[task.issue];
    const next = { ...rest, ...found };
    // Time in which it was not being worked on: waiting for the user, or with the Mac asleep.
    if (task.settledAt && next.state !== task.state) next.idleMs = (task.idleMs ?? 0) + Date.parse(now) - Date.parse(task.settledAt);
    else if (task.state === "running" && since > GAP_MS) next.idleMs = (task.idleMs ?? 0) + since;
    if (next.state === "running") delete next.settledAt;
    else if (next.state !== task.state) next.settledAt = now;
    return next;
  });
  const moved = { ...batch, tasks, seenAt: now, awakeSince: awakeSince(batch, now) };
  return { ...moved, stopped: reasonToStop(moved, now) };
}

/** The tasks to launch now, best first. */
export function toLaunch(batch) {
  if (batch.stopped) return [];
  const count = (state) => batch.tasks.filter((task) => task.state === state).length;
  if (count("waiting") >= batch.maxWaiting) return [];
  const done = (issue) => FINAL.includes(batch.tasks.find((task) => task.issue === issue).state);
  return batch.tasks
    .filter((task) => task.state === "queued" && task.after.every(done))
    .slice(0, Math.max(0, batch.parallel - count("running")));
}

const lastMerge = (batch) => batch.tasks.filter((task) => task.state === "merged").map((task) => task.settledAt).sort().at(-1);

/** Whether something merged has not been through the full suite yet, or is going through it now. */
export function suitePending({ suite, ...batch }) {
  if (!suite) return false;
  const merged = lastMerge(batch);
  return suite.state === "running" || Boolean(merged && !(suite.startedAt && merged <= suite.startedAt));
}

/**
 * Whether to pass the full suite now. As soon as the queue has emptied or, if it is held by what
 * waits for the user or is already over, once there has been no merge for a while.
 */
export function suiteDue(batch, now) {
  if (!suitePending(batch) || batch.suite.state === "running") return false;
  if (batch.tasks.some((task) => task.state === "running" || task.usageLimit)) return false;
  if (!batch.finishedAt && toLaunch(batch).length > 0) return false;
  return (!batch.finishedAt && isFinished(batch)) || Date.parse(now) - Date.parse(lastMerge(batch)) >= SUITE_REST_MS;
}

/**
 * Whether the user has something to do about a full suite. With failures, yes unless the session said
 * that every one of them is already in a task that can be done without asking.
 */
export const suiteNeedsUser = ({ state, needsUser }) => ["blocked", "cut"].includes(state) || (state === "fail" && needsUser !== false);

/** Whether the session with the full suite has ended without saying how it went. Same data as `stateOf`. */
export function isSuiteCut({ pane, quietMinutes, launchedMinutes, awakeMinutes = Infinity }) {
  if (pane === "gone") return true;
  return quietMinutes === null ? launchedMinutes > 10 : Math.min(quietMinutes, awakeMinutes) > SUITE_QUIET;
}

/** The merged tasks that the last full suite did not see. `since` is when it started. */
export const mergedSince = (batch, since) => batch.tasks.filter((task) => task.state === "merged" && (!since || task.settledAt > since));

/** Whether the next suite only has to repeat what failed: all that has been merged are its own fixes. */
export function isRecheck(batch, since) {
  const merged = mergedSince(batch, since);
  return merged.length > 0 && merged.every((task) => task.fix);
}

/**
 * The batch once its full suite has said how it went. `fixes` are the tasks for its failures, which
 * the queue works on like the rest. A queue that is over or stopped starts nothing, so there they are
 * only tasks. `needsUser` is false when no failure needs a decision.
 */
export function afterSuite(batch, { result, needsUser, fixes = [] }) {
  const { undecided: before, rounds = 0, ...suite } = batch.suite;
  const undecided = Boolean(before) || (result === "fail" && needsUser !== false);
  // What was fixed is fine, but the first suite left something else for the user.
  if (result === "pass") return { ...batch, suite: undecided ? { ...suite, state: "fail", needsUser: true, undecided, rounds } : { ...suite, state: "pass" } };
  if (result !== "fail") return { ...batch, suite: { ...suite, state: result, undecided, rounds } };
  const fresh = fixes.filter(({ issue }) => !batch.tasks.some((task) => task.issue === issue));
  const spent = rounds >= FIX_ROUNDS;
  const fixing = !batch.finishedAt && !batch.stopped && !spent && fresh.length > 0;
  return {
    ...batch,
    suite: { ...suite, state: "fail", needsUser: undecided || spent, undecided, rounds: rounds + (fixing ? 1 : 0) },
    tasks: [...batch.tasks, ...(fixing ? fresh.map(({ issue, title }) => ({ issue, title, after: [], state: "queued", fix: true })) : [])],
  };
}

/** Whether what the full suite found is being fixed now, or is about to be. */
export const isFixing = (batch) => !batch.finishedAt && batch.tasks.some((task) => task.fix && (task.state === "running" || (task.state === "queued" && !batch.stopped)));

/** Nothing is running and nothing will start again without the user starting another batch. */
export function isFinished(batch) {
  const has = (state) => batch.tasks.some((task) => task.state === state);
  if (has("running") || batch.suite?.state === "running") return false;
  if (["user", "time", "failures"].includes(batch.stopped)) return true;
  // What is queued behind something that waits for the user can still go on when they answer.
  return !has("queued") || !(has("waiting") || toLaunch(batch).length > 0);
}
