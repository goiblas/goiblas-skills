#!/usr/bin/env node
// Says what each test protects, from the JSON report of a mutation run (Stryker).
//
// Usage:
//   mutation-report.mjs read <mutation.json> [--without <test>]... [--top 40]
//   mutation-report.mjs compare <before.json> <after.json>
//
// `read` gives, per test, the breaks it detects and the ones nobody else does. With `--without`
// it says what would go unnoticed if all those tests were removed together. A test is named by its
// file ("src/a.test.ts") or by file and name ("src/a.test.ts > adds lines").
// `compare` says what was detected before and is not any more. Both runs need the same code.
//
// The run needs `disableBail: true`. Otherwise Stryker stops at the first test that fails, and
// every other test that detects the same break looks useless.
//
// Exit codes: 0 done (in `compare`, nothing lost), 1 bad input, 2 `compare` found something lost.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const USAGE = "Usage: mutation-report.mjs read <mutation.json> [--without <test>]... [--top 40] | compare <before.json> <after.json>";
const DETECTED = new Set(["Killed", "Timeout"]);
const MISSED = new Set(["Survived", "NoCoverage"]);

function load(path) {
  const report = JSON.parse(readFileSync(path, "utf8"));
  if (!report.files || !report.testFiles) throw new Error(`${path} is not a mutation report with its tests`);
  if (report.config?.disableBail !== true) throw new Error(`${path} was made without "disableBail": true: it does not say every test that detects each break`);
  const mutants = Object.entries(report.files).flatMap(([file, { source, mutants: own }]) =>
    own.map(({ id, mutatorName, replacement, status, location, killedBy = [], coveredBy = [] }) => ({
      id,
      file,
      line: location.start.line,
      code: source.split("\n")[location.start.line - 1].trim(),
      change: `${mutatorName} → ${(replacement ?? "").replace(/\s+/g, " ").slice(0, 80)}`,
      key: [file, mutatorName, replacement, location.start.line, location.start.column, location.end.line, location.end.column].join("|"),
      status,
      killedBy,
      coveredBy,
    })),
  );
  const tests = Object.entries(report.testFiles).flatMap(([file, { tests: own }]) => own.map(({ id, name }) => ({ id, file, name, label: `${file} > ${name}` })));
  return { files: report.files, mutants, tests };
}

const count = (mutants, statuses) => mutants.filter(({ status }) => statuses.has(status)).length;
const show = ({ file, line, code, change }) => ({ at: `${file}:${line}`, code, change });

function totals(mutants) {
  const detected = count(mutants, DETECTED);
  const valid = detected + count(mutants, MISSED); // the rest did not compile or were ignored
  return { breaks: valid, detected, score: valid ? Math.round((detected / valid) * 100) : null };
}

function read(path, without, top) {
  const { mutants, tests } = load(path);
  const killed = mutants.filter(({ status }) => status === "Killed");
  const perTest = tests.map((test) => ({
    test: test.label,
    reaches: mutants.filter(({ coveredBy }) => coveredBy.includes(test.id)).length,
    detects: killed.filter(({ killedBy }) => killedBy.includes(test.id)).length,
    onlyIt: killed.filter(({ killedBy }) => killedBy.length === 1 && killedBy[0] === test.id).length,
  }));
  const missed = mutants.filter(({ status }) => MISSED.has(status));
  const out = {
    ...totals(mutants),
    timeouts: count(mutants, new Set(["Timeout"])), // detected, but nobody knows by which test
    tests: tests.length,
    // Useful or not, these say nothing about this code: it may be another one they protect.
    unrelated: perTest.filter(({ reaches }) => reaches === 0).length,
    detectNothing: perTest.filter(({ reaches, detects }) => reaches > 0 && detects === 0).slice(0, top),
    // One by one. Two equal tests are both here, and only one can go: ask with --without.
    coveredByOthers: perTest.filter(({ detects, onlyIt }) => detects > 0 && onlyIt === 0).sort((a, b) => a.detects - b.detects).slice(0, top),
    needed: perTest.filter(({ onlyIt }) => onlyIt > 0).sort((a, b) => b.onlyIt - a.onlyIt).slice(0, top),
    unprotected: missed.slice(0, top).map((mutant) => ({ ...show(mutant), reached: mutant.status === "Survived" })),
    unprotectedTotal: missed.length,
  };
  if (without.length === 0) return out;

  const gone = new Set();
  for (const name of without) {
    const found = tests.filter(({ file, label }) => file === name || label === name);
    if (found.length === 0) throw new Error(`no test is called "${name}"`);
    for (const { id } of found) gone.add(id);
  }
  const lost = killed.filter(({ killedBy }) => killedBy.every((id) => gone.has(id)));
  // A timeout does not say its test: if every test that reaches it goes, it may be lost too.
  const unsure = mutants.filter(({ status, coveredBy }) => status === "Timeout" && coveredBy.length > 0 && coveredBy.every((id) => gone.has(id)));
  return { removed: gone.size, detectedBefore: out.detected, lost: lost.map(show), unsure: unsure.map(show) };
}

function compare(beforePath, afterPath) {
  const before = load(beforePath);
  const after = load(afterPath);
  const names = Object.keys(before.files);
  const missing = names.filter((file) => !after.files[file]);
  if (missing.length > 0) throw new Error(`the second report does not mutate ${missing.join(", ")}: use the same --mutate`);
  const changed = names.filter((file) => before.files[file].source !== after.files[file].source);
  if (changed.length > 0) throw new Error(`the code changed between the two reports, so they cannot be compared: ${changed.join(", ")}`);
  const now = new Map(after.mutants.map((mutant) => [mutant.key, mutant]));
  const pick = (from, to) => before.mutants.filter(({ key, status }) => from.has(status) && to.has(now.get(key)?.status));
  const absent = before.mutants.filter(({ key }) => !now.has(key));
  if (absent.length > 0) throw new Error(`${absent.length} breaks are not in the second report: use the same --mutate and options`);
  return {
    before: { tests: before.tests.length, ...totals(before.mutants) },
    after: { tests: after.tests.length, ...totals(after.mutants) },
    lost: pick(DETECTED, MISSED).map(show),
    gained: pick(MISSED, DETECTED).map(show),
  };
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { without: { type: "string", multiple: true, default: [] }, top: { type: "string", default: "40" } },
  });
  const [action, ...paths] = positionals;
  const top = Number(values.top);
  let out;
  if (action === "read" && paths.length === 1 && top > 0) out = read(paths[0], values.without, top);
  else if (action === "compare" && paths.length === 2) out = compare(...paths);
  else throw new Error(USAGE);
  console.log(JSON.stringify(out, null, 2));
  if (action === "compare" && out.lost.length > 0) process.exitCode = 2;
} catch (error) {
  console.error(`Mutation report error: ${error.message}`);
  process.exitCode = 1;
}
