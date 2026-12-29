// What an implementation left behind: checks that run.json is complete, finds what the user
// has to know, and turns it into the PR body and the events.

import { MODES, ROUTES, TASK_TYPES } from "./catalog.mjs";

export const MARKER = "<!-- factory-implement -->";
const STOPS = ["clean", "stuck", "max-rounds", "blocked"];
const EVIDENCE = ["test", "measure", "command", "visual", "none"];
const STATUS = ["fixed", "open", "discarded"];
const CONFIDENCE = ["high", "medium", "low"];
const KINDS = ["plan", "choice"];
const RESULTS = ["pass", "fail", "none"];
const LISTS = ["changes", "rounds", "criteria", "findings", "checks", "decisions", "dependencies", "outsidePlan", "undeclared", "unchecked"];

function oneOf(name, value, allowed) {
  if (!allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(", ")}, not "${value}"`);
}

// What only shows on a screen is not proven yet, but it is not a doubt either: the review looks.
const isProven = (criterion) => !["visual", "none"].includes(criterion.evidence);

/** Returns the run with every list present, or throws saying what is wrong. */
export function parseRun(run) {
  if (run === null || typeof run !== "object" || Array.isArray(run)) throw new Error("the run must be a JSON object");
  for (const key of ["repo", "title", "summary"]) {
    if (typeof run[key] !== "string" || run[key] === "") throw new Error(`${key} is required`);
  }
  oneOf("route", run.route, ROUTES);
  oneOf("mode", run.mode, MODES);
  oneOf("stop", run.stop, STOPS);
  if (run.stop !== "clean" && !run.reason) throw new Error(`reason is required when stop is "${run.stop}"`);
  if (run.taskType !== undefined) oneOf("taskType", run.taskType, TASK_TYPES);
  if (!Array.isArray(run.criteria) || run.criteria.length === 0) throw new Error("criteria needs at least one criterion");

  const full = { ...run };
  for (const key of LISTS) {
    full[key] = run[key] ?? [];
    if (!Array.isArray(full[key])) throw new Error(`${key} must be a list`);
  }
  for (const { text, evidence, proof } of full.criteria) {
    oneOf(`evidence of "${text}"`, evidence, EVIDENCE);
    if (isProven({ evidence }) && !proof) throw new Error(`"${text}" has evidence but no proof`);
  }
  for (const finding of full.findings) oneOf(`status of "${finding.title}"`, finding.status, STATUS);
  for (const check of full.checks) oneOf(`result of ${check.name}`, check.result, RESULTS);
  for (const decision of full.decisions) {
    oneOf(`confidence of "${decision.topic}"`, decision.confidence, CONFIDENCE);
    if (typeof decision.reversible !== "boolean") throw new Error(`reversible of "${decision.topic}" must be true or false`);
  }
  for (const { kind, text, doubtful } of full.undeclared) {
    if (typeof text !== "string" || text.trim() === "") throw new Error("every undeclared item needs text");
    oneOf(`kind of "${text}"`, kind, KINDS);
    if (typeof doubtful !== "boolean") throw new Error(`doubtful of "${text}" must be true or false`);
  }
  return full;
}

const undeclared = (run, kind) => run.undeclared.filter((item) => item.kind === kind);

/** What the side panel shows of a run: what was decided, and what left the plan. */
export const panelOf = (run) => ({
  title: run.title,
  decisions: [
    ...undeclared(run, "choice").map(({ text, doubtful }) => ({ text, doubtful })),
    ...run.decisions.map((item) => ({ text: `${item.question} ${item.choice}`, doubtful: isDoubt(item) })),
  ],
  offPlan: [...undeclared(run, "plan").map((item) => item.text), ...run.outsidePlan],
});

export const isDoubt = (decision) => !decision.asked && (decision.confidence === "low" || !decision.reversible);

/** Everything that keeps this from being a plain "done", most serious first. */
export function findDoubts(run) {
  return [
    ...(run.stop === "clean" ? [] : [`**No está terminado del todo.** ${run.reason}`]),
    ...run.checks.filter((check) => check.result === "fail").map((check) => `**El check \`${check.name}\` falla.**`),
    ...run.findings
      .filter((finding) => finding.status === "open" && finding.severity !== "minor")
      // An unproven criterion is already listed below, with its own words.
      .filter((finding) => !finding.needsProof)
      .map((finding) => `**Fallo sin arreglar:** ${finding.title}`),
    ...run.decisions.filter(isDoubt).map((decision) => {
      const warning = decision.reversible ? "" : " **No se arregla revirtiendo la PR.**";
      return `**${decision.question}** He elegido: ${decision.choice}. ${decision.why}. La otra opción: ${decision.alternative ?? "ninguna clara"}.${warning}`;
    }),
    ...run.undeclared.filter((item) => item.doubtful).map((item) => `**${item.kind === "plan" ? "Se sale del plan" : "Decidido sin avisar"}:** ${item.text}`),
    ...run.criteria.filter((item) => item.evidence === "none").map((item) => `**Sin prueba:** ${item.text}`),
    ...run.unchecked.map((item) => `**Sin comprobar:** ${item}`),
  ];
}

export function renderBody(run) {
  const doubts = findDoubts(run);
  const out = [MARKER];
  const section = (title, lines) => {
    if (lines.length > 0) out.push(`## ${title}`, "", ...lines, "");
  };

  section("Dudas", doubts.map((doubt, index) => `${index + 1}. ${doubt}`));
  section("Resumen", [run.summary]);
  section("Cambios", run.changes.map((change) => `- ${change}`));
  // The doubtful ones are already at the top.
  const quiet = (kind) => undeclared(run, kind).filter((item) => !item.doubtful).map((item) => `- ${item.text}`);
  section("Decisiones", [
    ...run.decisions
      .filter((decision) => !isDoubt(decision))
      .map((decision) => `- ${decision.question} ${decision.choice}${decision.asked ? " (lo decidiste tú)" : `. ${decision.why}`}`),
    ...quiet("choice"),
  ]);
  section("Dependencias nuevas", run.dependencies.map(({ name, why }) => `- \`${name}\`: ${why}`));
  section("Fuera del plan", [...quiet("plan"), ...run.outsidePlan.map((item) => `- ${item}`)]);
  section(
    "Comprobado",
    [
      ...run.criteria.filter(isProven).map((item) => `- ${item.text} — ${item.proof}`),
      ...run.checks.filter((check) => check.result === "pass").map((check) => `- \`${check.name}\` pasa`),
    ],
  );
  section(
    "Falta verlo en pantalla",
    run.criteria.filter((item) => item.evidence === "visual").map((item) => `- ${item.text}`),
  );
  if (run.task) out.push(`Closes #${run.task}`, "");
  return out.join("\n");
}

const label = (value) => String(value).slice(0, 60);

export function runEvents(run) {
  return [
    ...run.rounds.map(({ opened, fixed, discarded, stillOpen }, index) => ({
      type: "implement.round",
      data: { round: index + 1, opened, fixed, discarded, stillOpen },
    })),
    ...run.findings.map(({ severity, category, status, rounds }) => ({
      type: "implement.finding",
      data: { severity, category, status, ...(Number.isInteger(rounds) && { rounds }) },
    })),
    // Only the ones that cost something. A check that passes first time teaches nothing.
    ...run.checks
      .filter((check) => check.result === "fail" || check.attempts > 1)
      .map(({ name, result, attempts = 1, cause = "unknown" }) => ({
        type: "implement.check",
        data: { check: name, result, attempts, cause },
      })),
    ...run.decisions.map((decision) => ({
      type: "implement.decision",
      data: {
        topic: label(decision.topic),
        confidence: decision.confidence,
        reversible: decision.reversible,
        asked: Boolean(decision.asked),
        ...(typeof decision.followedRecommendation === "boolean" && {
          followedRecommendation: decision.followedRecommendation,
        }),
      },
    })),
    {
      type: "implement.finished",
      data: {
        ...(run.taskType && { taskType: run.taskType }),
        stop: run.stop,
        rounds: run.rounds.length,
        criteria: run.criteria.length,
        criteriaProven: run.criteria.filter(isProven).length,
        criteriaChanged: run.criteriaChanged ?? 0,
        decisions: run.decisions.length,
        doubts: findDoubts(run).length,
        dependencies: run.dependencies.length,
        outsidePlan: run.outsidePlan.length,
        undeclared: run.undeclared.length,
      },
    },
  ];
}
