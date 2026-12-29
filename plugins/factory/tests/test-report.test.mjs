import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/test-report.mjs", import.meta.url));

function report(reports, ...args) {
  const cwd = mkdtempSync(join(tmpdir(), "factory-report-"));
  const names = reports.map((content, i) => {
    writeFileSync(join(cwd, `${i}.json`), JSON.stringify(typeof content === "function" ? content(cwd) : content));
    return `${i}.json`;
  });
  return spawnSync(process.execPath, [script, ...names, ...args], { cwd, encoding: "utf8" });
}

const vitest = (status) => ({
  testResults: [
    { name: "a.test.ts", startTime: 0, endTime: 9000, assertionResults: [{ fullName: "a slow", duration: 8000, status: "passed" }] },
    {
      name: "b.test.ts",
      startTime: 0,
      endTime: 1000,
      assertionResults: [
        { fullName: "b one", duration: 600, status },
        { fullName: "b two", status: "skipped" },
      ],
    },
  ],
});

test("sorts files and tests by time, and says how much of the total each one is", () => {
  const out = JSON.parse(report([vitest("passed")], "--top", "1").stdout);
  assert.equal(out.seconds, 10);
  assert.deepEqual(out.slowestFiles, [{ file: "a.test.ts", seconds: 9, share: 90, tests: 1 }]);
  assert.deepEqual(out.slowestTests, [{ file: "a.test.ts", name: "a slow", seconds: 8, share: 80 }]);
  assert.deepEqual([out.tests, out.skipped, out.unstable], [3, 1, []]);
});

test("a test that passes in one report and fails in another is unstable", () => {
  const out = JSON.parse(report([vitest("passed"), vitest("failed")]).stdout);
  assert.deepEqual(out.unstable, [{ file: "b.test.ts", name: "b one" }]);
  assert.equal(out.seconds, 10, "the average, not the sum");
});

test("reads Playwright, with its nesting, its browsers and its retries", () => {
  const run = (projectName, status, ...durations) => ({ projectName, status, results: durations.map((duration) => ({ duration })) });
  const out = JSON.parse(
    report([
      {
        suites: [
          {
            title: "cart.e2e.ts",
            specs: [],
            suites: [{ title: "cart", specs: [{ title: "adds", file: "cart.e2e.ts", tests: [run("chromium", "expected", 1000), run("webkit", "flaky", 2000, 3000)] }] }],
          },
        ],
      },
    ]).stdout,
  );
  assert.deepEqual(out.slowestTests.map(({ name, seconds }) => [name, seconds]), [["cart adds [webkit]", 5], ["cart adds [chromium]", 1]]);
  assert.deepEqual(out.unstable, [{ file: "cart.e2e.ts", name: "cart adds [webkit]" }]);
});

test("absolute paths are printed relative to the folder", () => {
  const content = (cwd) => ({ testResults: [{ name: join(process.platform === "darwin" ? `/private${cwd}` : cwd, "src/a.test.ts"), startTime: 0, endTime: 1, assertionResults: [] }] });
  assert.equal(JSON.parse(report([content]).stdout).slowestFiles[0].file, "src/a.test.ts");
});

test("rejects other files", () => {
  assert.equal(report([{ hello: 1 }]).status, 1);
  assert.equal(report([]).status, 1);
});
