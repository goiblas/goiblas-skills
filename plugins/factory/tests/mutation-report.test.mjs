import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/mutation-report.mjs", import.meta.url));

function run(action, reports, ...args) {
  const cwd = mkdtempSync(join(tmpdir(), "factory-mutation-"));
  const names = reports.map((report, i) => {
    writeFileSync(join(cwd, `${i}.json`), JSON.stringify(report));
    return `${i}.json`;
  });
  const result = spawnSync(process.execPath, [script, action, ...names, ...args], { cwd, encoding: "utf8" });
  return { status: result.status, error: result.stderr, out: result.stdout ? JSON.parse(result.stdout) : null };
}

const mutant = (id, line, status, killedBy = [], coveredBy = killedBy) => ({
  id: String(id),
  mutatorName: "EqualityOperator",
  replacement: `break ${line}`,
  status,
  killedBy,
  coveredBy,
  location: { start: { line, column: 1 }, end: { line, column: 9 } },
});
const report = (mutants, { names = ["one", "twin", "blind", "far"], source = "a > 1\nb > 1\nc > 1\nd > 1", config = { disableBail: true } } = {}) => ({
  config,
  files: { "src/a.ts": { source, mutants } },
  testFiles: { "src/a.test.ts": { tests: names.map((name, i) => ({ id: String(i), name })) } },
});
const twins = report([mutant(1, 1, "Killed", ["0", "1"], ["0", "1", "2"]), mutant(2, 2, "Survived", [], ["2"]), mutant(3, 3, "NoCoverage"), mutant(4, 4, "CompileError")]);

test("says what each test detects, and what nobody does", () => {
  const { out } = run("read", [twins]);
  assert.deepEqual([out.breaks, out.detected, out.score, out.unrelated], [3, 1, 33, 1]);
  assert.deepEqual(out.coveredByOthers.map(({ test: name }) => name), ["src/a.test.ts > one", "src/a.test.ts > twin"]);
  assert.deepEqual(out.detectNothing.map(({ test: name }) => name), ["src/a.test.ts > blind"]);
  assert.deepEqual(out.unprotected.map(({ at, code, reached }) => [at, code, reached]), [["src/a.ts:2", "b > 1", true], ["src/a.ts:3", "c > 1", false]]);
});

test("one of two equal tests can go, but not both", () => {
  assert.deepEqual(run("read", [twins], "--without", "src/a.test.ts > twin").out.lost, []);
  const both = run("read", [twins], "--without", "src/a.test.ts > twin", "--without", "src/a.test.ts > one").out;
  assert.deepEqual(both.lost.map(({ at }) => at), ["src/a.ts:1"]);
  assert.equal(run("read", [twins], "--without", "src/a.test.ts").out.removed, 4);
});

test("a timeout is lost for sure or not known, never safe in silence", () => {
  const { out } = run("read", [report([mutant(1, 1, "Timeout", [], ["0"])])], "--without", "src/a.test.ts > one");
  assert.deepEqual([out.lost.length, out.unsure.length], [0, 1]);
});

test("a report that stopped at the first failure is rejected: every other test would look useless", () => {
  const { status, error } = run("read", [report([], { config: {} })]);
  assert.equal(status, 1);
  assert.match(error, /disableBail/);
});

test("a test that does not exist is an error, not a safe removal", () => {
  assert.equal(run("read", [twins], "--without", "src/a.test.ts > typo").status, 1);
});

test("compare finds what was detected before and is not now", () => {
  const after = report([mutant(9, 1, "Survived"), mutant(8, 2, "Killed", ["0"]), mutant(7, 3, "NoCoverage"), mutant(6, 4, "CompileError")], { names: ["one"] });
  const { status, out } = run("compare", [twins, after]);
  assert.equal(status, 2);
  assert.deepEqual([out.lost.map(({ at }) => at), out.gained.map(({ at }) => at)], [["src/a.ts:1"], ["src/a.ts:2"]]);
  assert.deepEqual([out.before.tests, out.after.tests], [4, 1]);
  assert.equal(run("compare", [twins, twins]).status, 0);
});

test("compare refuses different code or different breaks", () => {
  assert.match(run("compare", [twins, report([], { source: "other" })]).error, /code changed/);
  assert.match(run("compare", [twins, report([mutant(1, 1, "Killed", ["0"])])]).error, /not in the second report/);
});
