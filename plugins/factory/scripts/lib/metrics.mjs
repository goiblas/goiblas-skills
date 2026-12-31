// Turns the events into the few numbers the retro looks at. Pure: rows in, numbers out.
//
// Tokens and duration are running totals inside a run, so they are read from its last event,
// never added up. The exception is `agent.finished`, with the totals of one subagent.

export const TOKEN_KINDS = ["input", "output", "cacheRead", "cacheWrite", "cacheWrite1h"];

const DAY = 86_400_000;
const STALE = DAY; // a run without an end after this long was abandoned

const median = (values) => {
  const sorted = values.filter((value) => value !== null && value !== undefined).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};
const round = (value, digits = 2) => (value === null ? null : Number(value.toFixed(digits)));
const countBy = (items, key) => {
  const counts = {};
  for (const item of items) {
    const name = key(item);
    if (name !== undefined && name !== null) counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
};
const groupBy = (items, key) => {
  const groups = new Map();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
};

/** Dollars, with the longest matching name of `prices`. Null if any model has no price. */
export function costOf(usage, prices) {
  if (!usage || !prices) return null;
  let total = 0;
  for (const [model, spent] of Object.entries(usage)) {
    const name = Object.keys(prices).filter((item) => model.startsWith(item)).sort((a, b) => b.length - a.length)[0];
    if (!name) return null;
    for (const kind of TOKEN_KINDS) total += ((spent[kind] ?? 0) / 1e6) * (prices[name][kind] ?? 0);
  }
  return total;
}

/** Tokens written by each model, most first, or null. Says who did the work better than the total, which is mostly cache. */
const modelsOf = (usage) =>
  usage ? Object.fromEntries(Object.entries(usage).map(([model, { output }]) => [model, output]).sort(([, a], [, b]) => b - a)) : null;

const outputOf = (usage) => (usage ? Object.values(usage).reduce((sum, model) => sum + model.output, 0) : null);

/** One object per run, with what it spent. */
export function buildRuns(rows, prices, closing) {
  const starts = rows.filter((row) => row.type.endsWith(".started"));
  return starts.map((start) => {
    const events = rows.filter((row) => row.run_id === start.run_id);
    // After the next run of the session starts, the totals of this one also count that one.
    const next = starts.find((row) => row.session_id === start.session_id && row.id > start.id);
    const last = events.findLast((row) => row.duration_ms !== null && row.type !== "agent.finished" && (!next || row.id < next.id));
    const own = events.filter((row) => row.phase === start.phase); // without the tasks it created, which have their own number and type
    const value = (column) => own.findLast((row) => row[column] !== null)?.[column] ?? null;
    return {
      id: start.run_id,
      phase: start.phase,
      ts: start.ts,
      project: value("project"),
      task: value("task"),
      route: value("route"),
      mode: value("mode"),
      flow: start.flow_version,
      taskType: own.findLast((row) => row.data.taskType)?.data.taskType ?? null,
      pr: events.find((row) => row.data.pr)?.data.pr ?? null,
      ended: own.some((row) => closing[start.phase]?.includes(row.type) || row.data.dryRun),
      effort: value("effort"),
      output: outputOf(last?.usage),
      models: modelsOf(last?.usage),
      model: Object.keys(modelsOf(last?.usage) ?? {})[0] ?? null, // the one that wrote the most
      cost: costOf(last?.usage, prices),
      waitingMs: last?.waiting_ms ?? null,
      workMs: last && last.waiting_ms !== null ? last.duration_ms - last.waiting_ms : null,
      events,
    };
  });
}

/** One line per task with work in the period: how long it took, how big it was and which models did it. */
function tasksOf(started, runs) {
  const key = (run) => `${run.project}#${run.task}`;
  const work = (run) => run.task !== null && ["implement", "review"].includes(run.phase);
  return [...groupBy(started.filter(work), key).keys()].map((name) => {
    const mine = runs.filter((run) => work(run) && key(run) === name);
    const events = mine.flatMap((run) => run.events);
    const sum = (field) => (mine.every((run) => run[field] !== null) ? mine.reduce((all, run) => all + run[field], 0) : null);
    const minutes = (value) => (value === null ? null : round(value / 60_000, 1));
    const models = {};
    for (const run of mine) for (const [model, output] of Object.entries(run.models ?? {})) models[model] = (models[model] ?? 0) + output;
    const size = events.findLast((row) => row.data.additions !== undefined)?.data;
    return {
      task: name,
      taskType: mine.find((run) => run.taskType)?.taskType ?? null,
      route: mine.findLast((run) => run.route)?.route ?? null,
      effort: [...new Set(mine.map((run) => run.effort).filter(Boolean))],
      workMinutes: minutes(sum("workMs")),
      waitingMinutes: minutes(sum("waitingMs")),
      models: mine.some((run) => run.models === null) ? null : models,
      lines: size ? size.additions + (size.deletions ?? 0) : null,
      rounds: events.filter((row) => ["implement.round", "review.round"].includes(row.type)).length,
      corrected: events.some((row) => row.type === "implement.corrected" && row.data.correction !== "new-request"),
      merged: events.some((row) => row.type === "review.merged"),
    };
  });
}

/**
 * The two arms of the trial of `trial.mjs`, since it began: in a single week there are too few tasks.
 * `builtBy` is the model that really wrote the code. `buildMinutes` is building and fixing, without
 * the reviews, and `workMinutes` is everything. Findings are the serious ones that were real.
 */
export function trialOf(runs, rows) {
  const assigned = rows.filter((row) => row.type === "implement.trial");
  const real = ({ data }) => data.severity !== "minor" && data.status !== "discarded";
  const minutes = (value) => (value === null ? null : round(value / 60_000, 1));
  const tasks = assigned.map(({ project, task, data }) => {
    const mine = runs.filter((run) => run.project === project && run.task === task && ["implement", "review"].includes(run.phase));
    const events = mine.flatMap((run) => run.events);
    const of = (type) => events.filter((row) => row.type === type);
    const writers = of("agent.finished").filter((row) => row.phase === "implement" && ["factory:builder", "factory:fixer"].includes(row.data.kind));
    const prs = mine.map((run) => run.pr).filter(Boolean);
    const finished = of("implement.finished").at(-1)?.data;
    return {
      arm: data.arm,
      done: of("review.decided").some((row) => !row.data.dryRun),
      builtBy: writers.flatMap((row) => Object.entries(row.usage ?? {}).sort(([, a], [, b]) => b.responses - a.responses).slice(0, 1).map(([model]) => model)),
      buildMs: writers.length > 0 ? writers.reduce((sum, row) => sum + row.duration_ms, 0) : null,
      workMs: mine.every((run) => run.workMs !== null) ? mine.reduce((sum, run) => sum + run.workMs, 0) : null,
      lines: finished?.additions === undefined ? null : finished.additions + finished.deletions,
      implementFindings: of("implement.finding").filter(real).length,
      reviewFindings: of("review.finding").filter(real).length,
      notClean: finished?.stop !== "clean",
      corrected: of("implement.corrected").some((row) => row.data.correction !== "new-request"),
      escapedBugs: rows.filter((row) => row.type === "bug.escaped" && row.project === project && prs.includes(row.data.causePr)).length,
      reverted: rows.some((row) => row.type === "pr.outcome" && row.project === project && prs.includes(row.data.pr) && row.data.reverted),
    };
  });
  return Object.fromEntries(
    [...groupBy(tasks, (task) => task.arm)].map(([arm, all]) => {
      const list = all.filter((task) => task.done); // one halfway has not had time to fail
      const mean = (field) => (list.length > 0 ? round(list.reduce((sum, task) => sum + task[field], 0) / list.length) : null);
      const count = (field) => list.filter((task) => task[field]).length;
      return [
        arm,
        {
          assigned: all.length,
          reviewed: list.length,
          builtBy: countBy(list.flatMap((task) => [...new Set(task.builtBy)]), (model) => model),
          lines: median(list.map((task) => task.lines)),
          buildMinutes: minutes(median(list.map((task) => task.buildMs))),
          workMinutes: minutes(median(list.map((task) => task.workMs))),
          implementFindingsPerTask: mean("implementFindings"),
          reviewFindingsPerTask: mean("reviewFindings"),
          withReviewFindings: count("reviewFindings"),
          notClean: count("notClean"),
          corrected: count("corrected"),
          escapedBugs: list.reduce((sum, task) => sum + task.escapedBugs, 0),
          reverted: count("reverted"),
        },
      ];
    }),
  );
}

/** The numbers of a period. Every rate goes with the count behind it. */
export function measure(runs, rows, { from, to }) {
  const inside = (ts) => ts >= from && ts < to;
  const events = rows.filter((row) => inside(row.ts));
  const of = (type) => events.filter((row) => row.type === type);
  const started = runs.filter((run) => inside(run.ts));

  // Rewritten on every retro: what counts is when it happened, not when it was written down.
  const outcomes = (field) => rows.filter((row) => row.type === "pr.outcome" && inside(row.data[field] ?? ""));

  const merges = of("review.merged");
  const merged = merges.map((merge) => {
    const key = (run) => run.project === merge.project && (merge.task !== null ? run.task === merge.task : run.pr === merge.data.pr);
    const mine = runs.filter((run) => key(run) && run.phase !== "followup" && run.phase !== "retro");
    const sum = (field) => (mine.length > 0 && mine.every((run) => run[field] !== null) ? mine.reduce((all, run) => all + run[field], 0) : null);
    return { output: sum("output"), cost: sum("cost"), workMs: sum("workMs"), waitingMs: sum("waitingMs"), alone: !merge.data.confirmed };
  });

  const rounds = [...of("implement.round"), ...of("review.round")];
  const findings = [...of("implement.finding"), ...of("review.finding")];
  const agents = of("agent.finished");
  const corrections = of("implement.corrected");
  const dollars = (list) => list.map((item) => item.cost);
  const minutes = (value) => (value === null ? null : round(value / 60_000, 1));

  return {
    from,
    to,
    merged: merged.length,
    quality: {
      escapedBugs: of("bug.escaped").length,
      escapedBugsPerMergedTask: merged.length > 0 ? round(of("bug.escaped").length / merged.length) : null,
      escapedByProbe: countBy(of("bug.escaped"), (row) => row.data.probe),
      escapedBy: countBy(of("bug.escaped"), (row) => row.data.missedBy),
      revertedPrs: outcomes("revertedAt").length,
      closedWithoutMerging: outcomes("closedAt").filter((row) => row.data.state === "closed").length,
      problemsAfterDeploy: of("followup.finished").filter((row) => row.data.outcome === "problem").length,
      correctionsByUser: countBy(corrections, (row) => row.data.correction),
      reviewAnswers: countBy(of("review.corrected"), (row) => row.data.correction),
    },
    cost: {
      dollarsPerMergedTask: round(median(dollars(merged))),
      outputTokensPerMergedTask: median(merged.map((item) => item.output)),
      byAgent: Object.fromEntries(
        [...groupBy(agents, (row) => row.data.kind)].map(([kind, list]) => [
          kind,
          { times: list.length, outputTokens: list.reduce((sum, row) => sum + (outputOf(row.usage) ?? 0), 0), dollars: round(list.every((row) => row.cost !== null) ? list.reduce((sum, row) => sum + row.cost, 0) : null) },
        ]),
      ),
      rounds: rounds.length,
      // The last one of a run finds nothing by design. These are the ones with work and no progress.
      roundsWithoutProgress: rounds.filter(({ data }) => data.stillOpen > 0 && data.fixed + data.discarded === 0).length,
      falseFindings: findings.filter((row) => row.data.status === "discarded").length,
      findings: findings.length,
    },
    autonomy: {
      mergedAlone: merged.filter((item) => item.alone).length,
      askedBeforeMerging: countBy(of("review.decided").flatMap((row) => (row.data.dryRun ? [] : (row.data.reasons ?? []))), (reason) => reason),
      interruptions: countBy(of("run.interrupted"), (row) => row.data.cause),
      deniedTools: countBy(of("run.interrupted"), (row) => row.data.tool),
      abandoned: countBy(started.filter((run) => !run.ended && Date.parse(run.ts) < Date.now() - STALE), (run) => run.phase),
      stops: countBy(of("implement.finished"), (row) => row.data.stop),
    },
    audits: Object.fromEntries(
      [...groupBy(of("audit.finding"), (row) => row.data.category)].map(([name, list]) => [
        name,
        { shown: list.length, accepted: list.filter((row) => row.data.decision === "accepted").length },
      ]),
    ),
    queues: of("next.finished").map((row) => row.data),
    suites: of("next.suite").map((row) => row.data),
    speed: {
      workMinutesPerMergedTask: minutes(median(merged.map((item) => item.workMs))),
      waitingMinutesPerMergedTask: minutes(median(merged.map((item) => item.waitingMs))),
    },
    tasks: tasksOf(started, runs),
    byModel: split(started, "model"),
    byTaskType: split(started, "taskType"),
    byRoute: split(started, "route"),
    detail: {
      findingsMissedBy: countBy(of("review.finding"), (row) => row.data.missedBy),
      findingsByCategory: countBy(findings.filter((row) => row.data.status !== "discarded"), (row) => row.data.category),
      probes: Object.fromEntries(
        [...groupBy(of("review.probe"), (row) => row.data.probe)].map(([name, list]) => [
          name,
          { ran: list.filter((row) => row.data.result === "ran").length, findings: list.reduce((sum, row) => sum + (row.data.findings ?? 0), 0) },
        ]),
      ),
      failingChecks: countBy(of("implement.check"), (row) => `${row.data.check}: ${row.data.cause}`),
      // The same decision again and again is a rule the project has not written down.
      repeatedDecisions: Object.fromEntries(Object.entries(countBy(of("implement.decision"), (row) => row.data.topic)).filter(([, count]) => count > 1)),
      correctedDecisions: countBy(corrections, (row) => row.data.topic),
      tasksWithCriteriaChanged: of("implement.finished").filter((row) => row.data.criteriaChanged > 0).length,
      // What plan-checker found per task. Always 0: the check is not worth its time.
      undeclaredPerTask: countBy(of("implement.finished").filter((row) => row.data.undeclared !== undefined), (row) => row.data.undeclared),
      closing: countBy(of("review.closed"), (row) => `migrations ${row.data.migrations ?? "unknown"}`),
    },
  };
}

/** The same numbers for each value of a field of the runs, such as the route. */
export function split(runs, field) {
  return Object.fromEntries(
    [...groupBy(runs.filter((run) => run.phase === "implement" && run[field] !== null), (run) => run[field])].map(([name, list]) => [
      name,
      {
        runs: list.length,
        dollars: round(median(list.map((run) => run.cost))),
        outputTokens: median(list.map((run) => run.output)),
        workMinutes: round(median(list.map((run) => (run.workMs === null ? null : run.workMs / 60_000))), 1),
        corrected: list.filter((run) => run.events.some((row) => row.type === "implement.corrected" && row.data.correction !== "new-request")).length,
        notClean: list.filter((run) => run.events.some((row) => row.type === "implement.finished" && row.data.stop !== "clean")).length,
      },
    ]),
  );
}
