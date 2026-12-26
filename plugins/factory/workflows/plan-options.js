export const meta = {
  name: "plan-options",
  description: "Escribe tres planes para la misma tarea desde enfoques distintos y elige el mejor. Lo lanza /factory:implement en el camino profundo. Solo lee.",
  phases: [{ title: "Planes" }, { title: "Elección" }],
};

// args: { workdir, task, projectRules, model?, effort? }
// Returns { plan, alternatives, drafts } or { plan: null, reason }.

const ANGLES = {
  simple: "El menor cambio que cumple todos los criterios. Reutiliza lo que hay.",
  robust: "El que mejor aguanta casos límite, errores y cambios futuros previsibles.",
  user: "El que deja el mejor resultado para quien usa la app, y no estropea nada de lo que ya usa.",
};

const text = { type: "string" };
const list = (items) => ({ type: "array", items });
const object = (properties, required = Object.keys(properties)) => ({ type: "object", required, properties });

const PLAN = object({
  summary: text,
  approach: text,
  criteria: list(object({ id: text, text, proof: text })),
  files: list(object({ path: text, action: { enum: ["create", "modify", "delete"] }, why: text, pattern: text }, ["path", "action", "why"])),
  phases: { ...list(object({ title: text, goal: text, files: list(text), done: text })), minItems: 1 },
  decisions: list(
    object({
      topic: text,
      question: text,
      choice: text,
      alternative: text,
      why: text,
      confidence: { enum: ["high", "medium", "low"] },
      reversible: { type: "boolean" },
    }),
  ),
  risks: list(text),
});

const options = {
  agentType: "factory:planner",
  ...(args.model && { model: args.model }),
  ...(args.effort && { effort: args.effort }),
};
const inputs = `WORKDIR: ${args.workdir}

TASK:
${args.task}

PROJECT_RULES:
${args.projectRules || "ninguna"}`;

phase("Planes");
const answers = await parallel(
  Object.entries(ANGLES).map(([angle, description]) => () =>
    agent(`MODE: draft\nANGLE: ${description}\n\n${inputs}`, { ...options, schema: PLAN, label: angle, phase: "Planes" }).then(
      (plan) => plan && { angle, plan },
    ),
  ),
);
const drafts = answers.filter(Boolean);
if (drafts.length < answers.length) log(`${answers.length - drafts.length} de ${answers.length} planes no han llegado`);
if (drafts.length === 0) return { plan: null, reason: "ningún agente ha devuelto un plan" };
if (drafts.length === 1) return { plan: drafts[0].plan, alternatives: [], drafts: 1 };

phase("Elección");
const choice = await agent(`MODE: choose\n\n${inputs}\n\nPLANS:\n${JSON.stringify(drafts, null, 2)}`, {
  ...options,
  schema: object({ plan: PLAN, alternatives: list(object({ angle: text, why: text })) }),
  label: "elegir",
  phase: "Elección",
});
if (!choice) return { plan: null, reason: "no se ha podido elegir entre los planes" };
return { ...choice, drafts: drafts.length };
