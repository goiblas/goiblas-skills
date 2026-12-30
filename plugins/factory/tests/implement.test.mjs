import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { validateEvent } from "../scripts/lib/catalog.mjs";
import { parsePatch } from "../scripts/lib/panel.mjs";
import { findDoubts, panelOf, parseRun, renderBody, runEvents } from "../scripts/lib/run.mjs";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const run = (changes = {}) =>
  parseRun({
    repo: "acme/app",
    task: 42,
    title: "Cupones",
    route: "normal",
    mode: "persistent",
    stop: "clean",
    summary: "El carrito aplica el cupón.",
    criteria: [{ text: "Se aplica", evidence: "test", proof: "cart.test.ts" }],
    ...changes,
  });
const decision = (changes = {}) => ({
  topic: "rounding",
  question: "¿Por línea o por total?",
  choice: "Por línea",
  alternative: "Por total",
  why: "Es lo que hacen las ofertas",
  confidence: "high",
  reversible: true,
  ...changes,
});

const example = () => {
  const doc = readFileSync(new URL("../skills/implement/run-format.md", import.meta.url), "utf8");
  return JSON.parse(doc.match(/```json\n([\s\S]*?)```/)[1]);
};

test("a clean run has no doubts section", () => {
  const body = renderBody(run({ decisions: [decision()] }));
  assert.doesNotMatch(body, /## Dudas/);
  assert.match(body, /## Decisiones\n\n- ¿Por línea o por total\? Por línea\. Es lo que/);
  assert.match(body, /Closes #42/);
});

test("everything uncertain goes to the top of the PR", () => {
  const doubtful = run({
    stop: "stuck",
    reason: "No hay forma de probar el pago.",
    checks: [{ name: "lint", result: "fail" }],
    findings: [
      { title: "Total en blanco", severity: "critical", category: "bug", status: "open" },
      { title: "Un nombre", severity: "minor", category: "bug", status: "open" },
      { title: "Ya no", severity: "critical", category: "bug", status: "fixed" },
    ],
    decisions: [decision({ confidence: "low" }), decision({ topic: "schema", question: "¿Borro la columna?", reversible: false })],
    criteria: [{ text: "El pago llega", evidence: "none" }],
    unchecked: ["Tableta"],
  });
  assert.equal(findDoubts(doubtful).length, 7);
  const body = renderBody(doubtful);
  assert.ok(body.indexOf("## Dudas") < body.indexOf("## Resumen"));
  assert.match(body, /No se arregla revirtiendo/);
  assert.doesNotMatch(body, /Un nombre|Ya no/);
});

test("what only shows on a screen is announced, not reported as a doubt", () => {
  const visual = run({ criteria: [{ text: "Se ve en móvil", evidence: "visual" }] });
  assert.equal(findDoubts(visual).length, 0);
  assert.match(renderBody(visual), /## Falta verlo en pantalla\n\n- Se ve en móvil/);
  assert.equal(runEvents(visual).at(-1).data.criteriaProven, 0);
});

test("what the user already decided is not a doubt", () => {
  assert.equal(findDoubts(run({ decisions: [decision({ confidence: "low", reversible: false, asked: true })] })).length, 0);
});

test("what was not done and what was added are told apart, once each", () => {
  const found = run({
    outsidePlan: ["src/money.ts"],
    decisions: [decision()],
    undeclared: [
      { kind: "missing", topic: "retry", text: "Reintentar el envío" },
      { kind: "extra", topic: "export", text: "Botón de exportar" },
      { kind: "choice", topic: "limit", text: "Un cupón por pedido" },
    ],
  });
  const body = renderBody(found);
  assert.match(body, /## Pedido y sin hacer\n\n- Reintentar el envío\n\n## Dudas\n\n1\. \*\*Decidido sin preguntarte:\*\* Un cupón por pedido\n\n/);
  assert.match(body, /## Hecho sin pedirlo\n\n- Botón de exportar\n\n/);
  for (const { text } of found.undeclared) assert.equal(body.split(text).length, 2, text);
  assert.doesNotMatch(body, /plan|src\/money/i);
  assert.equal(runEvents(found).at(-1).data.undeclared, 3);
  assert.equal(runEvents(found).at(-1).data.missing, 1);

  const panel = panelOf(found);
  assert.deepEqual([panel.missing, panel.extra], [["Reintentar el envío"], ["Botón de exportar"]]);
  assert.deepEqual(panel.decisions[0], { text: "Un cupón por pedido", doubtful: true });
  assert.doesNotThrow(() => parsePatch(panel));

  assert.throws(() => run({ undeclared: [{ kind: "plan", text: "x" }] }), /kind of/);
  assert.throws(() => run({ undeclared: [{ kind: "extra", text: " " }] }), /needs text/);
});

test("with nothing to tell, no section is left empty", () => {
  assert.deepEqual(renderBody(run()).match(/^## .*/gm), ["## Resumen", "## Comprobado"]);
  assert.deepEqual([panelOf(run()).missing, panelOf(run()).extra, panelOf(run()).decisions], [[], [], []]);
});

test("the PR says which tests stay, or why none does", () => {
  const body = renderBody(run({ tests: ["Ninguno nuevo: ya lo cubre `cart.test.ts`"] }));
  assert.match(body, /## Comprobado[\s\S]*- Tests: Ninguno nuevo: ya lo cubre/);
  assert.doesNotMatch(body, /## Dudas/);
  assert.throws(() => run({ tests: [{ name: "cart" }] }), /list of sentences/);
});

test("rejects a run that hides something", () => {
  assert.throws(() => run({ stop: "stuck" }), /reason is required/);
  assert.throws(() => run({ criteria: [] }), /at least one/);
  assert.throws(() => run({ criteria: [{ text: "x", evidence: "test" }] }), /no proof/);
  assert.throws(() => run({ decisions: [decision({ reversible: undefined })] }), /reversible/);
  assert.throws(() => run({ route: "fast" }), /route must be/);
});

test("the documented example produces valid events without any free text", () => {
  const events = runEvents(parseRun(example()));
  for (const { type, data } of events) validateEvent(type, data);
  assert.deepEqual(new Set(events.map((event) => event.type)), new Set([
    "implement.round", "implement.finding", "implement.check", "implement.decision", "implement.finished",
  ]));
  assert.doesNotMatch(JSON.stringify(events), /cupón|redondeo|sin conexión/i);
});

test("the script writes the body, and its events keep the route and mode of the run", async () => {
  const home = mkdtempSync(join(tmpdir(), "factory-"));
  const env = { ...process.env, FACTORY_HOME: home, CLAUDE_CONFIG_DIR: home, NODE_NO_WARNINGS: "1" };
  const node = (script, ...args) => spawnSync(process.execPath, [join(scripts, script), ...args], { encoding: "utf8", env });
  const file = join(home, "run.json");
  writeFileSync(file, JSON.stringify(example()));

  const body = node("implement.mjs", "body", "--file", file, "--out", join(home, "pr.md"));
  assert.equal(body.stdout.trim(), "Doubts: 3");
  assert.match(readFileSync(join(home, "pr.md"), "utf8"), /## Dudas/);

  const session = ["--session", "s1"];
  node("event.mjs", "record", "implement.started", ...session, "--project", "acme/app", "--task", "42", "--mode", "persistent");
  node("event.mjs", "record", "implement.routed", ...session, "--route", "normal");
  assert.equal(node("implement.mjs", "finish", "--file", file, ...session).status, 0);
  node("event.mjs", "record", "implement.corrected", ...session, "--data", '{"correction":"decision","topic":"rounding"}');
  assert.match(node("event.mjs", "record", "implement.routed", ...session, "--route", "fast").stderr, /Unknown route/);

  const sqlite = await import("node:sqlite");
  const rows = new (sqlite.Database ?? sqlite.DatabaseSync)(join(home, "events.db"))
    .prepare("SELECT * FROM events ORDER BY id")
    .all();
  assert.equal(new Set(rows.map((row) => row.run_id)).size, 1);
  const last = rows.at(-1);
  assert.deepEqual([last.type, last.route, last.mode, last.task], ["implement.corrected", "normal", "persistent", 42]);
});
