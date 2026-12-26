export const meta = {
  name: "build",
  description: "Construye un plan por fases y repite revisar, arreglar y comprobar hasta que agentes nuevos no encuentran nada. Lo lanza /factory:implement en el camino profundo y en modo persistente. No toca git ni GitHub.",
  phases: [{ title: "Construir" }, { title: "Revisar" }, { title: "Arreglar" }],
};

// args: see skills/implement/plan-format.md.
// Returns { stop, reason, rounds, findings, criteria, checks, decisions, dependencies, outsidePlan, media, unchecked }.

const STUCK_AFTER = 2; // rounds of fixes in a row that do not reduce the open findings
const QUIET_ROUNDS = args.persistent ? 2 : 1; // reviews in a row that find nothing
const MINOR_ROUNDS = args.persistent ? 3 : 0; // polishing stops here, or nitpicks would use every round
const MAX_ROUNDS = args.maxRounds || (args.persistent ? 20 : 5);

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
});
const REVIEW = object({
  findings: list(FINDING),
  criteria: list(object({ text, evidence: { enum: ["test", "measure", "command", "visual", "none"] }, proof: text })),
  doubts: list(DECISION),
});
const LOOK = object({
  viewports: list({ enum: ["mobile", "tablet", "desktop"] }),
  problems: list(FINDING),
  criteria: list(object({ text, evidence: { enum: ["screenshot", "video", "none"] }, proof: text })),
  media: list(object({ label: text, path: text })),
  unchecked: list(text),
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
const hasScreens = (args.screens || []).length > 0;
const json = (value) => JSON.stringify(value, null, 2);
const block = (name, value) => `${name}:\n${typeof value === "string" ? value : json(value)}`;
const common = [
  `WORKDIR: ${args.workdir}`,
  block("TASK", args.task),
  block("CHECKS", args.checks),
  block("PROJECT_RULES", args.projectRules || "ninguna"),
];

// The reviewers never see the plan: they judge what the change does, not what it meant to do.
const call = (type, title, label, schema, ...inputs) =>
  agent([...common, ...inputs].join("\n\n"), {
    agentType: `factory:${type}`,
    schema,
    label,
    phase: title,
    ...(args.model && { model: args.model }),
    ...(args.effort && { effort: args.effort }),
  });

const state = {
  rounds: [],
  findings: [],
  criteria: [],
  checks: {},
  decisions: [...(plan.decisions || [])],
  dependencies: [],
  outsidePlan: [],
  media: [],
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

function addFinding(finding) {
  const known = state.findings.find((item) => item.title === finding.title && item.where === finding.where);
  if (known) {
    // Found again after being closed: it was not. A discarded one stays so, it was proven false.
    if (known.status === "fixed") known.status = "open";
    return;
  }
  state.findings.push({ id: `F${state.findings.length + 1}`, status: "open", rounds: 0, ...finding });
}

const isBlocking = (finding) => finding.severity !== "minor";
const isOpen = (finding) => finding.status === "open";
const openBlocking = () => state.findings.filter((finding) => isOpen(finding) && isBlocking(finding) && !finding.parked);

// Looks at the whole change with agents that know nothing of earlier rounds.
async function review(round) {
  const split = round === 1 && (plan.phases.length > 1 || plan.files.length > 8);
  const lenses = split ? ["bugs", "security", "criteria"] : ["all"];
  const discarded = state.findings.filter((finding) => finding.status === "discarded");
  const answers = await parallel(
    lenses.map((focus) => () =>
      call(
        "reviewer",
        "Revisar",
        `${focus} · ronda ${round}`,
        REVIEW,
        `BASE_SHA: ${args.baseSha}`,
        "MODE: full",
        `FOCUS: ${focus}`,
        block("DISCARDED", discarded.map(({ title, where, note }) => ({ title, where, note }))),
        "En `doubts` van solo las decisiones que un usuario querría tomar. En `topic`, una etiqueta corta en inglés.",
      ),
    ),
  );
  const reviews = answers.filter(Boolean);
  if (reviews.length < lenses.length) return false; // a missing review is not a clean one

  // After the split one, a single review covers every criterion.
  const judge = reviews[reviews.length - 1];
  state.criteria = judge.criteria;
  // What only shows on a screen is not asked for as a test: someone has to look at it.
  const unproven = state.criteria.filter((item) => item.evidence === "none");
  for (const doubt of reviews.flatMap((item) => item.doubts)) {
    if (!state.decisions.some((decision) => decision.topic === doubt.topic)) state.decisions.push(doubt);
  }
  for (const finding of reviews.flatMap((item) => item.findings)) addFinding(finding);

  if (hasScreens) {
    const look = await call(
      "visual-checker",
      "Revisar",
      `pantallas · ronda ${round}`,
      LOOK,
      block("SCREENS", { screens: args.screens, criteria: state.criteria.filter((item) => item.evidence === "visual") }),
      block("UNREQUESTED", state.findings.filter((item) => isOpen(item) && item.category === "unrequested")),
      `MEDIA_DIR: ${args.mediaDir}`,
    );
    state.media = look ? look.media : [];
    state.unchecked = look ? look.unchecked : ["Las pantallas: el agente que las mira no ha terminado"];
    for (const problem of look ? look.problems : []) addFinding(problem);
    for (const seen of look ? look.criteria : []) {
      const target = state.criteria.find((item) => item.text === seen.text);
      if (target && target.evidence === "visual") Object.assign(target, seen);
    }
  }
  // Nobody has seen these. Another round of code would not change that.
  for (const item of state.criteria) if (item.evidence === "visual") item.evidence = "none";

  for (const item of unproven) {
    addFinding({
      title: `Sin prueba: ${item.text}`,
      severity: "important",
      category: "criteria",
      where: "tests",
      scenario: item.proof || "Nadie ha demostrado que se cumple",
      proof: "",
      fix: "Escribe la prueba que lo demuestra. Si falla, arregla el código",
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
    }
    // One try is enough for a proof nobody can write and for polish. The user hears about the first.
    if (isOpen(target) && (target.needsProof || !isBlocking(target))) target.parked = true;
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
  state.decisions.push(...built.decisions);
  state.dependencies.push(...built.dependencies);
  state.outsidePlan.push(...built.outsidePlan);
  if (built.status === "blocked") return finish("blocked", built.blocker);
}

let quiet = 0;
let stalled = 0;
for (let round = 1; round <= MAX_ROUNDS; round += 1) {
  phase("Revisar");
  const known = state.findings.length;
  const pending = openBlocking().length;
  // With something still open, fix it before looking for more.
  if (pending === 0 && !(await review(round))) return finish("blocked", "Un revisor no ha terminado");

  const minors = round <= MINOR_ROUNDS ? state.findings.filter((item) => isOpen(item) && !isBlocking(item) && !item.parked) : [];
  const targets = [...openBlocking(), ...minors];
  const before = openBlocking().length;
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

  quiet = targets.length === 0 ? quiet + 1 : 0;
  if (quiet >= QUIET_ROUNDS) return finish("clean");
  stalled = after > 0 && after >= before ? stalled + 1 : 0;
  if (stalled >= STUCK_AFTER) return finish("stuck", `${STUCK_AFTER} rondas seguidas sin reducir los fallos abiertos`);
}
return finish("max-rounds", `Se ha llegado al máximo de ${MAX_ROUNDS} rondas`);
