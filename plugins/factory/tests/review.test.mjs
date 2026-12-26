import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { renderComment } from "../scripts/lib/comment.mjs";
import { canMergeWithConfirmation, decide, validateReview } from "../scripts/lib/decision.mjs";

const script = fileURLToPath(new URL("../scripts/review.mjs", import.meta.url));

const review = (changes = {}) => ({
  pr: 7,
  repo: "acme/app",
  task: 3,
  taskType: "feature",
  headSha: "abc",
  summary: "Añade el cupón al carrito.",
  rounds: 1,
  hasCi: true,
  stuck: false,
  reversible: true,
  localChecks: { lint: "pass", test: "pass" },
  ui: { changed: true, viewports: ["mobile", "tablet", "desktop"] },
  criteria: [{ text: "El cupón se aplica", evidence: "test", proof: "cart.test.ts" }],
  findings: [],
  points: [],
  ...changes,
});
const pull = (changes = {}) => ({
  state: "OPEN",
  isDraft: false,
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "",
  headSha: "abc",
  behindBy: 0,
  isExternal: false,
  checks: [{ name: "test", bucket: "pass" }],
  ...changes,
});
const point = (changes = {}) => ({
  title: "Resumen en móvil",
  needs: "look",
  reason: "taste",
  where: "/carrito en móvil",
  question: "¿Te vale que tape el último producto?",
  recommendation: "Dejar margen abajo",
  ...changes,
});
const finding = (changes = {}) => ({
  id: "F1",
  title: "El total sale en blanco",
  severity: "critical",
  category: "bug",
  status: "open",
  ...changes,
});
const outcome = (r, p) => decide(review(r), pull(p)).outcome;

test("merges only when nothing is left", () => {
  assert.equal(outcome(), "merge");
  assert.equal(outcome({ findings: [finding({ severity: "minor" }), finding({ status: "fixed" })] }), "merge");
});

test("broken things go back to be fixed before asking anyone", () => {
  assert.equal(outcome({ findings: [finding()], points: [point()] }), "fix");
  assert.equal(outcome({}, { checks: [{ name: "test", bucket: "fail" }] }), "fix");
  assert.equal(outcome({ localChecks: { test: "fail" } }), "fix");
});

test("waits, updates or reviews again according to the state of the PR", () => {
  assert.equal(outcome({}, { checks: [{ name: "test", bucket: "pending" }] }), "wait");
  assert.equal(outcome({}, { checks: [] }), "wait");
  assert.equal(outcome({}, { behindBy: 2 }), "update");
  assert.equal(outcome({}, { headSha: "new" }), "review-again");
  assert.equal(outcome({}, { state: "CLOSED" }), "stop");
});

test("asks a person to look at what is not proven", () => {
  assert.equal(outcome({ points: [point()] }), "human-review");
  assert.equal(outcome({ ui: { changed: true, viewports: ["desktop"] } }), "human-review");
  assert.equal(outcome({ criteria: [{ text: "x", evidence: "none" }] }), "human-review");
});

test("asks for a decision when everything works but the call is the user's", () => {
  assert.equal(outcome({ points: [point({ needs: "decision", reason: "unrequested" })] }), "confirm");
  assert.equal(outcome({ reversible: false }), "confirm");
  assert.equal(outcome({ taskType: "iterative" }), "confirm");
  assert.equal(outcome({ criteria: [] }), "confirm");
  assert.equal(outcome({ findings: [finding()], stuck: true }), "confirm");
  assert.equal(outcome({ stuck: true }, { checks: [{ name: "test", bucket: "fail" }] }), "confirm");
  assert.equal(outcome({}, { isExternal: true }), "confirm");
});

test("without CI, local checks have to have passed", () => {
  assert.equal(outcome({ hasCi: false }, { checks: [] }), "merge");
  assert.equal(outcome({ hasCi: false, localChecks: { test: "not-run" } }, { checks: [] }), "confirm");
  assert.equal(outcome({ hasCi: false, localChecks: { test: "none" } }, { checks: [] }), "confirm");
});

test("a yes from the user waives questions, never broken checks", () => {
  assert.equal(canMergeWithConfirmation(decide(review({ points: [point()] }), pull())), true);
  assert.equal(canMergeWithConfirmation(decide(review(), pull({ mergeable: "CONFLICTING" }))), false);
  assert.equal(canMergeWithConfirmation(decide(review({ findings: [finding()] }), pull())), false);
});

test("lists every problem of an invalid review", () => {
  assert.throws(
    () => validateReview(review({ headSha: "", points: [point({ question: "" })], criteria: [{ text: "x", evidence: "read" }] })),
    /headSha[\s\S]*criteria\[0\]\.evidence[\s\S]*points\[0\]\.question/,
  );
});

test("the comment says what to look at and what not to", () => {
  const r = review({ points: [point({ media: [{ path: "/tmp/a b.png", label: "Después" }] })] });
  const text = renderComment(r, decide(r, pull()));
  assert.match(text, /Necesito que mires 1 cosa\n/);
  assert.match(text, /\n\n!\[Después\]\(<\/tmp\/a b\.png>\)/);
  assert.match(text, /no hace falta que lo mires[\s\S]*El cupón se aplica/);
  assert.doesNotMatch(text, /También impide/);
});

function setup(r, state = {}) {
  const home = mkdtempSync(join(tmpdir(), "factory-review-"));
  writeFileSync(
    join(home, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const state = JSON.parse(process.env.GH_STATE);
const command = args.slice(0, 2).join(" ");
const input = args.includes("--body-file") ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(process.env.GH_LOG, JSON.stringify({ command, args, input }) + "\\n");
if (command === "pr view") {
  const merged = fs.readFileSync(process.env.GH_LOG, "utf8").includes('"pr merge"');
  console.log(JSON.stringify({ state: merged ? "MERGED" : "OPEN", isDraft: false, mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN", reviewDecision: "", headRefOid: "abc", baseRefName: "main",
    isCrossRepository: false, author: { login: "me" }, url: "https://github.com/acme/app/pull/7" }));
} else if (command === "pr checks") {
  console.log(JSON.stringify([{ name: "test", bucket: state.ci ?? "pass" }]));
  if (state.ci) process.exit(1);
} else if (command === "api user") console.log("me");
else if (args[0] === "api") console.log("0");
else if (command === "repo view") console.log(JSON.stringify({ squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false }));
else if (command === "pr comment") {
  if (state.oldGh && args.includes("--attach")) { console.error("unknown flag: --attach"); process.exit(1); }
  console.log("https://github.com/acme/app/pull/7#issuecomment-1");
}
`,
  );
  chmodSync(join(home, "gh"), 0o755);
  const file = join(home, "review.json");
  writeFileSync(file, JSON.stringify(r));
  const log = join(home, "gh.log");
  return {
    home,
    run: (...args) =>
      spawnSync(process.execPath, [script, ...args, "--file", file, "--session", "s1"], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: home + delimiter + process.env.PATH,
          GH_LOG: log,
          GH_STATE: JSON.stringify(state),
          FACTORY_HOME: join(home, "data"),
          CLAUDE_CONFIG_DIR: join(home, "claude"),
          NODE_NO_WARNINGS: "1",
        },
      }),
    calls: (command) =>
      (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(JSON.parse) : []).filter((call) => call.command === command),
    events: async () => {
      const sqlite = await import("node:sqlite");
      const db = new (sqlite.Database ?? sqlite.DatabaseSync)(join(home, "data", "events.db"));
      return db.prepare("SELECT type, task, data FROM events ORDER BY id").all().map((row) => ({ ...row, data: JSON.parse(row.data) }));
    },
  };
}

test("merge pins the reviewed commit, posts the summary and records it", async () => {
  const { run, calls, events } = setup(review({ findings: [finding({ status: "fixed", rounds: 2 })] }));
  const result = run("merge");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls("pr merge")[0].args.slice(-3), ["--squash", "--match-head-commit", "abc"]);
  assert.match(calls("pr comment")[0].input, /Revisada y fusionada/);
  const recorded = await events();
  assert.deepEqual(recorded.map((event) => event.type), ["review.finding", "review.decided", "review.merged"]);
  assert.equal(recorded[1].task, 3);
  assert.equal(recorded[2].data.confirmed, false);
});

test("refuses to merge what needs the user, unless confirmed", () => {
  const { run, calls } = setup(review({ points: [point()] }));
  assert.equal(run("merge").status, 2);
  assert.equal(calls("pr merge").length, 0);
  assert.equal(run("merge", "--confirmed").status, 0);
  assert.equal(calls("pr merge").length, 1);
});

test("a red CI is never merged, not even confirmed", () => {
  const { run, calls } = setup(review(), { ci: "fail" });
  assert.equal(run("merge", "--confirmed").status, 2);
  assert.equal(calls("pr merge").length, 0);
});

test("publishes the question without media when gh cannot attach it", () => {
  const media = fileURLToPath(import.meta.url);
  const { run, calls } = setup(review({ points: [point({ media: [{ path: media, label: "Antes" }] })] }), { oldGh: true });
  const result = run("publish");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /media not uploaded/);
  const [withMedia, without] = calls("pr comment");
  assert.ok(withMedia.args.includes("--attach"));
  assert.match(without.input, /No se ha podido subir/);
  assert.ok(!without.input.includes(media));
});
