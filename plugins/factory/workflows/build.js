export const meta = {
  name: "build",
  description: "Construye un plan por fases y repite comprobar y arreglar hasta que cumple la tarea. Lo lanza /factory:implement en el camino profundo y en modo persistente. No toca git ni GitHub.",
  phases: [{ title: "Construir" }, { title: "Revisar" }, { title: "Arreglar" }],
};

// args: see skills/implement/plan-format.md.
// Returns { stop, reason, rounds, findings, criteria, checks, decisions, dependencies, outsidePlan, tests, unchecked }.
// The deep review comes later, with the PR open. This one only asks if the task is done.

const STUCK_AFTER = 2; // rounds of fixes in a row that do not reduce the open findings
const MAX_ROUNDS = args.maxRounds || (args.persistent ? 20 : 3);

const text = { type: "string" };
const flag = { type: "boolean" };
const list = (items) => ({ type: "array", items });
const object = (properties, required = Object.keys(properties)) => ({ type: "object", required, properties });

const CHECK = object(
  {
    name: { enum: ["format", "lint", "typecheck", "test", "build"] },
    result: { enum: ["pass", "fail", "none"] },
    attempts: { type: "integer" },
    cause: { enum: ["code", "test", "types", "flaky", "environment", "already-broken"] },
  },
  ["name", "result"],
);
const DECISION = object({
  topic: { type: "string", description: "Etiqueta corta en inglés, sin datos de la tarea" },
  question: text,
  choice: text,
  alternative: text,
  why: text,
  confidence: { enum: ["high", "medium", "low"] },
  reversible: flag,
});
const FINDING = object({
  title: text,
  severity: { enum: ["critical", "important", "minor"] },
  category: {
    enum: ["bug", "edge-case", "security", "criteria", "tests", "accessibility", "responsive", "performance", "project-rule", "unrequested"],
  },
  where: text,
  scenario: text,
  proof: text,
  fix: text,
});
const BUILD = object({
  status: { enum: ["done", "blocked"] },
  blocker: text,
  checks: list(CHECK),
  decisions: list(DECISION),
  dependencies: list(object({ name: text, why: text })),
  outsidePlan: list(text),
  tests: list(text),
  unchecked: list(text),
});
const REVIEW = object({
  findings: list(FINDING),
  criteria: list(object({ text, evidence: { enum: ["test", "measure", "command", "visual", "none"] }, proof: text })),
  doubts: list(DECISION),
});
const FIXES = object({
  results: list(object({ id: text, result: { enum: ["fixed", "false", "not-fixed"] }, note: text })),
  checks: list(CHECK),
});
const RECHECK = object({
  results: list(object({ id: text, status: { enum: ["fixed", "open", "discarded"] }, note: text })),
  newFindings: list(FINDING),
});

const { plan } = args;
const json = (value) => JSON.stringify(value, null, 2);
const block = (name, value) => `${name}:\n${typeof value === "string" ? value : json(value)}`;
const common = [
  `WORKDIR: ${args.workdir}`,
  block("TASK", args.task),
  block("CHECKS", args.checks),
  block("PROJECT_RULES", args.projectRules || "ninguna"),
];

// The reviewers never see the plan: they judge what the change does, not what it meant to do.
const call = (type, title, label, schema, ...inputs) => {
  // `builder` changes who writes the code, never who judges it.
  const { model, effort } = { model: args.model, effort: args.effort, ...(type !== "reviewer" && args.builder) };
  return agent([...common, ...inputs].join("\n\n"), {
    agentType: `factory:${type}`,
    schema,
    label,
    phase: title,
    ...(model && { model }),
    ...(effort && { effort }),
  });
};

const state = {
  rounds: [],
  findings: [],
  criteria: [],
  checks: {},
  decisions: [...(plan.decisions || [])],
  dependencies: [],
  outsidePlan: [],
  tests: [],
  unchecked: [],
};
const finish = (stop, reason = "") => ({ stop, reason, ...state, checks: Object.values(state.checks) });

// Keeps the latest result of each check, and that it once failed.
function noteChecks(checks) {
  for (const check of checks) {
    const before = state.checks[check.name];
    const attempts = Math.max(check.attempts || 1, (before && before.attempts) || 1);
    const cause = check.cause || (before && before.cause);
    state.checks[check.name] = { ...check, attempts, ...(cause && { cause }) };
  }
}

// The builder repeats the decisions of the plan, and the reviewers those of the builder.
function addDecisions(decisions) {
  for (const decision of decisions) {
    if (!state.decisions.some((known) => known.topic === decision.topic)) state.decisions.push(decision);
  }
}

function addFinding(finding) {
  const known = state.findings.find((item) => item.title === finding.title && item.where === finding.where);
  if (known) {
    // Found again after being closed: it was not. A discarded one stays so, it was proven false.
    if (known.status === "fixed") {
      known.status = "open";
      // A proof that leaves no test can be missed again. Asking for it every round would never end.
      if (known.needsProof) known.parked = true;
    }
    return;
  }
  state.findings.push({ id: `F${state.findings.length + 1}`, status: "open", rounds: 0, ...finding });
}

const isBlocking = (finding) => finding.severity !== "minor";
const isOpen = (finding) => finding.status === "open";
const openBlocking = () => state.findings.filter((finding) => isOpen(finding) && isBlocking(finding) && !finding.parked);

// Looks at the whole change with agents that know nothing of earlier rounds.
async function review(round) {
  const discarded = state.findings.filter((finding) => finding.status === "discarded");
  const proofs = state.findings.filter((finding) => finding.needsProof && finding.status === "fixed");
  const result = await call(
    "reviewer",
    "Revisar",
    `ronda ${round}`,
    REVIEW,
    `BASE_SHA: ${args.baseSha}`,
    "MODE: full",
    block("DISCARDED", discarded.map(({ title, where, note }) => ({ title, where, note }))),
    block("PROOFS", proofs.map(({ title, proof }) => ({ title, proof }))),
    // Only the labels: what was decided would tell the reviewer what the change meant to do.
    block("KNOWN_TOPICS", state.decisions.map(({ topic }) => topic)),
    "En `doubts` van solo las decisiones que un usuario querría tomar. En `topic`, una etiqueta corta en inglés. Si la duda trata de lo mismo que una de KNOWN_TOPICS, usa esa etiqueta tal cual.",
  );
  if (!result) return false; // a missing review is not a clean one

  state.criteria = result.criteria;
  addDecisions(result.doubts);
  result.findings.forEach(addFinding);
  for (const item of state.criteria.filter((criterion) => criterion.evidence === "none")) {
    addFinding({
      title: `Sin prueba: ${item.text}`,
      severity: "important",
      category: "criteria",
      where: "tests",
      scenario: item.proof || "Nadie ha demostrado que se cumple",
      proof: "",
      fix: "Demuéstralo con lo más barato: un comando, una medida o un test. Si falla, arregla el código",
      needsProof: true,
    });
  }
  return true;
}

// Fixes a list of findings and has someone else check them.
async function repair(round, targets) {
  const fixes = await call("fixer", "Arreglar", `arreglar · ronda ${round}`, FIXES, block("FINDINGS", targets));
  if (!fixes) return false;
  noteChecks(fixes.checks);
  const notes = Object.fromEntries(fixes.results.map((item) => [item.id, item]));
  const recheck = await call(
    "reviewer",
    "Arreglar",
    `comprobar · ronda ${round}`,
    RECHECK,
    `BASE_SHA: ${args.baseSha}`,
    "MODE: recheck",
    block("FINDINGS", targets.map((finding) => ({ ...finding, fixer: notes[finding.id] || null }))),
  );
  if (!recheck) return false;
  for (const target of targets) {
    const result = recheck.results.find((item) => item.id === target.id);
    target.rounds += 1;
    if (result) {
      target.status = result.status;
      target.note = result.note;
      // How it was shown, so the next reviewer can repeat it: there may be no test left.
      if (target.needsProof) target.proof = (notes[target.id] && notes[target.id].note) || result.note;
    }
    // One try is enough for a proof nobody can write. The user hears about it.
    if (isOpen(target) && target.needsProof) target.parked = true;
  }
  recheck.newFindings.forEach(addFinding);
  return true;
}

phase("Construir");
for (const [index, step] of plan.phases.entries()) {
  const built = await call(
    "builder",
    "Construir",
    step.title,
    BUILD,
    block("PLAN", plan),
    block("PHASE", `${index + 1} de ${plan.phases.length}\n${json(step)}`),
    `UNATTENDED: ${Boolean(args.persistent)}`,
  );
  if (!built) return finish("blocked", `El agente de la fase "${step.title}" no ha terminado`);
  noteChecks(built.checks);
  addDecisions(built.decisions);
  state.dependencies.push(...built.dependencies);
  state.outsidePlan.push(...built.outsidePlan);
  state.tests.push(...built.tests);
  state.unchecked.push(...built.unchecked);
  if (built.status === "blocked") return finish("blocked", built.blocker);
}

let stalled = 0;
for (let round = 1; round <= MAX_ROUNDS; round += 1) {
  phase("Revisar");
  const known = state.findings.length;
  const pending = openBlocking().length;
  // With something still open, fix it before looking for more.
  if (pending === 0 && !(await review(round))) return finish("blocked", "Un revisor no ha terminado");

  const targets = openBlocking();
  const before = targets.length;
  if (targets.length > 0) {
    phase("Arreglar");
    if (!(await repair(round, targets))) return finish("blocked", "Un arreglo se ha quedado a medias");
  }

  const after = openBlocking().length;
  state.rounds.push({
    opened: state.findings.length - known,
    fixed: targets.filter((item) => item.status === "fixed").length,
    discarded: targets.filter((item) => item.status === "discarded").length,
    stillOpen: after,
  });
  log(`Ronda ${round}: ${state.rounds[round - 1].opened} fallos nuevos, ${after} abiertos`);

  // Only a review that finds nothing ends it: a fix is looked at again from scratch.
  if (targets.length === 0) return finish("clean");
  stalled = after > 0 && after >= before ? stalled + 1 : 0;
  if (stalled >= STUCK_AFTER) return finish("stuck", `${STUCK_AFTER} rondas seguidas sin reducir los fallos abiertos`);
}
return finish("max-rounds", `Se ha llegado al máximo de ${MAX_ROUNDS} rondas`);
