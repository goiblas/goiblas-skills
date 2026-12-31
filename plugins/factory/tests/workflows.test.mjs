// Runs the workflow scripts with made-up agents: what matters here is when they stop.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const AsyncFunction = (async () => {}).constructor;

async function runWorkflow(name, args, answer) {
  const source = readFileSync(new URL(`../workflows/${name}.js`, import.meta.url), "utf8");
  const calls = [];
  const agent = async (prompt, options) => {
    // Longer schemas stop the agent from starting in auto mode.
    assert.ok(JSON.stringify(options.schema).length < 4096, `${options.label}: schema too long`);
    calls.push({ prompt, ...options, type: options.agentType.replace("factory:", "") });
    return structuredClone(await answer(calls.at(-1), calls));
  };
  const parallel = (tasks) => Promise.all(tasks.map((task) => task().catch(() => null)));
  const body = new AsyncFunction("args", "agent", "parallel", "phase", "log", source.replace("export const meta", "const meta"));
  const result = await body(args, agent, parallel, () => {}, () => {});
  return { result, calls, count: (type) => calls.filter((call) => call.type === type).length };
}

const plan = { summary: "s", files: [], phases: [{ title: "Una" }], decisions: [] };
const input = (changes = {}) => ({ workdir: "/w", baseSha: "abc", task: "t", plan, checks: {}, persistent: true, ...changes });
const built = { status: "done", blocker: "", checks: [], decisions: [], dependencies: [], outsidePlan: [], tests: [], unchecked: [] };
const proven = { text: "AC", evidence: "test", proof: "a.test.ts" };
const reviewed = (findings = [], criteria = [proven]) => ({ findings, criteria, doubts: [] });
const bug = (title, severity = "important") => ({ title, severity, category: "bug", where: "a.ts:1", scenario: "", proof: "", fix: "" });
const ids = (prompt) => [...new Set([...prompt.matchAll(/"id": "(F\d+)"/g)].map((match) => match[1]))];
const isRecheck = (call) => call.prompt.includes("MODE: recheck");

/** Agents that build and fix without trouble. `overrides` replaces the ones a test is about. */
const team = (overrides = {}) => (call, calls) => {
  if (call.type === "builder") return overrides.builder?.(call) ?? built;
  if (call.type === "fixer") return overrides.fixer?.(call) ?? { results: [], checks: [] };
  if (isRecheck(call)) {
    const status = overrides.recheck?.(call) ?? "fixed";
    return { results: ids(call.prompt).map((id) => ({ id, status, note: "" })), newFindings: [] };
  }
  const nth = calls.filter((item) => item.type === "reviewer" && !isRecheck(item)).length;
  return overrides.review?.(nth) ?? reviewed();
};

test("one review that finds nothing is enough", async () => {
  const { result, count } = await runWorkflow("build", input(), team());
  assert.equal(result.stop, "clean");
  assert.equal(count("reviewer"), 1);
  assert.equal(count("fixer"), 0);
});

test("after a fix it looks again from scratch", async () => {
  const { result } = await runWorkflow("build", input(), team({ review: (nth) => reviewed(nth === 1 ? [bug("Roto")] : []) }));
  assert.equal(result.stop, "clean");
  assert.deepEqual(result.rounds, [
    { opened: 1, fixed: 1, discarded: 0, stillOpen: 0 },
    { opened: 0, fixed: 0, discarded: 0, stillOpen: 0 },
  ]);
  assert.equal(result.findings[0].status, "fixed");
});

test("stops when two rounds of fixes in a row change nothing", async () => {
  const { result } = await runWorkflow("build", input(), team({ review: () => reviewed([bug("Roto")]), recheck: () => "open" }));
  assert.equal(result.stop, "stuck");
  assert.equal(result.rounds.length, 2);
  assert.equal(result.findings[0].status, "open");
});

test("never goes over the maximum, 20 by default when nobody is there", async () => {
  const always = team({ review: (nth) => reviewed([bug(`Fallo ${nth}`)]) });
  assert.equal((await runWorkflow("build", input(), always)).result.rounds.length, 20);
  assert.equal((await runWorkflow("build", input({ persistent: false }), always)).result.rounds.length, 3);
  const { result } = await runWorkflow("build", input({ maxRounds: 4 }), always);
  assert.equal(result.stop, "max-rounds");
  assert.equal(result.rounds.length, 4);
});

test("minor findings are noted, not fixed", async () => {
  const { result, count } = await runWorkflow("build", input(), team({ review: () => reviewed([bug("Detalle", "minor")]) }));
  assert.equal(result.stop, "clean");
  assert.equal(count("fixer"), 0);
  assert.equal(result.findings[0].status, "open");
});

test("a discarded finding is not opened again", async () => {
  const { result, calls } = await runWorkflow(
    "build",
    input(),
    team({ review: () => reviewed([bug("Falso")]), recheck: () => "discarded" }),
  );
  assert.equal(result.stop, "clean");
  assert.equal(result.findings.length, 1);
  assert.match(calls.at(-1).prompt, /DISCARDED:[\s\S]*Falso/);
});

test("a finding that comes back is opened again", async () => {
  const { result } = await runWorkflow("build", input(), team({ review: (nth) => reviewed(nth < 3 ? [bug("Vuelve")] : []) }));
  assert.equal(result.stop, "clean");
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].rounds, 2);
});

test("asks once for a missing proof and then leaves it to the user", async () => {
  const unproven = { text: "El pago llega", evidence: "none", proof: "" };
  const { result, count } = await runWorkflow(
    "build",
    input(),
    team({ review: () => reviewed([], [unproven]), recheck: () => "open" }),
  );
  assert.equal(result.stop, "clean");
  assert.equal(count("fixer"), 1);
  assert.equal(result.criteria[0].evidence, "none");
});

const unproven = { text: "El pago llega", evidence: "none", proof: "" };
const proves = () => ({ results: [{ id: "F1", result: "fixed", note: "node pay.mjs imprime ok" }], checks: [] });

test("a proof that leaves no test reaches the next reviewer, so it can be repeated", async () => {
  const { result, calls } = await runWorkflow(
    "build",
    input(),
    team({ review: (nth) => reviewed([], [nth === 1 ? unproven : proven]), fixer: proves }),
  );
  assert.equal(result.stop, "clean");
  assert.match(calls.at(-1).prompt, /PROOFS:[\s\S]*node pay\.mjs imprime ok/);
});

test("a proof that nobody can repeat is not asked for in every round", async () => {
  const { result, count } = await runWorkflow("build", input(), team({ review: () => reviewed([], [unproven]), fixer: proves }));
  assert.equal(result.stop, "clean");
  assert.equal(count("fixer"), 1);
  assert.equal(result.criteria[0].evidence, "none");
});

test("tells which tests stay and what nobody could check, from every phase", async () => {
  const phases = [{ title: "Una" }, { title: "Dos" }];
  let nth = 0;
  const builder = () => ({ ...built, tests: [`test ${++nth}`], unchecked: [`hueco ${nth}`] });
  const { result } = await runWorkflow("build", input({ plan: { ...plan, phases } }), team({ builder }));
  assert.deepEqual([result.tests, result.unchecked], [["test 1", "test 2"], ["hueco 1", "hueco 2"]]);
});

test("what is only visible is left for the review of the PR", async () => {
  const visual = { text: "Se ve en móvil", evidence: "visual", proof: "" };
  const { result, count } = await runWorkflow("build", input(), team({ review: () => reviewed([], [visual]) }));
  assert.equal(result.stop, "clean");
  assert.equal(count("fixer"), 0);
  assert.equal(result.criteria[0].evidence, "visual");
});

test("a lost agent never looks like a clean result", async () => {
  for (const lost of ["builder", "reviewer", "fixer"]) {
    const agents = team({ review: () => reviewed([bug("Roto")]) });
    const { result } = await runWorkflow("build", input(), (call, calls) => (call.type === lost ? null : agents(call, calls)));
    assert.equal(result.stop, "blocked", lost);
    assert.ok(result.reason);
  }
});

test("a blocked phase stops the ones after it", async () => {
  const phases = [{ title: "Una" }, { title: "Dos" }];
  const { result, calls } = await runWorkflow(
    "build",
    input({ plan: { ...plan, phases } }),
    team({ builder: () => ({ ...built, status: "blocked", blocker: "Falta la API" }) }),
  );
  assert.equal(result.reason, "Falta la API");
  assert.equal(calls.length, 1);
});

test("never shows the plan to a reviewer", async () => {
  const { calls } = await runWorkflow("build", input({ plan: { ...plan, summary: "PLAN-SECRETO" } }), team());
  assert.ok(calls.filter((call) => call.type === "reviewer").every((call) => !call.prompt.includes("PLAN-SECRETO")));
});

test("another builder writes and fixes, but never reviews", async () => {
  const review = (nth) => reviewed(nth === 1 ? [bug("Roto")] : []);
  const { calls } = await runWorkflow("build", input({ effort: "low", builder: { model: "sonnet", effort: "high" } }), team({ review }));
  for (const { type, model, effort } of calls) {
    assert.deepEqual([model, effort], type === "reviewer" ? [undefined, "low"] : ["sonnet", "high"], type);
  }
  const usual = await runWorkflow("build", input({ builder: null }), team({ review }));
  assert.ok(usual.calls.every((call) => !("model" in call) && !("effort" in call)));
});

test("plan-options chooses between the plans that arrive", async () => {
  const args = { workdir: "/w", task: "t", model: "opus" };
  const all = await runWorkflow("plan-options", args, (call) =>
    call.prompt.includes("MODE: choose") ? { plan, alternatives: [] } : plan,
  );
  assert.equal(all.result.drafts, 3);
  assert.ok(all.calls.every((call) => call.model === "opus"));

  const one = await runWorkflow("plan-options", args, (call) => (call.label === "simple" ? plan : null));
  assert.equal(one.result.drafts, 1);
  assert.equal(one.calls.length, 3);
  assert.equal((await runWorkflow("plan-options", args, () => null)).result.plan, null);
});

test("a decision is listed once, and the reviewer only gets its label", async () => {
  const decision = { topic: "rounding", question: "¿Cómo?", choice: "abajo", alternative: "arriba", why: "", confidence: "low", reversible: true };
  const { result, calls } = await runWorkflow(
    "build",
    input({ plan: { ...plan, decisions: [decision] } }),
    team({ builder: () => ({ ...built, decisions: [decision] }), review: () => ({ ...reviewed(), doubts: [decision] }) }),
  );
  assert.equal(result.decisions.length, 1);
  const { prompt } = calls.find((call) => call.type === "reviewer");
  assert.match(prompt, /rounding/);
  assert.doesNotMatch(prompt, /abajo/);
});
