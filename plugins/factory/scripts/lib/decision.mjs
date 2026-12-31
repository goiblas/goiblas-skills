// Decides what happens to a reviewed PR. Pure: no gh, no disk.
//
// Judgement lives in the review (what is worth a person's time). This file only guarantees
// that nothing merges while something is broken, unproven or waiting for an answer.

import { CATCHERS } from "./catalog.mjs";

const SEVERITIES = ["critical", "important", "minor"];
const STATUSES = ["open", "fixed", "discarded", "disputed", "asked"];
const EVIDENCE = ["test", "measure", "screenshot", "video", "command", "none"];
const NEEDS = ["decision", "look"];
const REASONS = ["unrequested", "unverified", "impact", "taste", "doubt", "project-rule", "disputed"];
const PROBES = ["check", "criteria", "edge-test", "regression", "mutation", "browser", "measure", "security"];
const FOUND_BY = [...PROBES, "reading", "ci", "user"];
const FOLLOWUPS = ["performance", "errors", "job", "other"];
const CHECKS = ["pass", "fail", "not-run", "none", "deferred"];
const VIEWPORTS = { mobile: "móvil", tablet: "tableta", desktop: "escritorio" };

/** The sizes this PR has to be seen in. All of them, unless a project rule says otherwise. */
const requiredViewports = (review) => review.ui.required ?? Object.keys(VIEWPORTS);

/** Names of the sizes a project rule leaves out, for the user to read. */
export function skippedViewports(review) {
  if (!review.ui.changed) return [];
  const required = requiredViewports(review);
  return Object.keys(VIEWPORTS)
    .filter((name) => !required.includes(name) && !review.ui.viewports.includes(name))
    .map((name) => VIEWPORTS[name]);
}

/** Names of the checks left for the full suite at the end of the queue. */
export const deferredChecks = (review) =>
  Object.entries(review.localChecks ?? {}).filter(([, value]) => value === "deferred").map(([name]) => name);

/** Throws with every problem found, so the review can be fixed in one go. */
export function validateReview(review) {
  const problems = [];
  const check = (ok, message) => ok || problems.push(message);
  const text = (value) => typeof value === "string" && value.trim() !== "";
  const oneOf = (list, value, where) => check(list.includes(value), `${where} must be one of: ${list.join(", ")}`);
  const list = (value, where) => (check(Array.isArray(value), `${where} must be an array`), Array.isArray(value) ? value : []);

  check(Number.isInteger(review.pr), "pr must be a number");
  for (const key of ["repo", "headSha", "summary"]) check(text(review[key]), `${key} is required`);
  check(Number.isInteger(review.rounds) && review.rounds >= 0, "rounds must be zero or more");
  oneOf(["auto", "ask"], review.mergePolicy, "mergePolicy");
  for (const key of ["reversible", "hasCi", "stuck"]) check(typeof review[key] === "boolean", `${key} must be true or false`);
  check(typeof review.ui?.changed === "boolean", "ui.changed must be true or false");
  for (const name of list(review.ui?.viewports, "ui.viewports")) oneOf(Object.keys(VIEWPORTS), name, "ui.viewports");
  if (review.ui?.required !== undefined) {
    const required = list(review.ui.required, "ui.required");
    for (const name of required) oneOf(Object.keys(VIEWPORTS), name, "ui.required");
    check(required.length > 0, "ui.required needs at least one size");
    // Skipping a size is the project's call, so its words have to be there.
    const skipsSome = Object.keys(VIEWPORTS).some((name) => !required.includes(name));
    check(!skipsSome || text(review.ui.sizeRule), "ui.sizeRule must quote the project rule when ui.required leaves a size out");
  }
  for (const [name, value] of Object.entries(review.localChecks ?? {})) oneOf(CHECKS, value, `localChecks.${name}`);
  list(review.criteria, "criteria").forEach((item, i) => {
    check(text(item.text), `criteria[${i}].text is required`);
    oneOf(EVIDENCE, item.evidence, `criteria[${i}].evidence`);
    check(item.evidence === "none" || text(item.proof), `criteria[${i}].proof is required`);
  });
  list(review.findings, "findings").forEach((item, i) => {
    for (const key of ["id", "title", "category"]) check(text(item[key]), `findings[${i}].${key} is required`);
    oneOf(SEVERITIES, item.severity, `findings[${i}].severity`);
    oneOf(STATUSES, item.status, `findings[${i}].status`);
    oneOf(FOUND_BY, item.foundBy, `findings[${i}].foundBy`);
    check(typeof item.proven === "boolean", `findings[${i}].proven must be true or false`);
    if (item.missedBy !== undefined) oneOf(CATCHERS, item.missedBy, `findings[${i}].missedBy`);
  });
  list(review.probes, "probes").forEach((item, i) => {
    oneOf(PROBES, item.name, `probes[${i}].name`);
    oneOf(["ran", "skipped", "failed"], item.result, `probes[${i}].result`);
    check(item.result === "ran" || text(item.why), `probes[${i}].why is required when it did not run`);
  });
  list(review.tasksCreated ?? [], "tasksCreated").forEach((number, i) => {
    check(Number.isInteger(number), `tasksCreated[${i}] must be an issue number`);
  });
  list(review.followups ?? [], "followups").forEach((item, i) => {
    oneOf(FOLLOWUPS, item.kind, `followups[${i}].kind`);
    for (const key of ["title", "check"]) check(text(item[key]), `followups[${i}].${key} is required`);
    check(Number.isInteger(item.delayMinutes) && item.delayMinutes > 0, `followups[${i}].delayMinutes must be a positive number`);
  });
  list(review.points, "points").forEach((item, i) => {
    for (const key of ["title", "where", "why", "question", "recommendation"]) {
      check(text(item[key]), `points[${i}].${key} is required`);
    }
    oneOf(NEEDS, item.needs, `points[${i}].needs`);
    oneOf(REASONS, item.reason, `points[${i}].reason`);
    list(item.media ?? [], `points[${i}].media`).forEach((media) => {
      check(text(media.path) && text(media.label), `points[${i}].media needs path and label`);
    });
  });
  // Not a way to hide a finding: the question has to be there.
  if (review.findings?.some?.((item) => item.status === "asked") && !review.points?.length) problems.push('a finding with status "asked" needs its point');
  if (problems.length > 0) throw new Error(`Invalid review:\n- ${problems.join("\n- ")}`);
}

/**
 * `pr` is the live state from GitHub, with `passedChecks`: the local checks recorded as passed on
 * its last commit, and `suiteComes`: a queue will pass the full suite after merging. Returns the
 * outcome and every reason behind it.
 * A `hard` blocker cannot be waived by the user's yes: it has to be solved first.
 */
export function decide(review, pr) {
  const blockers = [];
  // Nobody here fixes someone else's PR, and a stuck review has nobody left to fix or wait for
  // anything. Either way all of it goes to the user.
  const handsOff = review.stuck || pr.isExternal;
  const retryable = ["fix", "wait", "update", "check"];
  const add = (action, reason, message, hard = false) =>
    blockers.push({ action: handsOff && retryable.includes(action) ? "ask" : action, reason, message, hard });

  if (pr.state !== "OPEN") add("stop", "not-open", `La PR está en ${pr.state}.`, true);
  if (pr.headSha !== review.headSha) add("review-again", "stale", "La rama tiene commits que no se han revisado.", true);
  if (pr.isDraft) add("ask", "draft", "La PR está en borrador.", true);
  if (pr.mergeable === "CONFLICTING") add("ask", "conflict", "Hay conflictos con la rama base.", true);
  if (pr.mergeable === "UNKNOWN") add("wait", "mergeable-unknown", "GitHub aún calcula si se puede fusionar.", true);
  // With conflicts it cannot be updated either: that is for a person.
  if (pr.behindBy > 0 && pr.mergeable !== "CONFLICTING") add("update", "behind", `La rama va ${pr.behindBy} commits por detrás de la base.`, true);
  if (pr.reviewDecision === "CHANGES_REQUESTED") add("ask", "changes-requested", "Alguien ha pedido cambios en la PR.", true);
  if (pr.isExternal) add("ask", "external", "La PR es de otra persona o de un fork.");

  const failing = pr.checks.filter((check) => ["fail", "cancel"].includes(check.bucket));
  const pending = pr.checks.filter((check) => check.bucket === "pending");
  if (failing.length > 0) add("fix", "ci", `CI en rojo: ${failing.map((check) => check.name).join(", ")}.`, true);
  else if (pending.length > 0) add("wait", "ci-pending", "El CI no ha terminado.", true);
  else if (pr.checks.length === 0 && review.hasCi) add("wait", "ci-missing", "El CI no ha empezado.", true);
  else if (pr.mergeStateStatus === "BLOCKED") add("ask", "branch-rule", "Una regla de la rama impide fusionar.", true);

  const local = Object.entries(review.localChecks ?? {});
  const failed = local.filter(([, value]) => value === "fail").map(([name]) => name);
  if (failed.length > 0) add("fix", "local-checks", `Fallan en local: ${failed.join(", ")}.`, true);
  if (pr.checks.length === 0 && !review.hasCi) {
    const skipped = local.filter(([, value]) => value === "not-run").map(([name]) => name);
    if (skipped.length > 0) add("ask", "local-checks", `Sin CI y sin ejecutar en local: ${skipped.join(", ")}.`);
    else if (!local.some(([, value]) => value === "pass")) add("ask", "no-checks", "El proyecto no tiene ningún check que lo compruebe.");
    // Nothing else proves them here, so a word is not enough: `scripts/checks.mjs` has to have seen them pass.
    const unproven = local.filter(([name, value]) => value === "pass" && !pr.passedChecks.includes(name)).map(([name]) => name);
    if (unproven.length > 0) add("check", "unrecorded-checks", `Sin registro de que pasen en este commit: ${unproven.join(", ")}.`);
  }

  // Only the queue can leave a check for later, and only while there is one to do it.
  const deferred = deferredChecks(review);
  if (deferred.length > 0 && !pr.suiteComes) add("check", "deferred-checks", `Ninguna cola va a pasar la suite completa después: falta pasar ${deferred.join(", ")}.`);

  for (const finding of review.findings) {
    if (finding.status === "disputed") add("ask", "disputed", `Sin acuerdo: ${finding.title}`);
    if (finding.status !== "open" || finding.severity === "minor") continue;
    // The user may accept a known problem once the rounds run out.
    add("fix", "finding", `Sin arreglar: ${finding.title}`, !handsOff);
  }

  if (review.criteria.length === 0) add("ask", "no-criteria", "No hay criterios con los que saber si está hecho.");
  for (const criterion of review.criteria) {
    if (criterion.evidence === "none") add("look", "unproven", `Sin comprobar: ${criterion.text}`);
  }
  if (review.ui.changed) {
    const missing = requiredViewports(review).filter((name) => !review.ui.viewports.includes(name));
    if (missing.length > 0) {
      add("look", "responsive", `Interfaz sin mirar en ${missing.map((name) => VIEWPORTS[name]).join(", ")}.`);
    }
  }
  if (!review.reversible) add("ask", "irreversible", "Revertir la PR no desharía todo lo que hace.");
  if (review.mergePolicy === "ask") add("ask", "merge-policy", "En este proyecto fusionas tú.");
  if (review.taskType === "iterative") add("ask", "iterative", "Es una tarea iterativa: el resultado lo das tú por bueno.");
  for (const point of review.points) add(point.needs === "look" ? "look" : "ask", point.reason, point.title);

  const has = (action) => blockers.some((blocker) => blocker.action === action);
  const outcome =
    ["stop", "review-again", "fix", "update", "check", "wait"].find(has) ??
    (has("look") ? "human-review" : has("ask") ? "confirm" : "merge");
  return { outcome, blockers };
}

/** True when the user's explicit yes is enough to merge. */
export function canMergeWithConfirmation({ blockers }) {
  return blockers.every((blocker) => !blocker.hard);
}
