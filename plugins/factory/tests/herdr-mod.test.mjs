// The «Te esperan» block of the Herdr app: what it lists, and how it gets in and out of a layout.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ageText, recentFolders, waiting } from "../herdr/factory-waiting/list.js";
import { addBlock, removeBlock } from "../scripts/lib/herdr-mod.mjs";

const now = Date.parse("2026-01-10T12:00:00.000Z");
const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
const task = (issue, state, changes = {}) => ({ issue, title: `Tarea ${issue}`, state, reason: "motivo", pane: `t${issue}`, settledAt: ago(30), ...changes });
const batch = (tasks, changes = {}) => ({ repo: "acme/app", createdAt: ago(300), seenAt: ago(1), finishedAt: null, tasks, ...changes });
const agent = (address, status, changes = {}) => ({ address, status, space_name: `espacio ${address}`, since: now - 60_000, ...changes });
const titles = (input) => waiting({ agents: [], now, ...input }).map((row) => row.title);

test("lists what waits in every project, the longest first", () => {
  const batches = [
    batch([task(1, "running"), task(2, "waiting", { pr: 12 }), task(3, "queued"), task(4, "merged")]),
    batch([task(5, "failed", { settledAt: ago(90) })], { repo: "acme/web" }),
  ];
  const agents = [agent("t2", "idle"), agent("t5", "done"), agent("t1", "working")];
  const rows = waiting({ batches, agents, now });
  assert.deepEqual(rows.map((row) => [row.title, row.project, row.failed, row.terminal, row.pr?.url]), [
    ["#5 Tarea 5", "web", true, "t5", undefined],
    ["#2 Tarea 2", "app", false, "t2", "https://github.com/acme/app/pull/12"],
  ]);
});

test("leaves out what no longer needs the user", () => {
  const one = (changes, more) => titles({ batches: [batch([task(2, "waiting", changes)], more)], agents: [agent("t2", "idle")] });
  assert.deepEqual(one({}), ["#2 Tarea 2"]);
  assert.deepEqual(one({}, { finishedAt: ago(8 * 24 * 60) }), []);
  assert.deepEqual(titles({ batches: [batch([task(2, "waiting")])], agents: [agent("t2", "working")] }), [], "just answered");
  assert.deepEqual(titles({ batches: [batch([task(2, "waiting")])] }), [], "no session and no PR: nowhere to go");
  assert.deepEqual(titles({ batches: [batch([task(2, "waiting", { pr: 1 })])] }), ["#2 Tarea 2"], "the PR is still there");
  const again = batch([task(2, "running", { pane: "t9" })], { createdAt: ago(10) });
  assert.deepEqual(titles({ batches: [again, batch([task(2, "waiting", { pr: 1 })])] }), [], "it is being done again in another queue");
  const [row] = waiting({ batches: [batch([task(2, "waiting", { pr: 1 })])], agents: [], now });
  assert.deepEqual(titles({ batches: [batch([task(2, "waiting", { pr: 1 })])], hidden: [row.key] }), []);
});

test("a session outside the queues that asks something is there too, once", () => {
  const agents = [agent("t2", "blocked"), agent("t7", "blocked"), agent("t8", "done")];
  assert.deepEqual(titles({ batches: [batch([task(2, "waiting")])], agents }), ["#2 Tarea 2", "espacio t7"]);
});

test("says when the queue has stopped looking", () => {
  const stale = (seenAt) => waiting({ batches: [batch([task(2, "waiting", { pr: 1 })], { seenAt })], agents: [], now })[0].stale;
  assert.deepEqual([stale(ago(2)), stale(ago(60))], [false, true]);
});

test("reads only recent queues", () => {
  assert.deepEqual(recentFolders(["20260109-0900-ab12", "20251220-0900-ab12", ".DS_Store"], now), ["20260109-0900-ab12"]);
  assert.deepEqual([ageText(5 * 60_000), ageText(130 * 60_000), ageText(50 * 3_600_000)], ["5 min", "2 h", "2 d"]);
});

const main = () => ({
  id: "root",
  type: "row",
  children: [{ id: "sidebar", type: "column", children: [{ id: "lists", type: "column", children: [{ id: "spaces", type: "block" }, { id: "agents", type: "block" }] }] }, { id: "work", type: "column", children: [{ id: "main", type: "block" }] }],
});
const lists = (layout) => layout.children[0].children[0].children.map(({ id }) => id);

test("the block goes over the agents, once, and comes out clean", () => {
  const layout = main();
  assert.equal(addBlock(layout), true);
  assert.equal(addBlock(layout), true);
  assert.deepEqual(lists(layout), ["spaces", "factory-waiting", "agents"]);
  assert.equal(removeBlock(layout), true);
  assert.deepEqual(layout, main());
  assert.equal(addBlock({ id: "root", type: "column", children: [{ id: "main", type: "block" }] }), false);
});

test("installs in a copy of the main layout, updates the mod and takes it away", () => {
  const home = mkdtempSync(join(tmpdir(), "factory-mod-"));
  const herdr = join(home, "herdr");
  const bin = join(home, "bin");
  for (const folder of [bin, join(herdr, "mods"), join(herdr, "layouts")]) mkdirSync(folder, { recursive: true });
  const shown = join(home, "shown");
  const show = (name) => writeFileSync(shown, name);
  show("main");
  writeFileSync(join(herdr, "layouts", "main.json"), JSON.stringify(main()));
  writeFileSync(
    join(bin, "herdr-app"),
    `#!${process.execPath}
const fs = require("node:fs"); const [verb, command, json] = process.argv.slice(2); const args = JSON.parse(json ?? "{}");
const file = (name) => ${JSON.stringify(join(herdr, "layouts"))} + "/" + name + ".json";
if (command === "layout.clone") { fs.copyFileSync(file(args.name), file(args.as)); fs.writeFileSync(${JSON.stringify(shown)}, args.as); }
if (command === "layout.switch") fs.writeFileSync(${JSON.stringify(shown)}, args.name);
console.log(JSON.stringify(verb === "status" ? { layout: fs.readFileSync(${JSON.stringify(shown)}, "utf8") } : { ok: true }));`,
  );
  chmodSync(join(bin, "herdr-app"), 0o755);
  const env = { ...process.env, HERDR_APP_HOME: herdr, PATH: bin + delimiter + process.env.PATH, NODE_NO_WARNINGS: "1" };
  const sidebar = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/next.mjs", import.meta.url)), "sidebar", ...args], { encoding: "utf8", env });
  const layout = (name) => JSON.parse(readFileSync(join(herdr, "layouts", `${name}.json`), "utf8"));
  const mod = join(herdr, "mods", "factory-waiting", "main.js");

  for (let time = 0; time < 2; time += 1) assert.equal(sidebar().status, 0);
  assert.deepEqual(lists(layout("factory")), ["spaces", "factory-waiting", "agents"]);
  assert.deepEqual(layout("main"), main(), "the one of Herdr is not touched");
  assert.equal(readFileSync(shown, "utf8"), "factory");
  assert.ok(existsSync(mod));

  assert.equal(sidebar("off").status, 0);
  assert.deepEqual(lists(layout("factory")), ["spaces", "agents"]);
  assert.equal(readFileSync(shown, "utf8"), "main");
  assert.equal(existsSync(mod), false);

  writeFileSync(join(herdr, "layouts", "mine.json"), JSON.stringify(main()));
  show("mine");
  assert.match(sidebar().stdout, /"mine"/);
  assert.ok(lists(layout("mine")).includes("factory-waiting"), "the layout of the user, if it is the one in use");
  show("win98");
  assert.match(sidebar().stderr, /no tiene barra lateral/);
});
