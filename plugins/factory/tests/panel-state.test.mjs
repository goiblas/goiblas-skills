import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts", import.meta.url));
const SESSION = "11111111-2222-3333-4444-555555555555";
let home;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "factory-panel-"));
});

const run = (script, args, input = "") =>
  spawnSync(process.execPath, [join(scripts, script), ...args], {
    encoding: "utf8",
    input,
    env: { ...process.env, FACTORY_HOME: home, CLAUDE_CONFIG_DIR: join(home, "claude"), NODE_NO_WARNINGS: "1" },
  });
const file = () => join(home, "panels", `${SESSION}.json`);
const panel = () => JSON.parse(readFileSync(file(), "utf8"));
const set = (data) => run("panel.mjs", ["set", "--session", SESSION], JSON.stringify(data));
const record = (type, data = {}, ...args) => {
  const result = run("event.mjs", ["record", type, "--session", SESSION, "--data", JSON.stringify(data), ...args]);
  assert.equal(result.status, 0, result.stderr);
};
const labels = () => panel().links.map((link) => link.label);

test("the notices about what is missing or was added do not outlive the review", () => {
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  const path = join(home, "run.json");
  const base = { repo: "acme/app", task: 42, title: "Cupones", route: "quick", mode: "interactive", stop: "clean", summary: "Listo", criteria: [{ text: "Se aplica", evidence: "none" }] };
  const body = (undeclared) => {
    writeFileSync(path, JSON.stringify({ ...base, undeclared }));
    const result = run("implement.mjs", ["body", "--file", path, "--out", join(home, "pr.md"), "--session", SESSION]);
    assert.equal(result.status, 0, result.stderr);
  };
  const missing = { kind: "missing", text: "Reintentar el envío" };
  const extra = { kind: "extra", text: "Botón de exportar" };
  record("implement.finished", { stop: "clean", missing: 1 });
  assert.match(panel().last.text, /pendientes/); // never "it does what was asked" over a list of what is missing
  body([missing, extra]);
  assert.deepEqual([panel().missing, panel().extra], [["Reintentar el envío"], ["Botón de exportar"]]);

  // The review takes the button away: writing the description again is enough.
  body([missing]);
  assert.deepEqual([panel().missing, panel().extra], [["Reintentar el envío"], []]);
  assert.doesNotMatch(readFileSync(join(home, "pr.md"), "utf8"), /exportar|Hecho sin pedirlo/);

  record("review.decided", { pr: 7, outcome: "confirm", dryRun: true }, "--project", "acme/app");
  assert.equal(panel().missing.length, 1);
  record("review.decided", { pr: 7, outcome: "confirm" }, "--project", "acme/app");
  assert.deepEqual(panel().missing, []);
});

test("the events alone say where the task is, from the start to the closing", () => {
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  assert.equal(panel().phase, "Implementando");
  assert.deepEqual(labels(), ["Issue #42"]);
  set({ title: "Cupones", plan: ["Uno", "Dos"], decisions: [{ text: "Por línea", doubtful: true }] });
  assert.equal(panel().at, 1);
  run("panel.mjs", ["at", "2", "--session", SESSION]);
  assert.equal(panel().at, 2);

  set({ needs: ["Pruébalo"] });
  record("implement.finished", { stop: "clean" });
  assert.deepEqual(panel().needs, ["Pruébalo"]);

  // The review goes on in the same panel.
  record("review.started", { pr: 7 }, "--project", "acme/app", "--task", "42");
  assert.equal(panel().title, "Cupones");
  assert.deepEqual(panel().needs, []);
  assert.deepEqual(labels(), ["Issue #42", "PR #7"]);
  record("review.round", { pr: 7, round: 2, opened: 3, fixed: 2, stillOpen: 1 });
  assert.equal(panel().round, 2);
  assert.equal(panel().maxRounds, 10);
  record("run.interrupted", { cause: "rate-limit" });
  assert.match(panel().last.text, /límite de uso/);
  record("review.closed", { pr: 7 });
  assert.equal(panel().done, true);
  assert.equal(panel().decisions.length, 1);
});

test("another task starts clean, and a task being created opens nothing", () => {
  record("task.started", { source: "argument" });
  assert.equal(existsSync(file()), false);
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  set({ title: "Cupones", plan: ["Uno"] });
  record("review.started", { pr: 9 }, "--project", "acme/app", "--task", "50");
  assert.equal(panel().title, undefined);
  assert.equal(panel().plan, undefined);
  assert.deepEqual(labels(), ["Issue #50", "PR #9"]);
});

test("the whole plan keeps its lines, and its steps mean that it is being built", () => {
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  record("implement.routed", {}, "--route", "normal");
  set({ planText: "## Qué cambia\r\n\r\n- Uno\u001b[31m\n\t- Dos" });
  assert.equal(panel().planText, "## Qué cambia\n\n- Uno [31m\n\t- Dos");
  assert.equal(panel().step, "planificando");
  set({ plan: ["Uno"] });
  assert.equal(panel().step, "construyendo");
  assert.match(panel().planText, /Qué cambia/);
  record("implement.started", {}, "--project", "acme/app", "--task", "43");
  assert.equal(panel().planText, undefined);
});

test("it is private, cuts long texts and says what is wrong", () => {
  assert.equal(set({ title: `a\n${"x".repeat(900)}` }).status, 0);
  assert.equal(panel().title.length, 240);
  assert.equal(panel().title.includes("\n"), false);
  assert.equal(statSync(file()).mode & 0o777, 0o600);
  for (const [data, message] of [
    [{ titel: "x" }, /Unknown key/],
    [{ plan: "x" }, /must be a list/],
    [{ links: [{ label: "x", url: "javascript:alert(1)" }] }, /http url/],
    [{ decisions: ["x"] }, /needs text/],
  ]) {
    const result = set(data);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
  assert.equal(run("panel.mjs", ["set", "--session", "../../x"], "{}").status, 1);
});

test("a panel that cannot be written does not lose the event", () => {
  record("implement.started");
  const broken = spawnSync("sh", ["-c", `rm -r "$1/panels" && touch "$1/panels"`, "sh", home]);
  assert.equal(broken.status, 0);
  record("implement.finished", { stop: "clean" });
  assert.match(run("event.mjs", ["list"]).stdout, /implement\.finished/);
});

/** Runs `panel.mjs links` with a GitHub that answers this. Not run(): its own server has to keep answering. */
function links({ deployments = [], statuses = {}, isOffline = false } = {}) {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const body = `const path = process.argv[3];
    if (${isOffline}) process.exit(1);
    const statuses = ${JSON.stringify(statuses)};
    const id = path.match(/deployments\\/(\\d+)\\/statuses/)?.[1];
    console.log(JSON.stringify(id ? statuses[id] ?? [] : path.includes("/pulls/7") ? { head: { sha: "abc" } } : path.includes("sha=abc") ? ${JSON.stringify(deployments)} : []));`;
  writeFileSync(join(bin, "gh"), `#!${process.execPath}\n${body}`, { mode: 0o755 });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(scripts, "panel.mjs"), "links", "--session", SESSION], {
      env: { ...process.env, FACTORY_HOME: home, PATH: bin + delimiter + process.env.PATH, NODE_NO_WARNINGS: "1" },
    });
    child.on("close", resolve);
  });
}
const deployment = (id, environment, minute) => ({ id, environment, production_environment: false, created_at: `2026-01-01T10:0${minute}:00Z` });
const success = (url) => ({ state: "success", environment_url: url });

test("finds the preview of the PR, and only the newest that worked", async () => {
  record("review.started", { pr: 7 }, "--project", "acme/app", "--task", "42");
  const deployments = [deployment(1, "Preview", 1), deployment(2, "Preview", 2), deployment(3, "Preview", 3), deployment(4, "Production", 4)];
  const statuses = {
    1: [success("https://old.example.com")],
    2: [{ state: "inactive", environment_url: "https://new.example.com" }, success("https://new.example.com")],
    3: [{ state: "pending" }],
    4: [success("https://example.com")],
  };
  assert.equal(await links({ deployments, statuses }), 0);
  assert.deepEqual(panel().previews, [{ label: "Versión de prueba", url: "https://new.example.com" }]);

  await links({ isOffline: true });
  assert.equal(panel().previews.length, 1);

  await links({ deployments: [deployment(5, "Preview – web", 1), deployment(6, "Preview – docs", 2)], statuses: { 5: [success("https://web.example.com")], 6: [success("https://docs.example.com")] } });
  assert.deepEqual(panel().previews.map((link) => link.label), ["Versión de prueba (Preview – docs)", "Versión de prueba (Preview – web)"]);

  await links(); // a new commit, still without a deployment
  assert.deepEqual(panel().previews, []);
});

test("the local link is there only while the app answers, and goes with the PR", async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://localhost:${server.address().port}/cart`;
  record("implement.started", {}, "--project", "acme/app", "--task", "42");
  assert.equal(set({ local: url }).status, 0);
  assert.equal(panel().isLocalUp, true);
  await links();
  assert.equal(panel().isLocalUp, true);

  server.close();
  await once(server, "close");
  await links();
  assert.equal(panel().isLocalUp, false);
  assert.equal(panel().local, url); // it comes back if the app does

  record("review.started", { pr: 7 }, "--project", "acme/app", "--task", "42");
  assert.equal(panel().local, url);
  set({ runnable: true });
  record("review.merged", { pr: 7 });
  assert.equal(panel().local, "");
  assert.equal(panel().pr, null);
  assert.equal(panel().runnable, false);
  assert.match(set({ runnable: "yes" }).stderr, /true or false/);
  assert.match(set({ local: "localhost:3000" }).stderr, /http url/);
});

test("the screenshots carry what the panel needs to draw them, and open in the viewer", () => {
  record("review.started", { pr: 7 }, "--project", "acme/app", "--task", "42");
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(390, 16);
  png.writeUInt32BE(844, 20);
  const path = join(home, "cart.png");
  const photo = join(home, "cart.jpg");
  writeFileSync(path, png);
  writeFileSync(photo, "x");
  const result = set({ shots: [{ label: "Carrito", size: "mobile", path }, { label: "Carrito", size: "desktop", path: photo }] });
  assert.equal(result.status, 0, result.stderr);
  const [mobile, desktop] = panel().shots;
  assert.deepEqual([mobile.size, mobile.width, mobile.height, mobile.bytes], ["Móvil", 390, 844, 24]);
  assert.deepEqual([desktop.size, desktop.width], ["Escritorio", undefined]);

  for (const [shot, message] of [
    [{ label: "x", size: "watch", path }, /mobile, tablet, desktop/],
    [{ label: "x", size: "mobile", path: "cart.png" }, /absolute path/],
    [{ label: "x", size: "mobile", path: join(home, "none.png") }, /does not exist/],
    [{ label: "x", size: "mobile", path: "/etc/hosts" }, /an image/],
  ]) assert.match(set({ shots: [shot] }).stderr, message);

  const opener = join(home, "opener");
  writeFileSync(opener, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(join(home, "opened"))}, process.argv.slice(2).join());`, { mode: 0o755 });
  process.env.FACTORY_OPENER = opener;
  try {
    assert.equal(run("panel.mjs", ["open", "2", "--session", SESSION]).status, 0);
    assert.equal(readFileSync(join(home, "opened"), "utf8"), photo);
    assert.match(run("panel.mjs", ["open", "3", "--session", SESSION]).stderr, /no longer there/);
  } finally {
    delete process.env.FACTORY_OPENER;
  }

  record("review.round", { pr: 7, round: 1, fixed: 1, stillOpen: 0 });
  assert.equal(panel().shots.length, 2);
  record("implement.started", {}, "--project", "acme/app", "--task", "43");
  assert.equal(panel().shots, undefined);
});
