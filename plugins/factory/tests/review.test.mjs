import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { prepare, saveCheck } from "../scripts/lib/checks.mjs";
import { renderComment } from "../scripts/lib/comment.mjs";
import { canMergeWithConfirmation, decide, validateReview } from "../scripts/lib/decision.mjs";
import { openStore } from "../scripts/lib/store.mjs";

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
  mergePolicy: "auto",
  localChecks: { lint: "pass", test: "pass" },
  ui: { changed: true, viewports: ["mobile", "tablet", "desktop"] },
  criteria: [{ text: "El cupón se aplica", evidence: "test", proof: "cart.test.ts" }],
  findings: [],
  probes: [{ name: "check", result: "ran", findings: 0 }],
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
  passedChecks: ["lint", "test"],
  ...changes,
});
const point = (changes = {}) => ({
  title: "Resumen en móvil",
  needs: "look",
  reason: "taste",
  where: "/carrito en móvil",
  why: "Es cuestión de gusto",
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
  foundBy: "edge-test",
  proven: true,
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
  assert.equal(outcome({}, { behindBy: 2, mergeable: "CONFLICTING" }), "confirm", "an update would fail");
  assert.equal(outcome({}, { headSha: "new" }), "review-again");
  assert.equal(outcome({}, { state: "CLOSED" }), "stop");
});

test("a check can be left for the end of the queue, only while there is one to pass it", () => {
  const later = { hasCi: false, localChecks: { lint: "pass", integration: "deferred" } };
  validateReview(review(later));
  const local = { checks: [], passedChecks: ["lint"] };
  assert.equal(outcome(later, { ...local, suiteComes: true }), "merge");
  assert.equal(outcome(later, { ...local, suiteComes: false }), "check");
  assert.equal(outcome({ localChecks: later.localChecks }, { suiteComes: false }), "check", "with CI too");
  assert.equal(outcome({ ...later, localChecks: { integration: "deferred" } }, { ...local, suiteComes: true }), "confirm", "something has to have passed");
  assert.match(renderComment(review(later), decide(review(later), pull({ ...local, suiteComes: true }))), /tests afectados de integration/);

  const home = mkdtempSync(join(tmpdir(), "factory-suite-"));
  const folder = join(home, "batches", "b");
  mkdirSync(folder, { recursive: true });
  const comes = (batch, minutesAgo = 0) => {
    writeFileSync(join(folder, "batch.json"), JSON.stringify({ repo: "acme/app", tasks: [{ issue: 3 }], suite: { state: "waiting" }, ...batch }));
    const code = `const { suiteComes } = await import(${JSON.stringify(new URL("../scripts/lib/batches.mjs", import.meta.url).href)}); console.log(suiteComes({ repo: "acme/app", task: 3 }, Date.now() + ${minutesAgo * 60_000}));`;
    return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, FACTORY_HOME: home } }).stdout.trim();
  };
  assert.deepEqual([comes({}), comes({}, 16), comes({ suite: undefined }), comes({ tasks: [{ issue: 4 }] }), comes({ repo: "acme/other" })], ["true", "false", "false", "false", "false"]);
});

test("asks a person to look at what is not proven", () => {
  assert.equal(outcome({ points: [point()] }), "human-review");
  assert.equal(outcome({ ui: { changed: true, viewports: ["desktop"] } }), "human-review");
  assert.equal(outcome({ criteria: [{ text: "x", evidence: "none" }] }), "human-review");
});

test("a project rule can leave sizes out, and only a rule", () => {
  const sizeRule = "El editor, solo en escritorio";
  const desktop = { changed: true, viewports: ["desktop"], required: ["desktop"], sizeRule };
  validateReview(review({ ui: desktop }));
  assert.equal(outcome({ ui: desktop }), "merge");
  assert.equal(outcome({ ui: { ...desktop, viewports: [] } }), "human-review", "the size it asks for is still needed");
  const mixed = { ...desktop, required: ["mobile", "tablet", "desktop"] };
  assert.equal(outcome({ ui: mixed }), "human-review", "another screen of the PR needs the rest");
  assert.throws(() => validateReview(review({ ui: { ...desktop, sizeRule: "" } })), /ui\.sizeRule/);
  assert.throws(() => validateReview(review({ ui: { ...desktop, required: [] } })), /at least one size/);
  assert.throws(() => validateReview(review({ ui: { ...desktop, required: ["watch"] } })), /ui\.required must be/);
  const comment = (ui) => renderComment(review({ ui }), decide(review({ ui }), pull()));
  assert.match(comment(desktop), /Sin mirar en móvil ni tableta, por la regla del proyecto: «El editor, solo en escritorio»/);
  assert.doesNotMatch(comment(review().ui), /Sin mirar/);
});

test("asks for a decision when everything works but the call is the user's", () => {
  assert.equal(outcome({ points: [point({ needs: "decision", reason: "unrequested" })] }), "confirm");
  assert.equal(outcome({ reversible: false }), "confirm");
  assert.equal(outcome({ taskType: "iterative" }), "confirm");
  assert.equal(outcome({ criteria: [] }), "confirm");
  assert.equal(outcome({ findings: [finding()], stuck: true }), "confirm");
  assert.equal(outcome({ stuck: true }, { checks: [{ name: "test", bucket: "fail" }] }), "confirm");
  assert.equal(outcome({}, { isExternal: true }), "confirm");
  assert.equal(outcome({ mergePolicy: "ask" }), "confirm");
  assert.equal(outcome({ findings: [finding({ status: "disputed" })] }), "confirm");
  const asked = { findings: [finding({ status: "asked" })], points: [point({ needs: "decision" })] };
  assert.equal(outcome(asked), "confirm", "it does not go back to be fixed");
  validateReview(review(asked));
  assert.throws(() => validateReview(review({ ...asked, points: [] })), /needs its point/);
});

test("nobody fixes the PR of someone else, and it never merges alone", () => {
  assert.equal(outcome({ findings: [finding()] }, { isExternal: true }), "confirm");
  assert.equal(outcome({}, { isExternal: true, behindBy: 2 }), "confirm");
});

test("the documented example is valid", () => {
  const doc = readFileSync(new URL("../skills/review/review-format.md", import.meta.url), "utf8");
  const example = JSON.parse(doc.match(/```json\n([\s\S]*?)```/)[1]);
  validateReview(example);
  const text = renderComment(example, decide(example, pull({ headSha: example.headSha })));
  assert.match(text, /\*\*Pasos:\*\*\n  1\. Añade tres productos/);
  assert.match(text, /\*\*Para probarlo:\*\* https:\/\/app-git-cupon\.vercel\.app · en local, `pnpm dev`/);
  assert.match(text, /Bugs anteriores, en su propia tarea\n\n- #57/);
  assert.match(text, /a los 10 minutos/);
});

test("without CI, local checks have to have passed", () => {
  assert.equal(outcome({ hasCi: false }, { checks: [] }), "merge");
  assert.equal(outcome({ hasCi: false, localChecks: { test: "not-run" } }, { checks: [] }), "confirm");
  assert.equal(outcome({ hasCi: false, localChecks: { test: "none" } }, { checks: [] }), "confirm");
});

test("without CI, a check nobody recorded on that commit is run before asking or merging", () => {
  const alone = { checks: [], passedChecks: ["lint"] };
  assert.equal(outcome({ hasCi: false }, alone), "check");
  assert.equal(outcome({ hasCi: false, points: [point()] }, alone), "check", "before bothering the user");
  assert.equal(outcome({ hasCi: false, stuck: true }, alone), "confirm", "nobody left to run it");
  assert.equal(outcome({}, { passedChecks: [] }), "merge", "the CI already proves it");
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
if (command === "pr view" && state.watch) console.log(JSON.stringify(state.watch));
else if (command === "pr view") {
  const merged = fs.readFileSync(process.env.GH_LOG, "utf8").includes('"pr merge"');
  console.log(JSON.stringify({ state: merged ? "MERGED" : "OPEN", isDraft: false, mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN", reviewDecision: "", headRefOid: "abc", baseRefName: "main",
    isCrossRepository: false, author: { login: "me" }, url: "https://github.com/acme/app/pull/7" }));
} else if (command === "pr checks") {
  if (state.noCi) { console.error("no checks reported on the branch"); process.exit(1); }
  console.log(JSON.stringify([{ name: "test", bucket: state.ci ?? "pass" }]));
  if (state.ci) process.exit(1);
} else if (command === "api user") console.log("me");
else if (args[0] === "api" && args[1].includes("/git/commits/")) console.log(state.tree);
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
    record: (type, data) =>
      spawnSync(process.execPath, [join(script, "../event.mjs"), "record", type, "--session", "s1", "--project", "acme/app", "--data", JSON.stringify(data)], {
        env: { ...process.env, FACTORY_HOME: join(home, "data"), CLAUDE_CONFIG_DIR: join(home, "claude") },
      }),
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
  assert.deepEqual(recorded.map((event) => event.type), ["review.finding", "review.probe", "review.decided", "review.merged"]);
  assert.equal(recorded[2].task, 3);
  assert.equal(recorded[3].data.confirmed, false);
});

test("what was found counts once, however many times the PR is decided", async () => {
  const { run, events, record } = setup(review({ findings: [finding({ status: "fixed" })], points: [point()] }));
  record("review.started", { pr: 7 });
  assert.equal(run("publish").status, 0);
  assert.equal(run("publish").status, 0);
  const types = (await events()).map((event) => event.type);
  assert.deepEqual(types, ["review.started", "review.decided", "review.finding", "review.probe", "review.decided"]);
});

test("asking the user stops the app this session had running", async () => {
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "s1", CLAUDE_CODE_CHILD_SESSION: "1" };
  const app = spawn(process.execPath, ["-e", 'console.log("up"); setInterval(() => {}, 1000)'], { env, stdio: ["ignore", "pipe", "ignore"] });
  const ended = new Promise((done) => app.on("exit", (code, signal) => done(signal)));
  await new Promise((done) => app.stdout.once("data", done));
  const { run } = setup(review({ points: [point()] }));
  const result = run("publish");
  app.kill("SIGKILL"); // if it is still there, the signal below will not match
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await ended, "SIGTERM");
});

test("a dry run records its decision, marked as such, and writes nothing in GitHub", async () => {
  const { run, calls, events } = setup(review({ rounds: 0 }));
  assert.equal(run("decide").status, 0);
  assert.equal(run("decide", "--dry-run").status, 0);
  const decided = (await events()).filter((event) => event.type === "review.decided");
  assert.equal(decided.length, 1);
  assert.equal(decided[0].data.dryRun, true);
  assert.equal(calls("pr comment").length + calls("pr merge").length, 0);
});

test("refuses to merge what needs the user, unless confirmed", () => {
  const { run, calls } = setup(review({ points: [point()] }));
  assert.equal(run("merge").status, 2);
  assert.equal(calls("pr merge").length, 0);
  assert.equal(run("merge", "--confirmed").status, 0);
  assert.equal(calls("pr merge").length, 1);
});

test("watch wakes up with the user's answer, and ignores everyone else", () => {
  const from = (login, minute, body) => ({ author: { login }, createdAt: `2026-01-01T10:0${minute}:00Z`, body });
  const comments = [
    from("me", 1, "antes de preguntar"),
    from("me", 2, "<!-- factory-review -->\n¿Te vale?"),
    from("someone", 3, "fusiona"),
  ];
  const watch = (extra, state = "OPEN") => {
    const env = setup(review(), { watch: { state, comments: [...comments, ...extra], reviews: [] } });
    return JSON.parse(env.run("watch", "--minutes", "0").stdout);
  };
  assert.deepEqual(watch([]), { event: "timeout" });
  assert.deepEqual(watch([from("me", 4, "1: deja margen")]), { event: "answered", answers: ["1: deja margen"] });
  assert.deepEqual(watch([], "MERGED"), { event: "merged" });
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

test("without CI, merges only the code whose checks were recorded", async () => {
  const { home, run, calls } = setup(review({ hasCi: false, localChecks: { test: "pass" } }), { noCi: true, tree: "t1" });
  assert.equal(run("merge").status, 2);
  assert.match(run("merge").stderr, /Sin registro de que pasen en este commit: test/);
  process.env.FACTORY_HOME = join(home, "data");
  try {
    const db = prepare(await openStore());
    const check = { project: "acme/app", name: "test", command: "c", durationMs: 1 };
    saveCheck(db, { ...check, tree: "other", result: "pass" });
    assert.equal(run("merge").status, 2, "it passed on other code");
    saveCheck(db, { ...check, tree: "t1", result: "pass" });
  } finally {
    delete process.env.FACTORY_HOME;
  }
  const merged = run("merge");
  assert.equal(merged.status, 0, merged.stderr);
  assert.equal(calls("pr merge").length, 1);
});
