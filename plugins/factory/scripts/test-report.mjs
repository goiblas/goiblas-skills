#!/usr/bin/env node
// Says where the time of a test suite goes, from the JSON its runner writes.
//
// Usage:
//   test-report.mjs <report.json> [more reports] [--top 20]
//
// Reads the `json` reporter of Vitest, Jest and Playwright. With several reports of the same code
// it also lists the tests that passed in one and failed in another. Paths are printed relative to
// the folder where it runs.
//
// Exit codes: 0 done, 1 a report could not be read or is of another kind.

import { readFileSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { parseArgs } from "node:util";

const seconds = (ms) => Math.round(ms / 100) / 10;
const byTime = (a, b) => b.ms - a.ms;
const place = (file) => (isAbsolute(file) ? relative(process.cwd(), file) : file);

// Vitest and Jest share the format. `fileMs` includes imports and hooks, which no test counts.
function readVitest(report) {
  return report.testResults.map((file) => ({
    file: place(file.name),
    ms: Math.max(0, (file.endTime ?? 0) - (file.startTime ?? 0)),
    tests: file.assertionResults.map((test) => ({ name: test.fullName, ms: test.duration ?? 0, status: test.status })),
  }));
}

// Playwright nests describes inside files, and runs each test once per project (browser).
function readPlaywright(report) {
  const files = new Map();
  const visit = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      for (const run of spec.tests) {
        const ms = run.results.reduce((sum, result) => sum + result.duration, 0); // retries cost too
        const status = { expected: "passed", unexpected: "failed", flaky: "flaky", skipped: "skipped" }[run.status];
        const file = files.get(spec.file) ?? { file: spec.file, ms: 0, tests: [] };
        file.ms += ms;
        file.tests.push({ name: [...titles, spec.title, `[${run.projectName}]`].join(" "), ms, status });
        files.set(spec.file, file);
      }
    }
    for (const child of suite.suites ?? []) visit(child, [...titles, child.title]);
  };
  for (const suite of report.suites) visit(suite, []);
  return [...files.values()];
}

function read(path) {
  const report = JSON.parse(readFileSync(path, "utf8"));
  if (Array.isArray(report.testResults)) return readVitest(report);
  if (Array.isArray(report.suites)) return readPlaywright(report);
  throw new Error(`${path} is not a JSON report of Vitest, Jest or Playwright`);
}

/** One entry per file and test, with the average time and every status seen. */
function merge(reports) {
  const files = new Map();
  for (const { file, ms, tests } of reports.flat()) {
    const known = files.get(file) ?? { file, times: [], tests: new Map() };
    known.times.push(ms);
    for (const test of tests) {
      const seen = known.tests.get(test.name) ?? { file, name: test.name, times: [], statuses: new Set() };
      seen.times.push(test.ms);
      seen.statuses.add(test.status);
      known.tests.set(test.name, seen);
    }
    files.set(file, known);
  }
  const mean = (times) => times.reduce((sum, ms) => sum + ms, 0) / times.length;
  return [...files.values()].map((file) => ({
    file: file.file,
    ms: mean(file.times),
    tests: [...file.tests.values()].map((test) => ({ ...test, ms: mean(test.times) })),
  }));
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { top: { type: "string", default: "20" } } });
  const top = Number(values.top);
  if (positionals.length === 0 || !(top > 0)) throw new Error("Usage: test-report.mjs <report.json> [more reports] [--top 20]");
  const files = merge(positionals.map(read)).sort(byTime);
  const tests = files.flatMap((file) => file.tests).sort(byTime);
  const total = files.reduce((sum, file) => sum + file.ms, 0);
  const share = (ms) => (total > 0 ? Math.round((ms / total) * 100) : 0);
  const isUnstable = ({ statuses }) => statuses.has("flaky") || (statuses.has("passed") && statuses.has("failed"));
  console.log(
    JSON.stringify(
      {
        reports: positionals.length,
        files: files.length,
        tests: tests.length,
        seconds: seconds(total), // summed, not elapsed: files run in parallel
        slowestFiles: files.slice(0, top).map(({ file, ms, tests: own }) => ({ file, seconds: seconds(ms), share: share(ms), tests: own.length })),
        slowestTests: tests.slice(0, top).map(({ file, name, ms }) => ({ file, name, seconds: seconds(ms), share: share(ms) })),
        unstable: tests.filter(isUnstable).map(({ file, name }) => ({ file, name })),
        skipped: tests.filter(({ statuses }) => [...statuses].every((status) => ["skipped", "pending", "todo", "disabled"].includes(status))).length,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(`Test report error: ${error.message}`);
  process.exitCode = 1;
}
